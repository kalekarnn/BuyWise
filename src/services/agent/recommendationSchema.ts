import type {AgentStructuredRecommendation} from '@/src/types/agent';
import type {ProductComparisonResult} from '@/src/types/comparison';
import type {Product} from '@/src/types/product';

export const RECOMMENDATION_RESPONSE_FORMAT = {
  type: 'text' as const,
  mime_type: 'application/json' as const,
  schema: {
    type: 'object',
    properties: {
      recommendedTabId: {type: ['integer', 'null']},
      recommendedTitle: {type: ['string', 'null']},
      siteName: {type: ['string', 'null']},
      headline: {type: 'string'},
      summary: {type: 'string'},
      budgetStatus: {
        type: 'string',
        enum: ['within_budget', 'over_budget', 'unknown', 'no_budget_set'],
      },
      costConfidence: {
        type: 'string',
        enum: ['complete', 'incomplete', 'unavailable'],
      },
      keyReasons: {type: 'array', items: {type: 'string'}},
      tradeOffs: {type: 'array', items: {type: 'string'}},
      missingDataCaveats: {type: 'array', items: {type: 'string'}},
      confidenceNote: {type: 'string'},
    },
    required: [
      'recommendedTabId',
      'recommendedTitle',
      'siteName',
      'headline',
      'summary',
      'budgetStatus',
      'costConfidence',
      'keyReasons',
      'tradeOffs',
      'missingDataCaveats',
      'confidenceNote',
    ],
  },
};

export type RecommendationValidationResult =
  | {ok: true; recommendation: AgentStructuredRecommendation}
  | {ok: false; errors: string[]};

const VALID_BUDGET_STATUS = new Set(['within_budget', 'over_budget', 'unknown', 'no_budget_set']);
const VALID_COST_CONFIDENCE = new Set(['complete', 'incomplete', 'unavailable']);

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function safeHttpsOrHttp(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Strictly validates Gemini's final structured JSON recommendation.
 * Returns actionable validation errors so the agent loop can retry once
 * instead of silently inventing a fallback recommendation.
 */
export function validateStructuredRecommendation(params: {
  rawText: string;
  extractedByTabId: Map<number, Product>;
  comparison: ProductComparisonResult | null;
  budgetInr: number | null;
}): RecommendationValidationResult {
  const {rawText, extractedByTabId, comparison, budgetInr} = params;
  const trimmed = rawText.trim();

  if (!trimmed) {
    return {
      ok: false,
      errors: ['Final response was empty. Return a valid JSON object matching the schema.'],
    };
  }

  const jsonMatch =
    trimmed.match(/```json\s*([\s\S]*?)\s*```/) ||
    trimmed.match(/(\{[\s\S]*\})/);

  if (!jsonMatch?.[1]) {
    return {
      ok: false,
      errors: ['Final response did not contain a JSON object.'],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonMatch[1]);
  } catch (err) {
    return {
      ok: false,
      errors: [
        `Invalid JSON syntax: ${err instanceof Error ? err.message : 'parse error'}.`,
      ],
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      errors: ['Final JSON payload must be an object.'],
    };
  }

  const record = parsed as Record<string, unknown>;
  const errors: string[] = [];

  if (
    record.recommendedTabId !== null &&
    (typeof record.recommendedTabId !== 'number' || !Number.isInteger(record.recommendedTabId))
  ) {
    errors.push('"recommendedTabId" must be an integer or null.');
  } else if (
    typeof record.recommendedTabId === 'number' &&
    !extractedByTabId.has(record.recommendedTabId)
  ) {
    const allowed = Array.from(extractedByTabId.keys()).join(', ');
    errors.push(
      `"recommendedTabId" (${record.recommendedTabId}) does not match any extracted product tabId ([${allowed}]).`
    );
  }

  if (record.recommendedTitle !== null && typeof record.recommendedTitle !== 'string') {
    errors.push('"recommendedTitle" must be a string or null.');
  }
  if (record.siteName !== null && typeof record.siteName !== 'string') {
    errors.push('"siteName" must be a string or null.');
  }
  if (typeof record.headline !== 'string' || !record.headline.trim()) {
    errors.push('"headline" must be a non-empty string.');
  }
  if (typeof record.summary !== 'string' || !record.summary.trim()) {
    errors.push('"summary" must be a non-empty string.');
  }
  if (typeof record.budgetStatus !== 'string' || !VALID_BUDGET_STATUS.has(record.budgetStatus)) {
    errors.push(
      '"budgetStatus" must be one of: "within_budget", "over_budget", "unknown", "no_budget_set".'
    );
  }
  if (
    typeof record.costConfidence !== 'string' ||
    !VALID_COST_CONFIDENCE.has(record.costConfidence)
  ) {
    errors.push(
      '"costConfidence" must be one of: "complete", "incomplete", "unavailable".'
    );
  }
  if (!isStringArray(record.keyReasons)) {
    errors.push('"keyReasons" must be an array of strings.');
  }
  if (!isStringArray(record.tradeOffs)) {
    errors.push('"tradeOffs" must be an array of strings.');
  }
  if (!isStringArray(record.missingDataCaveats)) {
    errors.push('"missingDataCaveats" must be an array of strings.');
  }
  if (typeof record.confidenceNote !== 'string') {
    errors.push('"confidenceNote" must be a string.');
  }

  if (errors.length > 0) {
    return {ok: false, errors};
  }

  const recommendedTabId = record.recommendedTabId as number | null;
  const recommendedProduct =
    recommendedTabId !== null ? extractedByTabId.get(recommendedTabId) ?? null : null;

  const missingDataCaveats = (record.missingDataCaveats as string[])
    .map((s) => s.trim())
    .filter(Boolean);

  let budgetStatus = record.budgetStatus as AgentStructuredRecommendation['budgetStatus'];
  let costConfidence = record.costConfidence as AgentStructuredRecommendation['costConfidence'];

  let observedPriceInr: number | null = null;
  let knownTotalCostInr: number | null = null;
  let isTotalCostComplete = false;
  let deliveryFeeStatus: AgentStructuredRecommendation['deliveryFeeStatus'] = 'unknown';

  // Hard guard: verify claimed budgetStatus and populate authoritative figures from extracted data.
  if (recommendedProduct) {
    observedPriceInr = recommendedProduct.priceInr;
    deliveryFeeStatus = recommendedProduct.deliveryFeeStatus;

    const cost = comparison?.costBreakdownsByTabId[recommendedProduct.tabId];
    if (cost) {
      knownTotalCostInr = cost.knownTotalInr;
      isTotalCostComplete = cost.isComplete;
      costConfidence = cost.isComplete
        ? 'complete'
        : cost.knownTotalInr !== null
          ? 'incomplete'
          : 'unavailable';
    } else if (recommendedProduct.priceInr === null) {
      knownTotalCostInr = null;
      isTotalCostComplete = false;
      costConfidence = 'unavailable';
    } else if (recommendedProduct.deliveryFeeStatus === 'unknown') {
      knownTotalCostInr = recommendedProduct.priceInr;
      isTotalCostComplete = false;
      costConfidence = 'incomplete';
    } else {
      knownTotalCostInr =
        recommendedProduct.priceInr + (recommendedProduct.deliveryFeeInr ?? 0);
      isTotalCostComplete = true;
      costConfidence = 'complete';
    }

    if (budgetInr === null) {
      budgetStatus = 'no_budget_set';
    } else if (!isTotalCostComplete || costConfidence !== 'complete') {
      if (budgetStatus === 'within_budget') {
        missingDataCaveats.push(
          'Budget status downgraded to unknown because selling price or delivery fee could not be fully verified.'
        );
      }
      budgetStatus = 'unknown';
    }
  } else if (budgetInr === null) {
    budgetStatus = 'no_budget_set';
  } else {
    budgetStatus = 'unknown';
  }

  return {
    ok: true,
    recommendation: {
      recommendedTabId: recommendedProduct?.tabId ?? null,
      recommendedTitle:
        recommendedProduct?.title ??
        (typeof record.recommendedTitle === 'string' ? record.recommendedTitle : null),
      siteName:
        recommendedProduct?.siteName ??
        (typeof record.siteName === 'string' ? record.siteName : null),
      productUrl: safeHttpsOrHttp(recommendedProduct?.url),
      observedPriceInr,
      knownTotalCostInr,
      isTotalCostComplete,
      deliveryFeeStatus,
      headline: (record.headline as string).trim(),
      summary: (record.summary as string).trim(),
      budgetStatus,
      costConfidence,
      keyReasons: (record.keyReasons as string[]).map((s) => s.trim()).filter(Boolean),
      tradeOffs: (record.tradeOffs as string[]).map((s) => s.trim()).filter(Boolean),
      missingDataCaveats: Array.from(new Set(missingDataCaveats)),
      confidenceNote: (record.confidenceNote as string).trim(),
    },
  };
}
