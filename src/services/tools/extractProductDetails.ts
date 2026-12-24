import {extractProductFromTab} from '@/src/services/extractors';
import type {Product} from '@/src/types/product';
import {fail, ok, type AgentToolDefinition} from './types';

export interface ExtractProductDetailsInput {
  tabId: number;
}

export interface ExtractProductDetailsOutput {
  product: Product;
}

export const extractProductDetailsTool: AgentToolDefinition<
  ExtractProductDetailsInput,
  ExtractProductDetailsOutput
> = {
  name: 'extract_product_details',
  description:
    'Extracts and normalizes product details from an open Amazon India or Flipkart product tab using DOM extraction.',
  inputSchema: {
    type: 'object',
    properties: {
      tabId: {
        type: 'number',
        description: 'Chrome tab ID of an open supported product detail page.',
      },
    },
    required: ['tabId'],
  },
  outputSchema: {
    type: 'object',
    properties: {
      product: {
        type: 'object',
        description: 'Normalized Product object with null for missing values and missingFields list.',
      },
    },
    required: ['product'],
  },
  async execute(input: ExtractProductDetailsInput) {
    if (!Number.isInteger(input?.tabId) || input.tabId <= 0) {
      return fail(
        'INVALID_INPUT',
        'A valid positive integer tabId is required for extract_product_details.'
      );
    }

    const outcome = await extractProductFromTab(input.tabId);
    if (!outcome.ok) {
      return fail(outcome.failure.code, outcome.failure.message);
    }

    return ok({product: outcome.product});
  },
};
