import {CATEGORY_DEFINITIONS} from '@/src/config/categories';
import type {PreferencePresetId, ScoringWeights} from '@/src/config/preferencePresets';
import type {
  AgentModelClient,
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  InteractionFunctionResultStep,
} from '@/src/types/agent';
import type {ProductComparisonResult, ProductFitScore} from '@/src/types/comparison';
import type {Product, ProductCategory, ProductTab} from '@/src/types/product';

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Cancelled by user', 'AbortError'));
      },
      {once: true}
    );
  });
}

function readToolResults<T = Record<string, unknown>>(
  input: AgentModelTurnRequest['input'],
  toolName: string
): Array<{callId: string; payload: T}> {
  const results: Array<{callId: string; payload: T}> = [];
  for (const step of input) {
    if (
      step.type === 'function_result' &&
      (step as InteractionFunctionResultStep).name === toolName
    ) {
      const fnStep = step as InteractionFunctionResultStep;
      try {
        results.push({callId: fnStep.call_id, payload: JSON.parse(fnStep.result) as T});
      } catch {
        // Ignore unparseable entries in demo driver.
      }
    }
  }
  return results;
}

/**
 * Repeatable scripted model client for Demo Mode recordings and offline testing.
 * Drives the EXACT SAME runBuyWiseAgentLoop() and REAL custom tools — all prices,
 * costs, category detection, variant checks, scores, and validations are computed
 * deterministically.
 */
export function createDemoModelClient(params: {
  selectedTabs: ProductTab[];
  budgetInr: number | null;
  presetId: PreferencePresetId;
  weights: ScoringWeights;
  customPriorities: string[];
  categoryOverride?: ProductCategory | 'auto';
  stepDelayMs?: number;
}): AgentModelClient {
  const {
    selectedTabs,
    budgetInr,
    presetId,
    weights,
    customPriorities,
    categoryOverride = 'auto',
    stepDelayMs = 320,
  } = params;

  let turn = 0;

  return {
    async createTurn(request: AgentModelTurnRequest): Promise<AgentModelTurnResponse> {
      turn += 1;
      request.onStreamEvent?.({type: 'turn_start', model: 'demo-fixture-scripted'});
      await delay(stepDelayMs, request.signal);

      // Turn 1: Extract every selected fixture tab in parallel
      if (turn === 1) {
        for (const tab of selectedTabs) {
          request.onStreamEvent?.({
            type: 'tool_call_detected',
            id: `demo-ext-${tab.tabId}`,
            name: 'extract_product_details',
          });
        }
        return {
          id: 'demo-turn-1',
          model: 'demo-fixture-scripted',
          status: 'requires_action',
          outputText: null,
          steps: selectedTabs.map((tab) => ({
            type: 'function_call',
            id: `demo-ext-${tab.tabId}`,
            name: 'extract_product_details',
            arguments: {tabId: tab.tabId},
          })),
        };
      }

      const extracted = readToolResults<{product?: Product}>(
        request.input,
        'extract_product_details'
      )
        .map((r) => r.payload.product)
        .filter((p): p is Product => Boolean(p));

      // Turn 2: Inspect missing category-relevant specs, calculate total costs, and compare_products
      if (turn === 2) {
        const calls: AgentModelTurnResponse['steps'] = [];
        for (const product of extracted) {
          const cat: ProductCategory =
            categoryOverride !== 'auto' ? categoryOverride : product.detectedCategory;
          const catDef = CATEGORY_DEFINITIONS[cat];
          const missingCatAttrs = catDef.attributes
            .filter((attr) => {
              const fromCat = product.categoryAttributes?.[attr.label];
              if (fromCat) return false;
              const fromSpecs = product.specifications?.[attr.label];
              return !fromSpecs;
            })
            .map((attr) => attr.label);
          const specsToCheck = Array.from(
            new Set([...missingCatAttrs, ...customPriorities])
          ).slice(0, 6);

          if (specsToCheck.length > 0) {
            calls.push({
              type: 'function_call',
              id: `demo-insp-${product.tabId}`,
              name: 'inspect_product_specs',
              arguments: {tabId: product.tabId, requiredSpecs: specsToCheck},
            });
          }

          calls.push({
            type: 'function_call',
            id: `demo-cost-${product.tabId}`,
            name: 'calculate_total_cost',
            arguments: {
              priceInr: product.priceInr,
              deliveryFeeInr: product.deliveryFeeInr,
              deliveryFeeStatus: product.deliveryFeeStatus,
            },
          });
        }
        if (extracted.length >= 2) {
          calls.push({
            type: 'function_call',
            id: 'demo-compare',
            name: 'compare_products',
            arguments: {
              tabIds: extracted.map((p) => p.tabId),
              budgetInr,
              categoryOverride,
            },
          });
        }
        for (const c of calls) {
          if (c.type === 'function_call') {
            request.onStreamEvent?.({
              type: 'tool_call_detected',
              id: String(c.id),
              name: String(c.name),
            });
          }
        }
        return {
          id: 'demo-turn-2',
          model: 'demo-fixture-scripted',
          status: 'requires_action',
          outputText: null,
          steps: calls,
        };
      }

      const comparisonPayloads = readToolResults<Partial<ProductComparisonResult>>(
        request.input,
        'compare_products'
      );
      const latestComp = comparisonPayloads[comparisonPayloads.length - 1]?.payload ?? null;
      const areComparable = latestComp?.areCategoriesComparable !== false;

      // Short-circuit cleanly when unrelated categories are selected
      if (!areComparable) {
        const warning =
          latestComp?.categoryWarning ??
          'Selected products belong to unrelated categories and are not directly comparable.';
        const finalJson = {
          recommendedTabId: null,
          recommendedTitle: null,
          siteName: null,
          headline: '[Demo] Products belong to unrelated categories — cannot compare directly',
          summary: warning,
          budgetStatus: 'unknown',
          costConfidence: 'unavailable',
          keyReasons: [
            'Category detection found distinct product types among the selected tabs.',
            'Direct cross-category scoring is skipped so unrelated specs are never falsely ranked.',
          ],
          tradeOffs: [
            'Please select products from the same category (for example, two laptops or two pairs of shoes).',
            'If auto-detection was incorrect, choose a manual category override and re-run.',
          ],
          missingDataCaveats: [
            'Demo Mode active: results use synthetic fixtures, not live browser tabs.',
            warning,
          ],
          confidenceNote:
            'No winner was selected because comparing unrelated categories would be misleading.',
        };
        const serialized = JSON.stringify(finalJson);
        request.onStreamEvent?.({type: 'output_progress', charsReceived: serialized.length});
        return {
          id: 'demo-turn-mismatch',
          model: 'demo-fixture-scripted',
          status: 'completed',
          outputText: serialized,
          steps: [],
        };
      }

      // Turn 3: Run score_product_fit for every extracted product using active category, preset & weights
      if (turn === 3) {
        const calls = extracted.map((product) => ({
          type: 'function_call' as const,
          id: `demo-score-${product.tabId}`,
          name: 'score_product_fit',
          arguments: {
            tabId: product.tabId,
            presetId,
            weights,
            priorities: customPriorities,
            budgetInr,
            categoryOverride,
          },
        }));
        for (const c of calls) {
          request.onStreamEvent?.({type: 'tool_call_detected', id: c.id, name: c.name});
        }
        return {
          id: 'demo-turn-3',
          model: 'demo-fixture-scripted',
          status: 'requires_action',
          outputText: null,
          steps: calls,
        };
      }

      const scores = readToolResults<ProductFitScore>(request.input, 'score_product_fit').map(
        (r) => r.payload
      );
      const ranked = [...scores].sort(
        (a, b) => (b.scoreOutOf100 ?? -1) - (a.scoreOutOf100 ?? -1)
      );
      const winnerScore = ranked[0] ?? null;
      const winnerProduct = winnerScore
        ? extracted.find((p) => p.tabId === winnerScore.tabId) ?? null
        : null;

      // Turn 4: Run validate_recommendation on the top-scoring product before finalizing
      if (turn === 4 && winnerProduct && winnerScore) {
        const claimedSpecs: Array<{name: string; value: string}> = [];
        for (const [k, v] of Object.entries(winnerProduct.specifications).slice(0, 3)) {
          if (v) claimedSpecs.push({name: k, value: v});
        }
        request.onStreamEvent?.({
          type: 'tool_call_detected',
          id: 'demo-validate',
          name: 'validate_recommendation',
        });
        return {
          id: 'demo-turn-4',
          model: 'demo-fixture-scripted',
          status: 'requires_action',
          outputText: null,
          steps: [
            {
              type: 'function_call',
              id: 'demo-validate',
              name: 'validate_recommendation',
              arguments: {
                recommendedTabId: winnerProduct.tabId,
                claimedPriceInr: winnerProduct.priceInr,
                claimedTotalCostInr: winnerScore.effectiveCostInr,
                claimedDeliveryFeeStatus: winnerProduct.deliveryFeeStatus,
                claimedBudgetStatus: winnerScore.budgetStatus,
                claimedSpecs,
              },
            },
          ],
        };
      }

      // Turn 5: Return final structured JSON recommendation grounded in the real tool results
      const runnerUp = ranked[1] ?? null;
      const variantWarnings = Array.isArray(latestComp?.variantWarnings)
        ? latestComp.variantWarnings
        : [];
      const activeCat: ProductCategory =
        (latestComp?.activeCategory as ProductCategory | undefined) ??
        winnerScore?.category ??
        'general';
      const catLabel = CATEGORY_DEFINITIONS[activeCat].label;
      const disclaimer = CATEGORY_DEFINITIONS[activeCat].subjectiveDisclaimer;

      const caveats = Array.from(
        new Set([
          'Demo Mode active: recommendation computed from synthetic fixtures, not live browser tabs.',
          ...(disclaimer ? [disclaimer] : []),
          ...variantWarnings,
          ...(winnerScore?.missingData ?? []),
          ...extracted
            .filter((p) => p.tabId !== winnerProduct?.tabId && p.deliveryFeeStatus === 'unknown')
            .map((p) => `${p.title ?? `Tab #${p.tabId}`} has an unverified delivery fee.`),
        ])
      );

      const finalJson = {
        recommendedTabId: winnerProduct?.tabId ?? null,
        recommendedTitle: winnerProduct?.title ?? null,
        siteName: winnerProduct?.siteName ?? null,
        headline: winnerProduct
          ? `[Demo] ${winnerProduct.title} leads in ${catLabel} (${winnerScore?.scoreOutOf100 ?? 'n/a'}/100)`
          : '[Demo] Insufficient product data to recommend a winner',
        summary: winnerProduct
          ? `Using real category-aware (${catLabel}) tool calculations with the ${presetId.replace(/_/g, ' ')} preset, ${winnerProduct.title} scored ${winnerScore?.scoreOutOf100}/100 across ${winnerScore?.coveragePercent}% verified criteria.`
          : 'No complete product fixture could be scored.',
        budgetStatus: winnerScore?.budgetStatus ?? 'unknown',
        costConfidence: !winnerScore
          ? 'unavailable'
          : winnerScore.isTotalCostComplete
            ? 'complete'
            : winnerScore.effectiveCostInr !== null
              ? 'incomplete'
              : 'unavailable',
        keyReasons: winnerScore
          ? winnerScore.components
              .map((rawComp) => {
                const c = rawComp as unknown as Record<string, unknown>;
                const status = String(c.status ?? '');
                const label = String(c.label ?? '');
                const normScore =
                  typeof c.normalizedScore === 'number'
                    ? c.normalizedScore
                    : typeof c.score === 'number'
                      ? c.score
                      : null;
                const weight =
                  typeof c.normalizedWeight === 'number'
                    ? c.normalizedWeight
                    : typeof c.weight === 'number'
                      ? c.weight
                      : 0;
                const weighted =
                  typeof c.weightedContribution === 'number'
                    ? c.weightedContribution
                    : normScore !== null
                      ? normScore * weight
                      : 0;
                const val =
                  typeof c.rawValue === 'string'
                    ? c.rawValue
                    : typeof c.val === 'string'
                      ? c.val
                      : null;
                return {status, label, normScore, weighted, val};
              })
              .filter((c) => c.status !== 'missing' && c.normScore !== null)
              .sort((a, b) => b.weighted - a.weighted)
              .slice(0, 3)
              .map((c) => `${c.label}: ${c.val ?? `${c.normScore}/100`} (${c.normScore}/100)`)
          : [],
        tradeOffs: [
          ...(winnerScore?.tradeOffs ?? []),
          ...(runnerUp && runnerUp.scoreOutOf100 !== null
            ? [
                `${runnerUp.productTitle ?? `Tab #${runnerUp.tabId}`} scored ${runnerUp.scoreOutOf100}/100 (${runnerUp.coveragePercent}% verified).`,
              ]
            : []),
        ],
        missingDataCaveats: caveats,
        confidenceNote:
          'Demo Mode uses a repeatable scripted turn driver with live deterministic tool execution. Toggle "Send fixtures to real Gemini proxy" to test with live Gemini Flash calls.',
      };

      const serialized = JSON.stringify(finalJson);
      request.onStreamEvent?.({type: 'output_progress', charsReceived: serialized.length});

      return {
        id: 'demo-turn-5',
        model: 'demo-fixture-scripted',
        status: 'completed',
        outputText: serialized,
        steps: [],
      };
    },
  };
}
