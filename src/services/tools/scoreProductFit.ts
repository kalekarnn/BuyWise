import {
  CATEGORY_DEFINITIONS,
  extractCategoryAttributes,
} from '@/src/config/categories';
import {
  DEFAULT_SCORING_WEIGHTS,
  normalizeScoringWeights,
  type PreferencePresetId,
  type ScoringWeights,
} from '@/src/config/preferencePresets';
import type {ProductFitScore, ProductScoreComponent} from '@/src/types/comparison';
import type {Product, ProductCategory} from '@/src/types/product';
import {formatInr} from '@/src/utils/currency';
import {calculateTotalCost} from './calculateTotalCost';
import {matchRequiredSpecs} from './inspectProductSpecs';
import {fail, ok, type AgentToolDefinition} from './types';

export interface ScoreProductFitInput {
  product: Product;
  budgetInr?: number | null;
  priorities?: string[];
  weights?: Partial<ScoringWeights>;
  presetId?: PreferencePresetId;
  categoryOverride?: ProductCategory | 'auto';
  /** Optional peer cost bounds to score cost fairly when no budget is specified. */
  peerMinCostInr?: number | null;
  peerMaxCostInr?: number | null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

function parseRamGb(text: string): number | null {
  const match = text.match(/\b(\d+(?:\.\d+)?)\s*gb\b/i);
  if (!match) return null;
  const gb = Number.parseFloat(match[1]);
  return Number.isFinite(gb) && gb > 0 && gb <= 256 ? gb : null;
}

function parseStorageGb(text: string): number | null {
  const tbMatch = text.match(/\b(\d+(?:\.\d+)?)\s*tb\b/i);
  if (tbMatch) {
    const tb = Number.parseFloat(tbMatch[1]);
    return Number.isFinite(tb) && tb > 0 && tb <= 16 ? tb * 1024 : null;
  }
  const gbMatch = text.match(/\b(\d+(?:\.\d+)?)\s*gb\b/i);
  if (!gbMatch) return null;
  const gb = Number.parseFloat(gbMatch[1]);
  return Number.isFinite(gb) && gb >= 16 && gb <= 4096 ? gb : null;
}

function scoreRamGb(gb: number): number {
  if (gb >= 24) return 100;
  if (gb >= 16) return 95;
  if (gb >= 12) return 88;
  if (gb >= 8) return 75;
  if (gb >= 6) return 60;
  if (gb >= 4) return 45;
  return 30;
}

function scoreStorageGb(gb: number): number {
  if (gb >= 1024) return 100;
  if (gb >= 512) return 92;
  if (gb >= 256) return 80;
  if (gb >= 128) return 64;
  if (gb >= 64) return 46;
  return 32;
}

function scoreProcessorText(text: string): number | null {
  const lower = text.toLowerCase();
  if (
    /apple\s*m[34]|core\s*i9|core\s*ultra\s*9|ryzen\s*9|snapdragon\s*8\s*gen|snapdragon\s*8\s*elite|dimensity\s*9[234]00|apple\s*a1[78]/i.test(
      lower
    )
  ) {
    return 95;
  }
  if (
    /apple\s*m[12]|core\s*i7|core\s*ultra\s*7|ryzen\s*7|snapdragon\s*8|snapdragon\s*7\+\s*gen|dimensity\s*8[234]00|dimensity\s*9000|apple\s*a1[56]/i.test(
      lower
    )
  ) {
    return 86;
  }
  if (
    /core\s*i5|core\s*ultra\s*5|ryzen\s*5|snapdragon\s*7|dimensity\s*7[0234]00|dimensity\s*6[013]00|exynos\s*1[345]80/i.test(
      lower
    )
  ) {
    return 74;
  }
  if (/core\s*i3|ryzen\s*3|snapdragon\s*6|snapdragon\s*4|helio\s*g9|exynos\s*1280/i.test(lower)) {
    return 58;
  }
  if (/celeron|pentium|athlon|helio\s*[ga][235]|unisoc|entry/i.test(lower)) {
    return 42;
  }
  return null;
}

function parseBatteryMetric(text: string): {score: number; detail: string} | null {
  const mahMatch = text.match(/\b(\d{3,5})\s*mah\b/i);
  if (mahMatch) {
    const mah = Number.parseInt(mahMatch[1], 10);
    if (mah >= 1000 && mah <= 30000) {
      let score = 40;
      if (mah >= 6000) score = 98;
      else if (mah >= 5500) score = 92;
      else if (mah >= 5000) score = 84;
      else if (mah >= 4500) score = 74;
      else if (mah >= 4000) score = 64;
      else if (mah >= 3500) score = 54;
      return {score, detail: `${mah.toLocaleString('en-IN')} mAh`};
    }
  }

  const whMatch = text.match(/\b(\d+(?:\.\d+)?)\s*wh(?:r)?\b/i);
  if (whMatch) {
    const wh = Number.parseFloat(whMatch[1]);
    if (wh >= 15 && wh <= 200) {
      let score = 45;
      if (wh >= 75) score = 96;
      else if (wh >= 65) score = 88;
      else if (wh >= 55) score = 78;
      else if (wh >= 45) score = 68;
      else if (wh >= 35) score = 56;
      return {score, detail: `${wh} Wh`};
    }
  }

  const hrMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(?:hrs?|hours?)\b/i);
  if (hrMatch) {
    const hrs = Number.parseFloat(hrMatch[1]);
    if (hrs >= 1 && hrs <= 100) {
      let score = 40;
      if (hrs >= 16) score = 96;
      else if (hrs >= 12) score = 88;
      else if (hrs >= 9) score = 78;
      else if (hrs >= 6) score = 64;
      else if (hrs >= 4) score = 50;
      return {score, detail: `${hrs} hours rated`};
    }
  }

  return null;
}

function parseWarrantyMonths(text: string): number | null {
  const yearMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(?:yr|yrs|year|years)\b/i);
  if (yearMatch) {
    const years = Number.parseFloat(yearMatch[1]);
    if (Number.isFinite(years) && years > 0 && years <= 10) {
      return Math.round(years * 12);
    }
  }
  const monthMatch = text.match(/\b(\d+)\s*(?:mo|mos|month|months)\b/i);
  if (monthMatch) {
    const months = Number.parseInt(monthMatch[1], 10);
    if (Number.isFinite(months) && months > 0 && months <= 120) {
      return months;
    }
  }
  return null;
}

function scoreWarrantyMonths(months: number): number {
  if (months >= 36) return 100;
  if (months >= 24) return 92;
  if (months >= 12) return 76;
  if (months >= 6) return 54;
  return 40;
}

/**
 * Computes a transparent, evidence-grounded product fit score out of 100.
 * Missing specifications are NEVER treated as 0 or as verified facts; they are
 * excluded from the verified denominator and explicitly reported in missingData
 * and coveragePercent.
 */
export function scoreProductFit(input: ScoreProductFitInput): ProductFitScore {
  const {product, priorities = [], presetId = 'best_value', categoryOverride} = input;
  const activeCategory: ProductCategory =
    categoryOverride && categoryOverride !== 'auto'
      ? categoryOverride
      : product.detectedCategory ?? 'general';
  const categoryDef = CATEGORY_DEFINITIONS[activeCategory];

  const budgetInr =
    typeof input.budgetInr === 'number' && Number.isFinite(input.budgetInr) && input.budgetInr > 0
      ? input.budgetInr
      : null;

  const rawWeights = normalizeScoringWeights(input.weights ?? DEFAULT_SCORING_WEIGHTS);
  const totalRawWeight =
    rawWeights.cost +
    rawWeights.performance +
    rawWeights.battery +
    rawWeights.rating +
    rawWeights.warranty;

  const normWeight = (w: number) => round1((w / totalRawWeight) * 100);

  const components: ProductScoreComponent[] = [];
  const missingData: string[] = [];
  const tradeOffs: string[] = [];
  const warnings: string[] = [];
  if (categoryDef.subjectiveDisclaimer) {
    warnings.push(categoryDef.subjectiveDisclaimer);
  }

  // 1. Cost & Budget Fit
  const costResult = calculateTotalCost({
    priceInr: product.priceInr,
    deliveryFeeInr: product.deliveryFeeInr,
    deliveryFeeStatus: product.deliveryFeeStatus,
  });

  const costNormW = normWeight(rawWeights.cost);
  let budgetStatus: ProductFitScore['budgetStatus'] = 'unknown';

  if (product.priceInr === null) {
    budgetStatus = budgetInr === null ? 'no_budget_set' : 'unknown';
    missingData.push('Selling price (INR)');
    components.push({
      criterion: 'cost',
      label: 'Cost & budget',
      weight: rawWeights.cost,
      normalizedWeight: costNormW,
      status: 'missing',
      rawValue: null,
      normalizedScore: null,
      weightedContribution: null,
      reason: 'Selling price is missing; excluded from verified score rather than assumed.',
    });
  } else if (costResult.knownTotalInr !== null) {
    const effectiveCost = costResult.knownTotalInr;
    const isComplete = costResult.isComplete;

    if (!isComplete) {
      missingData.push('Delivery fee (unknown — not treated as free)');
      warnings.push(
        `Delivery fee is unverified; known cost ${formatInr(effectiveCost)} excludes potential shipping charges.`
      );
      budgetStatus = budgetInr === null ? 'no_budget_set' : 'unknown';
    } else if (budgetInr === null) {
      budgetStatus = 'no_budget_set';
    } else if (effectiveCost <= budgetInr) {
      budgetStatus = 'within_budget';
    } else {
      budgetStatus = 'over_budget';
    }

    let costScore: number | null = null;
    let costReason = '';

    if (budgetInr !== null) {
      if (effectiveCost <= budgetInr) {
        const savingsRatio = (budgetInr - effectiveCost) / budgetInr;
        costScore = Math.round(clamp(78 + savingsRatio * 22, 78, 100));
        if (isComplete) {
          costReason = `${formatInr(effectiveCost)} is within your ${formatInr(budgetInr)} budget (saves ${formatInr(budgetInr - effectiveCost)}).`;
        } else {
          costReason = `Observed base price ${formatInr(effectiveCost)} is below ${formatInr(budgetInr)}, but delivery fee is unknown so budget fit remains unverified.`;
        }
      } else {
        const overRatio = (effectiveCost - budgetInr) / budgetInr;
        costScore = Math.round(clamp(55 - overRatio * 110, 0, 55));
        const overBy = formatInr(effectiveCost - budgetInr);
        costReason = `${isComplete ? 'Total cost' : 'Observed price'} ${formatInr(effectiveCost)} exceeds your ${formatInr(budgetInr)} budget by ${overBy}.`;
        tradeOffs.push(`Exceeds budget by ${overBy} (${formatInr(effectiveCost)} vs ${formatInr(budgetInr)}).`);
      }
    } else if (
      typeof input.peerMinCostInr === 'number' &&
      typeof input.peerMaxCostInr === 'number' &&
      input.peerMaxCostInr > input.peerMinCostInr
    ) {
      const span = input.peerMaxCostInr - input.peerMinCostInr;
      const ratio = (input.peerMaxCostInr - effectiveCost) / span;
      costScore = Math.round(clamp(50 + ratio * 50, 50, 100));
      costReason = `${formatInr(effectiveCost)} scored relative to compared listings (${formatInr(input.peerMinCostInr)}–${formatInr(input.peerMaxCostInr)}).`;
    } else if (product.mrpInr !== null && product.mrpInr > effectiveCost) {
      const discountPct = Math.round(((product.mrpInr - effectiveCost) / product.mrpInr) * 100);
      costScore = Math.round(clamp(65 + discountPct * 0.7, 65, 95));
      costReason = `${formatInr(effectiveCost)} (${discountPct}% below MRP ${formatInr(product.mrpInr)}); no budget limit specified.`;
    } else {
      // No budget, no peer range, no MRP discount — cannot fabricate an absolute cost score.
      costReason = `Observed cost is ${formatInr(effectiveCost)}, but no budget limit or peer price range was provided for benchmarking.`;
    }

    const costStatus: ProductScoreComponent['status'] =
      costScore === null ? 'missing' : !isComplete ? 'partial' : 'scored';

    components.push({
      criterion: 'cost',
      label: 'Cost & budget',
      weight: rawWeights.cost,
      normalizedWeight: costNormW,
      status: costStatus,
      rawValue: `${formatInr(effectiveCost)}${isComplete ? '' : ' (delivery unknown)'}`,
      normalizedScore: costScore,
      weightedContribution:
        costScore !== null ? round1((costScore * costNormW) / 100) : null,
      reason: costReason,
    });
  }

  if (activeCategory === 'electronics') {
    // 2. Electronics Performance (RAM, Storage, Processor)
    const perfNormW = normWeight(rawWeights.performance);
    const perfInspection = matchRequiredSpecs(product, ['RAM', 'Storage', 'Processor']);
    const ramEntry = perfInspection.found.find((e) => e.requestedName === 'RAM');
    const storageEntry = perfInspection.found.find((e) => e.requestedName === 'Storage');
    const procEntry = perfInspection.found.find((e) => e.requestedName === 'Processor');

    const subScores: Array<{label: string; score: number; raw: string}> = [];
    const missingPerf: string[] = [];

    if (ramEntry?.value) {
      const gb = parseRamGb(ramEntry.value);
      if (gb !== null) {
        subScores.push({label: 'RAM', score: scoreRamGb(gb), raw: `${gb} GB RAM`});
      } else {
        missingPerf.push('RAM (unparseable value)');
      }
    } else {
      missingPerf.push('RAM');
    }

    if (storageEntry?.value) {
      const gb = parseStorageGb(storageEntry.value);
      if (gb !== null) {
        subScores.push({
          label: 'Storage',
          score: scoreStorageGb(gb),
          raw: gb >= 1024 ? `${gb / 1024} TB` : `${gb} GB`,
        });
      } else {
        missingPerf.push('Storage (unparseable value)');
      }
    } else {
      missingPerf.push('Storage');
    }

    if (procEntry?.value) {
      const pScore = scoreProcessorText(procEntry.value);
      if (pScore !== null) {
        subScores.push({label: 'Processor', score: pScore, raw: procEntry.value});
      } else {
        missingPerf.push('Processor tier benchmark');
      }
    } else {
      missingPerf.push('Processor');
    }

    if (subScores.length === 0) {
      missingData.push('Performance specs (RAM, Storage, Processor)');
      components.push({
        criterion: 'performance',
        label: 'Performance',
        weight: rawWeights.performance,
        normalizedWeight: perfNormW,
        status: 'missing',
        rawValue: procEntry?.value ?? ramEntry?.value ?? storageEntry?.value ?? null,
        normalizedScore: null,
        weightedContribution: null,
        reason:
          'Performance specifications (RAM, storage, processor) are missing or unbenchmarkable; excluded from verified score instead of treated as 0.',
      });
    } else {
      const avgPerf = Math.round(
        subScores.reduce((sum, s) => sum + s.score, 0) / subScores.length
      );
      const isPartial = missingPerf.length > 0;
      if (isPartial) {
        missingData.push(...missingPerf);
      }
      components.push({
        criterion: 'performance',
        label: 'Performance',
        weight: rawWeights.performance,
        normalizedWeight: perfNormW,
        status: isPartial ? 'partial' : 'scored',
        rawValue: subScores.map((s) => s.raw).join(' · '),
        normalizedScore: avgPerf,
        weightedContribution: round1((avgPerf * perfNormW) / 100),
        reason: isPartial
          ? `Scored from available specs (${subScores.map((s) => s.label).join(', ')}); missing ${missingPerf.join(', ')}.`
          : `All core performance specs verified (${subScores.map((s) => s.raw).join(', ')}).`,
      });
    }

    // 3. Electronics Battery Life
    const battNormW = normWeight(rawWeights.battery);
    const battInspection = matchRequiredSpecs(product, ['Battery']);
    const battEntry = battInspection.found[0];
    const battMetric = battEntry?.value ? parseBatteryMetric(battEntry.value) : null;

    if (!battMetric) {
      missingData.push('Battery capacity/life');
      components.push({
        criterion: 'battery',
        label: 'Battery life',
        weight: rawWeights.battery,
        normalizedWeight: battNormW,
        status: 'missing',
        rawValue: battEntry?.value ?? null,
        normalizedScore: null,
        weightedContribution: null,
        reason: battEntry?.value
          ? `Listed battery value "${battEntry.value}" could not be parsed numerically; excluded from verified score.`
          : 'Battery specification is missing; excluded from verified score instead of scored as 0.',
      });
    } else {
      components.push({
        criterion: 'battery',
        label: 'Battery life',
        weight: rawWeights.battery,
        normalizedWeight: battNormW,
        status: 'scored',
        rawValue: battMetric.detail,
        normalizedScore: battMetric.score,
        weightedContribution: round1((battMetric.score * battNormW) / 100),
        reason: `Verified battery listing of ${battMetric.detail}.`,
      });
    }
  } else {
    // Non-electronics objective attribute scoring (never invents comfort, fit, or durability)
    const attrsNormW = normWeight(rawWeights.performance);
    const attrs = extractCategoryAttributes(
      activeCategory,
      product.specifications,
      product.warranty,
      product.selectedVariant
    );
    const entries = Object.entries(attrs);
    const presentEntries = entries.filter(([, v]) => Boolean(v));
    const missingEntries = entries.filter(([, v]) => !v).map(([k]) => k);

    if (activeCategory === 'general') {
      const count = presentEntries.length;
      if (count === 0) {
        missingData.push('Product specifications');
        components.push({
          criterion: 'attributes',
          label: categoryDef.weightLabels.performance,
          weight: rawWeights.performance,
          normalizedWeight: attrsNormW,
          status: 'missing',
          rawValue: null,
          normalizedScore: null,
          weightedContribution: null,
          reason: 'No verifiable specifications were listed on the page.',
        });
      } else {
        const attrScore = Math.min(95, 55 + count * 8);
        components.push({
          criterion: 'attributes',
          label: categoryDef.weightLabels.performance,
          weight: rawWeights.performance,
          normalizedWeight: attrsNormW,
          status: 'scored',
          rawValue: `${count} attributes listed`,
          normalizedScore: attrScore,
          weightedContribution: round1((attrScore * attrsNormW) / 100),
          reason: `Listing documents ${count} factual attribute(s) (${presentEntries.slice(0, 3).map(([k]) => k).join(', ')}). Subjective quality is not inferred.`,
        });
      }
    } else if (presentEntries.length === 0) {
      missingData.push(...missingEntries);
      components.push({
        criterion: 'attributes',
        label: categoryDef.weightLabels.performance,
        weight: rawWeights.performance,
        normalizedWeight: attrsNormW,
        status: 'missing',
        rawValue: null,
        normalizedScore: null,
        weightedContribution: null,
        reason: `None of the key ${categoryDef.label.toLowerCase()} attributes (${missingEntries.join(', ')}) were found; excluded instead of treated as 0.`,
      });
    } else {
      const ratio = presentEntries.length / entries.length;
      const attrScore = Math.round(55 + ratio * 40);
      if (missingEntries.length > 0) missingData.push(...missingEntries);
      components.push({
        criterion: 'attributes',
        label: categoryDef.weightLabels.performance,
        weight: rawWeights.performance,
        normalizedWeight: attrsNormW,
        status: missingEntries.length > 0 ? 'partial' : 'scored',
        rawValue: `${presentEntries.length}/${entries.length} ${categoryDef.label.toLowerCase()} attributes`,
        normalizedScore: attrScore,
        weightedContribution: round1((attrScore * attrsNormW) / 100),
        reason:
          missingEntries.length > 0
            ? `Verified: ${presentEntries.map(([k]) => k).join(', ')}. Missing: ${missingEntries.join(', ')}. Subjective comfort/fit/durability is not scored.`
            : `All ${categoryDef.label.toLowerCase()} attributes listed (${presentEntries.map(([k]) => k).join(', ')}). Subjective comfort/fit/durability is not scored.`,
      });
    }

    // Selected variant & stock availability
    const varNormW = normWeight(rawWeights.battery);
    const availLower = (product.selectedVariant?.availability ?? product.availability ?? '').toLowerCase();
    const isOutOfStock = /\b(?:out of stock|currently unavailable|sold out)\b/i.test(availLower);
    const isInStock = /\b(?:in stock|available)\b/i.test(availLower);

    if (!availLower) {
      missingData.push('Variant / stock availability');
      components.push({
        criterion: 'availability',
        label: categoryDef.weightLabels.battery,
        weight: rawWeights.battery,
        normalizedWeight: varNormW,
        status: 'missing',
        rawValue: null,
        normalizedScore: null,
        weightedContribution: null,
        reason: 'Stock availability could not be verified; excluded from verified score.',
      });
    } else {
      const variantLabel = [
        product.selectedVariant?.size ? `Size ${product.selectedVariant.size}` : null,
        product.selectedVariant?.color ?? null,
      ]
        .filter(Boolean)
        .join(' · ');
      const availScore = isOutOfStock ? 25 : isInStock ? (variantLabel ? 92 : 78) : 60;
      if (isOutOfStock) {
        tradeOffs.push('Selected item/variant is currently listed as unavailable or out of stock.');
      }
      components.push({
        criterion: 'availability',
        label: categoryDef.weightLabels.battery,
        weight: rawWeights.battery,
        normalizedWeight: varNormW,
        status: variantLabel || isInStock || isOutOfStock ? 'scored' : 'partial',
        rawValue: variantLabel ? `${variantLabel} (${product.availability ?? 'unknown'})` : product.availability,
        normalizedScore: availScore,
        weightedContribution: round1((availScore * varNormW) / 100),
        reason: isOutOfStock
          ? 'Listing reports out of stock / currently unavailable.'
          : isInStock
            ? variantLabel
              ? `In stock for selected variant (${variantLabel}).`
              : 'In stock, though specific size/color variant selection was not detected.'
            : `Availability text: ${product.availability}.`,
      });
    }
  }

  // 4. Rating
  const ratingNormW = normWeight(rawWeights.rating);
  if (product.rating === null) {
    missingData.push('Customer rating');
    components.push({
      criterion: 'rating',
      label: 'User rating',
      weight: rawWeights.rating,
      normalizedWeight: ratingNormW,
      status: 'missing',
      rawValue: null,
      normalizedScore: null,
      weightedContribution: null,
      reason: 'Star rating is missing; excluded from verified score.',
    });
  } else {
    const ratingScore = Math.round(clamp((product.rating / 5) * 100, 0, 100));
    const lowReviews = product.reviewCount !== null && product.reviewCount < 50;
    const reviewSuffix =
      product.reviewCount !== null
        ? ` (${product.reviewCount.toLocaleString('en-IN')} reviews)`
        : ' (review count unknown)';
    if (product.reviewCount === null) {
      missingData.push('Review count');
    } else if (lowReviews) {
      warnings.push(`Rating is based on only ${product.reviewCount} reviews.`);
    }
    components.push({
      criterion: 'rating',
      label: 'User rating',
      weight: rawWeights.rating,
      normalizedWeight: ratingNormW,
      status: product.reviewCount === null ? 'partial' : 'scored',
      rawValue: `${product.rating.toFixed(1)}/5${reviewSuffix}`,
      normalizedScore: ratingScore,
      weightedContribution: round1((ratingScore * ratingNormW) / 100),
      reason: `Verified customer rating of ${product.rating.toFixed(1)} out of 5${reviewSuffix}.`,
    });
  }

  // 5. Warranty / Return Policy
  const warrantyNormW = normWeight(rawWeights.warranty);
  const warrantyInspection = matchRequiredSpecs(product, ['Warranty']);
  const warrantyText = product.warranty ?? warrantyInspection.found[0]?.value ?? null;
  const warrantyMonths = warrantyText ? parseWarrantyMonths(warrantyText) : null;

  if (activeCategory !== 'electronics' && product.returnPolicy && warrantyMonths === null) {
    const dayMatch = product.returnPolicy.match(/(\d+)\s*day/i);
    const hasNoReturn = /\bno\s+return/i.test(product.returnPolicy);
    const days = dayMatch ? Number.parseInt(dayMatch[1], 10) : null;
    const policyScore = hasNoReturn ? 35 : days !== null ? (days >= 14 ? 92 : days >= 7 ? 80 : 65) : 70;
    components.push({
      criterion: 'warranty',
      label: categoryDef.weightLabels.warranty,
      weight: rawWeights.warranty,
      normalizedWeight: warrantyNormW,
      status: 'scored',
      rawValue: product.returnPolicy,
      normalizedScore: policyScore,
      weightedContribution: round1((policyScore * warrantyNormW) / 100),
      reason: `Verified return policy: ${product.returnPolicy}.`,
    });
  } else if (warrantyMonths === null) {
    missingData.push(activeCategory === 'electronics' ? 'Warranty duration' : 'Return policy / warranty');
    components.push({
      criterion: 'warranty',
      label: categoryDef.weightLabels.warranty,
      weight: rawWeights.warranty,
      normalizedWeight: warrantyNormW,
      status: 'missing',
      rawValue: warrantyText ?? product.returnPolicy,
      normalizedScore: null,
      weightedContribution: null,
      reason: warrantyText
        ? `Warranty text "${warrantyText}" does not state a verifiable duration.`
        : 'Warranty / return policy information is missing; excluded from verified score.',
    });
  } else {
    const wScore = scoreWarrantyMonths(warrantyMonths);
    components.push({
      criterion: 'warranty',
      label: categoryDef.weightLabels.warranty,
      weight: rawWeights.warranty,
      normalizedWeight: warrantyNormW,
      status: 'scored',
      rawValue:
        warrantyMonths % 12 === 0
          ? `${warrantyMonths / 12} year${warrantyMonths === 12 ? '' : 's'}`
          : `${warrantyMonths} months`,
      normalizedScore: wScore,
      weightedContribution: round1((wScore * warrantyNormW) / 100),
      reason: `Verified warranty coverage of ${warrantyText}.${product.returnPolicy ? ` Return policy: ${product.returnPolicy}.` : ''}`,
    });
  }

  // Check custom user priority specs (honesty tracking — never invented!)
  const cleanedPriorities = priorities
    .map((p) => p.trim())
    .filter((p) => p && !['cost', 'price', 'budget', 'performance', 'battery', 'rating', 'warranty'].includes(p.toLowerCase()));

  if (cleanedPriorities.length > 0) {
    const customCheck = matchRequiredSpecs(product, cleanedPriorities);
    for (const missingSpec of customCheck.missing) {
      missingData.push(`Custom priority: ${missingSpec}`);
      warnings.push(
        `User priority "${missingSpec}" is not listed on this product page; cannot verify fit.`
      );
    }
    for (const foundSpec of customCheck.found) {
      warnings.push(
        `User priority "${foundSpec.requestedName}" listed as: ${foundSpec.value}.`
      );
    }
  }

  // Compute transparent score out of 100 strictly over VERIFIABLE weighted criteria
  let earnedPoints = 0;
  let availablePoints = 0;
  for (const comp of components) {
    if (comp.normalizedScore !== null && comp.weightedContribution !== null) {
      earnedPoints += comp.weightedContribution;
      availablePoints += comp.normalizedWeight;
    }
  }
  earnedPoints = round1(earnedPoints);
  availablePoints = round1(availablePoints);

  const totalWeight = round1(components.reduce((s, c) => s + c.normalizedWeight, 0));
  const coveragePercent =
    totalWeight > 0 ? Math.round(clamp((availablePoints / totalWeight) * 100, 0, 100)) : 0;

  const scoreOutOf100 =
    availablePoints > 0 ? Math.round(clamp((earnedPoints / availablePoints) * 100, 0, 100)) : null;

  const isComplete = missingData.length === 0 && components.every((c) => c.status === 'scored');

  if (coveragePercent < 100 && scoreOutOf100 !== null) {
    tradeOffs.push(
      `Score is computed across ${coveragePercent}% of weighted criteria; ${100 - coveragePercent}% is unverified (${missingData.slice(0, 3).join(', ')}).`
    );
  }

  const labelTitle = product.title ?? `Tab #${product.tabId}`;
  const explanation =
    scoreOutOf100 === null
      ? `Cannot calculate a verified score for ${labelTitle} because all weighted specifications are missing.`
      : isComplete
        ? `${labelTitle} scored ${scoreOutOf100}/100 across all verified criteria (budget status: ${budgetStatus.replace(/_/g, ' ')}).`
        : `${labelTitle} scored ${scoreOutOf100}/100 based strictly on ${coveragePercent}% verified criteria. Unknown specs (${missingData.join(', ')}) were excluded instead of scored as zero.`;

  return {
    tabId: product.tabId,
    productTitle: product.title,
    siteName: product.siteName,
    category: activeCategory,
    presetId,
    scoreOutOf100,
    earnedPoints,
    availablePoints,
    totalWeight,
    coveragePercent,
    isComplete,
    budgetStatus,
    effectiveCostInr: costResult.knownTotalInr,
    isTotalCostComplete: costResult.isComplete,
    components,
    missingData: Array.from(new Set(missingData)),
    tradeOffs: Array.from(new Set(tradeOffs)),
    explanation,
    warnings: Array.from(new Set(warnings)),
    subjectiveDisclaimer: categoryDef.subjectiveDisclaimer,
  };
}

export const scoreProductFitTool: AgentToolDefinition<ScoreProductFitInput, ProductFitScore> = {
  name: 'score_product_fit',
  description:
    'Calculates a transparent preference-driven score out of 100 using normalized product specifications, user priorities, and explicit scoring weights. Missing specifications are excluded from the verified denominator rather than silently treated as zero.',
  inputSchema: {
    type: 'object',
    properties: {
      tabId: {
        type: 'number',
        description: 'Tab ID of an extracted product in the selected scope.',
      },
      priorities: {
        type: 'array',
        items: {type: 'string'},
        description: 'Optional list of user priority criteria or spec names.',
      },
      weights: {
        type: 'object',
        description:
          'Explicit non-negative scoring weights for cost, performance, battery, rating, and warranty.',
        properties: {
          cost: {type: 'number'},
          performance: {type: 'number'},
          battery: {type: 'number'},
          rating: {type: 'number'},
          warranty: {type: 'number'},
        },
      },
      presetId: {
        type: 'string',
        enum: ['best_value', 'performance', 'battery_life', 'lowest_cost', 'custom'],
      },
      budgetInr: {type: ['number', 'null']},
    },
    required: ['tabId'],
  },
  outputSchema: {
    type: 'object',
    properties: {
      tabId: {type: 'number'},
      scoreOutOf100: {type: ['number', 'null']},
      coveragePercent: {type: 'number'},
      isComplete: {type: 'boolean'},
      budgetStatus: {type: 'string'},
      components: {type: 'array'},
      missingData: {type: 'array'},
      tradeOffs: {type: 'array'},
      explanation: {type: 'string'},
    },
    required: [
      'tabId',
      'scoreOutOf100',
      'coveragePercent',
      'isComplete',
      'budgetStatus',
      'components',
      'missingData',
      'explanation',
    ],
  },
  async execute(input: ScoreProductFitInput) {
    if (!input?.product || typeof input.product.tabId !== 'number') {
      return fail(
        'INVALID_INPUT',
        'A normalized product object with a valid tabId is required for score_product_fit.'
      );
    }
    return ok(scoreProductFit(input));
  },
};
