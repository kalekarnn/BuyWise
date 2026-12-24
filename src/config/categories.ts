import type {ProductCategory} from '@/src/types/product';
import type {PreferencePresetId, ScoringWeights} from './preferencePresets';

export interface CategoryAttributeDef {
  key: string;
  label: string;
  aliases: string[];
}

export interface CategoryPreferenceOption {
  id: PreferencePresetId;
  label: string;
  shortDescription: string;
  promptHint: string;
  weights: ScoringWeights;
}

export interface CategoryDefinition {
  id: ProductCategory;
  label: string;
  attributes: CategoryAttributeDef[];
  presetOptions: CategoryPreferenceOption[];
  weightLabels: {
    cost: string;
    performance: string;
    battery: string;
    rating: string;
    warranty: string;
  };
  subjectiveDisclaimer: string | null;
}

export const CATEGORY_DEFINITIONS: Record<ProductCategory, CategoryDefinition> = {
  electronics: {
    id: 'electronics',
    label: 'Electronics',
    attributes: [
      {key: 'processor', label: 'Processor', aliases: ['processor', 'cpu', 'chipset', 'cpu model', 'processor type', 'processor brand']},
      {key: 'ram', label: 'RAM', aliases: ['ram', 'memory', 'installed ram', 'system memory', 'ram memory installed size']},
      {key: 'storage', label: 'Storage', aliases: ['storage', 'internal storage', 'rom', 'ssd capacity', 'hard disk size', 'memory storage capacity', 'ssd']},
      {key: 'battery', label: 'Battery', aliases: ['battery', 'battery capacity', 'battery life', 'cell capacity', 'battery power rating']},
      {key: 'display', label: 'Display', aliases: ['display', 'screen size', 'display size', 'display type', 'resolution', 'standing screen display size']},
    ],
    presetOptions: [
      {
        id: 'best_value',
        label: 'Best value',
        shortDescription: 'Balanced cost, specs, battery, rating, and warranty.',
        promptHint: 'Prioritize overall value for money within budget.',
        weights: {cost: 30, performance: 25, battery: 20, rating: 15, warranty: 10},
      },
      {
        id: 'performance',
        label: 'Performance',
        shortDescription: 'Focuses on processor, RAM, and storage.',
        promptHint: 'Prioritize performance (processor, RAM, storage) over lowest price.',
        weights: {cost: 20, performance: 45, battery: 10, rating: 15, warranty: 10},
      },
      {
        id: 'battery_life',
        label: 'Battery life',
        shortDescription: 'Prioritizes listed battery capacity and endurance.',
        promptHint: 'Prioritize battery life over performance.',
        weights: {cost: 20, performance: 15, battery: 45, rating: 10, warranty: 10},
      },
      {
        id: 'lowest_cost',
        label: 'Lowest cost',
        shortDescription: 'Maximizes budget savings with verified total cost.',
        promptHint: 'Minimize verified total cost including delivery fees.',
        weights: {cost: 55, performance: 10, battery: 10, rating: 15, warranty: 10},
      },
    ],
    weightLabels: {
      cost: 'Cost & budget',
      performance: 'Performance (CPU/RAM/SSD)',
      battery: 'Battery life',
      rating: 'User rating',
      warranty: 'Warranty',
    },
    subjectiveDisclaimer: null,
  },
  clothing: {
    id: 'clothing',
    label: 'Clothing',
    attributes: [
      {key: 'fabric', label: 'Fabric', aliases: ['fabric', 'material', 'composition', 'fabric type', 'material composition']},
      {key: 'size', label: 'Size', aliases: ['size', 'selected size', 'apparel size', 'garment size']},
      {key: 'fit', label: 'Fit', aliases: ['fit', 'fit type', 'silhouette']},
      {key: 'pattern', label: 'Pattern', aliases: ['pattern', 'print', 'design', 'pattern type']},
      {key: 'care', label: 'Care instructions', aliases: ['care instructions', 'wash care', 'care', 'washing instructions']},
    ],
    presetOptions: [
      {
        id: 'best_value',
        label: 'Best value',
        shortDescription: 'Balances cost, listed fabric/fit details, ratings, and return policy.',
        promptHint: 'Prioritize best value with clear fabric, size, and return policy details.',
        weights: {cost: 35, performance: 25, battery: 10, rating: 20, warranty: 10},
      },
      {
        id: 'performance',
        label: 'Attribute completeness',
        shortDescription: 'Favors listings with verified fabric, fit, pattern, and care info.',
        promptHint: 'Prioritize clearly specified fabric, fit, pattern, and care instructions.',
        weights: {cost: 15, performance: 45, battery: 15, rating: 15, warranty: 10},
      },
      {
        id: 'battery_life',
        label: 'Variant & returns',
        shortDescription: 'Prioritizes verified size/color stock and return policy.',
        promptHint: 'Prioritize verified size availability and clear return policy.',
        weights: {cost: 20, performance: 15, battery: 35, rating: 10, warranty: 20},
      },
      {
        id: 'lowest_cost',
        label: 'Lowest cost',
        shortDescription: 'Maximizes budget savings with verified total cost.',
        promptHint: 'Minimize total verified cost including delivery fees.',
        weights: {cost: 55, performance: 10, battery: 10, rating: 15, warranty: 10},
      },
    ],
    weightLabels: {
      cost: 'Cost & budget',
      performance: 'Fabric, fit & care info',
      battery: 'Variant & stock',
      rating: 'User rating',
      warranty: 'Return / warranty',
    },
    subjectiveDisclaimer:
      'Comfort, softness, breathability, and actual fit cannot be inferred from listing specs and are not scored.',
  },
  footwear: {
    id: 'footwear',
    label: 'Footwear',
    attributes: [
      {key: 'size', label: 'Size', aliases: ['size', 'shoe size', 'uk size', 'india size', 'selected size']},
      {key: 'material', label: 'Material', aliases: ['material', 'outer material', 'upper material', 'material type']},
      {key: 'closure', label: 'Closure', aliases: ['closure', 'closure type', 'fastening', 'lace']},
      {key: 'sole', label: 'Sole', aliases: ['sole', 'sole material', 'outsole', 'insole']},
      {key: 'intended_use', label: 'Intended use', aliases: ['intended use', 'occasion', 'activity', 'sport', 'ideal for', 'type']},
    ],
    presetOptions: [
      {
        id: 'best_value',
        label: 'Best value',
        shortDescription: 'Balances verified price, shoe specs, ratings, and return policy.',
        promptHint: 'Prioritize best value footwear with clear material, sole, and return policy.',
        weights: {cost: 35, performance: 25, battery: 10, rating: 20, warranty: 10},
      },
      {
        id: 'performance',
        label: 'Spec completeness',
        shortDescription: 'Favors listings with verified material, closure, sole, and intended use.',
        promptHint: 'Prioritize verified material, closure, sole, and intended use matching my activity.',
        weights: {cost: 15, performance: 45, battery: 15, rating: 15, warranty: 10},
      },
      {
        id: 'battery_life',
        label: 'Variant & returns',
        shortDescription: 'Prioritizes confirmed size/color availability and return terms.',
        promptHint: 'Prioritize verified size/color stock and clear return/warranty policy.',
        weights: {cost: 20, performance: 15, battery: 35, rating: 10, warranty: 20},
      },
      {
        id: 'lowest_cost',
        label: 'Lowest cost',
        shortDescription: 'Maximizes budget savings with verified total cost.',
        promptHint: 'Minimize total verified cost including delivery fees.',
        weights: {cost: 55, performance: 10, battery: 10, rating: 15, warranty: 10},
      },
    ],
    weightLabels: {
      cost: 'Cost & budget',
      performance: 'Material, sole & specs',
      battery: 'Variant & stock',
      rating: 'User rating',
      warranty: 'Return / warranty',
    },
    subjectiveDisclaimer:
      'Cushioning comfort, true-to-size fit, and real-world durability are subjective and are never invented from a listing.',
  },
  home: {
    id: 'home',
    label: 'Home & kitchen',
    attributes: [
      {key: 'dimensions', label: 'Dimensions', aliases: ['dimensions', 'product dimensions', 'item dimensions', 'size', 'item dimensions lxwxh']},
      {key: 'material', label: 'Material', aliases: ['material', 'body material', 'primary material', 'material type']},
      {key: 'capacity', label: 'Capacity', aliases: ['capacity', 'volume', 'jar capacity', 'storage capacity', 'item volume']},
      {key: 'compatibility', label: 'Compatibility', aliases: ['compatibility', 'compatible devices', 'compatible with', 'surface recommendation', 'fuel type', 'power source', 'wattage']},
    ],
    presetOptions: [
      {
        id: 'best_value',
        label: 'Best value',
        shortDescription: 'Balances cost, dimensions/capacity details, rating, and warranty.',
        promptHint: 'Prioritize best overall value with verified dimensions, material, and warranty.',
        weights: {cost: 30, performance: 25, battery: 10, rating: 20, warranty: 15},
      },
      {
        id: 'performance',
        label: 'Specs & compatibility',
        shortDescription: 'Favors listings with verified dimensions, material, capacity, and compatibility.',
        promptHint: 'Prioritize verified dimensions, material, capacity, and compatibility.',
        weights: {cost: 15, performance: 45, battery: 10, rating: 15, warranty: 15},
      },
      {
        id: 'battery_life',
        label: 'Warranty & returns',
        shortDescription: 'Emphasizes verified warranty length and return policy.',
        promptHint: 'Prioritize longer warranty and clear return policy.',
        weights: {cost: 20, performance: 15, battery: 15, rating: 15, warranty: 35},
      },
      {
        id: 'lowest_cost',
        label: 'Lowest cost',
        shortDescription: 'Maximizes budget savings with verified total cost.',
        promptHint: 'Minimize verified total cost including delivery fees.',
        weights: {cost: 55, performance: 10, battery: 10, rating: 15, warranty: 10},
      },
    ],
    weightLabels: {
      cost: 'Cost & budget',
      performance: 'Dimensions, material & fit',
      battery: 'Availability & variant',
      rating: 'User rating',
      warranty: 'Warranty & returns',
    },
    subjectiveDisclaimer:
      'Build durability and aesthetic appeal cannot be verified from listing text alone and are not invented.',
  },
  beauty: {
    id: 'beauty',
    label: 'Beauty & personal care',
    attributes: [
      {key: 'skin_type', label: 'Skin type', aliases: ['skin type', 'hair type', 'suitable for', 'ideal for']},
      {key: 'ingredients', label: 'Ingredients', aliases: ['ingredients', 'key ingredients', 'active ingredients', 'composition']},
      {key: 'volume', label: 'Net quantity', aliases: ['volume', 'net volume', 'net quantity', 'item volume', 'quantity', 'weight']},
      {key: 'spf', label: 'SPF', aliases: ['spf', 'sun protection factor', 'spf rating']},
      {key: 'finish', label: 'Finish / Form', aliases: ['item form', 'form', 'finish', 'texture', 'product form']},
      {key: 'fragrance', label: 'Fragrance', aliases: ['scent', 'fragrance', 'flavor']},
    ],
    presetOptions: [
      {
        id: 'best_value',
        label: 'Best value',
        shortDescription: 'Balances cost per quantity, ingredients clarity, rating, and expiry/return info.',
        promptHint: 'Prioritize best value with clearly listed ingredients and net quantity.',
        weights: {cost: 35, performance: 25, battery: 10, rating: 20, warranty: 10},
      },
      {
        id: 'performance',
        label: 'Ingredient clarity',
        shortDescription: 'Favors listings with full ingredients, skin/hair type, and form details.',
        promptHint: 'Prioritize listings with verified ingredients, skin type, and SPF/form details.',
        weights: {cost: 15, performance: 45, battery: 10, rating: 20, warranty: 10},
      },
      {
        id: 'lowest_cost',
        label: 'Lowest cost',
        shortDescription: 'Maximizes budget savings with verified total cost.',
        promptHint: 'Minimize verified total cost including delivery fees.',
        weights: {cost: 55, performance: 10, battery: 10, rating: 15, warranty: 10},
      },
    ],
    weightLabels: {
      cost: 'Cost & quantity',
      performance: 'Ingredients & spec clarity',
      battery: 'Availability & variant',
      rating: 'User rating',
      warranty: 'Shelf life / returns',
    },
    subjectiveDisclaimer:
      'Skin compatibility, scent appeal, and real-world efficacy are subjective and cannot be verified from listing text alone.',
  },
  sports: {
    id: 'sports',
    label: 'Sports & fitness',
    attributes: [
      {key: 'material', label: 'Material', aliases: ['material', 'material type', 'frame material', 'outer material']},
      {key: 'weight', label: 'Weight', aliases: ['weight', 'item weight', 'resistance weight', 'net weight']},
      {key: 'dimensions', label: 'Dimensions', aliases: ['dimensions', 'product dimensions', 'item dimensions', 'size']},
      {key: 'intended_use', label: 'Intended use', aliases: ['sport', 'activity', 'intended use', 'exercise type', 'ideal for']},
      {key: 'capacity', label: 'Capacity / Resistance', aliases: ['capacity', 'max weight capacity', 'maximum weight recommendation', 'resistance level', 'tension level']},
    ],
    presetOptions: [
      {
        id: 'best_value',
        label: 'Best value',
        shortDescription: 'Balances verified price, material/weight specs, rating, and warranty.',
        promptHint: 'Prioritize best value sports/fitness gear with verified material and dimensions.',
        weights: {cost: 30, performance: 25, battery: 10, rating: 20, warranty: 15},
      },
      {
        id: 'performance',
        label: 'Spec completeness',
        shortDescription: 'Favors listings with clear weight, material, capacity, and intended sport.',
        promptHint: 'Prioritize clearly specified material, weight capacity, and dimensions.',
        weights: {cost: 15, performance: 45, battery: 10, rating: 15, warranty: 15},
      },
      {
        id: 'lowest_cost',
        label: 'Lowest cost',
        shortDescription: 'Maximizes budget savings with verified total cost.',
        promptHint: 'Minimize verified total cost including delivery fees.',
        weights: {cost: 55, performance: 10, battery: 10, rating: 15, warranty: 10},
      },
    ],
    weightLabels: {
      cost: 'Cost & budget',
      performance: 'Material, weight & specs',
      battery: 'Availability & size',
      rating: 'User rating',
      warranty: 'Warranty & returns',
    },
    subjectiveDisclaimer:
      'Grip feel, comfort, and long-term durability are subjective and are never invented from a listing.',
  },
  general: {
    id: 'general',
    label: 'General / Unknown',
    attributes: [],
    presetOptions: [
      {
        id: 'best_value',
        label: 'Best value',
        shortDescription: 'Balances verified price, listed details, rating, and policy.',
        promptHint: 'Prioritize factual value for money using the extracted page attributes.',
        weights: {cost: 35, performance: 20, battery: 10, rating: 20, warranty: 15},
      },
      {
        id: 'performance',
        label: 'Detail completeness',
        shortDescription: 'Favors listings with more verified specifications.',
        promptHint: 'Prioritize products with clearly documented specifications.',
        weights: {cost: 20, performance: 40, battery: 10, rating: 15, warranty: 15},
      },
      {
        id: 'lowest_cost',
        label: 'Lowest cost',
        shortDescription: 'Maximizes budget savings with verified total cost.',
        promptHint: 'Minimize verified total cost including delivery fees.',
        weights: {cost: 55, performance: 10, battery: 10, rating: 15, warranty: 10},
      },
    ],
    weightLabels: {
      cost: 'Cost & budget',
      performance: 'Extracted spec details',
      battery: 'Availability & variant',
      rating: 'User rating',
      warranty: 'Warranty & returns',
    },
    subjectiveDisclaimer:
      'Category could not be confirmed automatically; BuyWise compares only explicitly listed attributes without inventing subjective qualities.',
  },
};

export const CATEGORY_LIST: CategoryDefinition[] = [
  CATEGORY_DEFINITIONS.electronics,
  CATEGORY_DEFINITIONS.clothing,
  CATEGORY_DEFINITIONS.footwear,
  CATEGORY_DEFINITIONS.home,
  CATEGORY_DEFINITIONS.beauty,
  CATEGORY_DEFINITIONS.sports,
  CATEGORY_DEFINITIONS.general,
];

function normKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Deterministically detects a product category from title, URL, breadcrumbs, and spec keys.
 * Checks footwear before clothing to prevent generic material words from misclassifying shoes.
 */
export function detectProductCategory(params: {
  title?: string | null;
  url?: string | null;
  breadcrumbsText?: string | null;
  specifications?: Record<string, string>;
}): ProductCategory {
  const titleUrl = `${params.title ?? ''} ${params.breadcrumbsText ?? ''} ${params.url ?? ''}`.toLowerCase();
  const specKeys = Object.keys(params.specifications ?? {})
    .map((k) => normKey(k))
    .join(' ');
  const specValues = Object.values(params.specifications ?? {})
    .join(' ')
    .toLowerCase();
  const combined = `${titleUrl} ${specKeys}`;

  // 1. Footwear (checked before clothing)
  if (
    /\b(?:running shoes?|sports shoes?|walking shoes?|casual shoes?|formal shoes?|shoes?|sneakers?|sandals?|slippers?|flip[- ]?flops?|boots?|loafers?|heels?|flats?|cleats?|footwear|clogs?)\b/i.test(
      titleUrl
    ) ||
    /\b(?:sole material|outsole|closure type|heel type|shoe width|uk size)\b/i.test(specKeys)
  ) {
    return 'footwear';
  }

  // 2. Electronics
  if (
    /\b(?:laptops?|smartphones?|mobiles?|phones?|tablets?|ipad|macbook|notebook|desktop|monitor|headphones?|earbuds?|tws|smartwatch|camera|ssd|ram|gpu|graphics card|router|keyboard|mouse|power bank|charger|speaker|television|smart tv|5g)\b/i.test(
      titleUrl
    ) ||
    /\b(?:processor|ram|internal storage|battery capacity|mah|snapdragon|ryzen|intel core|display size|screen size|operating system)\b/i.test(
      `${specKeys} ${specValues}`
    )
  ) {
    return 'electronics';
  }

  // 3. Beauty & personal care
  if (
    /\b(?:shampoo|conditioner|serum|moisturizer|moisturiser|sunscreen|face wash|cleanser|lotion|cream|perfume|deodorant|lipstick|foundation|mascara|skincare|skin care|hair oil|face mask|toner|body wash|makeup|cosmetics|grooming|trimmer oil|spf\s*\d+)\b/i.test(
      titleUrl
    ) ||
    /\b(?:skin type|hair type|key ingredients|spf|sun protection|paraben free|dermatologist tested)\b/i.test(
      combined
    )
  ) {
    return 'beauty';
  }

  // 4. Sports & fitness
  if (
    /\b(?:dumbbells?|barbells?|kettlebells?|yoga mats?|resistance bands?|treadmills?|exercise bikes?|cricket bats?|badminton|tennis rackets?|footballs?|basketballs?|gym gloves|protein shakers?|skipping ropes?|pull[- ]?up bars?|home gym|gym set|fitness|sports equipment|weight bench)\b/i.test(
      titleUrl
    ) ||
    /\b(?:resistance level|tension level|max weight capacity|maximum weight recommendation|exercise type)\b/i.test(
      combined
    )
  ) {
    return 'sports';
  }

  // 5. Clothing
  if (
    /\b(?:t[- ]?shirts?|shirts?|jeans?|trousers?|pants?|kurta|kurti|saree|dress|jacket|hoodie|sweatshirt|sweater|blazer|shorts|skirt|leggings?|joggers?|apparel|clothing|polo|denim|linen shirt)\b/i.test(
      titleUrl
    ) ||
    /\b(?:fabric|fit type|sleeve|collar|neck type|care instructions|wash care|occasion wear)\b/i.test(
      specKeys
    )
  ) {
    return 'clothing';
  }

  // 6. Home & kitchen
  if (
    /\b(?:mixer|grinder|blender|kettle|air fryer|microwave|toaster|cookware|pressure cooker|pan|pot|bottle|flask|vacuum|iron|heater|fan|air purifier|bedsheet|curtain|pillow|mattress|chair|desk|table|shelf|lamp|organizer|mug|tumbler|storage container|furniture|kitchen)\b/i.test(
      titleUrl
    ) ||
    /\b(?:product dimensions|item dimensions|wattage|jar capacity|dishwasher safe|assembly required|number of pieces)\b/i.test(
      combined
    )
  ) {
    return 'home';
  }

  return 'general';
}

/**
 * Extracts category-specific attribute map (null when missing — never invented).
 * For general/unknown categories, surfaces the first 6 extracted listing attributes verbatim.
 */
export function extractCategoryAttributes(
  category: ProductCategory,
  specifications: Record<string, string>,
  warranty: string | null,
  selectedVariant?: {size?: string | null; color?: string | null} | null
): Record<string, string | null> {
  const def = CATEGORY_DEFINITIONS[category];
  if (category === 'general') {
    const picked: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(specifications)) {
      const cleanedKey = k.trim();
      if (!cleanedKey || normKey(cleanedKey) === 'warranty') continue;
      picked[cleanedKey] = v;
      if (Object.keys(picked).length >= 6) break;
    }
    return picked;
  }

  const entries = Object.entries(specifications).map(([key, value]) => ({
    key,
    norm: normKey(key),
    value,
  }));

  const result: Record<string, string | null> = {};
  for (const attr of def.attributes) {
    if (attr.key === 'size' && selectedVariant?.size) {
      result[attr.label] = selectedVariant.size;
      continue;
    }
    if (attr.key === 'warranty' && warranty) {
      result[attr.label] = warranty;
      continue;
    }
    const exact = entries.find((e) => attr.aliases.includes(e.norm));
    const partial =
      exact ??
      entries
        .filter((e) =>
          attr.aliases.some(
            (alias) => alias.length >= 3 && (e.norm.includes(alias) || alias.includes(e.norm))
          )
        )
        .sort((a, b) => a.norm.length - b.norm.length)[0];

    result[attr.label] = partial?.value ?? null;
  }

  return result;
}

export interface CategoryCompatibilityResult {
  activeCategory: ProductCategory;
  areComparable: boolean;
  detectedCategories: ProductCategory[];
  warningMessage: string | null;
}

/**
 * Checks whether a group of extracted products belong to compatible categories.
 * If products come from two or more distinct specific categories (e.g. laptop vs shoes),
 * marks them as not directly comparable unless the user explicitly overrides the category.
 */
export function checkCategoryCompatibility(
  products: Array<{detectedCategory: ProductCategory}>,
  categoryOverride?: ProductCategory | 'auto'
): CategoryCompatibilityResult {
  const detectedSet = new Set<ProductCategory>(products.map((p) => p.detectedCategory));
  const detectedCategories = Array.from(detectedSet);
  const specificCategories = detectedCategories.filter((c) => c !== 'general');

  if (categoryOverride && categoryOverride !== 'auto') {
    const mismatchNote =
      specificCategories.length >= 2
        ? `User overrode category to ${CATEGORY_DEFINITIONS[categoryOverride].label}, though detected categories differ (${specificCategories.map((c) => CATEGORY_DEFINITIONS[c].label).join(', ')}).`
        : null;
    return {
      activeCategory: categoryOverride,
      areComparable: true,
      detectedCategories,
      warningMessage: mismatchNote,
    };
  }

  if (specificCategories.length >= 2) {
    const labels = specificCategories.map((c) => CATEGORY_DEFINITIONS[c].label).join(' and ');
    return {
      activeCategory: 'general',
      areComparable: false,
      detectedCategories,
      warningMessage: `Selected products belong to unrelated categories (${labels}) and are not directly comparable. Please select products from the same category (or manually override the category if detection was wrong).`,
    };
  }

  return {
    activeCategory: specificCategories[0] ?? 'general',
    areComparable: true,
    detectedCategories,
    warningMessage: null,
  };
}
