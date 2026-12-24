import type {
  AgentRequestPurpose,
  ModelUsageMetadata,
  TokenUsageRecord,
  TokenUsageSummary,
} from '@/src/types/agent';
import type {
  ProductComparisonResult,
  ProductFitScore,
  RecommendationValidationReport,
} from '@/src/types/comparison';
import type {
  AmazonExtractionDiagnostics,
  FlipkartExtractionDiagnostics,
  StructuredAttribute,
} from '@/src/types/extraction';
import type {Product} from '@/src/types/product';

/**
 * Deterministic token estimation heuristic (~4 chars/token for mixed English + JSON).
 * ALWAYS labeled as an estimate — never presented as actual Gemini usage metadata.
 */
export function estimateTokens(value: unknown): number {
  const text = typeof value === 'string' ? value : safeStringify(value);
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return String(value ?? '');
  }
}

export function estimateRequestInputTokens(params: {
  systemInstruction: string;
  tools: unknown[];
  input: unknown[];
  responseFormat?: unknown;
}): number {
  return (
    estimateTokens(params.systemInstruction) +
    estimateTokens(params.tools) +
    estimateTokens(params.input) +
    (params.responseFormat ? estimateTokens(params.responseFormat) : 0)
  );
}

/**
 * Task-specific output token caps so tool-selection turns stay lean while
 * final structured JSON recommendations always have ample headroom.
 */
export function selectMaxOutputTokens(purpose: AgentRequestPurpose): number {
  switch (purpose) {
    case 'preference_analysis':
    case 'product_extraction':
      return 768;
    case 'comparison_and_cost':
    case 'scoring_evaluation':
    case 'recommendation_validation':
      return 1024;
    case 'schema_retry':
    case 'final_recommendation':
      return 1536;
  }
}

/**
 * Infers the primary purpose of the upcoming Gemini turn from current session state
 * for token-usage attribution and task-appropriate maxOutputTokens.
 */
export function inferRequestPurpose(params: {
  turn: number;
  extractedCount: number;
  failedCount: number;
  selectedCount: number;
  hasComparison: boolean;
  fitScoresCount: number;
  hasValidation: boolean;
  isSchemaRetry: boolean;
  isExtractionRetry: boolean;
}): AgentRequestPurpose {
  if (params.isSchemaRetry && !params.isExtractionRetry) {
    return 'schema_retry';
  }
  const attempted = params.extractedCount + params.failedCount;
  if (attempted < params.selectedCount || params.extractedCount === 0) {
    return 'product_extraction';
  }
  if (!params.hasComparison && params.extractedCount >= 2) {
    return 'comparison_and_cost';
  }
  if (params.fitScoresCount < params.extractedCount && params.extractedCount >= 1) {
    return 'scoring_evaluation';
  }
  if (!params.hasValidation) {
    return 'recommendation_validation';
  }
  return 'final_recommendation';
}

export function buildTokenUsageRecord(params: {
  turn: number;
  purpose: AgentRequestPurpose;
  model: string;
  estimatedInputTokens: number;
  maxOutputTokens: number;
  usage?: ModelUsageMetadata;
  retries?: number;
  timestamp?: string;
}): TokenUsageRecord {
  const actualIn =
    typeof params.usage?.inputTokens === 'number' && Number.isFinite(params.usage.inputTokens)
      ? params.usage.inputTokens
      : null;
  const out =
    typeof params.usage?.outputTokens === 'number' && Number.isFinite(params.usage.outputTokens)
      ? params.usage.outputTokens
      : null;
  const total =
    typeof params.usage?.totalTokens === 'number' && Number.isFinite(params.usage.totalTokens)
      ? params.usage.totalTokens
      : actualIn !== null && out !== null
        ? actualIn + out
        : null;
  const cached =
    typeof params.usage?.cachedInputTokens === 'number' &&
    Number.isFinite(params.usage.cachedInputTokens)
      ? params.usage.cachedInputTokens
      : null;

  return {
    turn: params.turn,
    purpose: params.purpose,
    model: params.model,
    estimatedInputTokens: params.estimatedInputTokens,
    actualInputTokens: actualIn,
    outputTokens: out,
    totalTokens: total,
    cachedInputTokens: cached,
    maxOutputTokens: params.maxOutputTokens,
    retries: params.retries ?? 0,
    source: actualIn !== null ? 'api_usage' : 'unavailable',
    timestamp: params.timestamp ?? new Date().toISOString(),
  };
}

export function summarizeTokenUsage(records: TokenUsageRecord[]): TokenUsageSummary {
  const totalCalls = records.length;
  const totalEstimatedInputTokens = records.reduce(
    (sum, r) => sum + r.estimatedInputTokens,
    0
  );
  const actualInRecords = records.filter((r) => r.actualInputTokens !== null);
  const hasActualMetadata = actualInRecords.length > 0;
  const totalActualInputTokens =
    hasActualMetadata && actualInRecords.length === totalCalls
      ? actualInRecords.reduce((sum, r) => sum + (r.actualInputTokens ?? 0), 0)
      : hasActualMetadata
        ? actualInRecords.reduce((sum, r) => sum + (r.actualInputTokens ?? 0), 0)
        : null;

  const outRecords = records.filter((r) => r.outputTokens !== null);
  const totalOutputTokens =
    outRecords.length > 0
      ? outRecords.reduce((sum, r) => sum + (r.outputTokens ?? 0), 0)
      : null;

  const totalRecords = records.filter((r) => r.totalTokens !== null);
  const totalTokens =
    totalRecords.length > 0
      ? totalRecords.reduce((sum, r) => sum + (r.totalTokens ?? 0), 0)
      : totalActualInputTokens !== null && totalOutputTokens !== null
        ? totalActualInputTokens + totalOutputTokens
        : null;

  const avgInputTokensPerCall =
    totalCalls === 0
      ? 0
      : hasActualMetadata && actualInRecords.length > 0
        ? Math.round((totalActualInputTokens ?? 0) / actualInRecords.length)
        : Math.round(totalEstimatedInputTokens / totalCalls);

  return {
    totalCalls,
    totalEstimatedInputTokens,
    totalActualInputTokens,
    totalOutputTokens,
    totalTokens,
    avgInputTokensPerCall,
    avgInputSource: hasActualMetadata ? 'api_usage' : 'estimated',
    hasActualMetadata,
    totalRetries: records.reduce((sum, r) => sum + (r.retries ?? 0), 0),
    records: [...records],
  };
}

/**
 * Deterministic discount calculation so Gemini never wastes tokens or risks math errors.
 */
function computeDiscountPct(priceInr: number | null, mrpInr: number | null): number | undefined {
  if (priceInr === null || mrpInr === null || mrpInr <= priceInr || mrpInr <= 0) {
    return undefined;
  }
  return Math.round(((mrpInr - priceInr) / mrpInr) * 100);
}

/**
 * Strips heavy duplicate/UI-only fields (extractionReport, stageLog, imageUrl,
 * duplicate categoryAttributes, empty/null noise) from a Product before sending
 * it into Gemini's conversation history. Keeps ALL unique specs and core facts.
 */
export function compactProductForModel(product: Product): Record<string, unknown> {
  const discountPct = computeDiscountPct(product.priceInr, product.mrpInr);
  const compact: Record<string, unknown> = {
    tabId: product.tabId,
    site: product.site,
    siteName: product.siteName,
    url: product.url,
    title: product.title,
    detectedCategory: product.detectedCategory,
    priceInr: product.priceInr,
    deliveryFeeInr: product.deliveryFeeInr,
    deliveryFeeStatus: product.deliveryFeeStatus,
  };

  if (product.brand) compact.brand = product.brand;
  if (product.modelNumber) compact.modelNumber = product.modelNumber;
  if (product.mrpInr !== null) compact.mrpInr = product.mrpInr;
  if (discountPct !== undefined) compact.discountPct = discountPct;
  if (product.rating !== null) compact.rating = product.rating;
  if (product.reviewCount !== null) compact.reviewCount = product.reviewCount;
  if (product.availability) compact.availability = product.availability;
  if (product.seller) compact.seller = product.seller;
  if (product.returnPolicy) compact.returnPolicy = product.returnPolicy;
  if (product.warranty) compact.warranty = product.warranty;

  if (product.selectedVariant) {
    const v: Record<string, string> = {};
    if (product.selectedVariant.size) v.size = product.selectedVariant.size;
    if (product.selectedVariant.color) v.color = product.selectedVariant.color;
    if (product.selectedVariant.style) v.style = product.selectedVariant.style;
    if (product.selectedVariant.availability) v.availability = product.selectedVariant.availability;
    if (Object.keys(v).length > 0) compact.selectedVariant = v;
  }

  // Single deduplicated spec map (omit empty values)
  const specs: Record<string, string> = {};
  for (const [k, v] of Object.entries(product.specifications ?? {})) {
    const key = k.trim();
    const val = typeof v === 'string' ? v.trim() : '';
    if (key && val) specs[key] = val;
  }
  if (Object.keys(specs).length > 0) {
    compact.specifications = specs;
  }

  if (product.missingFields.length > 0) {
    compact.missingFields = product.missingFields;
  }
  if (product.warnings.length > 0) {
    compact.warnings = product.warnings;
  }
  return compact;
}

function compactStructuredAttributes(attrs: StructuredAttribute[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const a of attrs) {
    // Omit not_found placeholders — they are already listed in missingFields
    if (a.verificationStatus === 'not_found' || a.normalizedValue === null) continue;
    const entry: Record<string, unknown> = {
      name: a.name,
      normalizedValue: a.normalizedValue,
    };
    if (a.originalLabel && a.originalLabel !== a.name) {
      entry.originalLabel = a.originalLabel;
    }
    if (a.sourceSection && a.sourceSection !== 'Visible Page') {
      entry.sourceSection = a.sourceSection;
    }
    if (a.verificationStatus !== 'verified_visible') {
      entry.status = a.verificationStatus;
    }
    if (a.conflictingValues && a.conflictingValues.length > 1) {
      entry.conflictingValues = a.conflictingValues.map((cv) => ({
        value: cv.value,
        sourceSection: cv.sourceSection,
      }));
    }
    out.push(entry);
  }
  return out;
}

function compactAmazonDiagnostics(
  diag: AmazonExtractionDiagnostics
): Record<string, unknown> {
  return {
    amazonPageDetected: diag.amazonPageDetected,
    prodDetailsFound: diag.prodDetailsFound,
    sectionsDiscovered: diag.sectionsDiscovered,
    specificationTablesFound: diag.specificationTablesFound,
    rowsExtracted: diag.rowsExtracted,
    collapsedSectionsInspected: diag.collapsedSectionsInspected,
    dynamicallyExpandedSections: diag.dynamicallyExpandedSections,
    missingAttributesCount: diag.missingAttributesCount,
    conflictingAttributesCount: diag.conflictingAttributesCount,
    ...(diag.errors.length > 0 ? {errors: diag.errors} : {}),
  };
}

function compactFlipkartDiagnostics(
  diag: FlipkartExtractionDiagnostics
): Record<string, unknown> {
  return {
    allDetailsFound: diag.allDetailsFound,
    allDetailsExpanded: diag.allDetailsExpanded,
    specificationGroupsDiscovered: diag.specificationGroupsDiscovered,
    keyValuePairsExtracted: diag.keyValuePairsExtracted,
    hiddenAttributesDiscovered: diag.hiddenAttributesDiscovered,
    conflictingAttributesDetected: diag.conflictingAttributesDetected,
  };
}

/**
 * Produces a lean, non-duplicated tool result payload specifically for Gemini's
 * conversation history. The FULL payload (with stageLog, discoveredSections,
 * interactionSummary, and full diagnostics) stays untouched in the UI Activity timeline.
 *
 * Zero important product attributes, conflicts, or missing-field flags are dropped.
 */
export function compactToolPayloadForModel(
  toolName: string,
  payload: Record<string, unknown>
): Record<string, unknown> {
  // Always keep error payloads short and exact so Gemini can recover accurately.
  if (typeof payload.error === 'string') {
    return {
      error: payload.error,
      ...(typeof payload.code === 'string' ? {code: payload.code} : {}),
      ...(payload.tabId !== undefined ? {tabId: payload.tabId} : {}),
    };
  }

  if (toolName === 'list_shopping_tabs') {
    const tabs = Array.isArray(payload.tabs) ? payload.tabs : [];
    return {
      tabs: tabs.map((t) => {
        const rec = t as Record<string, unknown>;
        return {
          tabId: rec.tabId,
          title: rec.title,
          site: rec.siteName ?? rec.site,
          url: rec.url,
        };
      }),
    };
  }

  if (toolName === 'extract_product_details') {
    const product = payload.product as Product | undefined;
    if (!product) return payload;
    return {
      product: compactProductForModel(product),
    };
  }

  if (toolName === 'deep_extract_product_details') {
    const product = payload.product as Product | undefined;
    if (!product) return payload;

    const rawAttrs = Array.isArray(payload.attributes)
      ? (payload.attributes as StructuredAttribute[])
      : [];
    const compactAttrs = compactStructuredAttributes(rawAttrs);

    // Build ONE canonical product object without duplicating specs that are already in attributes[]
    const baseProduct = compactProductForModel(product);
    if (compactAttrs.length > 0) {
      delete baseProduct.specifications;
    }

    const result: Record<string, unknown> = {
      product: baseProduct,
      attributes: compactAttrs,
      confidence: payload.confidence,
    };

    const missing = Array.isArray(payload.missingFields) ? payload.missingFields : [];
    if (missing.length > 0) result.missingFields = missing;

    const conflicts = Array.isArray(payload.conflicts) ? payload.conflicts : [];
    if (conflicts.length > 0) {
      result.conflicts = conflicts.map((c) => {
        const rec = c as {attributeName: string; values: Array<{value: string; sourceSection: string}>};
        return {
          attributeName: rec.attributeName,
          values: rec.values.map((v) => ({value: v.value, sourceSection: v.sourceSection})),
        };
      });
    }

    const errors = Array.isArray(payload.errors) ? payload.errors : [];
    if (errors.length > 0) result.errors = errors;

    if (payload.amazonDiagnostics && typeof payload.amazonDiagnostics === 'object') {
      result.amazonDiagnostics = compactAmazonDiagnostics(
        payload.amazonDiagnostics as AmazonExtractionDiagnostics
      );
    }
    if (payload.flipkartDiagnostics && typeof payload.flipkartDiagnostics === 'object') {
      result.flipkartDiagnostics = compactFlipkartDiagnostics(
        payload.flipkartDiagnostics as FlipkartExtractionDiagnostics
      );
    }
    return result;
  }

  if (toolName === 'inspect_product_specs') {
    const out: Record<string, unknown> = {
      tabId: payload.tabId,
      found: payload.found,
      missing: payload.missing,
    };
    if (payload.alreadyChecked) {
      out.alreadyChecked = true;
      out.note = 'Already checked. Do not call inspect_product_specs again; disclose uncertainty instead.';
    }
    return out;
  }

  if (toolName === 'calculate_total_cost') {
    const out: Record<string, unknown> = {
      basePriceInr: payload.basePriceInr,
      deliveryFeeInr: payload.deliveryFeeInr,
      deliveryFeeStatus: payload.deliveryFeeStatus,
      knownTotalInr: payload.knownTotalInr,
      totalInr: payload.totalInr,
      isComplete: payload.isComplete,
    };
    if (Array.isArray(payload.additionalCostsInr) && payload.additionalCostsInr.length > 0) {
      out.additionalCostsInr = payload.additionalCostsInr;
    }
    if (Array.isArray(payload.incompleteReasons) && payload.incompleteReasons.length > 0) {
      out.incompleteReasons = payload.incompleteReasons;
    }
    return out;
  }

  if (toolName === 'compare_products') {
    const rows = Array.isArray(payload.comparedRows)
      ? (payload.comparedRows as ProductComparisonResult['rows'])
      : [];
    // Keep only differing rows (matching rows are summarized once or already known from extraction)
    const diffs = rows
      .filter((r) => r.differs)
      .map((r) => ({label: r.label, values: r.valuesByTabId}));

    const costMap = (payload.costBreakdownsByTabId ?? {}) as Record<
      string,
      {knownTotalInr?: number | null; isComplete?: boolean; deliveryFeeStatus?: string}
    >;
    const costs: Record<string, Record<string, unknown>> = {};
    for (const [id, c] of Object.entries(costMap)) {
      costs[id] = {
        total: c.knownTotalInr ?? null,
        complete: Boolean(c.isComplete),
        delivery: c.deliveryFeeStatus ?? 'unknown',
      };
    }

    const out: Record<string, unknown> = {
      activeCategory: payload.activeCategory,
      areCategoriesComparable: payload.areCategoriesComparable,
      budgetInr: payload.budgetInr,
      budgetFitByTabId: payload.budgetFitByTabId,
      lowestKnownPriceTabId: payload.lowestKnownPriceTabId,
      lowestKnownTotalTabId: payload.lowestKnownTotalTabId,
      highestRatingTabId: payload.highestRatingTabId,
      costs,
      diffs,
    };
    if (payload.categoryWarning) out.categoryWarning = payload.categoryWarning;
    if (Array.isArray(payload.variantWarnings) && payload.variantWarnings.length > 0) {
      out.variantWarnings = payload.variantWarnings;
    }
    if (payload.detectedCategoriesByTabId) {
      out.categories = payload.detectedCategoriesByTabId;
    }
    return out;
  }

  if (toolName === 'score_product_fit') {
    const s = payload as unknown as Partial<ProductFitScore>;
    const out: Record<string, unknown> = {
      tabId: s.tabId,
      scoreOutOf100: s.scoreOutOf100,
      coveragePercent: s.coveragePercent,
      isComplete: s.isComplete,
      budgetStatus: s.budgetStatus,
      effectiveCostInr: s.effectiveCostInr,
      isTotalCostComplete: s.isTotalCostComplete,
    };
    if (Array.isArray(s.components)) {
      out.components = s.components.map((c) => ({
        label: c.label,
        status: c.status,
        score: c.normalizedScore,
        weight: c.normalizedWeight,
        ...(c.rawValue ? {val: c.rawValue} : {}),
      }));
    }
    if (Array.isArray(s.missingData) && s.missingData.length > 0) {
      out.missingData = s.missingData;
    }
    if (Array.isArray(s.tradeOffs) && s.tradeOffs.length > 0) {
      out.tradeOffs = s.tradeOffs;
    }
    if (s.subjectiveDisclaimer) {
      out.disclaimer = s.subjectiveDisclaimer;
    }
    return out;
  }

  if (toolName === 'validate_recommendation') {
    const v = payload as unknown as Partial<RecommendationValidationReport>;
    const out: Record<string, unknown> = {
      tabId: v.tabId,
      isValid: v.isValid,
      expectedBudgetStatus: v.expectedBudgetStatus,
    };
    if (Array.isArray(v.issues) && v.issues.length > 0) out.issues = v.issues;
    if (Array.isArray(v.warnings) && v.warnings.length > 0) out.warnings = v.warnings;
    if (Array.isArray(v.unsupportedClaims) && v.unsupportedClaims.length > 0) {
      out.unsupportedClaims = v.unsupportedClaims;
    }
    if (v.authoritativeFacts) {
      out.facts = {
        price: v.authoritativeFacts.priceInr,
        delivery: v.authoritativeFacts.deliveryFeeInr,
        deliveryStatus: v.authoritativeFacts.deliveryFeeStatus,
        total: v.authoritativeFacts.knownTotalCostInr,
        complete: v.authoritativeFacts.isTotalCostComplete,
      };
    }
    return out;
  }

  return payload;
}
