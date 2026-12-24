import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {getPreferencePreset} from '../src/config/preferencePresets.ts';
import {DEMO_PRODUCT_TABS, extractDemoProductFixture} from '../src/demo/demoFixtures.ts';
import {createDemoModelClient} from '../src/demo/demoModelClient.ts';
import {runBuyWiseAgentLoop} from '../src/services/agent/agentLoop.ts';
import {validateStructuredRecommendation} from '../src/services/agent/recommendationSchema.ts';
import {executeAgentToolCall, type ToolExecutionContext} from '../src/services/agent/toolExecutor.ts';
import {buildNormalizedProduct} from '../src/services/extractors/shared.ts';
import {calculateTotalCost} from '../src/services/tools/calculateTotalCost.ts';
import {compareNormalizedProducts} from '../src/services/tools/compareProducts.ts';
import {scoreProductFit} from '../src/services/tools/scoreProductFit.ts';
import {fail, ok} from '../src/services/tools/types.ts';
import {validateRecommendationAgainstEvidence} from '../src/services/tools/validateRecommendation.ts';
import type {AgentActivityEvent, AgentModelClient} from '../src/types/agent.ts';
import type {Product, ProductTab} from '../src/types/product.ts';

const TABS: ProductTab[] = [
  {
    tabId: 1,
    windowId: 1,
    title: 'Missing Price Item',
    url: 'https://www.amazon.in/dp/B0NOPRICE1',
    siteId: 'amazon_in',
    siteName: 'Amazon India',
    productIdentifier: 'B0NOPRICE1',
    active: true,
  },
  {
    tabId: 2,
    windowId: 1,
    title: 'Unavailable / Over-Budget Item',
    url: 'https://www.flipkart.com/item/p/itmoutstk2',
    siteId: 'flipkart',
    siteName: 'Flipkart',
    productIdentifier: 'ITMOUTSTK2',
    active: false,
  },
];

function makeContext(overrides?: Partial<ToolExecutionContext>): ToolExecutionContext {
  return {
    selectedTabs: TABS,
    allowedTabIds: new Set([1, 2]),
    budgetInr: 20000,
    preferencesText: '',
    presetId: 'best_value',
    weights: getPreferencePreset('best_value').weights,
    customPriorities: [],
    extractedByTabId: new Map(),
    failuresByTabId: new Map(),
    inspectedSpecsByTabId: new Map(),
    fitScoresByTabId: new Map(),
    latestComparison: null,
    latestValidation: null,
    ...overrides,
  };
}

describe('edge cases: missing prices, unavailable products, budget violations', () => {
  it('handles missing prices honestly without inventing totals or within_budget claims', () => {
    const noPriceProduct = buildNormalizedProduct({
      tabId: 1,
      site: 'amazon_in',
      siteName: 'Amazon India',
      snapshot: {
        url: TABS[0].url,
        pageTitle: TABS[0].title,
        title: 'No-Price Laptop',
        modelNumber: 'NP-1',
        priceText: null,
        mrpText: null,
        deliveryText: null,
        ratingText: '4.3 out of 5 stars',
        reviewCountText: '120 ratings',
        availabilityText: 'In stock',
        specifications: {RAM: '8 GB', Battery: '50 Wh'},
        warrantyText: '1 Year',
        imageUrl: null,
        accessRestriction: null,
      },
    });

    assert.equal(noPriceProduct.priceInr, null);
    assert.ok(noPriceProduct.missingFields.includes('priceInr'));

    const cost = calculateTotalCost({
      priceInr: noPriceProduct.priceInr,
      deliveryFeeInr: noPriceProduct.deliveryFeeInr,
      deliveryFeeStatus: noPriceProduct.deliveryFeeStatus,
    });
    assert.equal(cost.isComplete, false);
    assert.equal(cost.knownTotalInr, null);

    const score = scoreProductFit({product: noPriceProduct, budgetInr: 50000});
    assert.equal(score.budgetStatus, 'unknown');
    assert.equal(score.components.find((c) => c.criterion === 'cost')?.status, 'missing');
    assert.equal(score.components.find((c) => c.criterion === 'cost')?.normalizedScore, null);

    const val = validateRecommendationAgainstEvidence({
      recommendedTabId: 1,
      selectedTabIds: [1],
      extractedProducts: [noPriceProduct],
      budgetInr: 50000,
      claimedPriceInr: 45000,
      claimedBudgetStatus: 'within_budget',
    });
    assert.equal(val.isValid, false);
    assert.equal(val.checks.priceMatchesToolResult.passed, false);
    assert.equal(val.checks.budgetStatusAccurate.passed, false);

    const schemaVal = validateStructuredRecommendation({
      rawText: JSON.stringify({
        recommendedTabId: 1,
        recommendedTitle: 'No-Price Laptop',
        siteName: 'Amazon India',
        headline: 'Pick with missing price',
        summary: 'Attempted within_budget without a price.',
        budgetStatus: 'within_budget',
        costConfidence: 'complete',
        keyReasons: [],
        tradeOffs: [],
        missingDataCaveats: [],
        confidenceNote: '',
      }),
      extractedByTabId: new Map([[1, noPriceProduct]]),
      comparison: null,
      budgetInr: 50000,
    });
    assert.equal(schemaVal.ok, true);
    if (schemaVal.ok) {
      assert.equal(schemaVal.recommendation.budgetStatus, 'unknown');
      assert.equal(schemaVal.recommendation.costConfidence, 'unavailable');
    }
  });

  it('preserves unavailable product status and handles extraction failures gracefully in the loop', async () => {
    const outOfStock: Product = buildNormalizedProduct({
      tabId: 2,
      site: 'flipkart',
      siteName: 'Flipkart',
      snapshot: {
        url: TABS[1].url,
        pageTitle: TABS[1].title,
        title: 'Sold Out Phone',
        modelNumber: 'SO-9',
        priceText: '₹19,999',
        mrpText: '₹22,999',
        deliveryText: 'FREE delivery',
        ratingText: '4.1 out of 5 stars',
        reviewCountText: '80 ratings',
        availabilityText: 'Currently unavailable',
        specifications: {Battery: '5000 mAh'},
        warrantyText: '1 Year',
        imageUrl: null,
        accessRestriction: null,
      },
    });
    assert.equal(outOfStock.availability, 'Currently unavailable');

    let turn = 0;
    const mockClient: AgentModelClient = {
      async createTurn() {
        turn += 1;
        if (turn === 1) {
          return {
            id: 'u-1',
            model: 'gemini-helium',
            status: 'requires_action',
            outputText: null,
            steps: [
              {type: 'function_call', id: 'ex1', name: 'extract_product_details', arguments: {tabId: 1}},
              {type: 'function_call', id: 'ex2', name: 'extract_product_details', arguments: {tabId: 2}},
            ],
          };
        }
        return {
          id: 'u-2',
          model: 'gemini-helium',
          status: 'completed',
          outputText: JSON.stringify({
            recommendedTabId: null,
            recommendedTitle: null,
            siteName: null,
            headline: 'Insufficient live data to recommend a purchase',
            summary: 'Tab 1 was restricted and Tab 2 is currently unavailable.',
            budgetStatus: 'unknown',
            costConfidence: 'unavailable',
            keyReasons: [],
            tradeOffs: [],
            missingDataCaveats: ['Tab 1 blocked by CAPTCHA; Tab 2 currently unavailable.'],
            confidenceNote: 'Resolve tab issues and retry.',
          }),
          steps: [],
        };
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: TABS,
      budgetInr: 25000,
      preferencesText: '',
      modelClient: mockClient,
      extractProductDetailsOverride: async (tabId) =>
        tabId === 1
          ? fail('ACCESS_RESTRICTED', 'CAPTCHA detected on Amazon India tab.')
          : ok({product: outOfStock}),
    });

    assert.equal(result.status, 'completed');
    assert.equal(result.failures.length, 1);
    assert.equal(result.failures[0].code, 'ACCESS_RESTRICTED');
    assert.equal(result.extractedProducts[0].availability, 'Currently unavailable');
    assert.equal(result.recommendation?.recommendedTabId, null);
  });

  it('catches budget violations caused by paid delivery pushing total above budget', () => {
    const product = buildNormalizedProduct({
      tabId: 2,
      site: 'flipkart',
      siteName: 'Flipkart',
      snapshot: {
        url: TABS[1].url,
        pageTitle: 'Edge Budget Phone',
        title: 'Edge Budget Phone',
        modelNumber: 'EB-1',
        priceText: '₹19,950',
        mrpText: '₹24,999',
        deliveryText: '₹150 delivery fee',
        ratingText: '4.4 out of 5 stars',
        reviewCountText: '500 ratings',
        availabilityText: 'In stock',
        specifications: {Battery: '5000 mAh', RAM: '8 GB'},
        warrantyText: '1 Year',
        imageUrl: null,
        accessRestriction: null,
      },
    });
    const peer = buildNormalizedProduct({
      tabId: 1,
      site: 'amazon_in',
      siteName: 'Amazon India',
      snapshot: {
        url: TABS[0].url,
        pageTitle: 'Safe Budget Phone',
        title: 'Safe Budget Phone',
        modelNumber: 'SB-1',
        priceText: '₹18,999',
        mrpText: '₹22,999',
        deliveryText: 'FREE delivery',
        ratingText: '4.3 out of 5 stars',
        reviewCountText: '450 ratings',
        availabilityText: 'In stock',
        specifications: {Battery: '5000 mAh', RAM: '8 GB'},
        warrantyText: '1 Year',
        imageUrl: null,
        accessRestriction: null,
      },
    });

    const comparison = compareNormalizedProducts({
      products: [product, peer],
      budgetInr: 20000,
      preferencesText: '',
    });
    assert.equal(comparison.costBreakdownsByTabId[2].knownTotalInr, 20100);
    assert.equal(comparison.budgetFitByTabId[2], 'over_budget');
    assert.equal(comparison.budgetFitByTabId[1], 'within_budget');

    const validation = validateRecommendationAgainstEvidence({
      recommendedTabId: 2,
      selectedTabIds: [1, 2],
      extractedProducts: [product, peer],
      budgetInr: 20000,
      claimedBudgetStatus: 'within_budget',
      claimedPoints: ['Fits comfortably within budget at ₹19,950.'],
    });
    assert.equal(validation.isValid, false);
    assert.equal(validation.expectedBudgetStatus, 'over_budget');
    assert.equal(validation.checks.budgetStatusAccurate.passed, false);
    assert.equal(validation.checks.noUnsupportedClaims.passed, false);
  });
});

describe('malformed tool arguments, API failures, and cancellation', () => {
  it('rejects malformed arguments across tools with actionable error messages', async () => {
    const ctx = makeContext();

    const r1 = await executeAgentToolCall('list_shopping_tabs', {siteFilter: 'ebay'}, ctx);
    assert.equal(r1.ok, false);
    assert.ok(r1.errorMessage?.includes('amazon_in'));

    const r2 = await executeAgentToolCall('extract_product_details', {tabId: 'not-a-number'}, ctx);
    assert.equal(r2.ok, false);

    const r3 = await executeAgentToolCall('inspect_product_specs', {tabId: 1, requiredSpecs: []}, ctx);
    assert.equal(r3.ok, false);

    const r4 = await executeAgentToolCall('calculate_total_cost', {priceInr: -500}, ctx);
    assert.equal(r4.ok, false);

    const r5 = await executeAgentToolCall('compare_products', {tabIds: 'bad'}, ctx);
    assert.equal(r5.ok, false);

    const r6 = await executeAgentToolCall('validate_recommendation', {recommendedTabId: 1.5}, ctx);
    assert.equal(r6.ok, false);

    const r7 = await executeAgentToolCall('score_product_fit', {tabId: 999}, ctx);
    assert.equal(r7.ok, false);

    const r8 = await executeAgentToolCall('delete_browser_history', null, ctx);
    assert.equal(r8.ok, false);
    assert.ok(r8.errorMessage?.includes('Unknown tool'));
  });

  it('handles API errors (403, 429, network) cleanly without inventing a recommendation', async () => {
    const events: AgentActivityEvent[] = [];
    const failingClient: AgentModelClient = {
      async createTurn() {
        const err = new Error('Gemini API quota or rate limit exceeded.');
        (err as {code?: string}).code = 'RATE_LIMITED';
        throw err;
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: TABS,
      budgetInr: 25000,
      preferencesText: '',
      modelClient: failingClient,
      onActivity: (e) => events.push(e),
    });

    assert.equal(result.status, 'error');
    assert.equal(result.recommendation, null);
    assert.ok(result.errorMessage?.includes('quota'));
    assert.ok(events.some((e) => e.status === 'failed' && e.errorMessage?.includes('quota')));
  });

  it('handles mid-flight cancellation via AbortController cleanly', async () => {
    const controller = new AbortController();
    const slowClient: AgentModelClient = {
      async createTurn(req) {
        return new Promise((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Should have aborted')), 2000);
          req.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new DOMException('Cancelled by user', 'AbortError'));
            },
            {once: true}
          );
          setTimeout(() => controller.abort(), 20);
        });
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: TABS,
      budgetInr: 25000,
      preferencesText: '',
      modelClient: slowClient,
      signal: controller.signal,
    });

    assert.equal(result.status, 'cancelled');
    assert.equal(result.recommendation, null);
  });
});

describe('Demo Mode fixtures (repeatable testing)', () => {
  it('completes a full multi-turn loop with deterministic tools and shifts winners by preset', async () => {
    const runWithPreset = (presetId: 'battery_life' | 'performance') =>
      runBuyWiseAgentLoop({
        selectedTabs: DEMO_PRODUCT_TABS,
        budgetInr: 25000,
        preferencesText: '',
        presetId,
        weights: getPreferencePreset(presetId).weights,
        modelClient: createDemoModelClient({
          selectedTabs: DEMO_PRODUCT_TABS,
          budgetInr: 25000,
          presetId,
          weights: getPreferencePreset(presetId).weights,
          customPriorities: [],
          stepDelayMs: 0,
        }),
        extractProductDetailsOverride: async (tabId) => {
          const fixture = extractDemoProductFixture(tabId);
          return fixture ? ok({product: fixture}) : fail('TAB_NOT_FOUND', 'Missing fixture');
        },
      });

    const batteryRun = await runWithPreset('battery_life');
    assert.equal(batteryRun.status, 'completed');
    assert.equal(batteryRun.model, 'demo-fixture-scripted');
    assert.equal(batteryRun.recommendation?.recommendedTabId, 9001); // Enduro X5 (6000 mAh, ₹19,999)
    assert.equal(batteryRun.recommendation?.budgetStatus, 'within_budget');
    assert.equal(batteryRun.fitScoresByTabId[9002].budgetStatus, 'over_budget');
    assert.equal(batteryRun.fitScoresByTabId[9003].budgetStatus, 'unknown');
    assert.equal(batteryRun.validationReport?.isValid, true);

    const perfRun = await runWithPreset('performance');
    assert.equal(perfRun.status, 'completed');
    assert.equal(perfRun.recommendation?.recommendedTabId, 9002); // Apex Turbo Pro (16GB/512GB/SD8G2)
    assert.equal(perfRun.recommendation?.budgetStatus, 'over_budget');
    assert.equal(perfRun.validationReport?.isValid, true);
  });
});
