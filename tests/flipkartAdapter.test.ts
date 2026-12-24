import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';
import {JSDOM} from 'jsdom';
import {runBuyWiseAgentLoop} from '../src/services/agent/agentLoop.ts';
import {
  activateSpecificationTab,
  discoverSpecificationTabs,
  expandAllDetailsSection,
  expandShowMoreSections,
  extractDescription,
  extractInitialProductData,
  extractManufacturerDetails,
  extractSpecificationPairs,
  extractWarrantyDetails,
  findProductDetailSections,
  normalizeExtractedAttributes,
  runFlipkartSmartExtractionInPage,
} from '../src/services/extractors/flipkartAdapter.ts';
import {buildNormalizedProduct} from '../src/services/extractors/shared.ts';
import {ok} from '../src/services/tools/types.ts';
import type {AgentModelClient} from '../src/types/agent.ts';
import type {ProductTab} from '../src/types/product.ts';

const REFERENCE_HTML = fs.readFileSync(
  path.resolve('tests/fixtures/flipkart_reference_product.html'),
  'utf8'
);
const DYNAMIC_TABS_HTML = fs.readFileSync(
  path.resolve('tests/fixtures/flipkart_dynamic_tabs.html'),
  'utf8'
);

async function withFlipkartDom<T>(
  html: string,
  url: string,
  setup: (dom: JSDOM) => void | Promise<void>,
  fn: (dom: JSDOM) => Promise<T>
): Promise<T> {
  const dom = new JSDOM(html, {url, runScripts: 'dangerously', pretendToBeVisual: true});
  const win = dom.window;
  win.scrollTo = () => {};

  const saved = {
    window: (globalThis as Record<string, unknown>).window,
    document: (globalThis as Record<string, unknown>).document,
    location: (globalThis as Record<string, unknown>).location,
    Element: (globalThis as Record<string, unknown>).Element,
    HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
    HTMLButtonElement: (globalThis as Record<string, unknown>).HTMLButtonElement,
    HTMLAnchorElement: (globalThis as Record<string, unknown>).HTMLAnchorElement,
    HTMLInputElement: (globalThis as Record<string, unknown>).HTMLInputElement,
    Node: (globalThis as Record<string, unknown>).Node,
    MutationObserver: (globalThis as Record<string, unknown>).MutationObserver,
    Event: (globalThis as Record<string, unknown>).Event,
    getComputedStyle: (globalThis as Record<string, unknown>).getComputedStyle,
  };

  Object.assign(globalThis, {
    window: win,
    document: win.document,
    location: win.location,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    HTMLButtonElement: win.HTMLButtonElement,
    HTMLAnchorElement: win.HTMLAnchorElement,
    HTMLInputElement: win.HTMLInputElement,
    Node: win.Node,
    MutationObserver: win.MutationObserver,
    Event: win.Event,
    getComputedStyle: win.getComputedStyle.bind(win),
  });

  try {
    await setup(dom);
    return await fn(dom);
  } finally {
    Object.assign(globalThis, saved);
    win.close();
  }
}

describe('Dedicated Flipkart extraction adapter (reference HTML fixture)', () => {
  it('discovers All details accordion, nested div tabs, Show More/See more, and extracts specs, warranty, manufacturer, hidden content, duplicates & conflicts', async () => {
    const clicked: string[] = [];

    const result = await withFlipkartDom(
      REFERENCE_HTML,
      'https://www.flipkart.com/techbook-pro-15/p/itmref001',
      (dom) => {
        const doc = dom.window.document;
        // Record clicks on unsafe decoys to prove they are NEVER clicked
        for (const id of ['fk-add-to-cart', 'fk-buy-now', 'fk-login-trigger', 'fk-checkout']) {
          doc.getElementById(id)!.addEventListener('click', () => clicked.push(id));
        }
        // Wire realistic UI state changes on safe controls
        const allDetails = doc.getElementById('all-details-header')!;
        const body = doc.getElementById('all-details-body')!;
        allDetails.addEventListener('click', () => {
          clicked.push('all-details-header');
          body.style.overflow = 'visible';
          body.style.height = 'auto';
        });
        doc.getElementById('fk-show-more')!.addEventListener('click', () => {
          clicked.push('fk-show-more');
        });
        doc.getElementById('fk-see-more')!.addEventListener('click', () => {
          clicked.push('fk-see-more');
        });
      },
      async (dom) => {
        const doc = dom.window.document;
        const initial = extractInitialProductData(doc, 'https://www.flipkart.com/techbook-pro-15/p/itmref001');
        const sections = findProductDetailSections(doc);
        const tabs = discoverSpecificationTabs(doc);
        const passivePairs = extractSpecificationPairs(doc, {afterExpansion: false});
        const warranty = extractWarrantyDetails(doc);
        const manufacturer = extractManufacturerDetails(doc);
        const desc = extractDescription(doc);

        // Also run the full MV3-injectable runner (passive + active paths + diagnostics)
        const snapshot = await runFlipkartSmartExtractionInPage({
          maxInteractions: 10,
          maxScrollSteps: 0,
          settleWaitMs: 25,
        });
        const product = buildNormalizedProduct({
          tabId: 501,
          site: 'flipkart',
          siteName: 'Flipkart',
          snapshot,
        });
        const normalized = normalizeExtractedAttributes({
          candidates: passivePairs.candidates,
          sourceUrl: 'https://www.flipkart.com/techbook-pro-15/p/itmref001',
          category: 'electronics',
        });

        return {initial, sections, tabs, passivePairs, warranty, manufacturer, desc, snapshot, product, normalized};
      }
    );

    // Core initial extraction
    assert.equal(result.initial.brandText, 'TechBook');
    assert.equal(result.initial.priceText, '₹52,990');
    assert.equal(result.product.priceInr, 52990);
    assert.equal(result.product.reviewCount, 418);

    // All details & clipping detection
    assert.ok(result.sections.allDetailsElement);
    assert.equal(result.sections.allDetailsClipped, true);
    assert.equal(result.sections.showMoreControls.length, 1);
    assert.equal(result.sections.seeMoreControls.length, 1);

    // All 4 non-standard nested div tabs discovered
    const tabKinds = new Set(result.tabs.map((t) => t.kind));
    assert.equal(tabKinds.has('specifications'), true);
    assert.equal(tabKinds.has('description'), true);
    assert.equal(tabKinds.has('warranty'), true);
    assert.equal(tabKinds.has('manufacturer_info'), true);

    // Key-value extraction using structural grid-formation-dynamic traversal
    assert.equal(result.passivePairs.specifications['Expandable SSD Capacity'], '2 TB');
    assert.equal(result.passivePairs.specifications['Storage Type'], 'SSD');
    assert.equal(result.passivePairs.specifications['Bluetooth'], 'NO');

    // Hidden content NOT silently discarded and honestly flagged as hidden/clipped
    assert.ok(result.passivePairs.hiddenPairsDiscovered >= 1);
    const hiddenKeyboard = result.passivePairs.candidates.find((c) => c.rawName === 'Keyboard Type');
    assert.ok(hiddenKeyboard, 'Hidden attribute Keyboard Type must be preserved');
    assert.equal(hiddenKeyboard.hiddenContent, true);
    assert.equal(hiddenKeyboard.visibilityState, 'hidden_or_clipped');

    // Deduplication & conflict detection
    assert.ok(result.passivePairs.duplicatesRemoved >= 1);
    assert.ok(result.passivePairs.conflictsDetected >= 1);
    const ramConflict = result.normalized.conflicts.find((c) => /ram type/i.test(c.attributeName));
    assert.ok(ramConflict, 'Conflicting RAM Type values (DDR4 vs DDR5) must be preserved');
    assert.equal(ramConflict.values.length, 2);

    // Warranty, description, and manufacturer info
    assert.equal(result.warranty.found, true);
    assert.match(result.warranty.text ?? '', /1 Year Onsite Warranty/i);
    assert.equal(result.manufacturer.found, true);
    assert.match(result.manufacturer.text ?? '', /TechBook Electronics/i);
    assert.equal(result.desc.found, true);

    // Diagnostics populated on ProductExtractionReport
    const diag = result.product.extractionReport?.flipkartDiagnostics;
    assert.ok(diag);
    assert.equal(diag.allDetailsFound, true);
    assert.equal(diag.allDetailsExpanded, true);
    assert.equal(diag.specificationsTabFound, true);
    assert.equal(diag.descriptionTabFound, true);
    assert.equal(diag.warrantyTabFound, true);
    assert.equal(diag.manufacturerInfoTabFound, true);
    assert.equal(diag.showMoreFound, 1);
    assert.equal(diag.showMoreProcessed, 1);
    assert.equal(diag.seeMoreFound, 1);
    assert.equal(diag.seeMoreProcessed, 1);
    assert.ok(diag.specificationGroupsDiscovered >= 3);
    assert.ok(diag.keyValuePairsExtracted >= 6);
    assert.ok(diag.hiddenAttributesDiscovered >= 1);
    assert.ok(diag.duplicateAttributesRemoved >= 1);
    assert.ok(diag.conflictingAttributesDetected >= 1);

    // Safety check: NEVER clicked Add to Cart, Buy Now, Login, or Checkout
    for (const unsafeId of ['fk-add-to-cart', 'fk-buy-now', 'fk-login-trigger', 'fk-checkout']) {
      assert.equal(clicked.includes(unsafeId), false, `Unsafe control ${unsafeId} must not be clicked`);
    }
    assert.equal(clicked.includes('all-details-header'), true);
    assert.equal(clicked.includes('fk-show-more'), true);
    assert.equal(clicked.includes('fk-see-more'), true);
  });

  it('extracts helper-by-helper expandAllDetailsSection, activateSpecificationTab, and expandShowMoreSections on dynamic tabs fixture', async () => {
    const result = await withFlipkartDom(
      DYNAMIC_TABS_HTML,
      'https://www.flipkart.com/aeronote-14/p/itmdyn002',
      (dom) => {
        const doc = dom.window.document;
        const body = doc.getElementById('dyn-all-details-body')!;
        const mount = doc.getElementById('dyn-mount-area')!;

        doc.getElementById('dyn-all-details')!.addEventListener('click', () => {
          body.style.overflow = 'visible';
          body.style.height = 'auto';
        });

        doc.getElementById('dyn-tab-specs')!.addEventListener('click', () => {
          setTimeout(() => {
            mount.innerHTML = `
              <div class="grp-title">Storage Features</div>
              <div class="grid-formation">
                <div class="grid-formation-dynamic">
                  <div class="gen-a">Expandable SSD Capacity</div>
                  <div class="gen-b">2 TB</div>
                </div>
                <div class="grid-formation-dynamic">
                  <div class="gen-a">Storage Type</div>
                  <div class="gen-b">SSD</div>
                </div>
                <div class="grid-formation-dynamic">
                  <div class="gen-a">Bluetooth</div>
                  <div class="gen-b">NO</div>
                </div>
              </div>
            `;
          }, 15);
        });

        doc.getElementById('dyn-tab-warranty')!.addEventListener('click', () => {
          setTimeout(() => {
            const wDiv = doc.createElement('div');
            wDiv.setAttribute('data-tab-panel', 'warranty');
            wDiv.textContent = 'Warranty Summary: 2 Year Carry-In Warranty';
            mount.appendChild(wDiv);
          }, 15);
        });

        doc.getElementById('dyn-tab-mfg')!.addEventListener('click', () => {
          setTimeout(() => {
            const mDiv = doc.createElement('div');
            mDiv.setAttribute('data-tab-panel', 'manufacturer-info');
            mDiv.textContent = 'Manufacturer: AeroNote Labs India Pvt Ltd';
            mount.appendChild(mDiv);
          }, 15);
        });

        doc.getElementById('dyn-tab-desc')!.addEventListener('click', () => {
          setTimeout(() => {
            const dDiv = doc.createElement('div');
            dDiv.setAttribute('data-tab-panel', 'description');
            dDiv.textContent = 'Ultra-portable aluminum laptop built for travel.';
            mount.appendChild(dDiv);
          }, 15);
        });
      },
      async (dom) => {
        const doc = dom.window.document;
        const expandedAll = await expandAllDetailsSection(doc, {settleWaitMs: 30, timeoutMs: 300});
        const tabs = discoverSpecificationTabs(doc);
        const specsTab = tabs.find((t) => t.kind === 'specifications')!;
        const activatedSpecs = await activateSpecificationTab(specsTab, doc.getElementById('dyn-mount-area'), {
          settleWaitMs: 40,
          timeoutMs: 400,
        });
        const expandedShowMore = await expandShowMoreSections(doc, {settleWaitMs: 20, timeoutMs: 200});
        const specsAfterTab = extractSpecificationPairs(doc, {afterExpansion: true});

        // Also run full MV3 runner from fresh dynamic DOM behavior via tab clicks
        const snapshot = await runFlipkartSmartExtractionInPage({
          maxInteractions: 10,
          maxScrollSteps: 0,
          settleWaitMs: 45,
        });
        const product = buildNormalizedProduct({
          tabId: 502,
          site: 'flipkart',
          siteName: 'Flipkart',
          snapshot,
        });

        return {expandedAll, activatedSpecs, expandedShowMore, specsAfterTab, product};
      }
    );

    assert.equal(result.expandedAll.found, true);
    assert.equal(result.expandedAll.expanded, true);
    assert.equal(result.activatedSpecs.activated, true);
    assert.ok(result.activatedSpecs.dynamicNodesObserved > 0);
    assert.equal(result.expandedShowMore.showMoreFound, 0);
    assert.equal(result.specsAfterTab.specifications['Expandable SSD Capacity'], '2 TB');
    assert.equal(result.specsAfterTab.specifications['Storage Type'], 'SSD');
    assert.equal(result.specsAfterTab.specifications['Bluetooth'], 'NO');

    const diag = result.product.extractionReport?.flipkartDiagnostics;
    assert.ok(diag);
    assert.equal(diag.warrantyExtracted, true);
    assert.equal(diag.manufacturerInfoExtracted, true);
    assert.equal(diag.descriptionExtracted, true);
    assert.ok(diag.activePathPairs >= 3);
  });

  it('passes Flipkart structured attributes, source sections, and diagnostics to Gemini via deep_extract_product_details', async () => {
    const tabs: ProductTab[] = [
      {
        tabId: 701,
        windowId: 1,
        active: true,
        title: 'TechBook Pro 15',
        url: 'https://www.flipkart.com/techbook-pro-15/p/itmref001',
        siteId: 'flipkart',
        siteName: 'Flipkart',
        productIdentifier: 'itmref001',
      },
      {
        tabId: 702,
        windowId: 1,
        active: false,
        title: 'AeroNote 14',
        url: 'https://www.flipkart.com/aeronote-14/p/itmdyn002',
        siteId: 'flipkart',
        siteName: 'Flipkart',
        productIdentifier: 'itmdyn002',
      },
    ];

    let capturedFunctionResultText = '';
    let turn = 0;
    const mockModel: AgentModelClient = {
      async createTurn(req) {
        turn += 1;
        if (turn === 1) {
          return {
            id: 'fk-t1',
            model: 'mock-flash',
            status: 'completed',
            outputText: null,
            steps: [
              {
                type: 'function_call',
                id: 'fk-call-1',
                name: 'deep_extract_product_details',
                arguments: {tabId: 701, requiredAttributes: ['Expandable SSD Capacity', 'Bluetooth']},
              },
            ],
          };
        }
        const fnStep = req.input.find(
          (step) => step.type === 'function_result' && (step as {name?: string}).name === 'deep_extract_product_details'
        ) as {result?: string} | undefined;
        capturedFunctionResultText = fnStep?.result ?? '';

        const json = JSON.stringify({
          recommendedTabId: 701,
          recommendedTitle: 'TechBook Pro 15',
          siteName: 'Flipkart',
          headline: 'TechBook Pro 15 provides verified 2 TB expandable SSD support.',
          summary: 'Extracted from Flipkart grid-formation specs under budget with no Bluetooth.',
          budgetStatus: 'within_budget',
          costConfidence: 'complete',
          keyReasons: ['Expandable SSD Capacity: 2 TB verified from Memory And Storage Features.'],
          tradeOffs: ['Bluetooth is reported as NO.'],
          missingDataCaveats: ['RAM Type has conflicting values on the page.'],
          confidenceNote: 'Medium confidence due to partial conflicting spec.',
        });
        return {
          id: 'fk-t2',
          model: 'mock-flash',
          status: 'completed',
          outputText: json,
          steps: [{type: 'model_output', text: json}],
        };
      },
    };

    const runResult = await runBuyWiseAgentLoop({
      selectedTabs: tabs,
      budgetInr: 60000,
      preferencesText: 'Expandable storage',
      modelClient: mockModel,
      deepExtractProductDetailsOverride: async (input) => {
        const snapshot = await withFlipkartDom(
          REFERENCE_HTML,
          'https://www.flipkart.com/techbook-pro-15/p/itmref001',
          () => {},
          async () =>
            runFlipkartSmartExtractionInPage({maxInteractions: 10, maxScrollSteps: 0, settleWaitMs: 15})
        );
        const product = buildNormalizedProduct({
          tabId: input.tabId,
          site: 'flipkart',
          siteName: 'Flipkart',
          snapshot,
          requiredAttributes: input.requiredAttributes,
        });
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
          ...(report.flipkartDiagnostics ? {flipkartDiagnostics: report.flipkartDiagnostics} : {}),
        });
      },
    });

    assert.equal(runResult.status, 'completed', runResult.errorMessage ?? '');
    const parsedToolPayload = JSON.parse(capturedFunctionResultText) as {
      attributes: Array<{name: string; normalizedValue: string | null; sourceSection: string}>;
      flipkartDiagnostics?: {allDetailsFound: boolean; specificationGroupsDiscovered: number};
    };
    assert.ok(parsedToolPayload.flipkartDiagnostics?.allDetailsFound);
    assert.ok((parsedToolPayload.flipkartDiagnostics?.specificationGroupsDiscovered ?? 0) >= 3);
    const ssdAttr = parsedToolPayload.attributes.find((a) => a.name === 'Expandable SSD Capacity');
    assert.equal(ssdAttr?.normalizedValue, '2 TB');
    assert.match(ssdAttr?.sourceSection ?? '', /Memory And Storage Features/i);
    const btAttr = parsedToolPayload.attributes.find((a) => a.name === 'Bluetooth');
    assert.equal(btAttr?.normalizedValue, 'NO');
  });
});
