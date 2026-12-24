import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {isOriginAllowed} from '../server/config.ts';
import {runBuyWiseAgentLoop} from '../src/services/agent/agentLoop.ts';
import {buildNormalizedProduct} from '../src/services/extractors/shared.ts';
import type {
  AgentModelClient,
  AgentModelTurnRequest,
  InteractionFunctionResultStep,
} from '../src/types/agent.ts';
import type {ProductTab} from '../src/types/product.ts';

const SELECTED_TABS: ProductTab[] = [
  {
    tabId: 11,
    windowId: 1,
    title: 'Alpha Phone 5G (128GB)',
    url: 'https://www.amazon.in/dp/B0ALPHA123',
    siteId: 'amazon_in',
    siteName: 'Amazon India',
    productIdentifier: 'B0ALPHA123',
    active: true,
  },
  {
    tabId: 22,
    windowId: 1,
    title: 'Beta Phone 5G (128GB)',
    url: 'https://www.flipkart.com/beta-phone/p/itmbeta456',
    siteId: 'flipkart',
    siteName: 'Flipkart',
    productIdentifier: 'ITMBETA456',
    active: false,
  },
];

function makeMockProduct(tabId: number, site: 'amazon_in' | 'flipkart', opts?: {delivery?: string | null; price?: string}) {
  return buildNormalizedProduct({
    tabId,
    site,
    siteName: site === 'amazon_in' ? 'Amazon India' : 'Flipkart',
    snapshot: {
      url: tabId === 11 ? SELECTED_TABS[0].url : SELECTED_TABS[1].url,
      pageTitle: tabId === 11 ? SELECTED_TABS[0].title : SELECTED_TABS[1].title,
      title: tabId === 11 ? 'Alpha Phone 5G' : 'Beta Phone 5G',
      modelNumber: tabId === 11 ? 'ALP-5G' : 'BET-5G',
      priceText: opts?.price ?? (tabId === 11 ? '₹21,999' : '₹23,499'),
      mrpText: tabId === 11 ? '₹26,999' : '₹27,999',
      deliveryText: opts?.delivery === undefined ? 'FREE delivery' : opts.delivery,
      ratingText: tabId === 11 ? '4.5 out of 5 stars' : '4.2 out of 5 stars',
      reviewCountText: tabId === 11 ? '1,500 ratings' : '900 ratings',
      availabilityText: 'In stock',
      specifications: {
        Battery: tabId === 11 ? '5000 mAh' : '4500 mAh',
        RAM: '8 GB',
        Warranty: '1 Year',
      },
      warrantyText: '1 Year',
      imageUrl: 'https://m.media-amazon.com/images/test.jpg',
      accessRestriction: null,
    },
  });
}

describe('runBuyWiseAgentLoop (mocked model client)', () => {
  it('carries full accumulated history (thoughts, tool calls, tool results) and supports multiple calls per turn', async () => {
    const capturedInputs: AgentModelTurnRequest['input'][] = [];
    let turnIndex = 0;

    const mockClient: AgentModelClient = {
      async createTurn(req) {
        capturedInputs.push(req.input);
        turnIndex += 1;

        if (turnIndex === 1) {
          // Turn 1: return a thought step with signature + TWO simultaneous tool calls.
          return {
            id: 'int-1',
            model: 'gemini-helium',
            status: 'requires_action',
            outputText: null,
            steps: [
              {type: 'thought', signature: 'sig-turn-1', summary: [{type: 'text', text: 'Extracting both tabs.'}]},
              {type: 'function_call', id: 'call-ext-11', name: 'extract_product_details', arguments: {tabId: 11}},
              {type: 'function_call', id: 'call-ext-22', name: 'extract_product_details', arguments: {tabId: 22}},
            ],
          };
        }

        if (turnIndex === 2) {
          // Turn 2: call calculate_total_cost and compare_products together.
          return {
            id: 'int-2',
            model: 'gemini-helium',
            status: 'requires_action',
            outputText: null,
            steps: [
              {
                type: 'function_call',
                id: 'call-cost-11',
                name: 'calculate_total_cost',
                arguments: {priceInr: 21999, deliveryFeeInr: 0, deliveryFeeStatus: 'free'},
              },
              {
                type: 'function_call',
                id: 'call-compare',
                name: 'compare_products',
                arguments: {budgetInr: 22500},
              },
            ],
          };
        }

        // Turn 3: return final structured JSON recommendation.
        return {
          id: 'int-3',
          model: 'gemini-helium',
          status: 'completed',
          outputText: JSON.stringify({
            recommendedTabId: 11,
            recommendedTitle: 'Alpha Phone 5G',
            siteName: 'Amazon India',
            headline: 'Alpha Phone 5G offers the better battery and lower verified price.',
            summary: 'At ₹21,999 with verified free delivery, Alpha Phone 5G fits the ₹22,500 budget and carries a larger 5000 mAh battery.',
            budgetStatus: 'within_budget',
            costConfidence: 'complete',
            keyReasons: ['₹1,500 lower price', '5000 mAh vs 4500 mAh battery'],
            tradeOffs: ['Only available on Amazon India'],
            missingDataCaveats: [],
            confidenceNote: 'Both products had verified price and free delivery.',
          }),
          steps: [],
        };
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: SELECTED_TABS,
      budgetInr: 22500,
      preferencesText: 'Prioritize battery life',
      modelClient: mockClient,
      extractProductDetailsOverride: async (tabId) => ({
        ok: true,
        data: {
          product: makeMockProduct(tabId, tabId === 11 ? 'amazon_in' : 'flipkart'),
        },
      }),
    });

    assert.equal(result.status, 'completed');
    assert.equal(result.turnsUsed, 3);
    assert.equal(result.extractedProducts.length, 2);
    assert.ok(result.comparison !== null);
    assert.equal(result.recommendation?.recommendedTabId, 11);
    assert.equal(result.recommendation?.budgetStatus, 'within_budget');

    // Turn 1 history: just initial user_input
    assert.equal(capturedInputs[0].length, 1);
    assert.equal(capturedInputs[0][0].type, 'user_input');

    // Turn 2 history: user_input + thought(sig) + 2 function_call + 2 function_result = 6 steps
    assert.equal(capturedInputs[1].length, 6);
    assert.equal((capturedInputs[1][1] as {signature?: string}).signature, 'sig-turn-1');
    const turn2Results = capturedInputs[1].filter(
      (s): s is InteractionFunctionResultStep => s.type === 'function_result'
    );
    assert.deepEqual(
      turn2Results.map((r) => r.call_id),
      ['call-ext-11', 'call-ext-22']
    );

    // Turn 3 history: all 6 previous steps + 2 new function_call + 2 new function_result = 10 steps
    assert.equal(capturedInputs[2].length, 10);
    assert.equal((capturedInputs[2][1] as {signature?: string}).signature, 'sig-turn-1');
  });

  it('rejects unknown tools and out-of-scope tabIds with actionable errors returned to the model', async () => {
    const seenToolResults: InteractionFunctionResultStep[] = [];
    let turn = 0;

    const mockClient: AgentModelClient = {
      async createTurn(req) {
        turn += 1;
        if (turn === 1) {
          return {
            id: 'err-1',
            model: 'gemini-helium',
            status: 'requires_action',
            outputText: null,
            steps: [
              {type: 'function_call', id: 'c-unknown', name: 'delete_all_tabs', arguments: {}},
              {type: 'function_call', id: 'c-scope', name: 'extract_product_details', arguments: {tabId: 999}},
            ],
          };
        }

        for (const step of req.input) {
          if (step.type === 'function_result') {
            seenToolResults.push(step as InteractionFunctionResultStep);
          }
        }

        return {
          id: 'err-2',
          model: 'gemini-helium',
          status: 'completed',
          outputText: JSON.stringify({
            recommendedTabId: null,
            recommendedTitle: null,
            siteName: null,
            headline: 'Unable to compare after invalid tool requests',
            summary: 'Returned errors were acknowledged safely.',
            budgetStatus: 'unknown',
            costConfidence: 'unavailable',
            keyReasons: [],
            tradeOffs: [],
            missingDataCaveats: ['No products were extracted.'],
            confidenceNote: 'Scope enforcement worked.',
          }),
          steps: [],
        };
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: SELECTED_TABS,
      budgetInr: 25000,
      preferencesText: 'Battery life',
      modelClient: mockClient,
    });

    assert.equal(result.status, 'completed');
    assert.equal(seenToolResults.length, 2);

    const unknownPayload = JSON.parse(seenToolResults[0].result) as {code: string; error: string};
    assert.equal(unknownPayload.code, 'UNKNOWN_TOOL');
    assert.ok(unknownPayload.error.includes('delete_all_tabs'));

    const scopePayload = JSON.parse(seenToolResults[1].result) as {code: string; error: string};
    assert.equal(scopePayload.code, 'SCOPE_VIOLATION');
    assert.ok(scopePayload.error.includes('999'));
  });

  it('downgrades budgetStatus to unknown when model claims within_budget on incomplete delivery cost', async () => {
    let turn = 0;
    const mockClient: AgentModelClient = {
      async createTurn() {
        turn += 1;
        if (turn === 1) {
          return {
            id: 'b-1',
            model: 'gemini-helium',
            status: 'requires_action',
            outputText: null,
            steps: [
              {type: 'function_call', id: 'c1', name: 'extract_product_details', arguments: {tabId: 11}},
              {type: 'function_call', id: 'c2', name: 'extract_product_details', arguments: {tabId: 22}},
              {type: 'function_call', id: 'c3', name: 'compare_products', arguments: {}},
            ],
          };
        }
        return {
          id: 'b-2',
          model: 'gemini-helium',
          status: 'completed',
          outputText: JSON.stringify({
            recommendedTabId: 11,
            recommendedTitle: 'Alpha Phone 5G',
            siteName: 'Amazon India',
            headline: 'Alpha Phone 5G recommended',
            summary: 'Claimed within budget despite unknown delivery.',
            budgetStatus: 'within_budget',
            costConfidence: 'complete',
            keyReasons: ['Lower base price'],
            tradeOffs: [],
            missingDataCaveats: [],
            confidenceNote: '',
          }),
          steps: [],
        };
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: SELECTED_TABS,
      budgetInr: 25000,
      preferencesText: '',
      modelClient: mockClient,
      extractProductDetailsOverride: async (tabId) => ({
        ok: true,
        data: {
          product: makeMockProduct(tabId, tabId === 11 ? 'amazon_in' : 'flipkart', {
            delivery: null, // unknown delivery fee!
          }),
        },
      }),
    });

    assert.equal(result.status, 'completed');
    assert.equal(result.recommendation?.budgetStatus, 'unknown');
    assert.equal(result.recommendation?.costConfidence, 'incomplete');
    assert.ok(
      result.recommendation?.missingDataCaveats.some((c) => c.toLowerCase().includes('downgraded'))
    );
  });

  it('stops cleanly on maxTurns limit (8 turns) and respects AbortSignal cancellation', async () => {
    const endlessClient: AgentModelClient = {
      async createTurn() {
        return {
          id: 'loop',
          model: 'gemini-helium',
          status: 'requires_action',
          outputText: null,
          steps: [{type: 'function_call', id: 'c', name: 'list_shopping_tabs', arguments: {}}],
        };
      },
    };

    const maxResult = await runBuyWiseAgentLoop({
      selectedTabs: SELECTED_TABS,
      budgetInr: null,
      preferencesText: '',
      modelClient: endlessClient,
      maxTurns: 8,
    });
    assert.equal(maxResult.status, 'max_turns');
    assert.equal(maxResult.turnsUsed, 8);

    const controller = new AbortController();
    controller.abort();
    const cancelledResult = await runBuyWiseAgentLoop({
      selectedTabs: SELECTED_TABS,
      budgetInr: null,
      preferencesText: '',
      modelClient: endlessClient,
      signal: controller.signal,
    });
    assert.equal(cancelledResult.status, 'cancelled');
    assert.equal(cancelledResult.turnsUsed, 0);
  });

  it('retries once with validation errors and full history when final JSON fails schema validation', async () => {
    const capturedHistories: AgentModelTurnRequest['input'][] = [];
    const events: import('../src/types/agent.ts').AgentActivityEvent[] = [];
    let turn = 0;

    const mockClient: AgentModelClient = {
      async createTurn(req) {
        capturedHistories.push(req.input);
        turn += 1;

        if (turn === 1) {
          return {
            id: 'r-1',
            model: 'gemini-helium',
            status: 'requires_action',
            outputText: null,
            steps: [
              {
                type: 'thought',
                signature: 'sig-secret',
                summary: [{type: 'text', text: 'SECRET_HIDDEN_REASONING'}],
              },
              {
                type: 'function_call',
                id: 'c1',
                name: 'extract_product_details',
                arguments: {tabId: 11},
              },
            ],
          };
        }

        if (turn === 2) {
          // Invalid JSON schema (missing headline, invalid budgetStatus)
          return {
            id: 'r-2',
            model: 'gemini-helium',
            status: 'completed',
            outputText: JSON.stringify({
              recommendedTabId: 11,
              budgetStatus: 'maybe',
            }),
            steps: [],
          };
        }

        // Turn 3 (single retry): returns valid structured recommendation
        return {
          id: 'r-3',
          model: 'gemini-helium',
          status: 'completed',
          outputText: JSON.stringify({
            recommendedTabId: 11,
            recommendedTitle: 'Alpha Phone 5G',
            siteName: 'Amazon India',
            headline: 'Alpha Phone 5G meets your criteria.',
            summary: 'Fits budget with verified free delivery.',
            budgetStatus: 'within_budget',
            costConfidence: 'complete',
            keyReasons: ['Within budget'],
            tradeOffs: ['Only tested one tab here'],
            missingDataCaveats: [],
            confidenceNote: 'Verified from extracted data.',
          }),
          steps: [],
        };
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: SELECTED_TABS,
      budgetInr: 25000,
      preferencesText: 'Battery life',
      modelClient: mockClient,
      onActivity: (event) => events.push(event),
      extractProductDetailsOverride: async (tabId) => ({
        ok: true,
        data: {product: makeMockProduct(tabId, 'amazon_in')},
      }),
    });

    assert.equal(result.status, 'completed');
    assert.equal(result.turnsUsed, 3);
    assert.equal(result.recommendation?.productUrl, SELECTED_TABS[0].url);
    assert.equal(result.recommendation?.observedPriceInr, 21999);
    assert.equal(result.recommendation?.knownTotalCostInr, 21999);
    assert.equal(result.recommendation?.isTotalCostComplete, true);

    // Retry turn MUST receive full conversation history + validation feedback user_input
    const retryHistory = capturedHistories[2];
    const lastFeedback = retryHistory[retryHistory.length - 1];
    assert.equal(lastFeedback.type, 'user_input');
    const feedbackText = JSON.stringify(lastFeedback);
    assert.ok(feedbackText.includes('failed structured JSON validation'));
    assert.ok(feedbackText.includes('budgetStatus'));

    // Hidden model thought text must NEVER appear in user-facing activity events
    const serializedEvents = JSON.stringify(events);
    assert.equal(serializedEvents.includes('SECRET_HIDDEN_REASONING'), false);

    // Tool events must include stepNumber, validatedArgs, and toolResult
    const toolEvent = events.find((e) => e.toolName === 'extract_product_details' && e.status === 'completed');
    assert.ok(toolEvent);
    assert.ok(toolEvent.stepNumber > 0);
    assert.deepEqual(toolEvent.validatedArgs, {tabId: 11});
    assert.ok(toolEvent.toolResult !== undefined);
  });

  it('returns an error without inventing a recommendation if schema validation still fails after retry', async () => {
    let calls = 0;
    const alwaysBrokenClient: AgentModelClient = {
      async createTurn() {
        calls += 1;
        return {
          id: `bad-${calls}`,
          model: 'gemini-helium',
          status: 'completed',
          outputText: 'Not valid JSON at all!',
          steps: [],
        };
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: SELECTED_TABS,
      budgetInr: 25000,
      preferencesText: '',
      modelClient: alwaysBrokenClient,
    });

    assert.equal(calls, 2); // initial attempt + 1 retry
    assert.equal(result.status, 'error');
    assert.equal(result.recommendation, null);
    assert.ok(result.errorMessage?.includes('could not be validated after retry'));
  });
});

describe('CORS origin restriction', () => {
  it('allows configured origins and exact host match while blocking arbitrary origins', () => {
    const allowed = new Set([
      'http://localhost:3000',
      'chrome-extension://abcdefghijklmnop',
    ]);
    assert.equal(isOriginAllowed('http://localhost:3000', 'localhost:3000', allowed), true);
    assert.equal(
      isOriginAllowed('chrome-extension://abcdefghijklmnop', 'localhost:3000', allowed),
      true
    );
    assert.equal(
      isOriginAllowed('https://evil.example.com', 'localhost:3000', allowed),
      false
    );
    assert.equal(
      isOriginAllowed('https://preview.example.com', 'preview.example.com', allowed),
      true
    );
  });
});
