import type {DeliveryFeeStatus} from '@/src/types/product';
import {fail, ok, type AgentToolDefinition} from './types';

export interface AdditionalCostItem {
  label: string;
  /** Numeric cost in INR, or null when the cost is unknown. */
  amountInr: number | null;
}

export interface CalculateTotalCostInput {
  priceInr: number | null;
  deliveryFeeInr?: number | null;
  /** Distinguishes explicit free delivery (0) from unknown delivery (null). */
  deliveryFeeStatus?: DeliveryFeeStatus;
  additionalCosts?: AdditionalCostItem[];
}

export interface CalculateTotalCostOutput {
  basePriceInr: number | null;
  deliveryFeeInr: number | null;
  deliveryFeeStatus: DeliveryFeeStatus;
  additionalCostsInr: AdditionalCostItem[];
  /** Sum of all known non-null components, or null if base price is missing. */
  knownTotalInr: number | null;
  /** Exact total when isComplete is true; null when any required cost is unknown. */
  totalInr: number | null;
  isComplete: boolean;
  incompleteReasons: string[];
}

function roundInr(value: number): number {
  return Math.round(value * 100) / 100;
}

function isValidCost(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

/**
 * Pure total-cost calculator that never conflates unknown fees with zero cost.
 */
export function calculateTotalCost(
  input: CalculateTotalCostInput
): CalculateTotalCostOutput {
  const basePriceInr =
    typeof input.priceInr === 'number' && Number.isFinite(input.priceInr) && input.priceInr > 0
      ? roundInr(input.priceInr)
      : null;

  const incompleteReasons: string[] = [];
  if (basePriceInr === null) {
    incompleteReasons.push('Base product price is missing.');
  }

  let deliveryFeeStatus: DeliveryFeeStatus;
  let deliveryFeeInr: number | null;

  if (input.deliveryFeeStatus === 'free') {
    deliveryFeeStatus = 'free';
    deliveryFeeInr = 0;
  } else if (
    typeof input.deliveryFeeInr === 'number' &&
    isValidCost(input.deliveryFeeInr)
  ) {
    deliveryFeeInr = roundInr(input.deliveryFeeInr);
    deliveryFeeStatus =
      input.deliveryFeeStatus === 'unknown'
        ? 'unknown'
        : deliveryFeeInr === 0
          ? 'free'
          : 'paid';
  } else {
    deliveryFeeStatus = 'unknown';
    deliveryFeeInr = null;
  }

  if (deliveryFeeStatus === 'unknown') {
    incompleteReasons.push('Delivery fee is unknown (not verified as free).');
  }

  const normalizedExtras: AdditionalCostItem[] = (input.additionalCosts ?? []).map((item) => {
    const label = item.label.trim() || 'Additional cost';
    if (typeof item.amountInr === 'number' && isValidCost(item.amountInr)) {
      return {label, amountInr: roundInr(item.amountInr)};
    }
    incompleteReasons.push(`"${label}" cost is unknown.`);
    return {label, amountInr: null};
  });

  if (basePriceInr === null) {
    return {
      basePriceInr: null,
      deliveryFeeInr,
      deliveryFeeStatus,
      additionalCostsInr: normalizedExtras,
      knownTotalInr: null,
      totalInr: null,
      isComplete: false,
      incompleteReasons,
    };
  }

  let knownTotal = basePriceInr;
  if (deliveryFeeInr !== null) {
    knownTotal += deliveryFeeInr;
  }
  for (const extra of normalizedExtras) {
    if (extra.amountInr !== null) {
      knownTotal += extra.amountInr;
    }
  }
  knownTotal = roundInr(knownTotal);

  const isComplete = incompleteReasons.length === 0;

  return {
    basePriceInr,
    deliveryFeeInr,
    deliveryFeeStatus,
    additionalCostsInr: normalizedExtras,
    knownTotalInr: knownTotal,
    totalInr: isComplete ? knownTotal : null,
    isComplete,
    incompleteReasons,
  };
}

export const calculateTotalCostTool: AgentToolDefinition<
  CalculateTotalCostInput,
  CalculateTotalCostOutput
> = {
  name: 'calculate_total_cost',
  description:
    'Calculates the total cost in INR from base price, delivery fee, and additional costs, explicitly indicating whether the total is complete.',
  inputSchema: {
    type: 'object',
    properties: {
      priceInr: {type: ['number', 'null'], description: 'Current selling price in INR.'},
      deliveryFeeInr: {
        type: ['number', 'null'],
        description: 'Known delivery fee in INR (0 only when explicitly free; null when unknown).',
      },
      deliveryFeeStatus: {
        type: 'string',
        enum: ['free', 'paid', 'unknown'],
      },
      additionalCosts: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            label: {type: 'string'},
            amountInr: {type: ['number', 'null']},
          },
        },
      },
    },
    required: ['priceInr'],
  },
  outputSchema: {
    type: 'object',
    properties: {
      basePriceInr: {type: ['number', 'null']},
      deliveryFeeInr: {type: ['number', 'null']},
      deliveryFeeStatus: {type: 'string', enum: ['free', 'paid', 'unknown']},
      knownTotalInr: {type: ['number', 'null']},
      totalInr: {type: ['number', 'null']},
      isComplete: {type: 'boolean'},
      incompleteReasons: {type: 'array', items: {type: 'string'}},
    },
    required: ['isComplete', 'incompleteReasons', 'deliveryFeeStatus'],
  },
  async execute(input: CalculateTotalCostInput) {
    if (
      input?.priceInr !== null &&
      input?.priceInr !== undefined &&
      (typeof input.priceInr !== 'number' || !Number.isFinite(input.priceInr) || input.priceInr < 0)
    ) {
      return fail('INVALID_INPUT', 'priceInr must be a non-negative number or null.');
    }
    if (
      input?.deliveryFeeInr !== null &&
      input?.deliveryFeeInr !== undefined &&
      (typeof input.deliveryFeeInr !== 'number' ||
        !Number.isFinite(input.deliveryFeeInr) ||
        input.deliveryFeeInr < 0)
    ) {
      return fail('INVALID_INPUT', 'deliveryFeeInr must be a non-negative number or null.');
    }
    if (input?.additionalCosts) {
      for (const item of input.additionalCosts) {
        if (
          item.amountInr !== null &&
          (typeof item.amountInr !== 'number' ||
            !Number.isFinite(item.amountInr) ||
            item.amountInr < 0)
        ) {
          return fail(
            'INVALID_INPUT',
            `Additional cost "${item.label}" must be a non-negative number or null.`
          );
        }
      }
    }

    return ok(calculateTotalCost(input));
  },
};
