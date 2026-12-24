import {extractProductFromTab} from '@/src/services/extractors';
import {normalizeSpecKey} from '@/src/services/extractors/shared';
import type {Product} from '@/src/types/product';
import {fail, ok, type AgentToolDefinition} from './types';

export interface InspectProductSpecsInput {
  tabId: number;
  requiredSpecs: string[];
  /** Optional already-extracted product to inspect without re-scripting the tab. */
  cachedProduct?: Product;
}

export interface SpecInspectionEntry {
  requestedName: string;
  matchedKey: string | null;
  value: string | null;
}

export interface InspectProductSpecsOutput {
  tabId: number;
  productTitle: string | null;
  found: SpecInspectionEntry[];
  missing: string[];
  totalRequested: number;
  totalFound: number;
}

const SPEC_ALIASES: Record<string, string[]> = {
  battery: ['battery', 'battery capacity', 'battery life', 'cell capacity'],
  ram: ['ram', 'memory', 'installed ram', 'system memory'],
  storage: ['storage', 'internal storage', 'rom', 'hard disk size', 'ssd capacity', 'memory storage capacity'],
  processor: ['processor', 'cpu', 'chipset', 'cpu model', 'processor type'],
  display: ['display', 'screen size', 'display size', 'display type', 'resolution'],
  weight: ['weight', 'item weight'],
  warranty: ['warranty', 'warranty summary', 'manufacturer warranty'],
  camera: ['camera', 'primary camera', 'rear camera', 'camera description'],
  model: ['model', 'model number', 'model name', 'item model number'],
  charging: ['charging', 'fast charging', 'charger'],
  fabric: ['fabric', 'fabric type', 'composition', 'material composition'],
  material: ['material', 'outer material', 'upper material', 'body material', 'primary material', 'material type'],
  size: ['size', 'shoe size', 'uk size', 'apparel size', 'selected size'],
  fit: ['fit', 'fit type', 'silhouette'],
  pattern: ['pattern', 'print', 'design', 'pattern type'],
  care: ['care instructions', 'wash care', 'washing instructions', 'care'],
  closure: ['closure', 'closure type', 'fastening'],
  sole: ['sole', 'sole material', 'outsole', 'insole'],
  intended_use: ['intended use', 'occasion', 'activity', 'sport', 'ideal for'],
  dimensions: ['dimensions', 'product dimensions', 'item dimensions', 'item dimensions lxwxh'],
  capacity: ['capacity', 'volume', 'jar capacity', 'storage capacity', 'item volume'],
  compatibility: ['compatibility', 'compatible devices', 'compatible with', 'surface recommendation', 'wattage'],
  color: ['color', 'colour', 'shade'],
  seller: ['seller', 'sold by', 'merchant'],
  return_policy: ['return policy', 'returns', 'replacement policy'],
};

function resolveSearchTerms(requestedName: string): string[] {
  const normalized = normalizeSpecKey(requestedName);
  const terms = new Set<string>([normalized]);
  for (const [canonical, aliases] of Object.entries(SPEC_ALIASES)) {
    if (normalized === canonical || aliases.includes(normalized)) {
      terms.add(canonical);
      for (const alias of aliases) {
        terms.add(alias);
      }
    }
  }
  return Array.from(terms);
}

/**
 * Pure helper to match requested specification names against a normalized Product.
 */
export function matchRequiredSpecs(
  product: Product,
  requiredSpecs: string[]
): InspectProductSpecsOutput {
  const specEntries = Object.entries(product.specifications).map(([key, value]) => ({
    key,
    normalizedKey: normalizeSpecKey(key),
    value,
  }));

  const found: SpecInspectionEntry[] = [];
  const missing: string[] = [];

  for (const rawName of requiredSpecs) {
    const requestedName = rawName.trim();
    if (!requestedName) continue;
    const normalizedReq = normalizeSpecKey(requestedName);

    // First check dedicated top-level Product fields when directly requested.
    if ((normalizedReq === 'warranty' || normalizedReq === 'warranty summary') && product.warranty) {
      found.push({requestedName, matchedKey: 'warranty', value: product.warranty});
      continue;
    }
    if ((normalizedReq === 'model' || normalizedReq === 'model number') && product.modelNumber) {
      found.push({requestedName, matchedKey: 'modelNumber', value: product.modelNumber});
      continue;
    }

    const searchTerms = resolveSearchTerms(requestedName);

    // Pass 1: exact normalized match against key or alias
    let matched = specEntries.find((entry) =>
      searchTerms.includes(entry.normalizedKey)
    );

    // Pass 2: substring containment match (prefer shorter keys for specificity)
    if (!matched) {
      const partialMatches = specEntries
        .filter((entry) =>
          searchTerms.some(
            (term) =>
              term.length >= 3 &&
              (entry.normalizedKey.includes(term) || term.includes(entry.normalizedKey))
          )
        )
        .sort((a, b) => a.normalizedKey.length - b.normalizedKey.length);
      matched = partialMatches[0];
    }

    if (matched) {
      found.push({
        requestedName,
        matchedKey: matched.key,
        value: matched.value,
      });
    } else {
      missing.push(requestedName);
    }
  }

  return {
    tabId: product.tabId,
    productTitle: product.title,
    found,
    missing,
    totalRequested: found.length + missing.length,
    totalFound: found.length,
  };
}

export const inspectProductSpecsTool: AgentToolDefinition<
  InspectProductSpecsInput,
  InspectProductSpecsOutput
> = {
  name: 'inspect_product_specs',
  description:
    'Checks an extracted product tab for a required list of specification names and returns found and missing values.',
  inputSchema: {
    type: 'object',
    properties: {
      tabId: {type: 'number', description: 'Target Chrome tab ID.'},
      requiredSpecs: {
        type: 'array',
        items: {type: 'string'},
        description: 'Specification names to verify (e.g. ["Battery", "RAM", "Warranty"]).',
      },
    },
    required: ['tabId', 'requiredSpecs'],
  },
  outputSchema: {
    type: 'object',
    properties: {
      tabId: {type: 'number'},
      productTitle: {type: ['string', 'null']},
      found: {type: 'array'},
      missing: {type: 'array'},
      totalRequested: {type: 'number'},
      totalFound: {type: 'number'},
    },
    required: ['tabId', 'found', 'missing', 'totalRequested', 'totalFound'],
  },
  async execute(input: InspectProductSpecsInput) {
    if (!Number.isInteger(input?.tabId) || input.tabId <= 0) {
      return fail('INVALID_INPUT', 'A valid positive integer tabId is required.');
    }

    const cleanedSpecs = Array.isArray(input.requiredSpecs)
      ? input.requiredSpecs.map((s) => String(s).trim()).filter(Boolean)
      : [];

    if (cleanedSpecs.length === 0) {
      return fail(
        'INVALID_INPUT',
        'Provide at least one specification name in requiredSpecs.'
      );
    }

    if (input.cachedProduct && input.cachedProduct.tabId === input.tabId) {
      return ok(matchRequiredSpecs(input.cachedProduct, cleanedSpecs));
    }

    const outcome = await extractProductFromTab(input.tabId);
    if (!outcome.ok) {
      return fail(outcome.failure.code, outcome.failure.message);
    }

    return ok(matchRequiredSpecs(outcome.product, cleanedSpecs));
  },
};
