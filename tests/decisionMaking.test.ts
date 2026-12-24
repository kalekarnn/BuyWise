import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {getPreferencePreset} from '../src/config/preferencePresets.ts';
import {runBuyWiseAgentLoop} from '../src/services/agent/agentLoop.ts';
import {buildNormalizedProduct} from '../src/services/extractors/shared.ts';
import {scoreProductFit} from '../src/services/tools/scoreProductFit.ts';
import {validateRecommendationAgainstEvidence} from '../src/services/tools/validateRecommendation.ts';
import type {AgentModelClient, InteractionFunctionResultStep} from '../src/types/agent.ts';
import type {ProductTab} from '../src/types/product.ts';

const TABS: ProductTab[] = [
  {
    tabId: 101,
    windowId: 1,
    title: 'Enduro Phone 6000mAh',
    url: 'https://www.amazon.in/dp/B0ENDURO01',
    siteId: 'amazon_in',
    siteName: 'Amazon India',
    productIdentifier: 'B0ENDURO01',
    active: true,
  },
  {
    tabId: 202,
    windowId: 1,
    title: 'Turbo Phone Pro 16GB',
    url: 'https://www.flipkart.com/turbo-pro/p/itmturbo02',
    siteId: 'flipkart',
    siteName: 'Flipkart',
    productIdentifier: 'ITMTURBO02',
    active: false,
  },
];

function makeBatteryWinner() {
  return buildNormalizedProduct({
    tabId: 101,
    site: 'amazon_in',
    siteName: 'Amazon India',
    snapshot: {
      url: TABS[0].url,
      pageTitle: TABS[0].title,
      title: 'Enduro Phone 6000mAh',
      modelNumber: 'END-60',
      priceText: '₹18,999',
      mrpText: '₹22,999',
      deliveryText: 'FREE delivery',
      ratingText: '4.4 out of 5 stars',
      reviewCountText: '2,300 ratings',
      availabilityText: 'In stock',
      specifications: {
        Battery: '6000 mAh',
        RAM: '6 GB',
        Storage: '128 GB',
        Processor: 'Snapdragon 6 Gen 1',
        Warranty: '1 Year',
      },
      warrantyText: '1 Year',
      imageUrl: 'https://m.media-amazon.com/images/enduro.jpg',
      accessRestriction: null,
    },
  });
}

function makePerformanceWinner() {
  return buildNormalizedProduct({
    tabId: 202,
    site: 'flipkart',
    siteName: 'Flipkart',
    snapshot: {
      url: TABS[1].url,
      pageTitle: TABS[1].title,
      title: 'Turbo Phone Pro 16GB',
      modelNumber: 'TRB-16',
      priceText: '₹32,999',
      mrpText: '₹37,999',
      deliveryText: 'FREE delivery',
      ratingText: '4.6 out of 5 stars',
      reviewCountText: '1,100 ratings',
      availabilityText: 'In stock',
      specifications: {
        Battery: '4200 mAh',
        RAM: '16 GB',
        Storage: '512 GB',
        Processor: 'Snapdragon 8 Gen 3',
        Warranty: '2 Years',
      },
      warrantyText: '2 Years',
      imageUrl: 'https://rukminim2.flixcart.com/turbo.jpg',
      accessRestriction: null,
    },
  });
}

describe('score_product_fit', () => {
  it('produces different winners across battery_life, lowest_cost, and performance presets', () => {
    const enduro = makeBatteryWinner();
    const turbo = makePerformanceWinner();

    // Battery life preset favors Enduro (6000 mAh)
    const batteryPreset = getPreferencePreset('battery_life');
    const eBatt = scoreProductFit({
      product: enduro,
      budgetInr: 35000,
      weights: batteryPreset.weights,
      presetId: 'battery_life',
    });
    const tBatt = scoreProductFit({
      product: turbo,
      budgetInr: 35000,
      weights: batteryPreset.weights,
      presetId: 'battery_life',
    });
    assert.ok(eBatt.scoreOutOf100 !== null && tBatt.scoreOutOf100 !== null);
    assert.ok(eBatt.scoreOutOf100 > tBatt.scoreOutOf100);
    assert.equal(eBatt.coveragePercent, 100);

    // Lowest cost preset favors Enduro (₹18,999 vs ₹32,999)
    const costPreset = getPreferencePreset('lowest_cost');
    const eCost = scoreProductFit({
      product: enduro,
      budgetInr: 35000,
      weights: costPreset.weights,
      presetId: 'lowest_cost',
    });
    const tCost = scoreProductFit({
      product: turbo,
      budgetInr: 35000,
      weights: costPreset.weights,
      presetId: 'lowest_cost',
    });
    assert.ok(eCost.scoreOutOf100! > tCost.scoreOutOf100!);

    // Performance preset favors Turbo (16GB / 512GB / SD 8 Gen 3)
    const perfPreset = getPreferencePreset('performance');
    const ePerf = scoreProductFit({
      product: enduro,
      budgetInr: 35000,
      weights: perfPreset.weights,
      presetId: 'performance',
    });
    const tPerf = scoreProductFit({
      product: turbo,
      budgetInr: 35000,
      weights: perfPreset.weights,
      presetId: 'performance',
    });
    assert.ok(tPerf.scoreOutOf100! > ePerf.scoreOutOf100!);

    // Explicit custom weights prioritizing warranty + performance heavily favor Turbo
    const customEnduro = scoreProductFit({
      product: enduro,
      budgetInr: 35000,
      weights: {cost: 0, performance: 40, battery: 0, rating: 10, warranty: 50},
      presetId: 'custom',
    });
    const customTurbo = scoreProductFit({
      product: turbo,
      budgetInr: 35000,
      weights: {cost: 0, performance: 40, battery: 0, rating: 10, warranty: 50},
      presetId: 'custom',
    });
    assert.ok(customTurbo.scoreOutOf100! > customEnduro.scoreOutOf100!);
  });

  it('flags and penalizes over-budget products transparently', () => {
    const turbo = makePerformanceWinner();
    const score = scoreProductFit({
      product: turbo,
      budgetInr: 25000,
      weights: getPreferencePreset('best_value').weights,
      presetId: 'best_value',
    });

    assert.equal(score.budgetStatus, 'over_budget');
    const costComp = score.components.find((c) => c.criterion === 'cost');
    assert.ok(costComp);
    assert.ok(costComp.normalizedScore !== null && costComp.normalizedScore < 55);
    assert.ok(score.tradeOffs.some((t) => t.toLowerCase().includes('exceeds budget')));
  });

  it('excludes missing specifications instead of silently scoring them as zero', () => {
    const sparseProduct = buildNormalizedProduct({
      tabId: 101,
      site: 'amazon_in',
      siteName: 'Amazon India',
      snapshot: {
        url: TABS[0].url,
        pageTitle: 'Mystery Phone',
        title: 'Mystery Phone',
        modelNumber: null,
        priceText: '₹15,000',
        mrpText: null,
        deliveryText: null, // unknown delivery fee
        ratingText: '4.5 out of 5 stars',
        reviewCountText: null,
        availabilityText: 'In stock',
        specifications: {}, // battery, RAM, storage, processor all missing!
        warrantyText: null,
        imageUrl: null,
        accessRestriction: null,
      },
    });

    const score = scoreProductFit({
      product: sparseProduct,
      budgetInr: 20000,
      priorities: ['Fast charging'],
      weights: getPreferencePreset('battery_life').weights,
      presetId: 'battery_life',
    });

    assert.equal(score.isComplete, false);
    assert.equal(score.budgetStatus, 'unknown');
    assert.ok(score.coveragePercent < 50);

    const battComp = score.components.find((c) => c.criterion === 'battery');
    assert.equal(battComp?.status, 'missing');
    assert.equal(battComp?.normalizedScore, null);
    assert.equal(battComp?.weightedContribution, null);

    const perfComp = score.components.find((c) => c.criterion === 'performance');
    assert.equal(perfComp?.status, 'missing');
    assert.equal(perfComp?.normalizedScore, null);

    // Since rating is 4.5/5 (90) and base price is below budget (partial), score must NOT collapse to ~20!
    assert.ok(score.scoreOutOf100 !== null && score.scoreOutOf100 >= 80);
    assert.ok(score.missingData.some((m) => m.toLowerCase().includes('battery')));
    assert.ok(score.missingData.some((m) => m.toLowerCase().includes('fast charging')));
    assert.ok(score.missingData.some((m) => m.toLowerCase().includes('delivery')));
  });
});

describe('validate_recommendation', () => {
  it('passes a fully grounded recommendation matching tool results', () => {
    const enduro = makeBatteryWinner();
    const turbo = makePerformanceWinner();

    const report = validateRecommendationAgainstEvidence({
      recommendedTabId: 101,
      selectedTabIds: [101, 202],
      extractedProducts: [enduro, turbo],
      budgetInr: 22000,
      claimedPriceInr: 18999,
      claimedTotalCostInr: 18999,
      claimedDeliveryFeeStatus: 'free',
      claimedBudgetStatus: 'within_budget',
      claimedSpecs: [
        {name: 'Battery', value: '6000 mAh'},
        {name: 'RAM', value: '6 GB'},
      ],
      claimedPoints: ['₹18,999 with free delivery and 6000 mAh battery within your budget.'],
    });

    assert.equal(report.isValid, true);
    assert.equal(report.issues.length, 0);
    assert.equal(report.unsupportedClaims.length, 0);
    assert.equal(report.expectedBudgetStatus, 'within_budget');
  });

  it('flags unselected tabs, mismatched prices/specs, wrong budget status, and unsupported claims', () => {
    const unknownDeliveryProduct = buildNormalizedProduct({
      tabId: 202,
      site: 'flipkart',
      siteName: 'Flipkart',
      snapshot: {
        url: TABS[1].url,
        pageTitle: 'Beta Phone',
        title: 'Beta Phone',
        modelNumber: 'B-2',
        priceText: '₹28,999',
        mrpText: '₹31,999',
        deliveryText: null, // unknown!
        ratingText: '4.1 out of 5 stars',
        reviewCountText: '300 ratings',
        availabilityText: 'In stock',
        specifications: {Battery: '4500 mAh', RAM: '8 GB'},
        warrantyText: '1 Year',
        imageUrl: null,
        accessRestriction: null,
      },
    });

    // 1. Unselected tab
    const badTab = validateRecommendationAgainstEvidence({
      recommendedTabId: 999,
      selectedTabIds: [101, 202],
      extractedProducts: [makeBatteryWinner(), unknownDeliveryProduct],
      budgetInr: 25000,
    });
    assert.equal(badTab.isValid, false);
    assert.equal(badTab.checks.selectedByUser.passed, false);

    // 2. Wrong price, wrong spec, wrong budgetStatus, unsupported free delivery & mAh claims
    const badClaims = validateRecommendationAgainstEvidence({
      recommendedTabId: 202,
      selectedTabIds: [101, 202],
      extractedProducts: [makeBatteryWinner(), unknownDeliveryProduct],
      budgetInr: 25000,
      claimedPriceInr: 24999,
      claimedDeliveryFeeStatus: 'free',
      claimedBudgetStatus: 'within_budget',
      claimedSpecs: [{name: 'Battery', value: '6000 mAh'}],
      claimedPoints: [
        'Great pick at ₹24,999 with free delivery and 6000 mAh battery within budget.',
      ],
    });
    assert.equal(badClaims.isValid, false);
    assert.equal(badClaims.checks.priceMatchesToolResult.passed, false);
    assert.equal(badClaims.checks.specsMatchToolResult.passed, false);
    assert.equal(badClaims.checks.budgetStatusAccurate.passed, false);
    assert.equal(badClaims.checks.noUnsupportedClaims.passed, false);
    assert.equal(badClaims.expectedBudgetStatus, 'unknown');
    assert.ok(badClaims.unsupportedClaims.length >= 3);
  });
});

describe('agent loop integration with scoring, validation, and duplicate spec-check guard', () => {
  it('runs score_product_fit and validate_recommendation and flags repeated missing inspect_product_specs calls', async () => {
    let turn = 0;
    const captured: {duplicateInspectPayload: Record<string, unknown> | null} = {
      duplicateInspectPayload: null,
    };

    const mockClient: AgentModelClient = {
      async createTurn(req) {
        turn += 1;

        if (turn === 1) {
          return {
            id: 'd-1',
            model: 'gemini-helium',
            status: 'requires_action',
            outputText: null,
            steps: [
              {type: 'function_call', id: 'e1', name: 'extract_product_details', arguments: {tabId: 101}},
              {type: 'function_call', id: 'e2', name: 'extract_product_details', arguments: {tabId: 202}},
            ],
          };
        }

        if (turn === 2) {
          // First inspect of missing "Weight" spec
          return {
            id: 'd-2',
            model: 'gemini-helium',
            status: 'requires_action',
            outputText: null,
            steps: [
              {
                type: 'function_call',
                id: 'i1',
                name: 'inspect_product_specs',
                arguments: {tabId: 101, requiredSpecs: ['Weight']},
              },
            ],
          };
        }

        if (turn === 3) {
          // Deliberate duplicate inspect + scoring + comparison
          return {
            id: 'd-3',
            model: 'gemini-helium',
            status: 'requires_action',
            outputText: null,
            steps: [
              {
                type: 'function_call',
                id: 'i2',
                name: 'inspect_product_specs',
                arguments: {tabId: 101, requiredSpecs: ['Weight']},
              },
              {
                type: 'function_call',
                id: 's1',
                name: 'score_product_fit',
                arguments: {tabId: 101, presetId: 'battery_life'},
              },
              {
                type: 'function_call',
                id: 's2',
                name: 'score_product_fit',
                arguments: {tabId: 202, presetId: 'battery_life'},
              },
            ],
          };
        }

        if (turn === 4) {
          // Capture the duplicate inspect result passed back into history
          const i2Step = req.input.find(
            (s): s is InteractionFunctionResultStep =>
              s.type === 'function_result' && s.call_id === 'i2'
          );
          captured.duplicateInspectPayload = i2Step ? JSON.parse(i2Step.result) : null;

          return {
            id: 'd-4',
            model: 'gemini-helium',
            status: 'requires_action',
            outputText: null,
            steps: [
              {
                type: 'function_call',
                id: 'v1',
                name: 'validate_recommendation',
                arguments: {
                  recommendedTabId: 101,
                  claimedPriceInr: 18999,
                  claimedDeliveryFeeStatus: 'free',
                  claimedBudgetStatus: 'within_budget',
                  claimedSpecs: [{name: 'Battery', value: '6000 mAh'}],
                },
              },
            ],
          };
        }

        return {
          id: 'd-5',
          model: 'gemini-helium',
          status: 'completed',
          outputText: JSON.stringify({
            recommendedTabId: 101,
            recommendedTitle: 'Enduro Phone 6000mAh',
            siteName: 'Amazon India',
            headline: 'Enduro Phone 6000mAh best matches battery life',
            summary: 'Highest battery capacity and well within budget. Weight is unverified.',
            budgetStatus: 'within_budget',
            costConfidence: 'complete',
            keyReasons: ['6000 mAh battery', '₹18,999 with free delivery'],
            tradeOffs: ['Lower RAM (6 GB) than Turbo Phone Pro (16 GB)'],
            missingDataCaveats: ['Weight specification was unavailable on the listing.'],
            confidenceNote: 'Validated against extracted product data.',
          }),
          steps: [],
        };
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: TABS,
      budgetInr: 25000,
      preferencesText: 'Prioritize battery life over performance',
      presetId: 'battery_life',
      weights: getPreferencePreset('battery_life').weights,
      modelClient: mockClient,
      extractProductDetailsOverride: async (tabId) => ({
        ok: true,
        data: {product: tabId === 101 ? makeBatteryWinner() : makePerformanceWinner()},
      }),
    });

    assert.equal(result.status, 'completed');
    assert.equal(captured.duplicateInspectPayload?.alreadyChecked, true);
    assert.ok(String(captured.duplicateInspectPayload?.note ?? '').includes('Do not call inspect_product_specs again'));
    assert.ok(result.fitScoresByTabId[101]);
    assert.ok(result.fitScoresByTabId[202]);
    assert.ok(result.fitScoresByTabId[101].scoreOutOf100! > result.fitScoresByTabId[202].scoreOutOf100!);
    assert.equal(result.validationReport?.isValid, true);
  });
});
