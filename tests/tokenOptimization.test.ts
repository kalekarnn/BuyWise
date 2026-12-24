import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';
import {JSDOM} from 'jsdom';
import {
  buildInteractionsRequestBody,
  computeBackoffDelayMs,
  extractGeminiUsageMetadata,
  runGeminiRestTurn,
} from '../src/background/geminiRest';
import {DEFAULT_SCORING_WEIGHTS} from '../src/config/preferencePresets';
import {extractDemoProductFixture, getDemoScenario} from '../src/demo/demoFixtures';
import {createDemoModelClient} from '../src/demo/demoModelClient';
import {runBuyWiseAgentLoop} from '../src/services/agent/agentLoop';
import {
  buildTokenUsageRecord,
  compactProductForModel,
  compactToolPayloadForModel,
  estimateRequestInputTokens,
  summarizeTokenUsage,
} from '../src/services/agent/contextOptimizer';
import {runAmazonSmartExtractionInPage} from '../src/services/extractors/amazonAdapter';
import {runFlipkartSmartExtractionInPage} from '../src/services/extractors/flipkartAdapter';
import {buildNormalizedProduct} from '../src/services/extractors/shared';
import {ok} from '../src/services/tools/types';
import type {
  AgentActivityEvent,
  AgentModelClient,
  AgentModelTurnRequest,
  InteractionFunctionCallStep,
  InteractionFunctionResultStep,
} from '../src/types/agent';
import type {Product, ProductTab} from '../src/types/product';

async function withDomGlobals<T>(dom: JSDOM, fn: () => Promise<T> | T): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    location: g.location,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    HTMLButtonElement: g.HTMLButtonElement,
    HTMLAnchorElement: g.HTMLAnchorElement,
    HTMLInputElement: g.HTMLInputElement,
    Node: g.Node,
    MutationObserver: g.MutationObserver,
    Event: g.Event,
    getComputedStyle: g.getComputedStyle,
  };
  dom.window.scrollTo = () => {};
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    location: dom.window.location,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    HTMLAnchorElement: dom.window.HTMLAnchorElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    Event: dom.window.Event,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  });
  try {
    return await fn();
  } finally {
    Object.assign(globalThis, saved);
    dom.window.close();
  }
}

function makeSampleProduct(overrides: Partial<Product> = {}): Product {
  return {
    tabId: 11,
    site: 'amazon_in',
    siteName: 'Amazon India',
    url: 'https://www.amazon.in/dp/B0SAMPLE001',
    title: 'Sample Ultrabook 14',
    brand: 'SampleBrand',
    modelNumber: 'SB-14',
    detectedCategory: 'electronics',
    priceInr: 40000,
    mrpInr: 50000,
    deliveryFeeInr: 0,
    deliveryFeeStatus: 'free',
    rawDeliveryText: 'Free delivery',
    rating: 4.3,
    reviewCount: 250,
    availability: 'In stock',
    seller: 'RetailNet',
    returnPolicy: '7 days replacement',
    warranty: '1 Year Onsite',
    imageUrl: 'https://example.com/very/long/image/path.jpg',
    specifications: {
      Processor: 'Intel Core i5',
      RAM: '16 GB',
      Storage: '512 GB SSD',
      EmptyField: '   ',
    },
    categoryAttributes: {
      Processor: 'Intel Core i5',
      RAM: '16 GB',
    },
    selectedVariant: null,
    missingFields: ['Battery'],
    warnings: ['Battery capacity not listed'],
    extractedAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

describe('Context compaction across all 8 tools', () => {
  it('computes deterministic discountPct and strips duplicate/UI-only product fields', () => {
    const compacted = compactProductForModel(makeSampleProduct());
    assert.equal(compacted.discountPct, 20);
    assert.equal('imageUrl' in compacted, false);
    assert.equal('categoryAttributes' in compacted, false);
    assert.equal('extractionReport' in compacted, false);
    const specs = compacted.specifications as Record<string, string>;
    assert.equal(specs.Processor, 'Intel Core i5');
    assert.equal(specs.RAM, '16 GB');
    assert.equal('EmptyField' in specs, false);
    assert.deepEqual(compacted.missingFields, ['Battery']);
    assert.deepEqual(compacted.warnings, ['Battery capacity not listed']);
  });

  it('compacts all 8 tool payloads without losing important facts, labels, or conflicts', () => {
    const listOut = compactToolPayloadForModel('list_shopping_tabs', {
      tabs: [{tabId: 1, title: 'Phone', siteName: 'Amazon India', url: 'https://amazon.in/p/1', windowId: 9, active: true}],
    });
    assert.equal((listOut.tabs as Array<{tabId: number}>)[0].tabId, 1);

    const extOut = compactToolPayloadForModel('extract_product_details', {
      product: makeSampleProduct(),
    });
    assert.equal((extOut.product as {discountPct?: number}).discountPct, 20);

    const deepOut = compactToolPayloadForModel('deep_extract_product_details', {
      product: makeSampleProduct(),
      attributes: [
        {
          name: 'Storage Capacity',
          originalLabel: 'Hard Drive Size',
          normalizedValue: '512 GB',
          sourceSection: 'Additional details',
          sourceUrl: 'https://amazon.in/dp/1',
          extractionMethod: 'dom_table',
          confidence: 'high',
          verificationStatus: 'verified_visible',
          extractedAt: '2026-12-24T00:00:00.000Z',
        },
        {
          name: 'Battery',
          normalizedValue: null,
          sourceSection: 'Unknown',
          sourceUrl: 'https://amazon.in/dp/1',
          extractionMethod: 'dom_table',
          confidence: 'low',
          verificationStatus: 'not_found',
          extractedAt: '2026-12-24T00:00:00.000Z',
        },
      ],
      stageLog: [{stage: 'initial_extraction', label: 'Init', status: 'completed', timestamp: 'now'}],
      discoveredSections: [{id: 's1', label: 'Display'}],
      interactionSummary: {interactionsPerformed: 3},
      missingFields: ['Battery'],
      conflicts: [
        {
          attributeName: 'Operating System',
          values: [
            {value: 'Windows 11', sourceSection: 'Overview'},
            {value: 'Windows 11 Home', sourceSection: 'Additional details'},
          ],
        },
      ],
      confidence: 'medium',
      errors: [],
    });
    assert.equal('stageLog' in deepOut, false);
    assert.equal('discoveredSections' in deepOut, false);
    assert.equal('interactionSummary' in deepOut, false);
    assert.equal('specifications' in (deepOut.product as Record<string, unknown>), false);
    const attrs = deepOut.attributes as Array<Record<string, unknown>>;
    assert.equal(attrs.length, 1);
    assert.equal(attrs[0].originalLabel, 'Hard Drive Size');
    assert.equal(attrs[0].sourceSection, 'Additional details');
    assert.equal((deepOut.conflicts as Array<{attributeName: string}>)[0].attributeName, 'Operating System');

    const inspOut = compactToolPayloadForModel('inspect_product_specs', {
      tabId: 11,
      found: {RAM: '16 GB'},
      missing: ['Battery'],
      alreadyChecked: true,
    });
    assert.equal(inspOut.alreadyChecked, true);
    assert.ok(typeof inspOut.note === 'string');

    const costOut = compactToolPayloadForModel('calculate_total_cost', {
      basePriceInr: 40000,
      deliveryFeeInr: 0,
      deliveryFeeStatus: 'free',
      knownTotalInr: 40000,
      totalInr: 40000,
      isComplete: true,
      additionalCostsInr: [],
      incompleteReasons: [],
    });
    assert.equal(costOut.totalInr, 40000);
    assert.equal('additionalCostsInr' in costOut, false);

    const compOut = compactToolPayloadForModel('compare_products', {
      activeCategory: 'electronics',
      areCategoriesComparable: true,
      budgetInr: 50000,
      budgetFitByTabId: {11: 'within_budget', 12: 'over_budget'},
      lowestKnownPriceTabId: 11,
      lowestKnownTotalTabId: 11,
      highestRatingTabId: 11,
      costBreakdownsByTabId: {
        11: {knownTotalInr: 40000, isComplete: true, deliveryFeeStatus: 'free'},
      },
      comparedRows: [
        {label: 'Brand', differs: false, valuesByTabId: {11: 'X', 12: 'X'}},
        {label: 'RAM', differs: true, valuesByTabId: {11: '16 GB', 12: '8 GB'}},
      ],
    });
    assert.equal((compOut.diffs as Array<{label: string}>).length, 1);
    assert.equal((compOut.diffs as Array<{label: string}>)[0].label, 'RAM');

    const scoreOut = compactToolPayloadForModel('score_product_fit', {
      tabId: 11,
      scoreOutOf100: 84,
      coveragePercent: 90,
      isComplete: false,
      budgetStatus: 'within_budget',
      effectiveCostInr: 40000,
      isTotalCostComplete: true,
      components: [
        {label: 'RAM', status: 'verified', normalizedScore: 95, normalizedWeight: 0.3, rawValue: '16 GB'},
      ],
      missingData: ['Battery'],
      tradeOffs: ['Higher price'],
    });
    assert.equal(scoreOut.scoreOutOf100, 84);
    assert.equal((scoreOut.components as Array<{score: number}>)[0].score, 95);

    const valOut = compactToolPayloadForModel('validate_recommendation', {
      tabId: 11,
      isValid: true,
      expectedBudgetStatus: 'within_budget',
      issues: [],
      warnings: ['Battery unverified'],
      unsupportedClaims: [],
      authoritativeFacts: {
        priceInr: 40000,
        deliveryFeeInr: 0,
        deliveryFeeStatus: 'free',
        knownTotalCostInr: 40000,
        isTotalCostComplete: true,
      },
    });
    assert.equal(valOut.isValid, true);
    assert.equal((valOut.facts as {price: number}).price, 40000);

    const errOut = compactToolPayloadForModel('extract_product_details', {
      error: 'Tab unavailable',
      code: 'TAB_NOT_FOUND',
      tabId: 99,
      extraVerboseDebugStuff: 'should be stripped',
    });
    assert.equal(errOut.error, 'Tab unavailable');
    assert.equal('extraVerboseDebugStuff' in errOut, false);
  });

  it('preserves footwear category-specific attributes through compaction', () => {
    const shoe = makeSampleProduct({
      detectedCategory: 'footwear',
      title: 'StrideRun Mesh Shoes',
      specifications: {
        Size: 'UK 9',
        Material: 'Breathable Mesh',
        Closure: 'Lace-Up',
        Sole: 'EVA Rubber',
        'Intended Use': 'Road Running',
      },
    });
    const out = compactProductForModel(shoe);
    const specs = out.specifications as Record<string, string>;
    assert.equal(specs.Size, 'UK 9');
    assert.equal(specs.Material, 'Breathable Mesh');
    assert.equal(specs.Closure, 'Lace-Up');
    assert.equal(specs.Sole, 'EVA Rubber');
    assert.equal(specs['Intended Use'], 'Road Running');
  });
});

describe('Agent loop history integrity, deduplication, and token usage tracking', () => {
  it('keeps full chronological history, pairs call_id/name, keeps uncompacted UI toolResult, and deduplicates repeated extraction', async () => {
    const scenario = getDemoScenario('laptops');
    const tabs = scenario.tabs.slice(0, 2);
    const seenInputs: AgentModelTurnRequest['input'][] = [];
    const events: AgentActivityEvent[] = [];

    let turn = 0;
    const mockModel: AgentModelClient = {
      async createTurn(req) {
        turn += 1;
        seenInputs.push([...req.input]);
        if (turn === 1) {
          return {
            id: 't1',
            model: 'mock-flash',
            status: 'requires_action',
            outputText: null,
            usage: {inputTokens: 1500, outputTokens: 80, totalTokens: 1580},
            retries: 0,
            steps: tabs.map((t) => ({
              type: 'function_call',
              id: `c1-${t.tabId}`,
              name: 'extract_product_details',
              arguments: {tabId: t.tabId},
            })),
          };
        }
        if (turn === 2) {
          // Deliberately repeat extract_product_details on tabs[0] to test deduplication
          return {
            id: 't2',
            model: 'mock-flash',
            status: 'requires_action',
            outputText: null,
            usage: {inputTokens: 2100, outputTokens: 60, totalTokens: 2160},
            retries: 1,
            steps: [
              {
                type: 'function_call',
                id: 'c2-dup',
                name: 'extract_product_details',
                arguments: {tabId: tabs[0].tabId},
              },
            ],
          };
        }
        const firstFixture = extractDemoProductFixture(tabs[0].tabId)!;
        const json = JSON.stringify({
          recommendedTabId: tabs[0].tabId,
          recommendedTitle: firstFixture.title,
          siteName: firstFixture.siteName,
          headline: `${firstFixture.title} is verified.`,
          summary: 'Checked both products.',
          budgetStatus: 'within_budget',
          costConfidence: 'complete',
          keyReasons: ['Verified specifications.'],
          tradeOffs: ['Demo fixture data.'],
          missingDataCaveats: [],
          confidenceNote: 'High confidence.',
        });
        return {
          id: 't3',
          model: 'mock-flash',
          status: 'completed',
          outputText: json,
          steps: [{type: 'model_output', content: [{type: 'text', text: json}]}],
        };
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: tabs,
      budgetInr: 70000,
      preferencesText: 'best value laptop',
      modelClient: mockModel,
      onActivity: (ev) => events.push(ev),
      extractProductDetailsOverride: async (tabId) => {
        const fixture = extractDemoProductFixture(tabId)!;
        return ok({product: fixture});
      },
    });

    assert.equal(result.status, 'completed', result.errorMessage ?? '');
    assert.equal(seenInputs.length, 3);
    // Chronological growth: no earlier steps are ever truncated or dropped
    assert.ok(seenInputs[1].length > seenInputs[0].length);
    assert.ok(seenInputs[2].length > seenInputs[1].length);

    // Every function_result matches an earlier function_call by call_id and name
    const calls = result.history.filter(
      (s): s is InteractionFunctionCallStep => s.type === 'function_call'
    );
    const results = result.history.filter(
      (s): s is InteractionFunctionResultStep => s.type === 'function_result'
    );
    assert.equal(calls.length, results.length);
    for (const r of results) {
      const matchingCall = calls.find((c) => c.id === r.call_id && c.name === r.name);
      assert.ok(matchingCall, `Missing matching function_call for ${r.call_id}`);
    }

    // Duplicate extract_product_details result in history is deduplicated
    const dupResult = results.find((r) => r.call_id === 'c2-dup');
    assert.ok(dupResult);
    const parsedDup = JSON.parse(dupResult.result) as {alreadyExtracted?: boolean};
    assert.equal(parsedDup.alreadyExtracted, true);

    // Activity timeline still receives FULL uncompacted toolResult payload
    const firstExtEvent = events.find(
      (e) => e.kind === 'extraction' && e.status === 'completed' && e.toolResult
    );
    assert.ok(firstExtEvent?.toolResult);
    assert.ok('product' in firstExtEvent.toolResult);

    // Token usage summary accurately separates actual API metadata from unavailable turn 3
    assert.equal(result.tokenUsage.totalCalls, 3);
    assert.equal(result.tokenUsage.totalRetries, 1);
    assert.equal(result.tokenUsage.hasActualMetadata, true);
    assert.equal(result.tokenUsage.totalActualInputTokens, 3600);
    assert.equal(result.tokenUsage.totalOutputTokens, 140);
    assert.equal(result.tokenUsage.records[2].source, 'unavailable');
    assert.equal(result.tokenUsage.records[2].actualInputTokens, null);
    assert.ok(result.tokenUsage.records[2].estimatedInputTokens > 0);
  });

  it('keeps estimated tokens clearly separated when API usage metadata is absent', () => {
    const rec = buildTokenUsageRecord({
      turn: 1,
      purpose: 'product_extraction',
      model: 'gemini-3.5-flash-lite',
      estimatedInputTokens: 1850,
      maxOutputTokens: 768,
    });
    assert.equal(rec.source, 'unavailable');
    assert.equal(rec.actualInputTokens, null);
    assert.equal(rec.outputTokens, null);
    const summary = summarizeTokenUsage([rec]);
    assert.equal(summary.hasActualMetadata, false);
    assert.equal(summary.avgInputSource, 'estimated');
    assert.equal(summary.totalActualInputTokens, null);
    assert.equal(summary.avgInputTokensPerCall, 1850);
  });
});

describe('Gemini REST usage metadata, max_output_tokens, and retry/backoff safeguards', () => {
  it('parses snake_case and camelCase usage metadata and returns undefined when absent', () => {
    const s = extractGeminiUsageMetadata({
      usage_metadata: {
        input_tokens: 1200,
        output_tokens: 140,
        total_tokens: 1340,
        total_cached_tokens: 300,
      },
    });
    assert.deepEqual(s, {
      inputTokens: 1200,
      outputTokens: 140,
      totalTokens: 1340,
      cachedInputTokens: 300,
    });

    const c = extractGeminiUsageMetadata({
      usageMetadata: {
        promptTokenCount: 900,
        candidatesTokenCount: 100,
        totalTokenCount: 1000,
      },
    });
    assert.deepEqual(c, {
      inputTokens: 900,
      outputTokens: 100,
      totalTokens: 1000,
    });

    assert.equal(extractGeminiUsageMetadata({status: 'completed'}), undefined);
  });

  it('includes max_output_tokens in generation_config and computes bounded exponential backoff', () => {
    const body = buildInteractionsRequestBody(
      {
        input: [{type: 'user_input', content: [{type: 'text', text: 'hi'}]}],
        systemInstruction: 'sys',
        tools: [],
        maxOutputTokens: 768,
      },
      'gemini-3.5-flash-lite',
      true
    );
    assert.equal((body.generation_config as {max_output_tokens: number}).max_output_tokens, 768);

    assert.equal(computeBackoffDelayMs(0, '2', () => 0), 2000);
    assert.equal(computeBackoffDelayMs(0, null, () => 0), 600);
    assert.equal(computeBackoffDelayMs(1, null, () => 0), 1200);
    assert.equal(computeBackoffDelayMs(2, null, () => 1), 2800);
    assert.ok(computeBackoffDelayMs(10, '99', () => 1) <= 10_000);
  });

  it('retries HTTP 429 twice with backoff and never retries HTTP 401/403/404', async () => {
    let calls429 = 0;
    const sleeps: number[] = [];
    const res = await runGeminiRestTurn({
      apiKey: 'test-key',
      model: 'gemini-3.5-flash-lite',
      request: {
        input: [{type: 'user_input', content: [{type: 'text', text: 'test'}]}],
        systemInstruction: 'sys',
        tools: [],
        maxOutputTokens: 512,
      },
      signal: new AbortController().signal,
      maxRetries: 2,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls429 += 1;
        if (calls429 <= 2) {
          return new Response(JSON.stringify({error: {message: 'Quota exceeded'}}), {
            status: 429,
            headers: {'content-type': 'application/json', 'retry-after': '1'},
          });
        }
        return new Response(
          JSON.stringify({
            id: 'int-ok',
            status: 'completed',
            steps: [],
            output_text: '{"ok":true}',
            usage: {input_tokens: 420, output_tokens: 35, total_tokens: 455},
          }),
          {status: 200, headers: {'content-type': 'application/json'}}
        );
      },
      onEvent: () => {},
    });

    assert.equal(calls429, 3);
    assert.equal(sleeps.length, 2);
    assert.equal(res.retries, 2);
    assert.deepEqual(res.usage, {inputTokens: 420, outputTokens: 35, totalTokens: 455});

    for (const status of [401, 403, 404]) {
      let calls = 0;
      await assert.rejects(() =>
        runGeminiRestTurn({
          apiKey: 'bad-key',
          model: 'gemini-3.5-flash-lite',
          request: {input: [], systemInstruction: '', tools: []},
          signal: new AbortController().signal,
          maxRetries: 2,
          sleepImpl: async () => {},
          fetchImpl: async () => {
            calls += 1;
            return new Response(JSON.stringify({error: {message: 'Denied'}}), {status});
          },
          onEvent: () => {},
        })
      );
      assert.equal(calls, 1, `HTTP ${status} must not be retried`);
    }
  });
});

describe('Measured input-token reduction vs pre-optimization baselines', () => {
  it('reduces Demo Laptops 5-turn total input tokens by at least 30% (vs 27,376 baseline)', async () => {
    const scenario = getDemoScenario('laptops');
    const tabs = scenario.tabs.slice(0, 2);
    const driver = createDemoModelClient({
      selectedTabs: tabs,
      budgetInr: 60000,
      presetId: 'best_value',
      weights: DEFAULT_SCORING_WEIGHTS,
      customPriorities: [],
      stepDelayMs: 0,
    });
    const perTurnTokens: number[] = [];
    const measuringClient: AgentModelClient = {
      async createTurn(req) {
        perTurnTokens.push(estimateRequestInputTokens(req));
        return driver.createTurn(req);
      },
    };
    const out = await runBuyWiseAgentLoop({
      selectedTabs: tabs,
      budgetInr: 60000,
      preferencesText: 'best value laptop for coding and battery',
      modelClient: measuringClient,
      extractProductDetailsOverride: async (tabId) =>
        ok({product: extractDemoProductFixture(tabId)!}),
    });
    assert.equal(out.status, 'completed', out.errorMessage ?? '');
    const total = perTurnTokens.reduce((a, b) => a + b, 0);
    const baseline = 27376;
    const reductionPct = ((baseline - total) / baseline) * 100;
    console.log(
      `[TokenMeasure Demo Laptops] turns=${JSON.stringify(perTurnTokens)} total=${total} baseline=${baseline} reduction=${reductionPct.toFixed(1)}%`
    );
    assert.ok(reductionPct >= 30, `Expected >=30% reduction on Demo Laptops, got ${reductionPct.toFixed(1)}%`);
  });

  it('reduces Real Amazon+Flipkart deep extraction 5-turn input tokens by at least 55% (vs 83,964 baseline)', async () => {
    const amzHtml = fs.readFileSync(path.resolve('tests/fixtures/amazon_hp_255_g10.html'), 'utf8');
    const fkHtml = fs.readFileSync(path.resolve('tests/fixtures/flipkart_reference_product.html'), 'utf8');

    const amzDom = new JSDOM(amzHtml, {url: 'https://www.amazon.in/dp/B0HP255G10'});
    const amzSnap = await withDomGlobals(amzDom, () =>
      runAmazonSmartExtractionInPage({maxInteractions: 4, settleWaitMs: 10})
    );
    const amzProd = buildNormalizedProduct({
      tabId: 101,
      site: 'amazon_in',
      siteName: 'Amazon India',
      snapshot: amzSnap,
    });

    const fkDom = new JSDOM(fkHtml, {
      url: 'https://www.flipkart.com/techbook-pro-15/p/itmref001',
      pretendToBeVisual: true,
    });
    const fkSnap = await withDomGlobals(fkDom, () =>
      runFlipkartSmartExtractionInPage({maxInteractions: 4, maxScrollSteps: 0, settleWaitMs: 10})
    );
    const fkProd = buildNormalizedProduct({
      tabId: 102,
      site: 'flipkart',
      siteName: 'Flipkart',
      snapshot: fkSnap,
    });

    const tabs: ProductTab[] = [
      {
        tabId: 101,
        windowId: 1,
        title: amzProd.title ?? 'HP 255 G10',
        url: amzProd.url,
        siteId: 'amazon_in',
        siteName: 'Amazon India',
        active: true,
        productIdentifier: 'B0HP255G10',
      },
      {
        tabId: 102,
        windowId: 1,
        title: fkProd.title ?? 'TechBook Pro 15',
        url: fkProd.url,
        siteId: 'flipkart',
        siteName: 'Flipkart',
        active: false,
        productIdentifier: 'itmref001',
      },
    ];

    const byTab = new Map<number, Product>([
      [101, amzProd],
      [102, fkProd],
    ]);

    let turn = 0;
    const perTurnTokens: number[] = [];
    const mockModel: AgentModelClient = {
      async createTurn(req) {
        turn += 1;
        perTurnTokens.push(estimateRequestInputTokens(req));
        if (turn === 1) {
          return {
            id: 'r1',
            model: 'mock-flash',
            status: 'requires_action',
            outputText: null,
            steps: tabs.map((t) => ({
              type: 'function_call',
              id: `de-${t.tabId}`,
              name: 'deep_extract_product_details',
              arguments: {tabId: t.tabId},
            })),
          };
        }
        if (turn === 2) {
          return {
            id: 'r2',
            model: 'mock-flash',
            status: 'requires_action',
            outputText: null,
            steps: [
              {
                type: 'function_call',
                id: 'cmp-1',
                name: 'compare_products',
                arguments: {tabIds: [101, 102], budgetInr: 60000},
              },
            ],
          };
        }
        if (turn === 3) {
          return {
            id: 'r3',
            model: 'mock-flash',
            status: 'requires_action',
            outputText: null,
            steps: [101, 102].map((tabId) => ({
              type: 'function_call',
              id: `sc-${tabId}`,
              name: 'score_product_fit',
              arguments: {tabId, presetId: 'best_value', budgetInr: 60000},
            })),
          };
        }
        if (turn === 4) {
          return {
            id: 'r4',
            model: 'mock-flash',
            status: 'requires_action',
            outputText: null,
            steps: [
              {
                type: 'function_call',
                id: 'val-1',
                name: 'validate_recommendation',
                arguments: {
                  recommendedTabId: 101,
                  claimedPriceInr: amzProd.priceInr,
                  claimedTotalCostInr: amzProd.priceInr,
                  claimedDeliveryFeeStatus: amzProd.deliveryFeeStatus,
                  claimedBudgetStatus: 'within_budget',
                },
              },
            ],
          };
        }
        const json = JSON.stringify({
          recommendedTabId: 101,
          recommendedTitle: amzProd.title,
          siteName: 'Amazon India',
          headline: `${amzProd.title} fits under budget.`,
          summary: 'Compared real Amazon and Flipkart deep extraction fixtures.',
          budgetStatus: 'within_budget',
          costConfidence: 'complete',
          keyReasons: ['Lower observed price under budget.'],
          tradeOffs: ['Some attributes differ across stores.'],
          missingDataCaveats: ['Operating System conflict noted.'],
          confidenceNote: 'Medium confidence.',
        });
        return {
          id: 'r5',
          model: 'mock-flash',
          status: 'completed',
          outputText: json,
          steps: [{type: 'model_output', content: [{type: 'text', text: json}]}],
        };
      },
    };

    const out = await runBuyWiseAgentLoop({
      selectedTabs: tabs,
      budgetInr: 60000,
      preferencesText: 'best value office laptop',
      modelClient: mockModel,
      deepExtractProductDetailsOverride: async (input) => {
        const p = byTab.get(input.tabId)!;
        const r = p.extractionReport!;
        return ok({
          product: p,
          report: r,
          attributes: r.attributes,
          discoveredSections: r.discoveredSections,
          interactionSummary: r.interactionSummary,
          stageLog: r.stageLog,
          missingFields: r.missingFields,
          conflicts: r.conflicts,
          confidence: r.confidence,
          genericFallbackUsed: r.genericFallbackUsed,
          errors: r.errors,
          ...(r.amazonDiagnostics ? {amazonDiagnostics: r.amazonDiagnostics} : {}),
          ...(r.flipkartDiagnostics ? {flipkartDiagnostics: r.flipkartDiagnostics} : {}),
        });
      },
    });
    assert.equal(out.status, 'completed', out.errorMessage ?? '');
    const total = perTurnTokens.reduce((a, b) => a + b, 0);
    const baseline = 83964;
    const reductionPct = ((baseline - total) / baseline) * 100;
    console.log(
      `[TokenMeasure Amazon+Flipkart] turns=${JSON.stringify(perTurnTokens)} total=${total} baseline=${baseline} reduction=${reductionPct.toFixed(1)}%`
    );
    assert.ok(
      reductionPct >= 55,
      `Expected >=55% reduction on Amazon+Flipkart, got ${reductionPct.toFixed(1)}%`
    );
  });
});
