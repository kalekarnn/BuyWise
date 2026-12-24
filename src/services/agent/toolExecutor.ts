import {
  normalizeScoringWeights,
  type PreferencePresetId,
  type ScoringWeights,
} from '@/src/config/preferencePresets';
import {
  calculateTotalCostTool,
  compareProductsTool,
  deepExtractProductDetailsTool,
  extractProductDetailsTool,
  inspectProductSpecsTool,
  listShoppingTabsTool,
  scoreProductFitTool,
  validateRecommendationTool,
  type ClaimedSpecInput,
} from '@/src/services/tools';
import type {
  ProductComparisonResult,
  ProductFitScore,
  RecommendationValidationReport,
} from '@/src/types/comparison';
import type {ProductExtractionReport} from '@/src/types/extraction';
import type {
  DeliveryFeeStatus,
  ExtractionFailure,
  Product,
  ProductCategory,
  ProductTab,
} from '@/src/types/product';
import {ALLOWED_TOOL_NAMES} from './toolDeclarations';

export interface ToolExecutionContext {
  selectedTabs: ProductTab[];
  allowedTabIds: Set<number>;
  budgetInr: number | null;
  preferencesText: string;
  presetId: PreferencePresetId;
  weights: ScoringWeights;
  customPriorities: string[];
  categoryOverride?: ProductCategory | 'auto';
  extractedByTabId: Map<number, Product>;
  extractionReportsByTabId?: Map<number, ProductExtractionReport>;
  failuresByTabId: Map<number, ExtractionFailure>;
  inspectedSpecsByTabId: Map<number, Set<string>>;
  fitScoresByTabId: Map<number, ProductFitScore>;
  latestComparison: ProductComparisonResult | null;
  latestValidation: RecommendationValidationReport | null;
}

export interface ExecutedToolResult {
  ok: boolean;
  toolName: string;
  validatedArgs: Record<string, unknown>;
  payload: Record<string, unknown>;
  errorMessage?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertTabInScope(
  rawTabId: unknown,
  allowedTabIds: Set<number>
): {ok: true; tabId: number} | {ok: false; message: string} {
  if (typeof rawTabId !== 'number' || !Number.isInteger(rawTabId) || rawTabId <= 0) {
    return {
      ok: false,
      message: `Invalid tabId "${String(rawTabId)}". Provide a positive integer tabId from the user's selected product tabs.`,
    };
  }
  if (!allowedTabIds.has(rawTabId)) {
    const allowedList = Array.from(allowedTabIds).join(', ');
    return {
      ok: false,
      message: `Access denied: tabId ${rawTabId} is outside the user's selected comparison scope. Allowed tabIds: [${allowedList}].`,
    };
  }
  return {ok: true, tabId: rawTabId};
}

/**
 * Validates tool name, arguments, and user-selected tab scope before executing
 * any of the five BuyWise tools. Returns validatedArgs for display in the timeline.
 */
export async function executeAgentToolCall(
  name: string,
  rawArgs: unknown,
  context: ToolExecutionContext,
  overrides?: {
    extractProductDetails?: (tabId: number) => ReturnType<typeof extractProductDetailsTool.execute>;
    deepExtractProductDetails?: (
      input: Parameters<typeof deepExtractProductDetailsTool.execute>[0]
    ) => ReturnType<typeof deepExtractProductDetailsTool.execute>;
  }
): Promise<ExecutedToolResult> {
  const args = isPlainObject(rawArgs) ? rawArgs : {};

  if (!ALLOWED_TOOL_NAMES.has(name)) {
    return {
      ok: false,
      toolName: name,
      validatedArgs: args,
      errorMessage: `Unknown tool "${name}". Available tools: ${Array.from(ALLOWED_TOOL_NAMES).join(', ')}.`,
      payload: {
        error: `Unknown tool "${name}".`,
        code: 'UNKNOWN_TOOL',
        availableTools: Array.from(ALLOWED_TOOL_NAMES),
      },
    };
  }

  if (name === 'list_shopping_tabs') {
    const siteFilter = args.siteFilter;
    if (
      siteFilter !== undefined &&
      siteFilter !== 'amazon_in' &&
      siteFilter !== 'flipkart'
    ) {
      const msg = 'siteFilter must be "amazon_in" or "flipkart" when provided.';
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: msg,
        payload: {error: msg, code: 'INVALID_INPUT'},
      };
    }

    const validatedArgs: Record<string, unknown> = siteFilter ? {siteFilter} : {};
    const scopedTabs = context.selectedTabs.filter((tab) =>
      siteFilter ? tab.siteId === siteFilter : true
    );
    void listShoppingTabsTool;
    return {
      ok: true,
      toolName: name,
      validatedArgs,
      payload: {
        tabs: scopedTabs.map((t) => ({
          tabId: t.tabId,
          title: t.title,
          site: t.siteId,
          siteName: t.siteName,
          url: t.url,
        })),
        totalSelectedInScope: scopedTabs.length,
      },
    };
  }

  if (name === 'extract_product_details') {
    const check = assertTabInScope(args.tabId, context.allowedTabIds);
    if (!check.ok) {
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: check.message,
        payload: {error: check.message, code: 'SCOPE_VIOLATION'},
      };
    }

    const validatedArgs = {tabId: check.tabId};
    const extractFn =
      overrides?.extractProductDetails ??
      ((tabId: number) => extractProductDetailsTool.execute({tabId}));

    const outcome = await extractFn(check.tabId);
    if (!outcome.ok) {
      context.failuresByTabId.set(check.tabId, {
        tabId: check.tabId,
        code:
          outcome.error.code === 'RUNTIME_UNAVAILABLE' ||
          outcome.error.code === 'TAB_NOT_FOUND' ||
          outcome.error.code === 'UNSUPPORTED_PAGE' ||
          outcome.error.code === 'ACCESS_RESTRICTED' ||
          outcome.error.code === 'EXTRACTION_FAILED'
            ? outcome.error.code
            : 'EXTRACTION_FAILED',
        message: outcome.error.message,
      });
      return {
        ok: false,
        toolName: name,
        validatedArgs,
        errorMessage: outcome.error.message,
        payload: {error: outcome.error.message, code: outcome.error.code, tabId: check.tabId},
      };
    }

    const product = outcome.data.product;
    context.extractedByTabId.set(product.tabId, product);
    if (product.extractionReport && context.extractionReportsByTabId) {
      context.extractionReportsByTabId.set(product.tabId, product.extractionReport);
    }
    context.failuresByTabId.delete(product.tabId);

    return {
      ok: true,
      toolName: name,
      validatedArgs,
      payload: {product},
    };
  }

  if (name === 'deep_extract_product_details') {
    const check = assertTabInScope(args.tabId, context.allowedTabIds);
    if (!check.ok) {
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: check.message,
        payload: {error: check.message, code: 'SCOPE_VIOLATION'},
      };
    }

    const requiredAttributes = Array.isArray(args.requiredAttributes)
      ? args.requiredAttributes
          .filter((item): item is string => typeof item === 'string')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const maxInteractions =
      typeof args.maxInteractions === 'number' && Number.isFinite(args.maxInteractions)
        ? Math.max(0, Math.min(20, Math.floor(args.maxInteractions)))
        : 8;
    const skipInteraction = Boolean(args.skipInteraction);

    const validatedArgs: Record<string, unknown> = {
      tabId: check.tabId,
      ...(requiredAttributes.length > 0 ? {requiredAttributes} : {}),
      maxInteractions,
      ...(skipInteraction ? {skipInteraction} : {}),
    };

    const deepFn =
      overrides?.deepExtractProductDetails ??
      ((input: Parameters<typeof deepExtractProductDetailsTool.execute>[0]) =>
        deepExtractProductDetailsTool.execute(input));

    const outcome = await deepFn({
      tabId: check.tabId,
      requiredAttributes,
      maxInteractions,
      skipInteraction,
    });

    if (!outcome.ok) {
      context.failuresByTabId.set(check.tabId, {
        tabId: check.tabId,
        code:
          outcome.error.code === 'RUNTIME_UNAVAILABLE' ||
          outcome.error.code === 'TAB_NOT_FOUND' ||
          outcome.error.code === 'UNSUPPORTED_PAGE' ||
          outcome.error.code === 'ACCESS_RESTRICTED' ||
          outcome.error.code === 'EXTRACTION_FAILED'
            ? outcome.error.code
            : 'EXTRACTION_FAILED',
        message: outcome.error.message,
      });
      return {
        ok: false,
        toolName: name,
        validatedArgs,
        errorMessage: outcome.error.message,
        payload: {error: outcome.error.message, code: outcome.error.code, tabId: check.tabId},
      };
    }

    const {product, report} = outcome.data;
    context.extractedByTabId.set(product.tabId, product);
    if (context.extractionReportsByTabId) {
      context.extractionReportsByTabId.set(product.tabId, report);
    }
    context.failuresByTabId.delete(product.tabId);

    return {
      ok: true,
      toolName: name,
      validatedArgs,
      payload: {
        product,
        attributes: report.attributes,
        discoveredSections: report.discoveredSections,
        interactionSummary: report.interactionSummary,
        stageLog: report.stageLog,
        missingFields: report.missingFields,
        conflicts: report.conflicts,
        confidence: report.confidence,
        genericFallbackUsed: report.genericFallbackUsed,
        errors: report.errors,
        ...(report.flipkartDiagnostics ? {flipkartDiagnostics: report.flipkartDiagnostics} : {}),
        ...(report.amazonDiagnostics ? {amazonDiagnostics: report.amazonDiagnostics} : {}),
      },
    };
  }

  if (name === 'inspect_product_specs') {
    const check = assertTabInScope(args.tabId, context.allowedTabIds);
    if (!check.ok) {
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: check.message,
        payload: {error: check.message, code: 'SCOPE_VIOLATION'},
      };
    }

    if (!Array.isArray(args.requiredSpecs) || args.requiredSpecs.length === 0) {
      const msg =
        'requiredSpecs must be a non-empty array of specification name strings.';
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: msg,
        payload: {error: msg, code: 'INVALID_INPUT'},
      };
    }

    const requiredSpecs = args.requiredSpecs
      .filter((item): item is string => typeof item === 'string')
      .map((s) => s.trim())
      .filter(Boolean);

    if (requiredSpecs.length === 0) {
      const msg = 'requiredSpecs must contain at least one non-empty string.';
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: msg,
        payload: {error: msg, code: 'INVALID_INPUT'},
      };
    }

    const validatedArgs = {tabId: check.tabId, requiredSpecs};
    const cachedProduct = context.extractedByTabId.get(check.tabId);
    const seenSet = context.inspectedSpecsByTabId.get(check.tabId) ?? new Set<string>();
    const normalizedRequested = requiredSpecs.map((s) => s.toLowerCase());
    const allAlreadyChecked =
      normalizedRequested.length > 0 && normalizedRequested.every((s) => seenSet.has(s));

    const outcome = await inspectProductSpecsTool.execute({
      tabId: check.tabId,
      requiredSpecs,
      cachedProduct,
    });

    if (!outcome.ok) {
      return {
        ok: false,
        toolName: name,
        validatedArgs,
        errorMessage: outcome.error.message,
        payload: {error: outcome.error.message, code: outcome.error.code, tabId: check.tabId},
      };
    }

    for (const s of normalizedRequested) {
      seenSet.add(s);
    }
    context.inspectedSpecsByTabId.set(check.tabId, seenSet);

    return {
      ok: true,
      toolName: name,
      validatedArgs,
      payload: {
        ...outcome.data,
        ...(allAlreadyChecked
          ? {
              alreadyChecked: true,
              note: 'These specifications were already inspected for this tab and remain unchanged. Do not call inspect_product_specs again for them; explain the uncertainty in your final recommendation.',
            }
          : outcome.data.missing.length > 0
            ? {
                note: `Missing spec(s) [${outcome.data.missing.join(', ')}] were not found on the page. Do not repeat inspect_product_specs for them; disclose the uncertainty instead.`,
              }
            : {}),
      },
    };
  }

  if (name === 'calculate_total_cost') {
    const priceInr = args.priceInr;
    if (
      priceInr !== null &&
      priceInr !== undefined &&
      (typeof priceInr !== 'number' || !Number.isFinite(priceInr) || priceInr < 0)
    ) {
      const msg = 'priceInr must be a non-negative number or null.';
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: msg,
        payload: {error: msg, code: 'INVALID_INPUT'},
      };
    }

    const deliveryFeeInr = args.deliveryFeeInr;
    if (
      deliveryFeeInr !== null &&
      deliveryFeeInr !== undefined &&
      (typeof deliveryFeeInr !== 'number' ||
        !Number.isFinite(deliveryFeeInr) ||
        deliveryFeeInr < 0)
    ) {
      const msg = 'deliveryFeeInr must be a non-negative number or null.';
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: msg,
        payload: {error: msg, code: 'INVALID_INPUT'},
      };
    }

    const rawStatus = args.deliveryFeeStatus;
    const deliveryFeeStatus: DeliveryFeeStatus | undefined =
      rawStatus === 'free' || rawStatus === 'paid' || rawStatus === 'unknown'
        ? rawStatus
        : undefined;

    let additionalCosts: Array<{label: string; amountInr: number | null}> | undefined;
    if (args.additionalCosts !== undefined) {
      if (!Array.isArray(args.additionalCosts)) {
        const msg = 'additionalCosts must be an array of { label, amountInr } objects.';
        return {
          ok: false,
          toolName: name,
          validatedArgs: args,
          errorMessage: msg,
          payload: {error: msg, code: 'INVALID_INPUT'},
        };
      }
      additionalCosts = [];
      for (const entry of args.additionalCosts) {
        if (!isPlainObject(entry) || typeof entry.label !== 'string') {
          const msg = 'Each additionalCosts entry must have a string "label" and numeric or null "amountInr".';
          return {
            ok: false,
            toolName: name,
            validatedArgs: args,
            errorMessage: msg,
            payload: {error: msg, code: 'INVALID_INPUT'},
          };
        }
        if (
          entry.amountInr !== null &&
          (typeof entry.amountInr !== 'number' ||
            !Number.isFinite(entry.amountInr) ||
            entry.amountInr < 0)
        ) {
          const msg = `Additional cost "${entry.label}" must be a non-negative number or null.`;
          return {
            ok: false,
            toolName: name,
            validatedArgs: args,
            errorMessage: msg,
            payload: {error: msg, code: 'INVALID_INPUT'},
          };
        }
        additionalCosts.push({label: entry.label, amountInr: entry.amountInr});
      }
    }

    const validatedArgs: Record<string, unknown> = {
      priceInr: (priceInr ?? null) as number | null,
      deliveryFeeInr: (deliveryFeeInr ?? null) as number | null,
      ...(deliveryFeeStatus ? {deliveryFeeStatus} : {}),
      ...(additionalCosts ? {additionalCosts} : {}),
    };

    const outcome = await calculateTotalCostTool.execute({
      priceInr: (priceInr ?? null) as number | null,
      deliveryFeeInr: (deliveryFeeInr ?? null) as number | null,
      deliveryFeeStatus,
      additionalCosts,
    });

    if (!outcome.ok) {
      return {
        ok: false,
        toolName: name,
        validatedArgs,
        errorMessage: outcome.error.message,
        payload: {error: outcome.error.message, code: outcome.error.code},
      };
    }

    return {
      ok: true,
      toolName: name,
      validatedArgs,
      payload: {...outcome.data},
    };
  }

  if (name === 'score_product_fit') {
    const check = assertTabInScope(args.tabId, context.allowedTabIds);
    if (!check.ok) {
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: check.message,
        payload: {error: check.message, code: 'SCOPE_VIOLATION'},
      };
    }

    const product = context.extractedByTabId.get(check.tabId);
    if (!product) {
      const msg = `No extracted product found for tabId ${check.tabId}. Call extract_product_details first.`;
      return {
        ok: false,
        toolName: name,
        validatedArgs: {tabId: check.tabId},
        errorMessage: msg,
        payload: {error: msg, code: 'INSUFFICIENT_PRODUCTS'},
      };
    }

    const priorities = Array.isArray(args.priorities)
      ? args.priorities.filter((p): p is string => typeof p === 'string').map((s) => s.trim()).filter(Boolean)
      : context.customPriorities;

    const rawWeights = isPlainObject(args.weights) ? args.weights : undefined;
    const weights = normalizeScoringWeights(
      rawWeights
        ? {
            cost: typeof rawWeights.cost === 'number' ? rawWeights.cost : context.weights.cost,
            performance:
              typeof rawWeights.performance === 'number'
                ? rawWeights.performance
                : context.weights.performance,
            battery:
              typeof rawWeights.battery === 'number' ? rawWeights.battery : context.weights.battery,
            rating:
              typeof rawWeights.rating === 'number' ? rawWeights.rating : context.weights.rating,
            warranty:
              typeof rawWeights.warranty === 'number'
                ? rawWeights.warranty
                : context.weights.warranty,
          }
        : context.weights
    );

    const rawPreset = args.presetId;
    const presetId: PreferencePresetId =
      rawPreset === 'best_value' ||
      rawPreset === 'performance' ||
      rawPreset === 'battery_life' ||
      rawPreset === 'lowest_cost' ||
      rawPreset === 'custom'
        ? rawPreset
        : context.presetId;

    const budgetArg =
      typeof args.budgetInr === 'number' && Number.isFinite(args.budgetInr) && args.budgetInr > 0
        ? args.budgetInr
        : args.budgetInr === null
          ? null
          : context.budgetInr;

    const peerCosts = Array.from(context.extractedByTabId.values())
      .map((p) => (p.priceInr !== null ? p.priceInr + (p.deliveryFeeInr ?? 0) : null))
      .filter((v): v is number => v !== null);
    const peerMinCostInr = peerCosts.length >= 2 ? Math.min(...peerCosts) : null;
    const peerMaxCostInr = peerCosts.length >= 2 ? Math.max(...peerCosts) : null;

    const rawCatOverride = args.categoryOverride;
    const categoryOverride: ProductCategory | 'auto' =
      rawCatOverride === 'electronics' ||
      rawCatOverride === 'clothing' ||
      rawCatOverride === 'footwear' ||
      rawCatOverride === 'home' ||
      rawCatOverride === 'beauty' ||
      rawCatOverride === 'sports' ||
      rawCatOverride === 'general' ||
      rawCatOverride === 'auto'
        ? rawCatOverride
        : context.categoryOverride ?? 'auto';

    const validatedArgs: Record<string, unknown> = {
      tabId: check.tabId,
      presetId,
      weights,
      priorities,
      budgetInr: budgetArg,
      categoryOverride,
    };

    const outcome = await scoreProductFitTool.execute({
      product,
      budgetInr: budgetArg,
      priorities,
      weights,
      presetId,
      peerMinCostInr,
      peerMaxCostInr,
      categoryOverride,
    });

    if (!outcome.ok) {
      return {
        ok: false,
        toolName: name,
        validatedArgs,
        errorMessage: outcome.error.message,
        payload: {error: outcome.error.message, code: outcome.error.code},
      };
    }

    context.fitScoresByTabId.set(check.tabId, outcome.data);
    return {
      ok: true,
      toolName: name,
      validatedArgs,
      payload: {...outcome.data},
    };
  }

  if (name === 'validate_recommendation') {
    const rawRecId = args.recommendedTabId;
    if (
      rawRecId !== null &&
      rawRecId !== undefined &&
      (typeof rawRecId !== 'number' || !Number.isInteger(rawRecId))
    ) {
      const msg = 'recommendedTabId must be an integer or null.';
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: msg,
        payload: {error: msg, code: 'INVALID_INPUT'},
      };
    }

    const recommendedTabId = typeof rawRecId === 'number' ? rawRecId : null;
    const claimedPriceInr =
      typeof args.claimedPriceInr === 'number' || args.claimedPriceInr === null
        ? args.claimedPriceInr
        : undefined;
    const claimedTotalCostInr =
      typeof args.claimedTotalCostInr === 'number' || args.claimedTotalCostInr === null
        ? args.claimedTotalCostInr
        : undefined;
    const rawDeliv = args.claimedDeliveryFeeStatus;
    const claimedDeliveryFeeStatus: DeliveryFeeStatus | undefined =
      rawDeliv === 'free' || rawDeliv === 'paid' || rawDeliv === 'unknown'
        ? rawDeliv
        : undefined;
    const rawBudget = args.claimedBudgetStatus;
    const claimedBudgetStatus =
      rawBudget === 'within_budget' ||
      rawBudget === 'over_budget' ||
      rawBudget === 'unknown' ||
      rawBudget === 'no_budget_set'
        ? rawBudget
        : undefined;

    const claimedSpecs: ClaimedSpecInput[] = Array.isArray(args.claimedSpecs)
      ? args.claimedSpecs
          .filter(
            (item): item is {name: string; value: string} =>
              isPlainObject(item) &&
              typeof item.name === 'string' &&
              typeof item.value === 'string'
          )
          .map((item) => ({name: item.name, value: item.value}))
      : [];

    const claimedPoints: string[] = Array.isArray(args.claimedPoints)
      ? args.claimedPoints.filter((p): p is string => typeof p === 'string')
      : [];

    const validatedArgs: Record<string, unknown> = {
      recommendedTabId,
      ...(claimedPriceInr !== undefined ? {claimedPriceInr} : {}),
      ...(claimedTotalCostInr !== undefined ? {claimedTotalCostInr} : {}),
      ...(claimedDeliveryFeeStatus !== undefined ? {claimedDeliveryFeeStatus} : {}),
      ...(claimedBudgetStatus !== undefined ? {claimedBudgetStatus} : {}),
      ...(claimedSpecs.length > 0 ? {claimedSpecs} : {}),
      ...(claimedPoints.length > 0 ? {claimedPoints} : {}),
    };

    const outcome = await validateRecommendationTool.execute({
      recommendedTabId,
      selectedTabIds: Array.from(context.allowedTabIds),
      extractedProducts: Array.from(context.extractedByTabId.values()),
      budgetInr: context.budgetInr,
      claimedPriceInr,
      claimedTotalCostInr,
      claimedDeliveryFeeStatus,
      claimedBudgetStatus,
      claimedSpecs,
      claimedPoints,
    });

    if (!outcome.ok) {
      return {
        ok: false,
        toolName: name,
        validatedArgs,
        errorMessage: outcome.error.message,
        payload: {error: outcome.error.message, code: outcome.error.code},
      };
    }

    context.latestValidation = outcome.data;
    return {
      ok: true,
      toolName: name,
      validatedArgs,
      payload: {...outcome.data},
    };
  }

  // compare_products
  let targetTabIds: number[];
  if (args.tabIds !== undefined) {
    if (!Array.isArray(args.tabIds)) {
      const msg = 'tabIds must be an array of integers when provided.';
      return {
        ok: false,
        toolName: name,
        validatedArgs: args,
        errorMessage: msg,
        payload: {error: msg, code: 'INVALID_INPUT'},
      };
    }
    targetTabIds = [];
    for (const rawId of args.tabIds) {
      const check = assertTabInScope(rawId, context.allowedTabIds);
      if (!check.ok) {
        return {
          ok: false,
          toolName: name,
          validatedArgs: args,
          errorMessage: check.message,
          payload: {error: check.message, code: 'SCOPE_VIOLATION'},
        };
      }
      targetTabIds.push(check.tabId);
    }
  } else {
    targetTabIds = Array.from(context.extractedByTabId.keys());
  }

  const productsToCompare = targetTabIds
    .map((id) => context.extractedByTabId.get(id))
    .filter((p): p is Product => Boolean(p));

  if (productsToCompare.length < 2) {
    const msg =
      'At least two products must be extracted via extract_product_details before calling compare_products.';
    return {
      ok: false,
      toolName: name,
      validatedArgs: {tabIds: targetTabIds},
      errorMessage: msg,
      payload: {error: msg, code: 'INSUFFICIENT_PRODUCTS'},
    };
  }

  const budgetArg =
    typeof args.budgetInr === 'number' && Number.isFinite(args.budgetInr) && args.budgetInr > 0
      ? args.budgetInr
      : context.budgetInr;
  const prefsArg =
    typeof args.preferencesText === 'string'
      ? args.preferencesText
      : context.preferencesText;

  const rawCompareCategory = args.categoryOverride;
  const compareCategoryOverride: ProductCategory | 'auto' =
    rawCompareCategory === 'electronics' ||
    rawCompareCategory === 'clothing' ||
    rawCompareCategory === 'footwear' ||
    rawCompareCategory === 'home' ||
    rawCompareCategory === 'beauty' ||
    rawCompareCategory === 'sports' ||
    rawCompareCategory === 'general' ||
    rawCompareCategory === 'auto'
      ? rawCompareCategory
      : context.categoryOverride ?? 'auto';

  const validatedArgs: Record<string, unknown> = {
    tabIds: targetTabIds,
    budgetInr: budgetArg,
    ...(prefsArg ? {preferencesText: prefsArg} : {}),
    categoryOverride: compareCategoryOverride,
  };

  const outcome = await compareProductsTool.execute({
    products: productsToCompare,
    budgetInr: budgetArg,
    preferencesText: prefsArg,
    categoryOverride: compareCategoryOverride,
  });

  if (!outcome.ok) {
    return {
      ok: false,
      toolName: name,
      validatedArgs,
      errorMessage: outcome.error.message,
      payload: {error: outcome.error.message, code: outcome.error.code},
    };
  }

  context.latestComparison = outcome.data;
  return {
    ok: true,
    toolName: name,
    validatedArgs,
    payload: {
      activeCategory: outcome.data.activeCategory,
      detectedCategoriesByTabId: outcome.data.detectedCategoriesByTabId,
      areCategoriesComparable: outcome.data.areCategoriesComparable,
      categoryWarning: outcome.data.categoryWarning,
      variantWarnings: outcome.data.variantWarnings,
      budgetInr: outcome.data.budgetInr,
      budgetFitByTabId: outcome.data.budgetFitByTabId,
      lowestKnownPriceTabId: outcome.data.lowestKnownPriceTabId,
      lowestKnownTotalTabId: outcome.data.lowestKnownTotalTabId,
      highestRatingTabId: outcome.data.highestRatingTabId,
      costBreakdownsByTabId: outcome.data.costBreakdownsByTabId,
      factualSummary: outcome.data.factualSummary,
      comparedRows: outcome.data.rows.map((row) => ({
        label: row.label,
        differs: row.differs,
        valuesByTabId: row.valuesByTabId,
      })),
    },
  };
}
