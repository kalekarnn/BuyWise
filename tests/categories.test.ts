import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkCategoryCompatibility,
  detectProductCategory,
  extractCategoryAttributes,
} from '../src/config/categories.ts';
import {DEFAULT_SCORING_WEIGHTS} from '../src/config/preferencePresets.ts';
import {
  DEMO_FOOTWEAR_TABS,
  DEMO_LAPTOP_TABS,
  extractDemoProductFixture,
} from '../src/demo/demoFixtures.ts';
import {createDemoModelClient} from '../src/demo/demoModelClient.ts';
import {runBuyWiseAgentLoop} from '../src/services/agent/agentLoop.ts';
import {buildNormalizedProduct} from '../src/services/extractors/shared.ts';
import {
  compareProductsTool,
  scoreProductFitTool,
  validateRecommendationTool,
} from '../src/services/tools/index.ts';
import {fail, ok} from '../src/services/tools/types.ts';

test('detectProductCategory classifies electronics, clothing, footwear, home, and general accurately', () => {
  assert.equal(
    detectProductCategory({
      title: 'Lenovo IdeaPad Slim 3 Laptop 16GB RAM 512GB SSD',
      url: 'https://www.amazon.in/dp/B0LAPTOP123',
    }),
    'electronics'
  );
  assert.equal(
    detectProductCategory({
      title: 'Men Cotton Regular Fit Solid Casual Shirt',
      url: 'https://www.flipkart.com/cotton-shirt/p/itm123',
      specifications: {Fabric: '100% Cotton', Fit: 'Regular Fit', 'Care Instructions': 'Machine wash'},
    }),
    'clothing'
  );
  assert.equal(
    detectProductCategory({
      title: 'Nike Downshifter Running Shoes for Men (UK 9)',
      url: 'https://www.amazon.in/dp/B0SHOE1234',
      specifications: {'Outer Material': 'Mesh', 'Sole Material': 'Rubber'},
    }),
    'footwear'
  );
  assert.equal(
    detectProductCategory({
      title: 'Prestige 750W Mixer Grinder with 3 Stainless Steel Jars',
      url: 'https://www.flipkart.com/prestige-mixer-grinder/p/itm456',
      specifications: {Capacity: '1.5 L', Material: 'Stainless Steel', Wattage: '750W'},
    }),
    'home'
  );
  assert.equal(
    detectProductCategory({
      title: 'Artisan Cedar Craft Collectible Box',
      url: 'https://www.amazon.in/dp/B0MISC1234',
      specifications: {Origin: 'Jaipur', Finish: 'Matte'},
    }),
    'general'
  );
});

test('extractCategoryAttributes uses category-specific fields and avoids forcing electronics onto unknown categories', () => {
  const shoeAttrs = extractCategoryAttributes(
    'footwear',
    {
      'Outer Material': 'Engineered Mesh',
      'Closure Type': 'Lace-Up',
      'Sole Material': 'EVA Foam',
      'Intended Use': 'Road Running',
    },
    '90 days',
    {size: 'UK 9', color: 'Navy'}
  );
  assert.equal(shoeAttrs['Size'], 'UK 9');
  assert.equal(shoeAttrs['Material'], 'Engineered Mesh');
  assert.equal(shoeAttrs['Closure'], 'Lace-Up');
  assert.equal(shoeAttrs['Sole'], 'EVA Foam');
  assert.equal(shoeAttrs['Intended use'], 'Road Running');
  assert.equal('Processor' in shoeAttrs, false);
  assert.equal('RAM' in shoeAttrs, false);

  const generalAttrs = extractCategoryAttributes(
    'general',
    {Origin: 'Jaipur', Finish: 'Matte', Craft: 'Hand-carved'},
    null,
    null
  );
  assert.deepEqual(generalAttrs, {
    Origin: 'Jaipur',
    Finish: 'Matte',
    Craft: 'Hand-carved',
  });
});

test('checkCategoryCompatibility warns when products come from unrelated categories and respects override', () => {
  const laptop = extractDemoProductFixture(9101)!;
  const shoe = extractDemoProductFixture(9202)!;

  const autoCheck = checkCategoryCompatibility([laptop, shoe], 'auto');
  assert.equal(autoCheck.areComparable, false);
  assert.match(autoCheck.warningMessage ?? '', /unrelated categories/i);

  const overrideCheck = checkCategoryCompatibility([laptop, shoe], 'home');
  assert.equal(overrideCheck.areComparable, true);
  assert.equal(overrideCheck.activeCategory, 'home');
});

test('compare_products surfaces seller, return policy, category attributes, and variant warnings', async () => {
  const shoeA = extractDemoProductFixture(9201)!;
  const shoeB = extractDemoProductFixture(9202)!;

  const res = await compareProductsTool.execute({
    products: [shoeA, shoeB],
    budgetInr: 3500,
    categoryOverride: 'auto',
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.equal(res.data.activeCategory, 'footwear');
  assert.equal(res.data.areCategoriesComparable, true);
  assert.ok(res.data.rows.some((r) => r.label === 'Seller'));
  assert.ok(res.data.rows.some((r) => r.label === 'Return policy'));
  assert.ok(res.data.rows.some((r) => r.label === 'Selected size' && r.differs));
  assert.ok(res.data.rows.some((r) => r.label === 'Selected color' && r.differs));
  assert.ok(res.data.variantWarnings.some((w) => /size/i.test(w)));
  assert.ok(res.data.variantWarnings.some((w) => /unknown/i.test(w)));
});

test('score_product_fit excludes missing attributes for non-electronics and never invents subjective qualities', async () => {
  const shoeMissing = buildNormalizedProduct({
    tabId: 777,
    site: 'flipkart',
    siteName: 'Flipkart',
    snapshot: {
      url: 'https://www.flipkart.com/basic-shoe/p/itm777',
      pageTitle: 'Basic Running Shoes',
      title: 'Basic Running Shoes',
      modelNumber: null,
      priceText: '₹1,999',
      mrpText: null,
      deliveryText: 'FREE delivery',
      ratingText: null,
      reviewCountText: null,
      availabilityText: 'In stock',
      sellerText: 'DemoSeller',
      returnPolicyText: null,
      specifications: {
        Material: 'Mesh',
      },
      warrantyText: null,
      imageUrl: null,
      accessRestriction: null,
    },
  });

  const outcome = await scoreProductFitTool.execute({
    product: shoeMissing,
    budgetInr: 3000,
    weights: DEFAULT_SCORING_WEIGHTS,
    categoryOverride: 'footwear',
  });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;

  assert.equal(outcome.data.category, 'footwear');
  assert.match(outcome.data.subjectiveDisclaimer ?? '', /subjective|comfort/i);
  assert.ok(outcome.data.coveragePercent < 100);
  assert.ok(outcome.data.scoreOutOf100 !== null);
  assert.ok(outcome.data.missingData.some((m) => /rating|return|warranty/i.test(m)));
});

test('validate_recommendation flags unsupported subjective claims', async () => {
  const shoe = extractDemoProductFixture(9201)!;
  const outcome = await validateRecommendationTool.execute({
    recommendedTabId: shoe.tabId,
    selectedTabIds: [9201, 9202],
    extractedProducts: [shoe],
    budgetInr: 3500,
    claimedPriceInr: shoe.priceInr,
    claimedTotalCostInr: shoe.priceInr,
    claimedDeliveryFeeStatus: shoe.deliveryFeeStatus,
    claimedBudgetStatus: 'within_budget',
    claimedPoints: ['These shoes are very comfortable and guaranteed durable for marathons.'],
  });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;

  assert.equal(outcome.data.isValid, false);
  assert.ok(outcome.data.unsupportedClaims.length >= 1);
  assert.ok(
    outcome.data.unsupportedClaims.some((c) => /subjective|comfort|durable/i.test(c))
  );
});

test('Demo Mode runs laptops, footwear, and mixed-category scenarios cleanly end-to-end', async () => {
  for (const scenario of [
    {tabs: DEMO_LAPTOP_TABS, budget: 60000, expectRec: true, expectCat: 'electronics'},
    {tabs: DEMO_FOOTWEAR_TABS, budget: 3500, expectRec: true, expectCat: 'footwear'},
    {
      tabs: [DEMO_LAPTOP_TABS[0], DEMO_FOOTWEAR_TABS[1]],
      budget: null,
      expectRec: false,
      expectCat: 'general',
    },
  ]) {
    const result = await runBuyWiseAgentLoop({
      selectedTabs: scenario.tabs,
      budgetInr: scenario.budget,
      preferencesText: '',
      presetId: 'best_value',
      weights: DEFAULT_SCORING_WEIGHTS,
      categoryOverride: 'auto',
      modelClient: createDemoModelClient({
        selectedTabs: scenario.tabs,
        budgetInr: scenario.budget,
        presetId: 'best_value',
        weights: DEFAULT_SCORING_WEIGHTS,
        customPriorities: [],
        categoryOverride: 'auto',
        stepDelayMs: 0,
      }),
      extractProductDetailsOverride: async (tabId) => {
        const fixture = extractDemoProductFixture(tabId);
        return fixture ? ok({product: fixture}) : fail('TAB_NOT_FOUND', `Missing ${tabId}`);
      },
    });

    assert.equal(result.status, 'completed');
    assert.ok(result.comparison);
    assert.equal(result.comparison?.activeCategory, scenario.expectCat);
    if (scenario.expectRec) {
      assert.equal(result.comparison?.areCategoriesComparable, true);
      assert.ok(result.recommendation?.recommendedTabId !== null);
    } else {
      assert.equal(result.comparison?.areCategoriesComparable, false);
      assert.equal(result.recommendation?.recommendedTabId, null);
      assert.match(result.recommendation?.headline ?? '', /unrelated categories/i);
    }
  }
});
