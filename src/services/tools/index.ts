import {calculateTotalCostTool} from './calculateTotalCost';
import {compareProductsTool} from './compareProducts';
import {deepExtractProductDetailsTool} from './deepExtractProductDetails';
import {extractProductDetailsTool} from './extractProductDetails';
import {inspectProductSpecsTool} from './inspectProductSpecs';
import {listShoppingTabsTool} from './listShoppingTabs';
import {scoreProductFitTool} from './scoreProductFit';
import type {AgentToolDefinition} from './types';
import {validateRecommendationTool} from './validateRecommendation';

export {
  calculateTotalCost,
  calculateTotalCostTool,
  type CalculateTotalCostInput,
  type CalculateTotalCostOutput,
} from './calculateTotalCost';
export {
  compareNormalizedProducts,
  compareProductsTool,
  type CompareProductsInput,
} from './compareProducts';
export {
  deepExtractProductDetailsTool,
  type DeepExtractProductDetailsInput,
  type DeepExtractProductDetailsOutput,
} from './deepExtractProductDetails';
export {
  extractProductDetailsTool,
  type ExtractProductDetailsInput,
  type ExtractProductDetailsOutput,
} from './extractProductDetails';
export {
  inspectProductSpecsTool,
  matchRequiredSpecs,
  type InspectProductSpecsInput,
  type InspectProductSpecsOutput,
  type SpecInspectionEntry,
} from './inspectProductSpecs';
export {
  listShoppingTabsTool,
  type ListShoppingTabsInput,
  type ListShoppingTabsOutput,
} from './listShoppingTabs';
export {
  scoreProductFit,
  scoreProductFitTool,
  type ScoreProductFitInput,
} from './scoreProductFit';
export {
  validateRecommendationAgainstEvidence,
  validateRecommendationTool,
  type ClaimedSpecInput,
  type ValidateRecommendationInput,
} from './validateRecommendation';
export {type AgentToolDefinition, type ToolError, type ToolErrorCode, type ToolResult} from './types';

export const BUYWISE_TOOLS = {
  list_shopping_tabs: listShoppingTabsTool,
  extract_product_details: extractProductDetailsTool,
  deep_extract_product_details: deepExtractProductDetailsTool,
  inspect_product_specs: inspectProductSpecsTool,
  calculate_total_cost: calculateTotalCostTool,
  compare_products: compareProductsTool,
  score_product_fit: scoreProductFitTool,
  validate_recommendation: validateRecommendationTool,
} as const;

export function listRegisteredTools(): Array<AgentToolDefinition<unknown, unknown>> {
  return Object.values(BUYWISE_TOOLS) as Array<AgentToolDefinition<unknown, unknown>>;
}
