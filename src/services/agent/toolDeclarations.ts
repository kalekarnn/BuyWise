import type {GeminiFunctionToolDeclaration} from '@/src/types/agent';

/**
 * Custom Gemini function tool declarations matching the 7 implemented tools.
 * Uses standard lowercase JSON Schema types required by the Interactions API.
 */
export const BUYWISE_GEMINI_TOOLS: GeminiFunctionToolDeclaration[] = [
  {
    type: 'function',
    name: 'list_shopping_tabs',
    description: 'List selected Amazon India/Flipkart tabs in scope.',
    parameters: {
      type: 'object',
      properties: {
        siteFilter: {type: 'string', enum: ['amazon_in', 'flipkart']},
      },
      required: [],
    },
  },
  {
    type: 'function',
    name: 'extract_product_details',
    description: 'Extract normalized product data, specs, pricing, seller, returns, and category from one tab.',
    parameters: {
      type: 'object',
      properties: {
        tabId: {type: 'integer'},
      },
      required: ['tabId'],
    },
  },
  {
    type: 'function',
    name: 'deep_extract_product_details',
    description: 'Multi-stage DOM extraction (JSON-LD, collapsed sections, safe tab expansion) returning normalized attributes, conflicts, and diagnostics.',
    parameters: {
      type: 'object',
      properties: {
        tabId: {type: 'integer'},
        requiredAttributes: {type: 'array', items: {type: 'string'}},
        maxInteractions: {type: 'integer'},
        skipInteraction: {type: 'boolean'},
      },
      required: ['tabId'],
    },
  },
  {
    type: 'function',
    name: 'inspect_product_specs',
    description: 'Check one tab for specific required spec names; returns found and missing.',
    parameters: {
      type: 'object',
      properties: {
        tabId: {type: 'integer'},
        requiredSpecs: {type: 'array', items: {type: 'string'}},
      },
      required: ['tabId', 'requiredSpecs'],
    },
  },
  {
    type: 'function',
    name: 'calculate_total_cost',
    description: 'Compute INR total from price, delivery, and extras; flags incomplete costs.',
    parameters: {
      type: 'object',
      properties: {
        priceInr: {type: ['number', 'null']},
        deliveryFeeInr: {type: ['number', 'null']},
        deliveryFeeStatus: {type: 'string', enum: ['free', 'paid', 'unknown']},
        additionalCosts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: {type: 'string'},
              amountInr: {type: ['number', 'null']},
            },
            required: ['label', 'amountInr'],
          },
        },
      },
      required: ['priceInr'],
    },
  },
  {
    type: 'function',
    name: 'compare_products',
    description: 'Compare extracted products for category compatibility, variants, costs, and factual differences.',
    parameters: {
      type: 'object',
      properties: {
        tabIds: {type: 'array', items: {type: 'integer'}},
        budgetInr: {type: ['number', 'null']},
        preferencesText: {type: 'string'},
        categoryOverride: {
          type: 'string',
          enum: ['auto', 'electronics', 'clothing', 'footwear', 'home', 'beauty', 'sports', 'general'],
        },
      },
      required: [],
    },
  },
  {
    type: 'function',
    name: 'score_product_fit',
    description: 'Score an extracted product /100 from specs, priorities, and weights without treating missing as zero.',
    parameters: {
      type: 'object',
      properties: {
        tabId: {type: 'integer'},
        priorities: {type: 'array', items: {type: 'string'}},
        weights: {
          type: 'object',
          properties: {
            cost: {type: 'number'},
            performance: {type: 'number'},
            battery: {type: 'number'},
            rating: {type: 'number'},
            warranty: {type: 'number'},
          },
        },
        presetId: {
          type: 'string',
          enum: ['best_value', 'performance', 'battery_life', 'lowest_cost', 'custom'],
        },
        budgetInr: {type: ['number', 'null']},
        categoryOverride: {
          type: 'string',
          enum: ['auto', 'electronics', 'clothing', 'footwear', 'home', 'beauty', 'sports', 'general'],
        },
      },
      required: ['tabId'],
    },
  },
  {
    type: 'function',
    name: 'validate_recommendation',
    description: 'Verify proposed pick, price, budget status, specs, and unsupported claims against tool results.',
    parameters: {
      type: 'object',
      properties: {
        recommendedTabId: {type: ['integer', 'null']},
        claimedPriceInr: {type: ['number', 'null']},
        claimedTotalCostInr: {type: ['number', 'null']},
        claimedDeliveryFeeStatus: {type: 'string', enum: ['free', 'paid', 'unknown']},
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
        claimedPoints: {type: 'array', items: {type: 'string'}},
      },
      required: ['recommendedTabId'],
    },
  },
];

export const ALLOWED_TOOL_NAMES = new Set<string>(
  BUYWISE_GEMINI_TOOLS.map((tool) => tool.name)
);
