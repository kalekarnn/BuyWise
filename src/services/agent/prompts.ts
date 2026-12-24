import {
  CATEGORY_DEFINITIONS,
} from '@/src/config/categories';
import {
  DEFAULT_SCORING_WEIGHTS,
  getPreferencePreset,
  type PreferencePresetId,
  type ScoringWeights,
} from '@/src/config/preferencePresets';
import type {ProductCategory, ProductTab} from '@/src/types/product';
import {formatInr} from '@/src/utils/currency';

export const BUYWISE_SYSTEM_INSTRUCTION = `BuyWise Agent: evidence-grounded Indian e-commerce (Amazon India, Flipkart) comparison assistant.
Rules:
1. Scope: only use selected tabIds. Never request other tabs.
2. First action: call deep_extract_product_details (preferred when specs may be collapsed/missing) or extract_product_details for each selected tab. Never finalize before attempting extraction.
3. Categories: electronics, clothing, footwear, home, beauty, sports, general. Respect categoryOverride; else use detectedCategory.
4. If compare_products reports areCategoriesComparable=false, return recommendedTabId=null, explain mismatch, ask user to pick comparable products or override category.
5. Compare selectedVariant (size/color/style) and flag differences or unknown stock.
6. Flag conflicting specs (status="conflicting_information"). Never invent missing specs, prices, ratings, sellers, returns, delivery fees, or subjective qualities (comfort, fit, durability, scent, skin compatibility).
7. If key category specs are missing, call deep_extract_product_details (with requiredAttributes) or inspect_product_specs once. If unavailable or alreadyChecked=true, do not retry; disclose uncertainty.
8. Use calculate_total_cost for all cost math. Never treat unknown delivery as free. If price or delivery is unknown and budget is set, set budgetStatus="unknown" and costConfidence="incomplete"|"unavailable".
9. Call compare_products (>=2 extracted products), score_product_fit per comparable product with user weights/categoryOverride, and validate_recommendation BEFORE finalizing. Fix any flagged issue.
10. Final output: ONLY a single JSON object matching the response schema (no markdown commentary).`;

export function buildInitialUserPrompt(params: {
  selectedTabs: ProductTab[];
  budgetInr: number | null;
  preferencesText: string;
  presetId?: PreferencePresetId;
  weights?: ScoringWeights;
  customPriorities?: string[];
  categoryOverride?: ProductCategory | 'auto';
}): string {
  const {
    selectedTabs,
    budgetInr,
    preferencesText,
    presetId = 'best_value',
    weights = DEFAULT_SCORING_WEIGHTS,
    customPriorities = [],
    categoryOverride = 'auto',
  } = params;

  const preset = getPreferencePreset(presetId);

  const tabLines = selectedTabs.map(
    (tab, index) => `${index + 1}. tabId=${tab.tabId} | ${tab.siteId} | ${tab.title}`
  );

  const budgetLine = budgetInr !== null ? `${formatInr(budgetInr)} (${budgetInr})` : 'none';
  const categoryLine =
    categoryOverride === 'auto'
      ? 'auto'
      : `${categoryOverride} (${CATEGORY_DEFINITIONS[categoryOverride].label}, override)`;
  const prefsLine = preferencesText.trim() || preset.defaultPromptHint || 'overall value';
  const weightsLine = `cost=${weights.cost},perf=${weights.performance},bat=${weights.battery},rating=${weights.rating},war=${weights.warranty}`;
  const customLine = customPriorities.length > 0 ? customPriorities.join(', ') : 'none';

  return [
    'Tabs:',
    ...tabLines,
    `Category: ${categoryLine} | Budget: ${budgetLine} | Preset: ${preset.id}`,
    `Weights: ${weightsLine} | Priorities: ${customLine}`,
    `Preferences: ${prefsLine}`,
  ].join('\n');
}
