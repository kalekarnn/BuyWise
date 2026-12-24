import type {
  RecommendationCheckItem,
  RecommendationValidationReport,
} from '@/src/types/comparison';
import type {DeliveryFeeStatus, Product} from '@/src/types/product';
import {formatInr} from '@/src/utils/currency';
import {calculateTotalCost} from './calculateTotalCost';
import {matchRequiredSpecs} from './inspectProductSpecs';
import {fail, ok, type AgentToolDefinition} from './types';

export interface ClaimedSpecInput {
  name: string;
  value: string;
}

export interface ValidateRecommendationInput {
  recommendedTabId: number | null;
  selectedTabIds: number[];
  extractedProducts: Product[];
  budgetInr: number | null;
  claimedPriceInr?: number | null;
  claimedTotalCostInr?: number | null;
  claimedDeliveryFeeStatus?: DeliveryFeeStatus | null;
  claimedBudgetStatus?: 'within_budget' | 'over_budget' | 'unknown' | 'no_budget_set' | null;
  claimedSpecs?: ClaimedSpecInput[];
  claimedPoints?: string[];
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim();
}

function extractNumbers(text: string): number[] {
  const matches = text.match(/\d+(?:,\d+)*(?:\.\d+)?/g) ?? [];
  return matches
    .map((m) => Number.parseFloat(m.replace(/,/g, '')))
    .filter((n) => Number.isFinite(n));
}

function parseClaimedInrAmounts(text: string): number[] {
  const amounts: number[] = [];
  const regex = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const val = Number.parseFloat(match[1].replace(/,/g, ''));
    if (Number.isFinite(val)) amounts.push(val);
  }
  return amounts;
}

/**
 * Pure deterministic validator verifying that a proposed recommendation is
 * grounded in user-selected tabs and actual tool results, with accurate budget
 * status and zero unsupported claims.
 */
export function validateRecommendationAgainstEvidence(
  input: ValidateRecommendationInput
): RecommendationValidationReport {
  const {
    recommendedTabId,
    selectedTabIds,
    extractedProducts,
    budgetInr,
    claimedPriceInr,
    claimedTotalCostInr,
    claimedDeliveryFeeStatus,
    claimedBudgetStatus,
    claimedSpecs = [],
    claimedPoints = [],
  } = input;

  const issues: string[] = [];
  const warnings: string[] = [];
  const unsupportedClaims: string[] = [];

  const selectedSet = new Set(selectedTabIds);
  const product =
    recommendedTabId !== null
      ? extractedProducts.find((p) => p.tabId === recommendedTabId) ?? null
      : null;

  // 1. Selected by user check
  let selectedByUser: RecommendationCheckItem;
  if (recommendedTabId === null) {
    selectedByUser = {
      passed: true,
      status: 'warning',
      message: 'No single product recommended (null); acceptable when data is insufficient.',
    };
    warnings.push('Recommendation abstains from picking a product due to limited data.');
  } else if (!selectedSet.has(recommendedTabId)) {
    const msg = `Proposed tabId ${recommendedTabId} was NOT selected by the user (selected: [${selectedTabIds.join(', ')}]).`;
    selectedByUser = {passed: false, status: 'failed', message: msg};
    issues.push(msg);
  } else if (!product) {
    const msg = `Proposed tabId ${recommendedTabId} was selected, but no extracted product data exists for it.`;
    selectedByUser = {passed: false, status: 'failed', message: msg};
    issues.push(msg);
  } else {
    selectedByUser = {
      passed: true,
      status: 'passed',
      message: `Tab #${recommendedTabId} (${product.siteName}) is in the user's selected scope with extracted data.`,
    };
  }

  // Compute authoritative cost facts if product is available
  const costResult = product
    ? calculateTotalCost({
        priceInr: product.priceInr,
        deliveryFeeInr: product.deliveryFeeInr,
        deliveryFeeStatus: product.deliveryFeeStatus,
      })
    : null;

  const authoritativeFacts = product && costResult
    ? {
        priceInr: product.priceInr,
        deliveryFeeInr: product.deliveryFeeInr,
        deliveryFeeStatus: product.deliveryFeeStatus,
        knownTotalCostInr: costResult.knownTotalInr,
        isTotalCostComplete: costResult.isComplete,
      }
    : null;

  let expectedBudgetStatus: RecommendationValidationReport['expectedBudgetStatus'] = 'unknown';
  if (budgetInr === null) {
    expectedBudgetStatus = 'no_budget_set';
  } else if (costResult && costResult.isComplete && costResult.knownTotalInr !== null) {
    expectedBudgetStatus =
      costResult.knownTotalInr <= budgetInr ? 'within_budget' : 'over_budget';
  } else {
    expectedBudgetStatus = 'unknown';
  }

  // 2. Price & cost match check
  let priceMatchesToolResult: RecommendationCheckItem;
  if (!product || !costResult) {
    priceMatchesToolResult = {
      passed: recommendedTabId === null,
      status: recommendedTabId === null ? 'warning' : 'failed',
      message:
        recommendedTabId === null
          ? 'No product selected for price verification.'
          : 'Cannot verify price without extracted product data.',
    };
  } else {
    const priceMismatches: string[] = [];
    if (claimedPriceInr !== undefined) {
      if (claimedPriceInr === null && product.priceInr !== null) {
        priceMismatches.push(
          `Claimed null price, but tool extracted ${formatInr(product.priceInr)}.`
        );
      } else if (
        typeof claimedPriceInr === 'number' &&
        (product.priceInr === null || Math.abs(claimedPriceInr - product.priceInr) > 1)
      ) {
        priceMismatches.push(
          `Claimed price ${formatInr(claimedPriceInr)} does not match extracted price ${product.priceInr !== null ? formatInr(product.priceInr) : 'null'}.`
        );
      }
    }

    if (claimedTotalCostInr !== undefined && typeof claimedTotalCostInr === 'number') {
      if (
        costResult.knownTotalInr === null ||
        Math.abs(claimedTotalCostInr - costResult.knownTotalInr) > 1
      ) {
        priceMismatches.push(
          `Claimed total cost ${formatInr(claimedTotalCostInr)} does not match tool result ${costResult.knownTotalInr !== null ? formatInr(costResult.knownTotalInr) : 'unavailable'}.`
        );
      }
    }

    if (
      claimedDeliveryFeeStatus !== undefined &&
      claimedDeliveryFeeStatus !== null &&
      claimedDeliveryFeeStatus !== product.deliveryFeeStatus
    ) {
      priceMismatches.push(
        `Claimed delivery status "${claimedDeliveryFeeStatus}" conflicts with extracted status "${product.deliveryFeeStatus}".`
      );
    }

    if (priceMismatches.length > 0) {
      const msg = priceMismatches.join(' ');
      priceMatchesToolResult = {passed: false, status: 'failed', message: msg};
      issues.push(msg);
    } else if (!costResult.isComplete) {
      const msg = 'Known price matches tool results, though total cost is incomplete due to missing price or delivery fee.';
      priceMatchesToolResult = {passed: true, status: 'warning', message: msg};
      warnings.push(msg);
    } else {
      priceMatchesToolResult = {
        passed: true,
        status: 'passed',
        message: `Price (${product.priceInr !== null ? formatInr(product.priceInr) : 'n/a'}) and delivery status (${product.deliveryFeeStatus}) match tool results.`,
      };
    }
  }

  // 3. Specifications match check
  let specsMatchToolResult: RecommendationCheckItem;
  if (!product) {
    specsMatchToolResult = {
      passed: recommendedTabId === null,
      status: recommendedTabId === null ? 'warning' : 'failed',
      message:
        recommendedTabId === null
          ? 'No product selected for spec verification.'
          : 'Cannot verify specifications without extracted product data.',
    };
  } else if (claimedSpecs.length === 0) {
    specsMatchToolResult = {
      passed: true,
      status: 'passed',
      message: 'No extra spec claims submitted to verify.',
    };
  } else {
    const specFailures: string[] = [];
    for (const claim of claimedSpecs) {
      const name = claim.name.trim();
      const claimedVal = claim.value.trim();
      if (!name || !claimedVal) continue;

      const inspection = matchRequiredSpecs(product, [name]);
      if (inspection.found.length === 0) {
        const msg = `Claimed spec "${name}: ${claimedVal}" is NOT present in extracted tool results.`;
        specFailures.push(msg);
        unsupportedClaims.push(msg);
        continue;
      }

      const actualVal = inspection.found[0].value ?? '';
      const normActual = normalizeText(actualVal);
      const normClaimed = normalizeText(claimedVal);
      const actualNums = extractNumbers(actualVal);
      const claimedNums = extractNumbers(claimedVal);

      const numbersMatch =
        claimedNums.length === 0 ||
        claimedNums.every((cn) => actualNums.some((an) => Math.abs(an - cn) < 0.01));

      if (!numbersMatch || (!normActual.includes(normClaimed) && !normClaimed.includes(normActual) && claimedNums.length === 0)) {
        const msg = `Claimed "${name}: ${claimedVal}" conflicts with extracted value "${actualVal}".`;
        specFailures.push(msg);
        unsupportedClaims.push(msg);
      }
    }

    if (specFailures.length > 0) {
      const msg = specFailures.join(' ');
      specsMatchToolResult = {passed: false, status: 'failed', message: msg};
      issues.push(msg);
    } else {
      specsMatchToolResult = {
        passed: true,
        status: 'passed',
        message: `All ${claimedSpecs.length} claimed specification(s) match extracted product data.`,
      };
    }
  }

  // 4. Budget status accuracy check
  let budgetStatusAccurate: RecommendationCheckItem;
  if (claimedBudgetStatus === undefined || claimedBudgetStatus === null) {
    budgetStatusAccurate = {
      passed: true,
      status: 'warning',
      message: `No claimed budget status provided; authoritative status is "${expectedBudgetStatus}".`,
    };
  } else if (claimedBudgetStatus !== expectedBudgetStatus) {
    const msg = `Claimed budgetStatus "${claimedBudgetStatus}" is inaccurate; expected "${expectedBudgetStatus}"${budgetInr !== null ? ` for ${formatInr(budgetInr)} budget` : ''}.`;
    budgetStatusAccurate = {passed: false, status: 'failed', message: msg};
    issues.push(msg);
  } else {
    budgetStatusAccurate = {
      passed: true,
      status: 'passed',
      message: `Budget status "${claimedBudgetStatus}" matches verified cost and budget limit.`,
    };
  }

  // 5. Unsupported free-text claims check
  if (product && claimedPoints.length > 0) {
    const allSpecText = `${product.title ?? ''} ${product.warranty ?? ''} ${Object.values(product.specifications).join(' ')}`.toLowerCase();
    const validPrices = new Set<number>(
      [product.priceInr, product.mrpInr, product.deliveryFeeInr, costResult?.knownTotalInr, budgetInr]
        .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
        .map((n) => Math.round(n))
    );

    for (const point of claimedPoints) {
      const lower = point.toLowerCase();

      if (/free\s+(?:delivery|shipping)/i.test(lower) && product.deliveryFeeStatus !== 'free') {
        unsupportedClaims.push(
          `Claimed "free delivery" in "${point}", but extracted deliveryFeeStatus is "${product.deliveryFeeStatus}".`
        );
      }

      if (
        /\b(?:within|under|fits)\s+(?:your\s+)?budget\b/i.test(lower) &&
        expectedBudgetStatus !== 'within_budget'
      ) {
        unsupportedClaims.push(
          `Claimed product is within budget in "${point}", but budget status is "${expectedBudgetStatus}".`
        );
      }

      const mahClaims = Array.from(lower.matchAll(/\b(\d{3,5})\s*mah\b/g)).map((m) => m[1]);
      for (const mah of mahClaims) {
        if (!allSpecText.includes(mah)) {
          unsupportedClaims.push(
            `Claimed "${mah} mAh" in "${point}", which is not verified in extracted product specs.`
          );
        }
      }

      const ramClaims = Array.from(lower.matchAll(/\b(\d{1,3})\s*gb\s*ram\b/g)).map((m) => m[1]);
      for (const ram of ramClaims) {
        const hasRam = new RegExp(`\\b${ram}\\s*gb\\b`, 'i').test(allSpecText);
        if (!hasRam) {
          unsupportedClaims.push(
            `Claimed "${ram} GB RAM" in "${point}", which is not verified in extracted product specs.`
          );
        }
      }

      const inrAmounts = parseClaimedInrAmounts(point);
      for (const amt of inrAmounts) {
        const matched = Array.from(validPrices).some((vp) => Math.abs(vp - amt) <= 1);
        if (!matched) {
          unsupportedClaims.push(
            `Claimed price ${formatInr(amt)} in "${point}", which does not match extracted product price, MRP, delivery, total, or budget.`
          );
        }
      }

      if (
        /\b(?:very\s+comfortable|extremely\s+comfortable|guaranteed\s+durable|ultra\s+durable|true\s+to\s+size|fits\s+perfectly|perfect\s+fit|supreme\s+comfort)\b/i.test(
          lower
        )
      ) {
        unsupportedClaims.push(
          `Subjective claim in "${point}" cannot be verified from listing specifications (comfort, fit quality, and durability must not be invented).`
        );
      }
    }
  }

  const dedupedUnsupported = Array.from(new Set(unsupportedClaims));
  const noUnsupportedClaims: RecommendationCheckItem =
    dedupedUnsupported.length === 0
      ? {
          passed: true,
          status: 'passed',
          message: 'No unsupported or contradicted claims detected.',
        }
      : {
          passed: false,
          status: 'failed',
          message: `Flagged ${dedupedUnsupported.length} unsupported claim(s).`,
        };

  if (dedupedUnsupported.length > 0) {
    for (const c of dedupedUnsupported) {
      if (!issues.includes(c)) issues.push(c);
    }
  }

  const isValid =
    selectedByUser.passed &&
    priceMatchesToolResult.passed &&
    specsMatchToolResult.passed &&
    budgetStatusAccurate.passed &&
    noUnsupportedClaims.passed;

  return {
    tabId: recommendedTabId,
    isValid,
    checks: {
      selectedByUser,
      priceMatchesToolResult,
      specsMatchToolResult,
      budgetStatusAccurate,
      noUnsupportedClaims,
    },
    issues: Array.from(new Set(issues)),
    warnings: Array.from(new Set(warnings)),
    unsupportedClaims: dedupedUnsupported,
    expectedBudgetStatus,
    authoritativeFacts,
  };
}

export const validateRecommendationTool: AgentToolDefinition<
  ValidateRecommendationInput,
  RecommendationValidationReport
> = {
  name: 'validate_recommendation',
  description:
    'Validates a proposed recommendation against user-selected tabs and extracted tool results. Checks tab selection, price/cost accuracy, specification consistency, budget status accuracy, and flags unsupported claims.',
  inputSchema: {
    type: 'object',
    properties: {
      recommendedTabId: {
        type: ['number', 'null'],
        description: 'Proposed product tabId inside the selected scope, or null.',
      },
      claimedPriceInr: {type: ['number', 'null']},
      claimedTotalCostInr: {type: ['number', 'null']},
      claimedDeliveryFeeStatus: {
        type: 'string',
        enum: ['free', 'paid', 'unknown'],
      },
      claimedBudgetStatus: {
        type: 'string',
        enum: ['within_budget', 'over_budget', 'unknown', 'no_budget_set'],
      },
      claimedSpecs: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: {type: 'string'},
            value: {type: 'string'},
          },
          required: ['name', 'value'],
        },
      },
      claimedPoints: {
        type: 'array',
        items: {type: 'string'},
        description: 'Draft headline, summary, and bullet claims to audit for unsupported statements.',
      },
    },
    required: ['recommendedTabId'],
  },
  outputSchema: {
    type: 'object',
    properties: {
      isValid: {type: 'boolean'},
      checks: {type: 'object'},
      issues: {type: 'array'},
      warnings: {type: 'array'},
      unsupportedClaims: {type: 'array'},
      expectedBudgetStatus: {type: 'string'},
    },
    required: ['isValid', 'checks', 'issues', 'unsupportedClaims', 'expectedBudgetStatus'],
  },
  async execute(input: ValidateRecommendationInput) {
    if (!Array.isArray(input?.selectedTabIds)) {
      return fail('INVALID_INPUT', 'selectedTabIds array is required.');
    }
    return ok(validateRecommendationAgainstEvidence(input));
  },
};
