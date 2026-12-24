import type {PreferencePresetId, ScoringWeights} from '@/src/config/preferencePresets';
import type {AgentRunStatus, AgentStructuredRecommendation, TokenUsageSummary} from './agent';
import type {ProductExtractionReport} from './extraction';
import type {ExtractionFailure, Product, ProductCategory, ProductTab} from './product';

export type SidePanelSection = 'products' | 'activity' | 'recommendation';

export interface UserComparisonPreferences {
  budgetInr: number | null;
  budgetInput: string;
  preferencesText: string;
  presetId: PreferencePresetId;
  weights: ScoringWeights;
  customPriorities: string[];
}

export type ScoreComponentStatus = 'scored' | 'partial' | 'missing';

export interface ProductScoreComponent {
  criterion: string;
  label: string;
  weight: number;
  normalizedWeight: number;
  status: ScoreComponentStatus;
  rawValue: string | null;
  normalizedScore: number | null;
  weightedContribution: number | null;
  reason: string;
}

export interface ProductFitScore {
  tabId: number;
  productTitle: string | null;
  siteName: string;
  category?: ProductCategory;
  presetId: PreferencePresetId;
  scoreOutOf100: number | null;
  earnedPoints: number;
  availablePoints: number;
  totalWeight: number;
  coveragePercent: number;
  isComplete: boolean;
  budgetStatus: 'within_budget' | 'over_budget' | 'unknown' | 'no_budget_set';
  effectiveCostInr: number | null;
  isTotalCostComplete: boolean;
  components: ProductScoreComponent[];
  missingData: string[];
  tradeOffs: string[];
  explanation: string;
  warnings: string[];
  subjectiveDisclaimer?: string | null;
}

export interface RecommendationCheckItem {
  passed: boolean;
  status: 'passed' | 'failed' | 'warning';
  message: string;
}

export interface RecommendationValidationReport {
  tabId: number | null;
  isValid: boolean;
  checks: {
    selectedByUser: RecommendationCheckItem;
    priceMatchesToolResult: RecommendationCheckItem;
    specsMatchToolResult: RecommendationCheckItem;
    budgetStatusAccurate: RecommendationCheckItem;
    noUnsupportedClaims: RecommendationCheckItem;
  };
  issues: string[];
  warnings: string[];
  unsupportedClaims: string[];
  expectedBudgetStatus: 'within_budget' | 'over_budget' | 'unknown' | 'no_budget_set';
  authoritativeFacts: {
    priceInr: number | null;
    deliveryFeeInr: number | null;
    deliveryFeeStatus: Product['deliveryFeeStatus'];
    knownTotalCostInr: number | null;
    isTotalCostComplete: boolean;
  } | null;
}

export interface ProductCostBreakdown {
  tabId: number;
  basePriceInr: number | null;
  deliveryFeeInr: number | null;
  deliveryFeeStatus: Product['deliveryFeeStatus'];
  additionalCostsInr: Array<{label: string; amountInr: number | null}>;
  knownTotalInr: number | null;
  totalInr: number | null;
  isComplete: boolean;
  incompleteReasons: string[];
}

export interface ProductDifferenceRow {
  field: string;
  label: string;
  category: 'pricing' | 'rating' | 'availability' | 'warranty' | 'spec';
  valuesByTabId: Record<number, string | null>;
  differs: boolean;
  highlightTabId: number | null;
  highlightNote: string | null;
}

export interface ProductComparisonResult {
  products: Product[];
  activeCategory: ProductCategory;
  detectedCategoriesByTabId: Record<number, ProductCategory>;
  areCategoriesComparable: boolean;
  categoryWarning: string | null;
  variantWarnings: string[];
  costBreakdownsByTabId: Record<number, ProductCostBreakdown>;
  budgetInr: number | null;
  preferencesText: string;
  budgetFitByTabId: Record<number, 'within_budget' | 'over_budget' | 'unknown'>;
  lowestKnownPriceTabId: number | null;
  lowestKnownTotalTabId: number | null;
  highestRatingTabId: number | null;
  rows: ProductDifferenceRow[];
  factualSummary: string[];
  comparedAt: string;
}

export interface ComparisonSession {
  id: string;
  createdAt: string;
  dataSource?: 'live' | 'demo';
  categoryOverride?: ProductCategory | 'auto';
  status: AgentRunStatus;
  selectedProducts: ProductTab[];
  budgetInr: number | null;
  preferencesText: string;
  presetId: PreferencePresetId;
  weights: ScoringWeights;
  customPriorities: string[];
  extractedProducts: Product[];
  extractionReportsByTabId?: Record<number, ProductExtractionReport>;
  failures: ExtractionFailure[];
  comparison: ProductComparisonResult | null;
  fitScoresByTabId: Record<number, ProductFitScore>;
  validationReport: RecommendationValidationReport | null;
  recommendation: AgentStructuredRecommendation | null;
  turnsUsed: number;
  maxTurns: number;
  model: string | null;
  agentError: string | null;
  tokenUsage?: TokenUsageSummary;
}
