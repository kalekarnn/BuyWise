import {
  CATEGORY_DEFINITIONS,
  checkCategoryCompatibility,
  extractCategoryAttributes,
} from '@/src/config/categories';
import {normalizeSpecKey} from '@/src/services/extractors/shared';
import type {
  ProductComparisonResult,
  ProductCostBreakdown,
  ProductDifferenceRow,
} from '@/src/types/comparison';
import type {Product, ProductCategory} from '@/src/types/product';
import {formatInr} from '@/src/utils/currency';
import {calculateTotalCost} from './calculateTotalCost';
import {fail, ok, type AgentToolDefinition} from './types';

export interface CompareProductsInput {
  products: Product[];
  budgetInr?: number | null;
  preferencesText?: string;
  categoryOverride?: ProductCategory | 'auto';
}

function allDistinctNonNull(values: Array<string | null>): boolean {
  const present = values.map((v) => (v ? v.trim().toLowerCase() : null));
  return new Set(present).size > 1;
}

function pickUniqueWinner(
  candidates: Array<{tabId: number; value: number}>,
  mode: 'min' | 'max'
): number | null {
  if (candidates.length < 2) {
    return candidates[0]?.tabId ?? null;
  }
  const sorted = [...candidates].sort((a, b) =>
    mode === 'min' ? a.value - b.value : b.value - a.value
  );
  if (sorted[0].value === sorted[1].value) {
    return null; // Tie — no single factual leader
  }
  return sorted[0].tabId;
}

function formatDeliveryLabel(product: Product): string {
  if (product.deliveryFeeStatus === 'free') return 'Free delivery';
  if (product.deliveryFeeStatus === 'paid' && product.deliveryFeeInr !== null) {
    return formatInr(product.deliveryFeeInr);
  }
  return 'Unknown';
}

function formatDiscountLabel(product: Product): string | null {
  if (
    product.priceInr === null ||
    product.mrpInr === null ||
    product.mrpInr <= product.priceInr
  ) {
    return null;
  }
  const diff = product.mrpInr - product.priceInr;
  const pct = Math.round((diff / product.mrpInr) * 100);
  return `${pct}% (${formatInr(diff)})`;
}

/**
 * Pure structured product comparison returning factual differences without inventing data.
 */
export function compareNormalizedProducts(
  input: CompareProductsInput
): ProductComparisonResult {
  const {products, preferencesText = ''} = input;
  const budgetInr =
    typeof input.budgetInr === 'number' && Number.isFinite(input.budgetInr) && input.budgetInr > 0
      ? input.budgetInr
      : null;

  const costBreakdownsByTabId: Record<number, ProductCostBreakdown> = {};
  const budgetFitByTabId: Record<number, 'within_budget' | 'over_budget' | 'unknown'> = {};

  for (const product of products) {
    const cost = calculateTotalCost({
      priceInr: product.priceInr,
      deliveryFeeInr: product.deliveryFeeInr,
      deliveryFeeStatus: product.deliveryFeeStatus,
    });
    costBreakdownsByTabId[product.tabId] = {
      tabId: product.tabId,
      basePriceInr: cost.basePriceInr,
      deliveryFeeInr: cost.deliveryFeeInr,
      deliveryFeeStatus: cost.deliveryFeeStatus,
      additionalCostsInr: cost.additionalCostsInr,
      knownTotalInr: cost.knownTotalInr,
      totalInr: cost.totalInr,
      isComplete: cost.isComplete,
      incompleteReasons: cost.incompleteReasons,
    };

    const referenceAmount = cost.totalInr ?? cost.knownTotalInr ?? product.priceInr;
    if (budgetInr === null || referenceAmount === null) {
      budgetFitByTabId[product.tabId] = 'unknown';
    } else if (referenceAmount <= budgetInr) {
      budgetFitByTabId[product.tabId] = 'within_budget';
    } else {
      budgetFitByTabId[product.tabId] = 'over_budget';
    }
  }

  const priceCandidates = products
    .filter((p) => p.priceInr !== null)
    .map((p) => ({tabId: p.tabId, value: p.priceInr as number}));
  const lowestKnownPriceTabId = pickUniqueWinner(priceCandidates, 'min');

  const completeTotalCandidates = products
    .map((p) => ({
      tabId: p.tabId,
      value: costBreakdownsByTabId[p.tabId]?.totalInr,
    }))
    .filter((c): c is {tabId: number; value: number} => c.value !== null);
  const lowestKnownTotalTabId =
    completeTotalCandidates.length === products.length
      ? pickUniqueWinner(completeTotalCandidates, 'min')
      : null;

  const ratingCandidates = products
    .filter((p) => p.rating !== null)
    .map((p) => ({tabId: p.tabId, value: p.rating as number}));
  const highestRatingTabId = pickUniqueWinner(ratingCandidates, 'max');

  const rows: ProductDifferenceRow[] = [];

  const pushRow = (
    field: string,
    label: string,
    category: ProductDifferenceRow['category'],
    getter: (p: Product) => string | null,
    highlightTabId: number | null = null,
    highlightNote: string | null = null
  ) => {
    const valuesByTabId: Record<number, string | null> = {};
    const list: Array<string | null> = [];
    for (const product of products) {
      const val = getter(product);
      valuesByTabId[product.tabId] = val;
      list.push(val);
    }
    rows.push({
      field,
      label,
      category,
      valuesByTabId,
      differs: allDistinctNonNull(list),
      highlightTabId,
      highlightNote,
    });
  };

  pushRow(
    'priceInr',
    'Current price',
    'pricing',
    (p) => (p.priceInr !== null ? formatInr(p.priceInr) : null),
    lowestKnownPriceTabId,
    lowestKnownPriceTabId !== null ? 'Lowest price' : null
  );

  pushRow('mrpInr', 'MRP', 'pricing', (p) => (p.mrpInr !== null ? formatInr(p.mrpInr) : null));

  pushRow('discount', 'Savings vs MRP', 'pricing', (p) => formatDiscountLabel(p));

  pushRow('deliveryFeeInr', 'Delivery fee', 'pricing', (p) => formatDeliveryLabel(p));

  pushRow(
    'totalCost',
    'Estimated total',
    'pricing',
    (p) => {
      const cost = costBreakdownsByTabId[p.tabId];
      if (!cost || cost.knownTotalInr === null) return null;
      return cost.isComplete
        ? formatInr(cost.knownTotalInr)
        : `${formatInr(cost.knownTotalInr)} (incomplete)`;
    },
    lowestKnownTotalTabId,
    lowestKnownTotalTabId !== null ? 'Lowest complete total' : null
  );

  pushRow(
    'rating',
    'Rating',
    'rating',
    (p) => (p.rating !== null ? `${p.rating.toFixed(1)} / 5` : null),
    highestRatingTabId,
    highestRatingTabId !== null ? 'Highest rating' : null
  );

  pushRow('reviewCount', 'Reviews', 'rating', (p) =>
    p.reviewCount !== null ? p.reviewCount.toLocaleString('en-IN') : null
  );

  pushRow('availability', 'Availability', 'availability', (p) => p.availability);

  pushRow('category', 'Category', 'spec', (p) => CATEGORY_DEFINITIONS[p.detectedCategory].label);

  pushRow('seller', 'Seller', 'spec', (p) => p.seller);

  pushRow('returnPolicy', 'Return policy', 'warranty', (p) => p.returnPolicy);

  pushRow('modelNumber', 'Model number', 'spec', (p) => p.modelNumber);

  pushRow('warranty', 'Warranty', 'warranty', (p) => p.warranty);

  const compatibility = checkCategoryCompatibility(products, input.categoryOverride);
  const detectedCategoriesByTabId: Record<number, ProductCategory> = {};
  for (const p of products) {
    detectedCategoriesByTabId[p.tabId] = p.detectedCategory;
  }

  // Variant comparison & warnings (size, color, style, availability)
  const variantWarnings: string[] = [];
  const hasAnyVariant = products.some((p) => p.selectedVariant !== null);
  if (hasAnyVariant) {
    pushRow('variantSize', 'Selected size', 'spec', (p) => p.selectedVariant?.size ?? null);
    pushRow('variantColor', 'Selected color', 'spec', (p) => p.selectedVariant?.color ?? null);

    const sizes = products.map((p) => p.selectedVariant?.size?.trim().toLowerCase() ?? null);
    const nonNullSizes = sizes.filter((s): s is string => Boolean(s));
    if (new Set(nonNullSizes).size > 1) {
      variantWarnings.push(
        `Selected sizes differ across products (${products.map((p) => `${p.title ?? `Tab #${p.tabId}`}: ${p.selectedVariant?.size ?? 'unknown'}`).join(' vs ')}).`
      );
    } else if (nonNullSizes.length > 0 && nonNullSizes.length < products.length) {
      variantWarnings.push(
        'Selected size could not be confirmed for every product listing.'
      );
    }

    const colors = products.map((p) => p.selectedVariant?.color?.trim().toLowerCase() ?? null);
    const nonNullColors = colors.filter((c): c is string => Boolean(c));
    if (new Set(nonNullColors).size > 1) {
      variantWarnings.push(
        `Selected colors differ across products (${products.map((p) => `${p.title ?? `Tab #${p.tabId}`}: ${p.selectedVariant?.color ?? 'unknown'}`).join(' vs ')}).`
      );
    }

    for (const p of products) {
      if (p.selectedVariant && !p.selectedVariant.availability) {
        variantWarnings.push(
          `Variant availability is unknown for ${p.title ?? `Tab #${p.tabId}`}.`
        );
      }
    }
  }

  // Category-specific attributes placed before extra general specs
  const activeCategory = compatibility.activeCategory;
  const usedSpecNorms = new Set<string>(['warranty', 'model number', 'seller', 'sold by', 'return policy', 'returns']);

  if (compatibility.areComparable && activeCategory !== 'general') {
    const def = CATEGORY_DEFINITIONS[activeCategory];
    for (const attr of def.attributes) {
      const valuesByTabId: Record<number, string | null> = {};
      const list: Array<string | null> = [];
      for (const product of products) {
        const attrs = extractCategoryAttributes(
          activeCategory,
          product.specifications,
          product.warranty,
          product.selectedVariant
        );
        const val = attrs[attr.label] ?? null;
        valuesByTabId[product.tabId] = val;
        list.push(val);
      }
      for (const alias of attr.aliases) usedSpecNorms.add(alias);
      rows.push({
        field: `cat:${attr.key}`,
        label: attr.label,
        category: 'spec',
        valuesByTabId,
        differs: allDistinctNonNull(list),
        highlightTabId: null,
        highlightNote: null,
      });
    }
  }

  // Build normalized specification union rows for remaining extracted attributes
  const specBucket = new Map<
    string,
    {label: string; count: number; values: Record<number, string | null>}
  >();
  for (const product of products) {
    for (const [key, value] of Object.entries(product.specifications)) {
      const norm = normalizeSpecKey(key);
      if (!norm || usedSpecNorms.has(norm)) continue;
      let bucket = specBucket.get(norm);
      if (!bucket) {
        bucket = {label: key, count: 0, values: {}};
        specBucket.set(norm, bucket);
      }
      if (!(product.tabId in bucket.values)) {
        bucket.values[product.tabId] = value;
        bucket.count += 1;
      }
    }
  }

  const orderedSpecs = Array.from(specBucket.entries())
    .sort((a, b) => {
      if (b[1].count !== a[1].count) return b[1].count - a[1].count;
      return a[1].label.localeCompare(b[1].label);
    })
    .slice(0, activeCategory === 'general' ? 12 : 6);

  for (const [normKey, bucket] of orderedSpecs) {
    const valuesByTabId: Record<number, string | null> = {};
    const list: Array<string | null> = [];
    for (const product of products) {
      const value = bucket.values[product.tabId] ?? null;
      valuesByTabId[product.tabId] = value;
      list.push(value);
    }
    rows.push({
      field: `spec:${normKey}`,
      label: bucket.label,
      category: 'spec',
      valuesByTabId,
      differs: allDistinctNonNull(list),
      highlightTabId: null,
      highlightNote: null,
    });
  }

  // Factual summary bullets grounded strictly in extracted numbers.
  const factualSummary: string[] = [];
  if (priceCandidates.length >= 2) {
    const sortedPrices = [...priceCandidates].sort((a, b) => a.value - b.value);
    const diff = sortedPrices[sortedPrices.length - 1].value - sortedPrices[0].value;
    if (diff > 0) {
      const cheapest = products.find((p) => p.tabId === sortedPrices[0].tabId);
      factualSummary.push(
        `${cheapest?.siteName ?? 'Lowest-priced option'} has the lowest extracted price at ${formatInr(sortedPrices[0].value)} (${formatInr(diff)} below the highest priced option).`
      );
    } else {
      factualSummary.push(
        `All products with extracted prices are listed at the same price (${formatInr(sortedPrices[0].value)}).`
      );
    }
  } else if (priceCandidates.length === 1) {
    factualSummary.push(
      `Only one product had an extractable price (${formatInr(priceCandidates[0].value)}); price difference cannot be computed yet.`
    );
  } else {
    factualSummary.push(
      'Prices could not be extracted from any selected tab; verify those pages in Chrome before comparing costs.'
    );
  }

  const incompleteCostCount = products.filter(
    (p) => !costBreakdownsByTabId[p.tabId]?.isComplete
  ).length;
  if (incompleteCostCount > 0) {
    factualSummary.push(
      `${incompleteCostCount} of ${products.length} products have an incomplete total cost (missing price or unverified delivery fee).`
    );
  }

  if (budgetInr !== null) {
    const withinCount = Object.values(budgetFitByTabId).filter(
      (fit) => fit === 'within_budget'
    ).length;
    const overCount = Object.values(budgetFitByTabId).filter(
      (fit) => fit === 'over_budget'
    ).length;
    factualSummary.push(
      `Against your ${formatInr(budgetInr)} budget: ${withinCount} within budget, ${overCount} over budget, ${products.length - withinCount - overCount} unknown.`
    );
  }

  if (ratingCandidates.length >= 2) {
    const sortedRatings = [...ratingCandidates].sort((a, b) => b.value - a.value);
    const gap = Math.round((sortedRatings[0].value - sortedRatings[1].value) * 100) / 100;
    if (gap > 0) {
      const top = products.find((p) => p.tabId === sortedRatings[0].tabId);
      factualSummary.push(
        `${top?.siteName ?? 'Top-rated option'} holds the highest rating at ${sortedRatings[0].value.toFixed(1)}/5 (+${gap.toFixed(1)} ahead).`
      );
    }
  }

  if (compatibility.warningMessage) {
    factualSummary.unshift(compatibility.warningMessage);
  }
  for (const vw of variantWarnings) {
    factualSummary.push(vw);
  }

  return {
    products,
    activeCategory,
    detectedCategoriesByTabId,
    areCategoriesComparable: compatibility.areComparable,
    categoryWarning: compatibility.warningMessage,
    variantWarnings,
    costBreakdownsByTabId,
    budgetInr,
    preferencesText,
    budgetFitByTabId,
    lowestKnownPriceTabId,
    lowestKnownTotalTabId,
    highestRatingTabId,
    rows,
    factualSummary,
    comparedAt: new Date().toISOString(),
  };
}

export const compareProductsTool: AgentToolDefinition<
  CompareProductsInput,
  ProductComparisonResult
> = {
  name: 'compare_products',
  description:
    'Compares normalized Product objects against optional INR budget and user preferences, returning structured factual differences without inventing missing data.',
  inputSchema: {
    type: 'object',
    properties: {
      products: {type: 'array', description: 'At least two normalized Product objects.'},
      budgetInr: {type: ['number', 'null'], description: 'Optional user budget in INR.'},
      preferencesText: {type: 'string', description: 'Optional user preferences text.'},
    },
    required: ['products'],
  },
  outputSchema: {
    type: 'object',
    properties: {
      products: {type: 'array'},
      costBreakdownsByTabId: {type: 'object'},
      budgetFitByTabId: {type: 'object'},
      rows: {type: 'array'},
      factualSummary: {type: 'array', items: {type: 'string'}},
      comparedAt: {type: 'string'},
    },
    required: ['products', 'costBreakdownsByTabId', 'rows', 'factualSummary', 'comparedAt'],
  },
  async execute(input: CompareProductsInput) {
    if (!Array.isArray(input?.products) || input.products.length < 2) {
      return fail(
        'INSUFFICIENT_PRODUCTS',
        'compare_products requires at least two normalized products to compare.'
      );
    }
    return ok(compareNormalizedProducts(input));
  },
};
