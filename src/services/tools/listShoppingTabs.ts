import {querySupportedTabs, type ExtensionRuntimeMode} from '@/src/services/tabs';
import type {ProductTab, SkippedSiteTab} from '@/src/types/product';
import {fail, ok, type AgentToolDefinition} from './types';

export interface ListShoppingTabsInput {
  siteFilter?: 'amazon_in' | 'flipkart';
  includeSkipped?: boolean;
}

export interface ListShoppingTabsOutput {
  runtime: ExtensionRuntimeMode;
  products: ProductTab[];
  skippedTabs: SkippedSiteTab[];
  totalFound: number;
}

export const listShoppingTabsTool: AgentToolDefinition<
  ListShoppingTabsInput,
  ListShoppingTabsOutput
> = {
  name: 'list_shopping_tabs',
  description:
    'Returns currently open supported Amazon India and Flipkart product tabs, optionally filtered by site.',
  inputSchema: {
    type: 'object',
    properties: {
      siteFilter: {
        type: 'string',
        enum: ['amazon_in', 'flipkart'],
        description: 'Optional site identifier to filter results.',
      },
      includeSkipped: {
        type: 'boolean',
        description: 'Whether to include non-product pages on supported shopping domains.',
      },
    },
    required: [],
  },
  outputSchema: {
    type: 'object',
    properties: {
      runtime: {type: 'string', enum: ['chrome-extension', 'browser-preview']},
      products: {type: 'array'},
      skippedTabs: {type: 'array'},
      totalFound: {type: 'number'},
    },
    required: ['runtime', 'products', 'skippedTabs', 'totalFound'],
  },
  async execute(input: ListShoppingTabsInput = {}) {
    if (
      input.siteFilter !== undefined &&
      input.siteFilter !== 'amazon_in' &&
      input.siteFilter !== 'flipkart'
    ) {
      return fail(
        'INVALID_INPUT',
        'Invalid siteFilter. Use "amazon_in" or "flipkart".'
      );
    }

    try {
      const result = await querySupportedTabs();
      const filteredProducts = input.siteFilter
        ? result.products.filter((tab) => tab.siteId === input.siteFilter)
        : result.products;
      const filteredSkipped = input.includeSkipped
        ? input.siteFilter
          ? result.skippedTabs.filter((tab) => tab.siteId === input.siteFilter)
          : result.skippedTabs
        : [];

      return ok({
        runtime: result.runtime,
        products: filteredProducts,
        skippedTabs: filteredSkipped,
        totalFound: filteredProducts.length,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to query open browser tabs.';
      return fail('EXTRACTION_FAILED', `Failed to list shopping tabs: ${message}`);
    }
  },
};
