import {
  detectProductCategory,
  extractCategoryAttributes,
} from '@/src/config/categories';
import type {
  ProductExtractionReport,
  RawAttributeCandidate,
} from '@/src/types/extraction';
import type {
  DeliveryFeeStatus,
  Product,
  RawProductSnapshot,
  SelectedVariant,
  SupportedSiteId,
} from '@/src/types/product';
import {normalizeAndDeduplicateAttributes} from './attributeNormalizer';

export function normalizeText(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Parses an INR price string strictly into a positive number, or null if absent/invalid.
 * Rejects percentages, EMI-only snippets, or arbitrary non-price text.
 */
export function parseInrPrice(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const text = raw.replace(/\u00a0/g, ' ').trim();
  if (!text) return null;

  // Avoid mistaking standalone EMI/month amounts or discount percentages for product prices.
  if (/^\s*[-+]?\d+(?:\.\d+)?\s*%/.test(text)) {
    return null;
  }
  if (/\b(?:emi|per month|\/mo|\/month)\b/i.test(text) && !/(?:₹|rs\.?|inr)\s*\d/i.test(text)) {
    return null;
  }

  // Prefer the first currency-prefixed value when multiple tokens appear (e.g. "M.R.P.: ₹29,999").
  const currencyMatch = text.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/i);
  const candidate = currencyMatch
    ? currencyMatch[1]
    : /^\s*[\d,]+(?:\.\d{1,2})?\s*$/.test(text)
      ? text.trim()
      : null;

  if (!candidate) return null;

  const numeric = Number.parseFloat(candidate.replace(/,/g, ''));
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  // Round only floating-point noise while keeping exact rupees/paise when present.
  return Math.round(numeric * 100) / 100;
}

/**
 * Parses a product rating out of 5, e.g. "4.3 out of 5 stars" or "4.5".
 */
export function parseRating(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = raw.match(/(\d(?:\.\d{1,2})?)/);
  if (!match?.[1]) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value < 0 || value > 5) {
    return null;
  }
  return Math.round(value * 100) / 100;
}

/**
 * Parses a review or rating count string such as "12,345 ratings" or "1,024 Reviews".
 */
export function parseReviewCount(raw: string | null | undefined): number | null {
  if (!raw) return null;
  // Handle Flipkart combined strings like "1,234 Ratings & 123 Reviews" by preferring Reviews if explicit,
  // otherwise falling back to Ratings/first number.
  const reviewMatch = raw.match(/([\d,]+)\s*reviews?/i);
  const target = reviewMatch ? reviewMatch[1] : raw.match(/([\d,]+)\s*(?:global\s+)?ratings?/i)?.[1] ?? raw.match(/([\d,]+)/)?.[1];
  if (!target) return null;
  const value = Number.parseInt(target.replace(/,/g, ''), 10);
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

export interface ParsedDeliveryFee {
  deliveryFeeInr: number | null;
  deliveryFeeStatus: DeliveryFeeStatus;
}

/**
 * Explicitly distinguishes:
 *  - 'free'    -> deliveryFeeInr: 0 (when page explicitly states free delivery)
 *  - 'paid'    -> deliveryFeeInr: <positive amount>
 *  - 'unknown' -> deliveryFeeInr: null (never assumed to be free!)
 */
export function parseDeliveryFee(raw: string | null | undefined): ParsedDeliveryFee {
  const text = normalizeText(raw);
  if (!text) {
    return {deliveryFeeInr: null, deliveryFeeStatus: 'unknown'};
  }

  if (/\bfree\s+(?:delivery|shipping)\b/i.test(text) || /^free$/i.test(text)) {
    return {deliveryFeeInr: 0, deliveryFeeStatus: 'free'};
  }

  // Handle "₹0 delivery" explicitly as free.
  const zeroMatch = text.match(/(?:₹|rs\.?|inr)\s*0(?:\.00)?\b/i);
  if (zeroMatch && /\b(?:delivery|shipping)\b/i.test(text)) {
    return {deliveryFeeInr: 0, deliveryFeeStatus: 'free'};
  }

  // Handle paid delivery phrases: "₹40 delivery", "Delivery charge ₹99", "₹49 shipping".
  const paidFeeMatch =
    text.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:delivery|shipping|fee|charge)?/i) ??
    text.match(/(?:delivery|shipping)(?:\s+fee|\s+charge)?\s*[:\-]?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i);

  if (paidFeeMatch?.[1]) {
    const amount = Number.parseFloat(paidFeeMatch[1].replace(/,/g, ''));
    if (Number.isFinite(amount) && amount > 0) {
      return {
        deliveryFeeInr: Math.round(amount * 100) / 100,
        deliveryFeeStatus: 'paid',
      };
    }
    if (amount === 0) {
      return {deliveryFeeInr: 0, deliveryFeeStatus: 'free'};
    }
  }

  return {deliveryFeeInr: null, deliveryFeeStatus: 'unknown'};
}

export function sanitizeImageUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeSpecKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function extractModelFromSpecifications(
  specs: Record<string, string>
): string | null {
  const candidates = [
    'item model number',
    'model number',
    'model name',
    'model id',
    'model',
    'part number',
  ];

  const entries = Object.entries(specs);
  for (const target of candidates) {
    for (const [key, value] of entries) {
      if (normalizeSpecKey(key) === target) {
        const cleaned = normalizeText(value);
        if (cleaned) return cleaned;
      }
    }
  }
  return null;
}

export function extractWarrantyFromSpecifications(
  specs: Record<string, string>
): string | null {
  const entries = Object.entries(specs);
  for (const [key, value] of entries) {
    const normalized = normalizeSpecKey(key);
    if (
      normalized.includes('warranty') &&
      !normalized.includes('domestic') &&
      !normalized.includes('international')
    ) {
      const cleaned = normalizeText(value);
      if (cleaned) return cleaned;
    }
  }
  for (const [key, value] of entries) {
    const normalized = normalizeSpecKey(key);
    if (normalized.includes('warranty') || normalized.includes('guarantee')) {
      const cleaned = normalizeText(value);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

export function computeMissingFields(product: {
  title: string | null;
  modelNumber: string | null;
  priceInr: number | null;
  mrpInr: number | null;
  deliveryFeeStatus: DeliveryFeeStatus;
  rating: number | null;
  reviewCount: number | null;
  availability: string | null;
  specifications: Record<string, string>;
  warranty: string | null;
  imageUrl: string | null;
}): string[] {
  const missing: string[] = [];
  if (!product.title) missing.push('title');
  if (!product.modelNumber) missing.push('modelNumber');
  if (product.priceInr === null) missing.push('priceInr');
  if (product.mrpInr === null) missing.push('mrpInr');
  if (product.deliveryFeeStatus === 'unknown') missing.push('deliveryFeeInr');
  if (product.rating === null) missing.push('rating');
  if (product.reviewCount === null) missing.push('reviewCount');
  if (!product.availability) missing.push('availability');
  if (Object.keys(product.specifications).length === 0) missing.push('specifications');
  if (!product.warranty) missing.push('warranty');
  if (!product.imageUrl) missing.push('imageUrl');
  return missing;
}

export function buildNormalizedProduct(params: {
  tabId: number;
  site: SupportedSiteId;
  siteName: string;
  snapshot: RawProductSnapshot;
  fallbackIdentifier?: string | null;
  requiredAttributes?: string[];
  now?: Date;
}): Product {
  const {tabId, site, siteName, snapshot, fallbackIdentifier, requiredAttributes = [], now} = params;
  const extractedAt = (now ?? new Date()).toISOString();

  const cleanedSpecs: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(snapshot.specifications ?? {})) {
    const key = normalizeText(rawKey);
    const value = normalizeText(rawValue);
    if (key && value && key.length <= 80 && value.length <= 300) {
      cleanedSpecs[key] = value;
    }
  }

  const title = normalizeText(snapshot.title);
  const priceInr = parseInrPrice(snapshot.priceText);
  let mrpInr = parseInrPrice(snapshot.mrpText);
  // Sanity check: MRP should never be less than current selling price; if inverted, treat MRP as missing.
  if (mrpInr !== null && priceInr !== null && mrpInr < priceInr) {
    mrpInr = null;
  }

  const {deliveryFeeInr, deliveryFeeStatus} = parseDeliveryFee(snapshot.deliveryText);
  const rating = parseRating(snapshot.ratingText);
  const reviewCount = parseReviewCount(snapshot.reviewCountText);
  const availability = normalizeText(snapshot.availabilityText);
  const modelNumber =
    normalizeText(snapshot.modelNumber) ??
    extractModelFromSpecifications(cleanedSpecs) ??
    null;
  const warranty =
    normalizeText(snapshot.warrantyText) ??
    extractWarrantyFromSpecifications(cleanedSpecs) ??
    null;
  const seller =
    normalizeText(snapshot.sellerText) ??
    normalizeText(cleanedSpecs['Seller'] ?? cleanedSpecs['Sold by'] ?? cleanedSpecs['Manufacturer']) ??
    null;
  const returnPolicy =
    normalizeText(snapshot.returnPolicyText) ??
    normalizeText(cleanedSpecs['Return Policy'] ?? cleanedSpecs['Returns']) ??
    null;
  const imageUrl = sanitizeImageUrl(snapshot.imageUrl);

  const rawVariant = snapshot.selectedVariant;
  const selectedVariant: SelectedVariant | null =
    rawVariant && (rawVariant.size || rawVariant.color || rawVariant.style || rawVariant.availability)
      ? {
          size: normalizeText(rawVariant.size),
          color: normalizeText(rawVariant.color),
          style: normalizeText(rawVariant.style),
          availability: normalizeText(rawVariant.availability),
        }
      : null;

  const detectedCategory = detectProductCategory({
    title,
    url: snapshot.url,
    breadcrumbsText: snapshot.breadcrumbsText,
    specifications: cleanedSpecs,
  });

  const categoryAttributes = extractCategoryAttributes(
    detectedCategory,
    cleanedSpecs,
    warranty,
    selectedVariant
  );

  const warnings: string[] = [];
  if (priceInr === null) {
    warnings.push('Current selling price could not be extracted from the page.');
  }
  if (deliveryFeeStatus === 'unknown') {
    warnings.push(
      'Delivery fee could not be verified as free or paid; total cost may be incomplete.'
    );
  }
  if (!modelNumber && fallbackIdentifier) {
    warnings.push(
      `Model number was not found on the page (site listing ID: ${fallbackIdentifier}).`
    );
  }

  const base = {
    title,
    modelNumber,
    priceInr,
    mrpInr,
    deliveryFeeInr,
    deliveryFeeStatus,
    rating,
    reviewCount,
    availability,
    specifications: cleanedSpecs,
    warranty,
    imageUrl,
  };

  const brand =
    normalizeText(snapshot.brandText) ??
    normalizeText(cleanedSpecs['Brand'] ?? cleanedSpecs['Brand Name']) ??
    null;

  // Build structured attributes & extraction report when smart extraction candidates are present
  let structuredAttributes = undefined;
  let extractionReport: ProductExtractionReport | undefined = undefined;
  const candidates: RawAttributeCandidate[] = Array.isArray(snapshot.attributeCandidates)
    ? snapshot.attributeCandidates
    : [];

  if (candidates.length > 0 || snapshot.stageLog || snapshot.interactionSummary) {
    const normalized = normalizeAndDeduplicateAttributes({
      candidates,
      sourceUrl: snapshot.url,
      category: detectedCategory,
      requiredAttributes,
      extractedAt,
    });
    structuredAttributes = normalized.attributes;

    // Merge normalized canonical specs so normalized units (e.g. "8 GB", "5000 mAh")
    // take precedence over unnormalized raw entries while preserving other keys.
    for (const [k, v] of Object.entries(normalized.specifications)) {
      cleanedSpecs[k] = v;
    }

    const coreMissing = computeMissingFields({
      ...base,
      specifications: cleanedSpecs,
    });
    const combinedMissing = Array.from(new Set([...coreMissing, ...normalized.missingFields]));
    const stageLog = [...(snapshot.stageLog ?? [])];
    stageLog.push({
      stage: 'normalizing_attributes',
      label: 'Normalizing attributes',
      status: 'completed',
      detail: `Normalized ${normalized.attributes.filter((a) => a.verificationStatus !== 'not_found').length} attribute(s); ${normalized.conflicts.length} conflict(s), ${normalized.missingFields.length} missing.`,
      timestamp: extractedAt,
    });

    const isPartial =
      priceInr === null ||
      normalized.conflicts.length > 0 ||
      Boolean(snapshot.interactionSummary?.timedOut) ||
      Boolean(snapshot.interactionSummary?.cancelled) ||
      normalized.attributes.filter((a) => a.verificationStatus !== 'not_found').length === 0;

    stageLog.push({
      stage: isPartial ? 'partial' : 'completed',
      label: isPartial ? 'Extraction partially completed' : 'Extraction completed',
      status: 'completed',
      detail: isPartial
        ? 'Completed with missing, conflicting, or timed-out details.'
        : 'All extraction stages completed successfully.',
      timestamp: extractedAt,
    });

    const reportErrors: string[] = [];
    if (snapshot.interactionSummary?.timedOut) {
      reportErrors.push('Page interaction stopped early after reaching the extraction time limit.');
    }
    if (normalized.conflicts.length > 0) {
      const conflictMsg = `Conflicting specification values detected for: ${normalized.conflicts.map((c) => c.attributeName).join(', ')}.`;
      warnings.push(conflictMsg);
      reportErrors.push(conflictMsg);
    }

    const flipkartDiagnostics = snapshot.flipkartDiagnostics
      ? {
          ...snapshot.flipkartDiagnostics,
          keyValuePairsExtracted: Math.max(
            snapshot.flipkartDiagnostics.keyValuePairsExtracted,
            normalized.attributes.filter((a) => a.verificationStatus !== 'not_found').length
          ),
          duplicateAttributesRemoved:
            snapshot.flipkartDiagnostics.duplicateAttributesRemoved + normalized.duplicatesRemoved,
          conflictingAttributesDetected: Math.max(
            snapshot.flipkartDiagnostics.conflictingAttributesDetected,
            normalized.conflicts.length
          ),
        }
      : undefined;

    const amazonDiagnostics = snapshot.amazonDiagnostics
      ? {
          ...snapshot.amazonDiagnostics,
          missingAttributesCount: combinedMissing.length,
          conflictingAttributesCount: normalized.conflicts.length,
          duplicateAttributesRemoved:
            snapshot.amazonDiagnostics.duplicateAttributesRemoved + normalized.duplicatesRemoved,
          errors: Array.from(
            new Set([...snapshot.amazonDiagnostics.errors, ...reportErrors])
          ),
        }
      : undefined;

    extractionReport = {
      tabId,
      url: snapshot.url,
      site,
      siteName,
      status: isPartial ? 'partial' : 'completed',
      attributes: normalized.attributes,
      discoveredSections: snapshot.discoveredSections ?? [],
      interactionSummary: snapshot.interactionSummary ?? {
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
      stageLog,
      missingFields: combinedMissing,
      conflicts: normalized.conflicts,
      confidence: normalized.overallConfidence,
      genericFallbackUsed: Boolean(snapshot.genericFallbackUsed),
      errors: reportErrors,
      extractedAt,
      ...(flipkartDiagnostics ? {flipkartDiagnostics} : {}),
      ...(amazonDiagnostics ? {amazonDiagnostics} : {}),
    };
  }

  return {
    tabId,
    url: snapshot.url,
    site,
    siteName,
    ...base,
    brand,
    seller,
    returnPolicy,
    detectedCategory,
    categoryAttributes: extractCategoryAttributes(
      detectedCategory,
      cleanedSpecs,
      warranty,
      selectedVariant
    ),
    selectedVariant,
    rawDeliveryText: normalizeText(snapshot.deliveryText),
    extractedAt,
    missingFields: computeMissingFields(base),
    warnings,
    ...(structuredAttributes ? {structuredAttributes} : {}),
    ...(extractionReport ? {extractionReport} : {}),
  };
}
