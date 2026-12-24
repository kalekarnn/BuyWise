import {CATEGORY_DEFINITIONS} from '@/src/config/categories';
import type {
  AttributeConflictSummary,
  AttributeConflictValue,
  ExtractionConfidence,
  ExtractionMethod,
  ExtractionVerificationStatus,
  RawAttributeCandidate,
  StructuredAttribute,
} from '@/src/types/extraction';
import type {ProductCategory} from '@/src/types/product';

/**
 * Canonical cross-site attribute synonym mapping so Amazon India and Flipkart
 * labels (e.g. "RAM Memory Installed Size" vs "Installed RAM") deduplicate and
 * conflict-check cleanly without silently discarding disagreements.
 */
const CANONICAL_NAME_MAP: Array<{canonical: string; aliases: string[]}> = [
  {canonical: 'Brand', aliases: ['brand', 'brand name', 'manufacturer brand']},
  {canonical: 'Model', aliases: ['model', 'model name', 'model number', 'item model number', 'model id', 'part number']},
  {canonical: 'Processor', aliases: ['processor', 'cpu', 'chipset', 'cpu model', 'processor type', 'processor brand']},
  {canonical: 'RAM', aliases: ['ram', 'memory', 'installed ram', 'system memory', 'ram memory installed size', 'ram size']},
  {canonical: 'Storage', aliases: ['storage', 'internal storage', 'rom', 'ssd capacity', 'hard disk size', 'memory storage capacity', 'ssd']},
  {canonical: 'Storage Capacity', aliases: ['hard drive size']},
  {canonical: 'Battery', aliases: ['battery', 'battery capacity', 'battery life', 'cell capacity', 'battery power rating']},
  {canonical: 'Display', aliases: ['display', 'screen size', 'display size', 'standing screen display size', 'resolution', 'display type']},
  {canonical: 'Operating System', aliases: ['operating system', 'os', 'os version']},
  {canonical: 'Warranty', aliases: ['warranty', 'warranty summary', 'warranty period', 'manufacturer warranty']},
  {canonical: 'Return Policy', aliases: ['return policy', 'returns', 'replacement policy']},
  {canonical: 'Seller', aliases: ['seller', 'sold by']},
  {canonical: 'Fabric', aliases: ['fabric', 'fabric type', 'composition', 'material composition', 'garment fabric']},
  {canonical: 'Material', aliases: ['material', 'outer material', 'upper material', 'body material', 'primary material', 'material type']},
  {canonical: 'Size', aliases: ['size', 'selected size', 'shoe size', 'uk size', 'india size', 'apparel size']},
  {canonical: 'Fit', aliases: ['fit', 'fit type', 'silhouette']},
  {canonical: 'Pattern', aliases: ['pattern', 'pattern type', 'print', 'design']},
  {canonical: 'Care instructions', aliases: ['care instructions', 'wash care', 'care', 'washing instructions']},
  {canonical: 'Closure', aliases: ['closure', 'closure type', 'fastening']},
  {canonical: 'Sole', aliases: ['sole', 'sole material', 'outsole']},
  {canonical: 'Intended use', aliases: ['intended use', 'activity', 'occasion', 'sport', 'ideal for', 'exercise type']},
  {canonical: 'Dimensions', aliases: ['dimensions', 'product dimensions', 'item dimensions', 'item dimensions lxwxh']},
  {canonical: 'Capacity', aliases: ['capacity', 'volume', 'net volume', 'jar capacity', 'storage capacity', 'item volume']},
  {canonical: 'Compatibility', aliases: ['compatibility', 'compatible devices', 'compatible with', 'surface recommendation', 'power source']},
  {canonical: 'Weight', aliases: ['weight', 'item weight', 'net weight']},
  {canonical: 'Skin type', aliases: ['skin type', 'hair type', 'suitable for']},
  {canonical: 'Ingredients', aliases: ['ingredients', 'key ingredients', 'active ingredients']},
  {canonical: 'SPF', aliases: ['spf', 'sun protection factor', 'spf rating']},
  {canonical: 'Net quantity', aliases: ['net quantity', 'quantity', 'pack size']},
  {canonical: 'Fragrance', aliases: ['scent', 'fragrance', 'flavor']},
  {canonical: 'Finish / Form', aliases: ['item form', 'form', 'finish', 'texture', 'product form']},
];

function cleanText(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\u200e|\u200f|\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function normKey(raw: string): string {
  return cleanText(raw)
    .toLowerCase()
    .replace(/[:：]+$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function canonicalizeAttributeName(rawName: string): {name: string; mappedFromAlias: boolean} {
  const cleaned = cleanText(rawName).replace(/[:：]+$/, '');
  const normalized = normKey(cleaned);
  for (const entry of CANONICAL_NAME_MAP) {
    if (entry.aliases.includes(normalized)) {
      const exactSame = normKey(entry.canonical) === normalized;
      return {name: entry.canonical, mappedFromAlias: !exactSame};
    }
  }
  return {name: cleaned, mappedFromAlias: false};
}

/**
 * Normalizes common unit formatting strictly without inventing facts.
 * Returns whether normalization altered the semantic formatting of the value.
 */
export function normalizeAttributeValue(rawValue: string): {value: string; unitNormalized: boolean} {
  const original = cleanText(rawValue);
  let next = original;
  // Standardize unit spacing (e.g., "8GB" -> "8 GB", "5000mAh" -> "5000 mAh", "250ml" -> "250 ml")
  next = next.replace(/(\d+(?:\.\d+)?)\s*(mah|wh|gb|tb|mb|ghz|mhz|ml|kg|gm|g|cm|mm|w|oz|fps|hz|inch|inches|hrs?|hours?|yrs?|years?|months?)\b/gi, (_m, num: string, unit: string) => {
    const u = unit.toLowerCase();
    const canonicalUnit =
      u === 'mah'
        ? 'mAh'
        : u === 'wh'
          ? 'Wh'
          : u === 'gb'
            ? 'GB'
            : u === 'tb'
              ? 'TB'
              : u === 'mb'
                ? 'MB'
                : u === 'ghz'
                  ? 'GHz'
                  : u === 'mhz'
                    ? 'MHz'
                    : u === 'hz'
                      ? 'Hz'
                      : u === 'w'
                        ? 'W'
                        : u === 'gm'
                          ? 'g'
                          : u === 'yr' || u === 'yrs' || u === 'year' || u === 'years'
                            ? Number(num) === 1
                              ? 'Year'
                              : 'Years'
                            : u === 'hr' || u === 'hrs' || u === 'hour' || u === 'hours'
                              ? Number(num) === 1
                                ? 'Hour'
                                : 'Hours'
                              : u === 'month' || u === 'months'
                                ? Number(num) === 1
                                  ? 'Month'
                                  : 'Months'
                                : u === 'inch' || u === 'inches'
                                  ? 'inches'
                                  : u;
    return `${num} ${canonicalUnit}`;
  });

  const unitNormalized = next !== original;
  return {value: next, unitNormalized};
}

function comparableValueSignature(value: string): string {
  return normKey(normalizeAttributeValue(value).value);
}

function statusFromMethod(
  method: ExtractionMethod,
  afterExpansion: boolean,
  inferred: boolean
): ExtractionVerificationStatus {
  if (inferred) return 'inferred_normalization';
  if (method === 'json_ld' || method === 'open_graph' || method === 'meta_tag') {
    return 'extracted_structured';
  }
  if (afterExpansion || method === 'expanded_section') {
    return 'extracted_after_expansion';
  }
  return 'verified_visible';
}

function confidenceFromStatus(status: ExtractionVerificationStatus, method: ExtractionMethod): ExtractionConfidence {
  if (status === 'conflicting_information' || status === 'not_found') return 'low';
  if (status === 'inferred_normalization' || method === 'generic_fallback' || method === 'dom_text') {
    return 'medium';
  }
  if (status === 'verified_visible' || status === 'extracted_structured' || status === 'extracted_after_expansion') {
    return 'high';
  }
  return 'medium';
}

const STATUS_PRIORITY: Record<ExtractionVerificationStatus, number> = {
  verified_visible: 4,
  extracted_structured: 3,
  extracted_after_expansion: 3,
  inferred_normalization: 2,
  conflicting_information: 1,
  not_found: 0,
};

export function normalizeAndDeduplicateAttributes(params: {
  candidates: RawAttributeCandidate[];
  sourceUrl: string;
  category: ProductCategory;
  requiredAttributes?: string[];
  extractedAt?: string;
}): {
  attributes: StructuredAttribute[];
  specifications: Record<string, string>;
  conflicts: AttributeConflictSummary[];
  missingFields: string[];
  overallConfidence: ExtractionConfidence;
  duplicatesRemoved: number;
} {
  const {candidates, sourceUrl, category, requiredAttributes = [], extractedAt = new Date().toISOString()} = params;

  interface Bucket {
    canonicalName: string;
    entries: Array<{
      originalLabel: string;
      originalValue: string;
      normalizedValue: string;
      signature: string;
      sourceSection: string;
      method: ExtractionMethod;
      afterExpansion: boolean;
      hiddenContent: boolean;
      visibilityState: 'visible' | 'hidden_or_clipped' | 'expanded_active';
      status: ExtractionVerificationStatus;
    }>;
  }

  const buckets = new Map<string, Bucket>();
  let duplicatesRemoved = 0;

  for (const candidate of candidates) {
    const rawName = cleanText(candidate.rawName).replace(/[:：]+$/, '');
    const rawValue = cleanText(candidate.rawValue);
    if (!rawName || !rawValue || rawName.length > 80 || rawValue.length > 400) continue;

    const {name: canonicalName} = canonicalizeAttributeName(rawName);
    const {value: normalizedValue, unitNormalized} = normalizeAttributeValue(rawValue);
    const signature = comparableValueSignature(normalizedValue);
    if (!signature) continue;

    const isHidden = Boolean(candidate.hiddenContent || candidate.visibilityState === 'hidden_or_clipped');
    const visibilityState: 'visible' | 'hidden_or_clipped' | 'expanded_active' =
      candidate.visibilityState ??
      (candidate.afterExpansion
        ? 'expanded_active'
        : isHidden
          ? 'hidden_or_clipped'
          : 'visible');

    const baseStatus = statusFromMethod(
      candidate.method,
      candidate.afterExpansion,
      unitNormalized && candidate.method === 'generic_fallback'
    );

    const bucketKey = normKey(canonicalName);
    const bucket = buckets.get(bucketKey) ?? {canonicalName, entries: []};

    // Deduplicate identical signature within same bucket
    const existing = bucket.entries.find((e) => e.signature === signature);
    if (existing) {
      duplicatesRemoved += 1;
      // Upgrade hidden passive entry if later confirmed via visible or actively expanded UI!
      const incomingBeatsVisibility =
        existing.hiddenContent && !isHidden;
      if (
        incomingBeatsVisibility ||
        STATUS_PRIORITY[baseStatus] > STATUS_PRIORITY[existing.status]
      ) {
        existing.status = baseStatus;
        existing.sourceSection = candidate.sourceSection || existing.sourceSection;
        existing.method = candidate.method;
        existing.afterExpansion = candidate.afterExpansion;
        existing.hiddenContent = isHidden;
        existing.visibilityState = visibilityState;
      }
    } else {
      bucket.entries.push({
        originalLabel: rawName,
        originalValue: rawValue,
        normalizedValue,
        signature,
        sourceSection: candidate.sourceSection || (isHidden ? 'Hidden DOM container' : 'Visible Page'),
        method: candidate.method,
        afterExpansion: candidate.afterExpansion,
        hiddenContent: isHidden,
        visibilityState,
        status: baseStatus,
      });
    }

    buckets.set(bucketKey, bucket);
  }

  const attributes: StructuredAttribute[] = [];
  const specifications: Record<string, string> = {};
  const conflicts: AttributeConflictSummary[] = [];

  for (const bucket of buckets.values()) {
    // Check for conflicting distinct values
    if (bucket.entries.length > 1) {
      const distinctValues: AttributeConflictValue[] = bucket.entries.map((e) => ({
        value: e.normalizedValue,
        sourceSection: e.sourceSection,
        extractionMethod: e.method,
      }));
      // Pick most trusted only for reference display, but explicitly flag conflict and preserve ALL values!
      const primary = [...bucket.entries].sort((a, b) => {
        if (a.hiddenContent !== b.hiddenContent) return a.hiddenContent ? 1 : -1;
        return STATUS_PRIORITY[b.status] - STATUS_PRIORITY[a.status];
      })[0];
      attributes.push({
        name: bucket.canonicalName,
        originalLabel: primary.originalLabel,
        normalizedValue: primary.normalizedValue,
        originalValue: primary.originalValue,
        sourceSection: primary.sourceSection,
        sourceUrl,
        extractionMethod: primary.method,
        confidence: 'low',
        verificationStatus: 'conflicting_information',
        extractedAt,
        visibilityState: primary.visibilityState,
        hiddenContent: primary.hiddenContent,
        conflictingValues: distinctValues,
      });
      conflicts.push({
        attributeName: bucket.canonicalName,
        values: distinctValues,
      });
      specifications[bucket.canonicalName] = distinctValues
        .map((d) => `${d.value} [${d.sourceSection}]`)
        .join(' vs ');
      continue;
    }

    const single = bucket.entries[0];
    // Never pretend passive hidden/clipped DOM content is high-confidence visible UI state
    const baseConfidence = confidenceFromStatus(single.status, single.method);
    const confidence: ExtractionConfidence =
      single.hiddenContent && baseConfidence === 'high' ? 'medium' : baseConfidence;
    attributes.push({
      name: bucket.canonicalName,
      originalLabel: single.originalLabel,
      normalizedValue: single.normalizedValue,
      originalValue: single.originalValue,
      sourceSection: single.sourceSection,
      sourceUrl,
      extractionMethod: single.method,
      confidence,
      verificationStatus: single.status,
      extractedAt,
      visibilityState: single.visibilityState,
      hiddenContent: single.hiddenContent,
    });
    specifications[bucket.canonicalName] = single.normalizedValue;
  }

  // Check category-relevant + user/Gemini requiredAttributes and explicitly record missing ones as "not_found"
  const expectedNames = new Set<string>();
  const categoryDef = CATEGORY_DEFINITIONS[category];
  for (const attr of categoryDef.attributes) {
    expectedNames.add(attr.label);
  }
  for (const req of requiredAttributes) {
    const cleaned = cleanText(req);
    if (cleaned) expectedNames.add(canonicalizeAttributeName(cleaned).name);
  }

  const missingFields: string[] = [];
  const presentKeys = new Set(attributes.map((a) => normKey(a.name)));
  for (const expected of expectedNames) {
    const expectedKey = normKey(expected);
    const matched =
      presentKeys.has(expectedKey) ||
      Array.from(presentKeys).some(
        (k) => k.length >= 3 && expectedKey.length >= 3 && (k.includes(expectedKey) || expectedKey.includes(k))
      );
    if (!matched) {
      missingFields.push(expected);
      attributes.push({
        name: expected,
        normalizedValue: null,
        originalValue: null,
        sourceSection: 'Not found on page',
        sourceUrl,
        extractionMethod: 'generic_fallback',
        confidence: 'low',
        verificationStatus: 'not_found',
        extractedAt,
      });
    }
  }

  const foundCount = attributes.filter((a) => a.verificationStatus !== 'not_found').length;
  const highCount = attributes.filter((a) => a.confidence === 'high').length;
  let overallConfidence: ExtractionConfidence = 'low';
  if (foundCount >= 3 && conflicts.length === 0 && highCount / Math.max(foundCount, 1) >= 0.6) {
    overallConfidence = 'high';
  } else if (foundCount >= 1) {
    overallConfidence = 'medium';
  }

  return {
    attributes,
    specifications,
    conflicts,
    missingFields,
    overallConfidence,
    duplicatesRemoved,
  };
}
