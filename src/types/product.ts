import type {
  AmazonExtractionDiagnostics,
  DiscoveredSection,
  ExtractionStageProgress,
  FlipkartExtractionDiagnostics,
  InteractionSummary,
  ProductExtractionReport,
  RawAttributeCandidate,
  StructuredAttribute,
} from './extraction';

export type SupportedSiteId = 'amazon_in' | 'flipkart';

export type DeliveryFeeStatus = 'free' | 'paid' | 'unknown';

export type ProductCategory =
  | 'electronics'
  | 'clothing'
  | 'footwear'
  | 'home'
  | 'beauty'
  | 'sports'
  | 'general';

export interface SelectedVariant {
  size: string | null;
  color: string | null;
  style: string | null;
  availability: string | null;
}

export interface ProductTab {
  tabId: number;
  windowId: number;
  title: string;
  url: string;
  siteId: SupportedSiteId;
  siteName: string;
  productIdentifier: string | null;
  active: boolean;
  favIconUrl?: string;
}

export interface SkippedSiteTab {
  tabId: number;
  title: string;
  url: string;
  siteId: SupportedSiteId;
  siteName: string;
  reason: string;
}

/**
 * Raw serializable snapshot returned directly from the isolated DOM extraction
 * script executed inside an Amazon India or Flipkart product tab.
 */
export interface RawProductSnapshot {
  url: string;
  pageTitle: string | null;
  title: string | null;
  brandText?: string | null;
  modelNumber: string | null;
  priceText: string | null;
  mrpText: string | null;
  deliveryText: string | null;
  ratingText: string | null;
  reviewCountText: string | null;
  availabilityText: string | null;
  specifications: Record<string, string>;
  warrantyText: string | null;
  imageUrl: string | null;
  accessRestriction: 'captcha' | 'login' | 'blocked' | null;
  sellerText?: string | null;
  returnPolicyText?: string | null;
  breadcrumbsText?: string | null;
  selectedVariant?: Partial<SelectedVariant> | null;
  /** Optional multi-stage smart extraction payloads. */
  attributeCandidates?: RawAttributeCandidate[];
  discoveredSections?: DiscoveredSection[];
  interactionSummary?: InteractionSummary;
  stageLog?: ExtractionStageProgress[];
  genericFallbackUsed?: boolean;
  flipkartDiagnostics?: FlipkartExtractionDiagnostics;
  amazonDiagnostics?: AmazonExtractionDiagnostics;
}

/**
 * Common normalized Product model produced by site adapters.
 * Missing values are strictly represented as null (never invented).
 * Delivery fee explicitly distinguishes unknown from free via deliveryFeeStatus.
 */
export interface Product {
  tabId: number;
  url: string;
  site: SupportedSiteId;
  siteName: string;
  title: string | null;
  brand?: string | null;
  modelNumber: string | null;
  priceInr: number | null;
  mrpInr: number | null;
  deliveryFeeInr: number | null;
  deliveryFeeStatus: DeliveryFeeStatus;
  rawDeliveryText: string | null;
  rating: number | null;
  reviewCount: number | null;
  availability: string | null;
  seller: string | null;
  returnPolicy: string | null;
  warranty: string | null;
  detectedCategory: ProductCategory;
  categoryAttributes: Record<string, string | null>;
  selectedVariant: SelectedVariant | null;
  specifications: Record<string, string>;
  imageUrl: string | null;
  extractedAt: string;
  missingFields: string[];
  warnings: string[];
  structuredAttributes?: StructuredAttribute[];
  extractionReport?: ProductExtractionReport;
}

export type ExtractionFailureCode =
  | 'RUNTIME_UNAVAILABLE'
  | 'TAB_NOT_FOUND'
  | 'UNSUPPORTED_PAGE'
  | 'ACCESS_RESTRICTED'
  | 'EXTRACTION_FAILED';

export interface ExtractionFailure {
  tabId: number;
  url?: string;
  title?: string;
  code: ExtractionFailureCode;
  message: string;
}
