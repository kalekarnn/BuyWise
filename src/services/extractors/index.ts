import {isSupportedProductUrl} from '@/src/config/supportedSites';
import {isChromeExtensionRuntime} from '@/src/services/tabs';
import type {
  ExtractionStageProgress,
  ProductExtractionReport,
  SmartExtractionOptions,
} from '@/src/types/extraction';
import type {
  ExtractionFailure,
  Product,
  RawProductSnapshot,
  SupportedSiteId,
} from '@/src/types/product';
import {
  extractRawAmazonInSnapshot,
  normalizeAmazonInSnapshot,
} from './amazonInAdapter';
import {runAmazonSmartExtractionInPage} from './amazonAdapter';
import {
  extractRawFlipkartSnapshot,
  normalizeFlipkartSnapshot,
  runFlipkartSmartExtractionInPage,
} from './flipkartAdapter';
import {buildNormalizedProduct} from './shared';
import {getSiteSelectorConfig} from './siteSelectors';
import {runSmartDomExtractionInPage} from './smartDomPipeline';

export {runSmartDomExtractionInPage} from './smartDomPipeline';
export {
  runAmazonSmartExtractionInPage,
  extractAmazonProdDetailsSections,
  extractAmazonAlternativeTables,
  extractAmazonDetailBullets,
  extractAmazonJsonLd,
  expandAmazonCollapsedHeadersIfNeeded,
} from './amazonAdapter';
export {
  runFlipkartSmartExtractionInPage,
  extractInitialProductData,
  findProductDetailSections,
  expandAllDetailsSection,
  discoverSpecificationTabs,
  activateSpecificationTab,
  expandShowMoreSections,
  extractSpecificationPairs,
  extractDescription,
  extractWarrantyDetails,
  extractManufacturerDetails,
  normalizeExtractedAttributes,
} from './flipkartAdapter';
export {getSiteSelectorConfig} from './siteSelectors';
export {normalizeAndDeduplicateAttributes, canonicalizeAttributeName, normalizeAttributeValue} from './attributeNormalizer';

export interface SiteExtractionAdapter {
  readonly siteId: SupportedSiteId;
  readonly siteName: string;
  readonly extractRawSnapshot: () => RawProductSnapshot;
  normalize(
    tabId: number,
    snapshot: RawProductSnapshot,
    fallbackIdentifier?: string | null
  ): Product;
}

const SITE_ADAPTERS: Record<SupportedSiteId, SiteExtractionAdapter> = {
  amazon_in: {
    siteId: 'amazon_in',
    siteName: 'Amazon India',
    extractRawSnapshot: extractRawAmazonInSnapshot,
    normalize: normalizeAmazonInSnapshot,
  },
  flipkart: {
    siteId: 'flipkart',
    siteName: 'Flipkart',
    extractRawSnapshot: extractRawFlipkartSnapshot,
    normalize: normalizeFlipkartSnapshot,
  },
};

export function getSiteAdapter(siteId: SupportedSiteId): SiteExtractionAdapter {
  return SITE_ADAPTERS[siteId];
}

export type ExtractProductOutcome =
  | {ok: true; product: Product}
  | {ok: false; failure: ExtractionFailure};

export type DeepExtractProductOutcome =
  | {ok: true; product: Product; report: ProductExtractionReport}
  | {ok: false; failure: ExtractionFailure};

async function resolveSupportedTab(tabId: number): Promise<
  | {
      ok: true;
      tab: chrome.tabs.Tab;
      adapter: SiteExtractionAdapter;
      productIdentifier: string | null;
    }
  | {ok: false; failure: ExtractionFailure}
> {
  if (!isChromeExtensionRuntime() || !chrome.scripting?.executeScript) {
    return {
      ok: false,
      failure: {
        tabId,
        code: 'RUNTIME_UNAVAILABLE',
        message:
          'Product extraction requires running BuyWise Agent as an unpacked Chrome extension with scripting permission.',
      },
    };
  }

  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return {
      ok: false,
      failure: {
        tabId,
        code: 'TAB_NOT_FOUND',
        message: `Tab #${tabId} is no longer open or accessible. Refresh the product list and try again.`,
      },
    };
  }

  if (!tab.url) {
    return {
      ok: false,
      failure: {
        tabId,
        title: tab.title,
        code: 'UNSUPPORTED_PAGE',
        message:
          'This tab URL is not accessible under BuyWise Agent host permissions (only Amazon India and Flipkart are supported).',
      },
    };
  }

  const {site, isProductPage, productIdentifier} = isSupportedProductUrl(tab.url);
  if (!site || !isProductPage) {
    return {
      ok: false,
      failure: {
        tabId,
        url: tab.url,
        title: tab.title,
        code: 'UNSUPPORTED_PAGE',
        message:
          'This tab is not a supported Amazon India or Flipkart product detail page. BuyWise currently supports Amazon India (amazon.in) and Flipkart (flipkart.com) product pages.',
      },
    };
  }

  return {
    ok: true,
    tab,
    adapter: getSiteAdapter(site.id),
    productIdentifier,
  };
}

/**
 * Runs the 4-stage Smart Multi-Stage Product Extractor inside an open Amazon India
 * or Flipkart tab (Stage 1 initial JSON-LD/OG/visible -> Stage 2 dynamic section
 * discovery -> Stage 3 safety-guarded expansion + scroll + MutationObserver ->
 * Stage 4 deep extraction + normalization + conflict detection).
 */
export async function deepExtractProductFromTab(
  tabId: number,
  options: SmartExtractionOptions & {
    signal?: AbortSignal;
    onStage?: (stage: ExtractionStageProgress) => void;
  } = {}
): Promise<DeepExtractProductOutcome> {
  if (options.signal?.aborted) {
    return {
      ok: false,
      failure: {
        tabId,
        code: 'EXTRACTION_FAILED',
        message: 'Extraction was cancelled before starting.',
      },
    };
  }

  const resolved = await resolveSupportedTab(tabId);
  if (!resolved.ok) return resolved;

  const {tab, adapter, productIdentifier} = resolved;
  const selectorConfig = getSiteSelectorConfig(adapter.siteId);
  const safeOptions: SmartExtractionOptions = {
    maxInteractions: options.maxInteractions ?? 8,
    maxScrollSteps: options.maxScrollSteps ?? 4,
    maxDurationMs: options.maxDurationMs ?? 5500,
    settleWaitMs: options.settleWaitMs ?? 180,
    requiredAttributes: options.requiredAttributes ?? [],
    skipInteraction: options.skipInteraction ?? false,
    categoryHint: options.categoryHint ?? 'auto',
  };

  options.onStage?.({
    stage: 'initial_extraction',
    label: 'Initial extraction',
    status: 'running',
    detail: `Starting smart extraction on ${adapter.siteName}…`,
    timestamp: new Date().toISOString(),
  });

  let results: chrome.scripting.InjectionResult<RawProductSnapshot>[];
  try {
    if (adapter.siteId === 'flipkart') {
      results = await chrome.scripting.executeScript({
        target: {tabId},
        func: runFlipkartSmartExtractionInPage,
        args: [safeOptions],
      });
    } else if (adapter.siteId === 'amazon_in') {
      results = await chrome.scripting.executeScript({
        target: {tabId},
        func: runAmazonSmartExtractionInPage,
        args: [safeOptions],
      });
    } else {
      results = await chrome.scripting.executeScript({
        target: {tabId},
        func: runSmartDomExtractionInPage,
        args: [selectorConfig, safeOptions],
      });
    }
  } catch (err) {
    // Graceful fallback to legacy non-interactive snapshot extractor if deep script fails
    try {
      results = await chrome.scripting.executeScript({
        target: {tabId},
        func: adapter.extractRawSnapshot,
      });
    } catch (fallbackErr) {
      const rawMessage = fallbackErr instanceof Error ? fallbackErr.message : String(err);
      return {
        ok: false,
        failure: {
          tabId,
          url: tab.url,
          title: tab.title,
          code: 'EXTRACTION_FAILED',
          message: `Could not read the page DOM on ${adapter.siteName}: ${rawMessage}`,
        },
      };
    }
  }

  const snapshot = results[0]?.result;
  if (!snapshot) {
    return {
      ok: false,
      failure: {
        tabId,
        url: tab.url,
        title: tab.title,
        code: 'EXTRACTION_FAILED',
        message: `The ${adapter.siteName} tab did not return readable product data. Wait for the page to finish loading and retry.`,
      },
    };
  }

  if (snapshot.accessRestriction) {
    const reasonText =
      snapshot.accessRestriction === 'captcha'
        ? 'a CAPTCHA verification challenge'
        : snapshot.accessRestriction === 'login'
          ? 'a sign-in page'
          : 'an access restriction';
    return {
      ok: false,
      failure: {
        tabId,
        url: snapshot.url,
        title: snapshot.pageTitle ?? tab.title,
        code: 'ACCESS_RESTRICTED',
        message: `${adapter.siteName} displayed ${reasonText}. BuyWise Agent will not bypass it—please resolve it directly in that tab and retry.`,
      },
    };
  }

  const product = buildNormalizedProduct({
    tabId,
    site: adapter.siteId,
    siteName: adapter.siteName,
    snapshot,
    fallbackIdentifier: productIdentifier,
    requiredAttributes: options.requiredAttributes,
  });

  if (product.extractionReport) {
    for (const s of product.extractionReport.stageLog) {
      options.onStage?.(s);
    }
  }

  const report: ProductExtractionReport = product.extractionReport ?? {
    tabId,
    url: product.url,
    site: product.site,
    siteName: product.siteName,
    status: product.priceInr === null ? 'partial' : 'completed',
    attributes: product.structuredAttributes ?? [],
    discoveredSections: [],
    interactionSummary: {
      maxInteractions: 0,
      interactionsPerformed: 0,
      sectionsExpanded: 0,
      tabsActivated: 0,
      scrollSteps: 0,
      dynamicNodesObserved: 0,
      durationMs: 0,
      timedOut: false,
      cancelled: false,
      skippedUnsafeControls: 0,
    },
    stageLog: [],
    missingFields: product.missingFields,
    conflicts: [],
    confidence: product.priceInr !== null ? 'medium' : 'low',
    genericFallbackUsed: false,
    errors: [],
    extractedAt: product.extractedAt,
  };

  return {ok: true, product, report};
}

/**
 * Standard extraction entry point (uses Stage 1+ smart extraction with safe
 * defaults and falls back gracefully if interaction cannot run).
 */
export async function extractProductFromTab(tabId: number): Promise<ExtractProductOutcome> {
  const outcome = await deepExtractProductFromTab(tabId, {
    maxInteractions: 4,
    maxScrollSteps: 2,
    maxDurationMs: 3500,
    settleWaitMs: 120,
  });
  if (!outcome.ok) {
    return outcome;
  }
  return {ok: true, product: outcome.product};
}
