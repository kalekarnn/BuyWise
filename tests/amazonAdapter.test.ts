import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import {
  expandAmazonCollapsedHeadersIfNeeded,
  extractAmazonAlternativeTables,
  extractAmazonDetailBullets,
  extractAmazonJsonLd,
  extractAmazonProdDetailsSections,
  runAmazonSmartExtractionInPage,
} from '../src/services/extractors/amazonAdapter';
import {normalizeAndDeduplicateAttributes} from '../src/services/extractors/attributeNormalizer';
import {buildNormalizedProduct} from '../src/services/extractors/shared';
import {runBuyWiseAgentLoop} from '../src/services/agent/agentLoop';
import {ok} from '../src/services/tools/types';
import type {AgentModelClient} from '../src/types/agent';
import type {ProductTab} from '../src/types/product';

const FIXTURE_PATH = path.resolve(
  process.cwd(),
  'tests/fixtures/amazon_hp_255_g10.html'
);

function loadFixtureDom(htmlOverride?: string) {
  const html = htmlOverride ?? fs.readFileSync(FIXTURE_PATH, 'utf8');
  return new JSDOM(html, {
    url: 'https://www.amazon.in/dp/B0HP255G10',
    runScripts: 'outside-only',
  });
}

async function withDomGlobals<T>(dom: JSDOM, fn: () => Promise<T> | T): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevMutationObserver = g.MutationObserver;
  const prevElement = g.Element;
  const prevHTMLElement = g.HTMLElement;
  const prevNode = g.Node;

  g.window = dom.window;
  g.document = dom.window.document;
  g.MutationObserver = dom.window.MutationObserver;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;

  try {
    return await fn();
  } finally {
    g.window = prevWindow;
    g.document = prevDocument;
    g.MutationObserver = prevMutationObserver;
    g.Element = prevElement;
    g.HTMLElement = prevHTMLElement;
    g.Node = prevNode;
  }
}

test('extractAmazonProdDetailsSections discovers all 5 sections and extracts collapsed prodDetTable rows without clicking', () => {
  const dom = loadFixtureDom();
  const result = extractAmazonProdDetailsSections(dom.window.document);

  assert.equal(result.prodDetailsFound, true);
  assert.deepEqual(result.sectionNames, [
    'Additional details',
    'Display',
    'Connectivity',
    'Ports & Slots',
    'Audio',
  ]);
  assert.equal(result.collapsedSectionsInspected, 4);
  assert.ok(result.tableCount >= 5);
  assert.ok(result.excludedFeedbackOrNoiseRows >= 2);

  const byLabel = new Map<string, string>();
  for (const c of result.candidates) {
    if (!byLabel.has(c.rawName)) byLabel.set(c.rawName, c.rawValue);
  }

  assert.equal(byLabel.get('Hard Drive Size'), '512 GB');
  assert.equal(byLabel.get('Operating System'), 'Windows 11');
  assert.equal(byLabel.get('Item Weight'), '1 kg 500 g');
  assert.equal(byLabel.get('Screen Size'), '15.6 Inches');
  assert.equal(byLabel.get('Native Resolution'), '1920 x 1080 pixels');
  assert.equal(byLabel.get('Display Refresh Rate in Hertz'), '60');
  assert.equal(byLabel.get('Bluetooth Version'), '4.2');
  assert.equal(byLabel.get('Total USB Ports'), '2');
  assert.equal(
    byLabel.get('Hardware Interface'),
    'Ethernet, HDMI, Secure Digital Card, USB Type C'
  );
  assert.equal(byLabel.get('Audio Output Type'), 'internal');

  // Empty values, feedback form, and CSRF rows must be excluded
  assert.equal(byLabel.has('Optional Dock'), false);
  assert.equal(byLabel.has('anti-csrftoken-a2z'), false);
  assert.equal(byLabel.has('Would you like to tell us about a lower price?'), false);
  assert.equal(byLabel.has('csrfToken'), false);
});

test('runAmazonSmartExtractionInPage does NOT click collapsed headers when table rows already exist and never clicks decoy buttons', async () => {
  const dom = loadFixtureDom();
  const clickedIds: string[] = [];

  dom.window.document.querySelectorAll('.a-expander-header, button, a').forEach((el) => {
    el.addEventListener('click', () => {
      clickedIds.push(el.id || el.textContent?.trim() || el.tagName);
    });
  });

  const snapshot = await withDomGlobals(dom, () =>
    runAmazonSmartExtractionInPage({maxInteractions: 8, settleWaitMs: 30})
  );

  assert.deepEqual(clickedIds, []);
  assert.equal(snapshot.amazonDiagnostics?.amazonPageDetected, true);
  assert.equal(snapshot.amazonDiagnostics?.prodDetailsFound, true);
  assert.deepEqual(snapshot.amazonDiagnostics?.sectionsDiscovered, [
    'Additional details',
    'Display',
    'Connectivity',
    'Ports & Slots',
    'Audio',
    'Product Overview',
  ]);
  assert.equal(snapshot.amazonDiagnostics?.collapsedSectionsInspected, 4);
  assert.equal(snapshot.amazonDiagnostics?.dynamicallyExpandedSections, 0);
  assert.ok((snapshot.amazonDiagnostics?.duplicateAttributesRemoved ?? 0) >= 1);
  assert.ok((snapshot.amazonDiagnostics?.excludedFeedbackOrNoiseRows ?? 0) >= 2);
  assert.equal(snapshot.interactionSummary.skippedUnsafeControls, 0);

  // Build normalized product and verify originalLabel preservation + conflict detection
  const product = buildNormalizedProduct({
    tabId: 101,
    site: 'amazon_in',
    siteName: 'Amazon India',
    snapshot,
  });

  assert.equal(product.priceInr, 38990);
  assert.equal(product.mrpInr, 49990);
  assert.equal(product.rating, 4.2);
  assert.equal(product.reviewCount, 418);
  assert.equal(product.deliveryFeeStatus, 'free');
  assert.equal(product.warranty, '1 Year Onsite Warranty');

  const attrs = product.structuredAttributes ?? [];
  const storageCap = attrs.find((a) => a.name === 'Storage Capacity');
  assert.ok(storageCap, 'Expected Hard Drive Size to normalize to Storage Capacity');
  assert.equal(storageCap.originalLabel, 'Hard Drive Size');
  assert.equal(storageCap.normalizedValue, '512 GB');
  assert.equal(storageCap.sourceSection, 'Additional details');

  const btAttr = attrs.find((a) => a.name === 'Bluetooth Version');
  assert.ok(btAttr);
  assert.equal(btAttr.originalLabel, 'Bluetooth Version');
  assert.equal(btAttr.normalizedValue, '4.2');
  assert.equal(btAttr.sourceSection, 'Connectivity');

  const weightAttr = attrs.find((a) => a.name === 'Weight');
  assert.ok(weightAttr);
  assert.equal(weightAttr.originalLabel, 'Item Weight');
  assert.equal(weightAttr.normalizedValue, '1 kg 500 g');
  assert.equal(weightAttr.sourceSection, 'Additional details');

  // Conflicting Operating System (Windows 11 vs Windows 11 Home) must be preserved and flagged
  const osConflict = product.extractionReport?.conflicts.find(
    (c) => c.attributeName === 'Operating System'
  );
  assert.ok(osConflict, 'Expected Operating System conflict to be flagged');
  assert.ok(osConflict.values.length >= 2);
  assert.ok(product.extractionReport?.amazonDiagnostics);
  assert.ok((product.extractionReport?.amazonDiagnostics?.conflictingAttributesCount ?? 0) >= 1);
  assert.equal(
    product.extractionReport?.amazonDiagnostics?.rowsExtracted,
    snapshot.amazonDiagnostics?.rowsExtracted
  );
});

test('fallback accordion expansion clicks ONLY empty collapsed sections and extracts dynamically injected rows', async () => {
  const html = `
    <!doctype html>
    <html>
      <head><title>Dynamic Amazon Laptop</title></head>
      <body>
        <span id="productTitle">Dynamic Laptop</span>
        <div id="corePriceDisplay_desktop_feature_div">
          <span class="priceToPay"><span class="a-offscreen">₹42,000</span></span>
        </div>
        <div id="prodDetails">
          <div class="a-expander-container" id="populated">
            <div class="a-expander-header" id="hdr-populated" aria-expanded="false">
              <span class="a-expander-prompt">Display</span>
            </div>
            <div class="a-expander-content" style="display:none">
              <table class="prodDetTable">
                <tr><td class="prodDetSectionEntry">Screen Size</td><td class="prodDetAttrValue">15.6 Inches</td></tr>
              </table>
            </div>
          </div>
          <div class="a-expander-container" id="empty-dyn">
            <div class="a-expander-header" id="hdr-empty" aria-expanded="false">
              <span class="a-expander-prompt">Battery Details</span>
            </div>
            <div class="a-expander-content" style="display:none">
              <table class="prodDetTable"><tbody></tbody></table>
            </div>
          </div>
          <div class="a-expander-container" id="unsafe-hdr">
            <div class="a-expander-header" id="hdr-unsafe" aria-expanded="false">
              <span class="a-expander-prompt">Add to Cart</span>
            </div>
            <div class="a-expander-content" style="display:none"></div>
          </div>
        </div>
      </body>
    </html>
  `;
  const dom = loadFixtureDom(html);
  const clicked: string[] = [];

  dom.window.document.getElementById('hdr-populated')?.addEventListener('click', () => {
    clicked.push('hdr-populated');
  });
  dom.window.document.getElementById('hdr-unsafe')?.addEventListener('click', () => {
    clicked.push('hdr-unsafe');
  });
  const emptyHeader = dom.window.document.getElementById('hdr-empty');
  emptyHeader?.addEventListener('click', () => {
    clicked.push('hdr-empty');
    emptyHeader.setAttribute('aria-expanded', 'true');
    const content = dom.window.document.querySelector('#empty-dyn .a-expander-content') as HTMLElement;
    content.style.display = 'block';
    const tbody = content.querySelector('tbody');
    if (tbody) {
      tbody.innerHTML =
        '<tr><td class="prodDetSectionEntry">Battery Life</td><td class="prodDetAttrValue">9 Hours</td></tr>';
    }
  });

  // Direct helper test
  const helperOutcome = await withDomGlobals(dom, () =>
    expandAmazonCollapsedHeadersIfNeeded(dom.window.document, {
      maxInteractions: 4,
      settleWaitMs: 30,
      timeoutMs: 200,
    })
  );
  assert.deepEqual(clicked, ['hdr-empty']);
  assert.equal(helperOutcome.expandedCount, 1);

  // Full runner test on a fresh copy
  const dom2 = loadFixtureDom(html);
  const clicked2: string[] = [];
  dom2.window.document.getElementById('hdr-populated')?.addEventListener('click', () => clicked2.push('hdr-populated'));
  dom2.window.document.getElementById('hdr-unsafe')?.addEventListener('click', () => clicked2.push('hdr-unsafe'));
  const emptyHeader2 = dom2.window.document.getElementById('hdr-empty');
  emptyHeader2?.addEventListener('click', () => {
    clicked2.push('hdr-empty');
    emptyHeader2.setAttribute('aria-expanded', 'true');
    const content = dom2.window.document.querySelector('#empty-dyn .a-expander-content') as HTMLElement;
    content.style.display = 'block';
    const tbody = content.querySelector('tbody');
    if (tbody) {
      tbody.innerHTML =
        '<tr><td class="prodDetSectionEntry">Battery Life</td><td class="prodDetAttrValue">9 Hours</td></tr>';
    }
  });

  const snap2 = await withDomGlobals(dom2, () =>
    runAmazonSmartExtractionInPage({maxInteractions: 4, settleWaitMs: 30})
  );
  assert.deepEqual(clicked2, ['hdr-empty']);
  assert.equal(snap2.amazonDiagnostics?.dynamicallyExpandedSections, 1);
  assert.equal(snap2.interactionSummary.skippedUnsafeControls, 1);
  assert.equal(snap2.specifications['Battery Life'], '9 Hours');
  assert.equal(snap2.specifications['Screen Size'], '15.6 Inches');
});

test('independent fallback sources extract alternative tables, detail bullets, and JSON-LD', () => {
  const dom = loadFixtureDom();
  const alt = extractAmazonAlternativeTables(dom.window.document);
  assert.ok(alt.rowCount >= 2);
  assert.equal(alt.candidates.find((c) => c.rawName === 'Brand')?.rawValue, 'HP');

  const bullets = extractAmazonDetailBullets(dom.window.document);
  assert.equal(bullets.candidates.find((c) => c.rawName === 'Manufacturer')?.rawValue, 'HP India Pvt Ltd');
  assert.equal(bullets.candidates.find((c) => c.rawName === 'Customer Reviews'), undefined);

  const ld = extractAmazonJsonLd(dom.window.document);
  assert.ok(ld.product);
  assert.equal(ld.candidates.find((c) => c.rawName === 'Color')?.rawValue, 'Dark Ash Silver');
});

test('normalizeAndDeduplicateAttributes maps Hard Drive Size, Bluetooth Version, and Item Weight while preserving originalLabel', () => {
  const res = normalizeAndDeduplicateAttributes({
    sourceUrl: 'https://www.amazon.in/dp/B0HP255G10',
    category: 'electronics',
    candidates: [
      {
        rawName: 'Hard Drive Size',
        rawValue: '512GB',
        sourceSection: 'Additional details',
        method: 'dom_table',
        afterExpansion: false,
      },
      {
        rawName: 'Bluetooth Version',
        rawValue: '4.2',
        sourceSection: 'Connectivity',
        method: 'dom_table',
        afterExpansion: false,
      },
      {
        rawName: 'Item Weight',
        rawValue: '1 kg 500 g',
        sourceSection: 'Additional details',
        method: 'dom_table',
        afterExpansion: false,
      },
    ],
  });

  const storageCap = res.attributes.find((a) => a.name === 'Storage Capacity');
  assert.ok(storageCap);
  assert.equal(storageCap.originalLabel, 'Hard Drive Size');
  assert.equal(storageCap.normalizedValue, '512 GB');

  const bt = res.attributes.find((a) => a.name === 'Bluetooth Version');
  assert.ok(bt);
  assert.equal(bt.originalLabel, 'Bluetooth Version');
  assert.equal(bt.normalizedValue, '4.2');

  const weight = res.attributes.find((a) => a.name === 'Weight');
  assert.ok(weight);
  assert.equal(weight.originalLabel, 'Item Weight');
  assert.equal(weight.normalizedValue, '1 kg 500 g');
});

test('deep_extract_product_details delivers amazonDiagnostics into Gemini agent loop history', async () => {
  const dom = loadFixtureDom();
  const snapshot = await withDomGlobals(dom, () =>
    runAmazonSmartExtractionInPage({maxInteractions: 4, settleWaitMs: 20})
  );
  const product = buildNormalizedProduct({
    tabId: 77,
    site: 'amazon_in',
    siteName: 'Amazon India',
    snapshot,
  });

  const tabs: ProductTab[] = [
    {
      tabId: 77,
      windowId: 1,
      title: 'HP 255 G10 Laptop',
      url: 'https://www.amazon.in/dp/B0HP255G10',
      siteId: 'amazon_in',
      siteName: 'Amazon India',
      active: true,
      productIdentifier: 'B0HP255G10',
    },
  ];

  let turn = 0;
  let capturedFunctionResultText = '';
  const mockModel: AgentModelClient = {
    async createTurn(req) {
      turn += 1;
      if (turn === 1) {
        return {
          id: 'amz-t1',
          model: 'mock-flash',
          status: 'completed',
          outputText: null,
          steps: [
            {
              type: 'function_call',
              id: 'amz-call-1',
              name: 'deep_extract_product_details',
              arguments: {tabId: 77, requiredAttributes: ['Storage Capacity', 'Bluetooth Version']},
            },
          ],
        };
      }
      const fnStep = req.input.find(
        (step) =>
          step.type === 'function_result' &&
          (step as {name?: string}).name === 'deep_extract_product_details'
      ) as {result?: string} | undefined;
      capturedFunctionResultText = fnStep?.result ?? '';

      const json = JSON.stringify({
        recommendedTabId: 77,
        recommendedTitle: product.title,
        siteName: 'Amazon India',
        headline: 'HP 255 G10 Laptop extracted with Amazon diagnostics.',
        summary: 'Extracted from #prodDetails collapsed prodDetTable rows under budget.',
        budgetStatus: 'within_budget',
        costConfidence: 'complete',
        keyReasons: ['Storage Capacity: 512 GB verified from Additional details.'],
        tradeOffs: ['Operating System values conflict between Overview and #prodDetails.'],
        missingDataCaveats: ['RAM is not listed in this fixture.'],
        confidenceNote: 'Medium confidence due to conflicting OS value.',
      });
      return {
        id: 'amz-t2',
        model: 'mock-flash',
        status: 'completed',
        outputText: json,
        steps: [{type: 'model_output', text: json}],
      };
    },
  };

  const result = await runBuyWiseAgentLoop({
    selectedTabs: tabs,
    budgetInr: 45000,
    preferencesText: 'office laptop',
    modelClient: mockModel,
    deepExtractProductDetailsOverride: async () => {
      const report = product.extractionReport!;
      return ok({
        product,
        report,
        attributes: report.attributes,
        discoveredSections: report.discoveredSections,
        interactionSummary: report.interactionSummary,
        stageLog: report.stageLog,
        missingFields: report.missingFields,
        conflicts: report.conflicts,
        confidence: report.confidence,
        genericFallbackUsed: report.genericFallbackUsed,
        errors: report.errors,
        ...(report.amazonDiagnostics ? {amazonDiagnostics: report.amazonDiagnostics} : {}),
      });
    },
  });

  assert.equal(result.status, 'completed', result.errorMessage ?? '');
  const parsedPayload = JSON.parse(capturedFunctionResultText) as {
    attributes: Array<{name: string; originalLabel?: string; normalizedValue: string | null; sourceSection: string}>;
    amazonDiagnostics?: {
      amazonPageDetected: boolean;
      prodDetailsFound: boolean;
      sectionsDiscovered: string[];
      collapsedSectionsInspected: number;
      conflictingAttributesCount: number;
    };
  };
  assert.equal(parsedPayload.amazonDiagnostics?.amazonPageDetected, true);
  assert.equal(parsedPayload.amazonDiagnostics?.prodDetailsFound, true);
  assert.ok(parsedPayload.amazonDiagnostics?.sectionsDiscovered.includes('Ports & Slots'));
  assert.ok((parsedPayload.amazonDiagnostics?.collapsedSectionsInspected ?? 0) >= 4);
  assert.ok((parsedPayload.amazonDiagnostics?.conflictingAttributesCount ?? 0) >= 1);
  const storageCap = parsedPayload.attributes.find((a) => a.name === 'Storage Capacity');
  assert.equal(storageCap?.originalLabel, 'Hard Drive Size');
  assert.equal(storageCap?.normalizedValue, '512 GB');
});
