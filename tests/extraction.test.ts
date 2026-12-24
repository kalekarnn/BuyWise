import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
  buildNormalizedProduct,
  parseDeliveryFee,
  parseInrPrice,
  parseRating,
  parseReviewCount,
} from '../src/services/extractors/shared.ts';
import {
  calculateTotalCost,
  calculateTotalCostTool,
} from '../src/services/tools/calculateTotalCost.ts';
import {
  compareNormalizedProducts,
  compareProductsTool,
} from '../src/services/tools/compareProducts.ts';
import {matchRequiredSpecs} from '../src/services/tools/inspectProductSpecs.ts';
import type {Product, RawProductSnapshot} from '../src/types/product.ts';

function createSnapshot(overrides: Partial<RawProductSnapshot> = {}): RawProductSnapshot {
  return {
    url: 'https://www.amazon.in/dp/B0TEST1234',
    pageTitle: 'Sample Listing',
    title: 'Sample Wireless Headphones',
    modelNumber: 'WH-100',
    priceText: '₹14,999',
    mrpText: '₹19,999',
    deliveryText: 'FREE delivery Thursday',
    ratingText: '4.4 out of 5 stars',
    reviewCountText: '1,234 ratings',
    availabilityText: 'In stock',
    specifications: {
      Battery: '40 hours',
      Weight: '250 g',
      Warranty: '1 Year Manufacturer Warranty',
    },
    warrantyText: null,
    imageUrl: 'https://m.media-amazon.com/images/sample.jpg',
    accessRestriction: null,
    ...overrides,
  };
}

describe('parseInrPrice', () => {
  it('parses Indian formatted rupee prices and decimals', () => {
    assert.equal(parseInrPrice('₹24,999'), 24999);
    assert.equal(parseInrPrice('Rs. 1,29,999.00'), 129999);
    assert.equal(parseInrPrice('INR 8,499.50'), 8499.5);
    assert.equal(parseInrPrice('M.R.P.: ₹32,500'), 32500);
    assert.equal(parseInrPrice('4999'), 4999);
  });

  it('rejects empty, non-price, discount percentage, and standalone EMI strings', () => {
    assert.equal(parseInrPrice(null), null);
    assert.equal(parseInrPrice(''), null);
    assert.equal(parseInrPrice('-25%'), null);
    assert.equal(parseInrPrice('EMI starts at 1,200 per month'), null);
    assert.equal(parseInrPrice('Currently unavailable'), null);
    assert.equal(parseInrPrice('₹0'), null);
  });
});

describe('parseRating and parseReviewCount', () => {
  it('parses ratings strictly between 0 and 5', () => {
    assert.equal(parseRating('4.3 out of 5 stars'), 4.3);
    assert.equal(parseRating('4.5'), 4.5);
    assert.equal(parseRating('6.2'), null);
    assert.equal(parseRating(null), null);
  });

  it('parses review counts and prefers explicit review count on Flipkart combined text', () => {
    assert.equal(parseReviewCount('12,345 ratings'), 12345);
    assert.equal(parseReviewCount('4,512 Ratings & 389 Reviews'), 389);
    assert.equal(parseReviewCount('No reviews yet'), null);
  });
});

describe('parseDeliveryFee', () => {
  it('distinguishes explicit free delivery from paid delivery and unknown delivery', () => {
    assert.deepEqual(parseDeliveryFee('FREE delivery Monday'), {
      deliveryFeeInr: 0,
      deliveryFeeStatus: 'free',
    });
    assert.deepEqual(parseDeliveryFee('₹0 delivery'), {
      deliveryFeeInr: 0,
      deliveryFeeStatus: 'free',
    });
    assert.deepEqual(parseDeliveryFee('₹40 delivery'), {
      deliveryFeeInr: 40,
      deliveryFeeStatus: 'paid',
    });
    assert.deepEqual(parseDeliveryFee('Delivery charge ₹99'), {
      deliveryFeeInr: 99,
      deliveryFeeStatus: 'paid',
    });
    assert.deepEqual(parseDeliveryFee('Delivery details available at checkout'), {
      deliveryFeeInr: null,
      deliveryFeeStatus: 'unknown',
    });
    assert.deepEqual(parseDeliveryFee(null), {
      deliveryFeeInr: null,
      deliveryFeeStatus: 'unknown',
    });
  });
});

describe('buildNormalizedProduct & missing data', () => {
  it('normalizes a complete snapshot with zero missing fields', () => {
    const fixedDate = new Date('2026-12-23T12:00:00.000Z');
    const product = buildNormalizedProduct({
      tabId: 101,
      site: 'amazon_in',
      siteName: 'Amazon India',
      snapshot: createSnapshot(),
      now: fixedDate,
    });

    assert.equal(product.tabId, 101);
    assert.equal(product.site, 'amazon_in');
    assert.equal(product.priceInr, 14999);
    assert.equal(product.mrpInr, 19999);
    assert.equal(product.deliveryFeeInr, 0);
    assert.equal(product.deliveryFeeStatus, 'free');
    assert.equal(product.warranty, '1 Year Manufacturer Warranty');
    assert.equal(product.extractedAt, '2026-12-23T12:00:00.000Z');
    assert.deepEqual(product.missingFields, []);
  });

  it('tracks missing fields as null without inventing defaults and discards inverted MRP or data URLs', () => {
    const product = buildNormalizedProduct({
      tabId: 102,
      site: 'flipkart',
      siteName: 'Flipkart',
      snapshot: createSnapshot({
        modelNumber: null,
        priceText: '₹20,000',
        mrpText: '₹15,000', // inverted MRP must be dropped
        deliveryText: null,
        ratingText: null,
        reviewCountText: null,
        availabilityText: null,
        specifications: {},
        warrantyText: null,
        imageUrl: 'data:image/png;base64,AAAA',
      }),
    });

    assert.equal(product.mrpInr, null);
    assert.equal(product.deliveryFeeInr, null);
    assert.equal(product.deliveryFeeStatus, 'unknown');
    assert.equal(product.imageUrl, null);
    assert.ok(product.missingFields.includes('modelNumber'));
    assert.ok(product.missingFields.includes('mrpInr'));
    assert.ok(product.missingFields.includes('deliveryFeeInr'));
    assert.ok(product.missingFields.includes('rating'));
    assert.ok(product.missingFields.includes('specifications'));
    assert.ok(product.missingFields.includes('imageUrl'));
  });
});

describe('calculate_total_cost', () => {
  it('marks total complete when price and explicit free or paid delivery are known', () => {
    const freeRes = calculateTotalCost({
      priceInr: 10000,
      deliveryFeeInr: 0,
      deliveryFeeStatus: 'free',
    });
    assert.equal(freeRes.isComplete, true);
    assert.equal(freeRes.totalInr, 10000);
    assert.equal(freeRes.knownTotalInr, 10000);
    assert.deepEqual(freeRes.incompleteReasons, []);

    const paidRes = calculateTotalCost({
      priceInr: 10000,
      deliveryFeeInr: 149,
      deliveryFeeStatus: 'paid',
      additionalCosts: [{label: 'Extended warranty', amountInr: 999}],
    });
    assert.equal(paidRes.isComplete, true);
    assert.equal(paidRes.totalInr, 11148);
  });

  it('marks total incomplete when delivery fee, base price, or additional cost is unknown', () => {
    const unknownDelivery = calculateTotalCost({
      priceInr: 10000,
      deliveryFeeInr: null,
      deliveryFeeStatus: 'unknown',
    });
    assert.equal(unknownDelivery.isComplete, false);
    assert.equal(unknownDelivery.totalInr, null);
    assert.equal(unknownDelivery.knownTotalInr, 10000);
    assert.equal(unknownDelivery.incompleteReasons.length, 1);

    const missingPrice = calculateTotalCost({
      priceInr: null,
      deliveryFeeInr: 0,
      deliveryFeeStatus: 'free',
    });
    assert.equal(missingPrice.isComplete, false);
    assert.equal(missingPrice.totalInr, null);
    assert.equal(missingPrice.knownTotalInr, null);

    const unknownExtra = calculateTotalCost({
      priceInr: 10000,
      deliveryFeeInr: 0,
      deliveryFeeStatus: 'free',
      additionalCosts: [{label: 'Installation', amountInr: null}],
    });
    assert.equal(unknownExtra.isComplete, false);
    assert.equal(unknownExtra.totalInr, null);
    assert.equal(unknownExtra.knownTotalInr, 10000);
  });

  it('rejects negative costs via the tool wrapper', async () => {
    const res = await calculateTotalCostTool.execute({
      priceInr: 5000,
      deliveryFeeInr: -50,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, 'INVALID_INPUT');
    }
  });
});

describe('inspect_product_specs', () => {
  it('finds matching specs with aliases and reports missing specs accurately', () => {
    const product: Product = buildNormalizedProduct({
      tabId: 201,
      site: 'amazon_in',
      siteName: 'Amazon India',
      snapshot: createSnapshot({
        specifications: {
          'Battery Capacity': '5000 mAh',
          'Installed RAM': '8 GB',
        },
        warrantyText: '1 Year Warranty',
      }),
    });

    const inspection = matchRequiredSpecs(product, [
      'Battery',
      'RAM',
      'Warranty',
      'Weight',
    ]);
    assert.equal(inspection.totalRequested, 4);
    assert.equal(inspection.totalFound, 3);
    assert.deepEqual(inspection.missing, ['Weight']);
    assert.equal(inspection.found[0]?.value, '5000 mAh');
    assert.equal(inspection.found[1]?.value, '8 GB');
    assert.equal(inspection.found[2]?.value, '1 Year Warranty');
  });
});

describe('compare_products', () => {
  it('produces factual differences and flags incomplete total costs without guessing', () => {
    const prodA = buildNormalizedProduct({
      tabId: 1,
      site: 'amazon_in',
      siteName: 'Amazon India',
      snapshot: createSnapshot({
        title: 'Phone Alpha',
        priceText: '₹21,999',
        deliveryText: 'FREE delivery',
        ratingText: '4.5 out of 5 stars',
      }),
    });
    const prodB = buildNormalizedProduct({
      tabId: 2,
      site: 'flipkart',
      siteName: 'Flipkart',
      snapshot: createSnapshot({
        title: 'Phone Beta',
        priceText: '₹23,499',
        deliveryText: null, // unknown delivery
        ratingText: '4.2 out of 5 stars',
      }),
    });

    const result = compareNormalizedProducts({
      products: [prodA, prodB],
      budgetInr: 22500,
      preferencesText: 'Prioritize battery life',
    });

    assert.equal(result.lowestKnownPriceTabId, 1);
    assert.equal(result.lowestKnownTotalTabId, null); // B's delivery is unknown, so complete total leader is suppressed
    assert.equal(result.highestRatingTabId, 1);
    assert.equal(result.budgetFitByTabId[1], 'within_budget');
    assert.equal(result.budgetFitByTabId[2], 'over_budget');
    assert.ok(result.factualSummary.some((line) => line.includes('incomplete total cost')));
  });

  it('returns an error when fewer than two products are supplied', async () => {
    const single = buildNormalizedProduct({
      tabId: 1,
      site: 'amazon_in',
      siteName: 'Amazon India',
      snapshot: createSnapshot(),
    });
    const res = await compareProductsTool.execute({products: [single]});
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, 'INSUFFICIENT_PRODUCTS');
    }
  });
});
