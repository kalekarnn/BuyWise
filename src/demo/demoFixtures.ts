import {buildNormalizedProduct} from '@/src/services/extractors/shared';
import type {Product, ProductTab} from '@/src/types/product';

export type DemoScenarioId = 'smartphones' | 'laptops' | 'footwear' | 'mixed';

export interface DemoScenarioDefinition {
  id: DemoScenarioId;
  label: string;
  description: string;
  tabs: ProductTab[];
}

/**
 * Isolated synthetic product fixtures strictly for Demo Mode and repeatable testing.
 * Never imported by live Chrome tab discovery or DOM extraction adapters.
 */
export const DEMO_PRODUCT_TABS: ProductTab[] = [
  {
    tabId: 9001,
    windowId: 900,
    title: '[Demo] Enduro X5 5G (8GB / 128GB, 6000 mAh)',
    url: 'https://www.amazon.in/dp/B0DEMOENDURO',
    siteId: 'amazon_in',
    siteName: 'Amazon India',
    productIdentifier: 'B0DEMOENDURO',
    active: true,
  },
  {
    tabId: 9002,
    windowId: 900,
    title: '[Demo] Apex Turbo Pro 5G (16GB / 512GB, SD 8 Gen 2)',
    url: 'https://www.flipkart.com/demo-apex-turbo-pro/p/itmdemopro02',
    siteId: 'flipkart',
    siteName: 'Flipkart',
    productIdentifier: 'ITMDEMOPRO02',
    active: false,
  },
  {
    tabId: 9003,
    windowId: 900,
    title: '[Demo] Aero Lite 5G (Incomplete listing — missing specs)',
    url: 'https://www.amazon.in/dp/B0DEMOLITE03',
    siteId: 'amazon_in',
    siteName: 'Amazon India',
    productIdentifier: 'B0DEMOLITE03',
    active: false,
  },
];

export const DEMO_LAPTOP_TABS: ProductTab[] = [
  {
    tabId: 9101,
    windowId: 910,
    title: '[Demo] SwiftBook 14 Laptop (Ryzen 7, 16GB RAM, 512GB SSD)',
    url: 'https://www.amazon.in/dp/B0DEMOLAPTOP1',
    siteId: 'amazon_in',
    siteName: 'Amazon India',
    productIdentifier: 'B0DEMOLAPTOP1',
    active: true,
  },
  {
    tabId: 9102,
    windowId: 910,
    title: '[Demo] WorkMate Air 15 Laptop (Core i5, 16GB RAM, 1TB SSD)',
    url: 'https://www.flipkart.com/demo-workmate-air-15/p/itmdemolap02',
    siteId: 'flipkart',
    siteName: 'Flipkart',
    productIdentifier: 'ITMDEMOLAP02',
    active: false,
  },
];

export const DEMO_FOOTWEAR_TABS: ProductTab[] = [
  {
    tabId: 9201,
    windowId: 920,
    title: '[Demo] StrideRun Pro Running Shoes (UK 9, Navy Blue)',
    url: 'https://www.amazon.in/dp/B0DEMOSHOE01',
    siteId: 'amazon_in',
    siteName: 'Amazon India',
    productIdentifier: 'B0DEMOSHOE01',
    active: true,
  },
  {
    tabId: 9202,
    windowId: 920,
    title: '[Demo] TrailFlex Knit Running Shoes (UK 10, Black)',
    url: 'https://www.flipkart.com/demo-trailflex-knit/p/itmdemoshoe02',
    siteId: 'flipkart',
    siteName: 'Flipkart',
    productIdentifier: 'ITMDEMOSHOE02',
    active: false,
  },
];

export const DEMO_SCENARIOS: DemoScenarioDefinition[] = [
  {
    id: 'smartphones',
    label: 'Smartphones (3 tabs)',
    description: 'Includes a complete phone, a performance flagship, and an incomplete listing.',
    tabs: DEMO_PRODUCT_TABS,
  },
  {
    id: 'laptops',
    label: 'Laptops (2 tabs)',
    description: 'Two laptops across Amazon India and Flipkart with seller & return details.',
    tabs: DEMO_LAPTOP_TABS,
  },
  {
    id: 'footwear',
    label: 'Running shoes (2 tabs)',
    description: 'Two pairs of shoes with different selected sizes/colors and footwear attributes.',
    tabs: DEMO_FOOTWEAR_TABS,
  },
  {
    id: 'mixed',
    label: 'Mixed category (Laptop + Shoes)',
    description: 'Demonstrates unrelated-category warning and refusal to rank directly.',
    tabs: [DEMO_LAPTOP_TABS[0], DEMO_FOOTWEAR_TABS[1]],
  },
];

export function getDemoScenario(id: DemoScenarioId): DemoScenarioDefinition {
  return DEMO_SCENARIOS.find((s) => s.id === id) ?? DEMO_SCENARIOS[0];
}

export const DEMO_PRODUCTS_BY_TAB_ID: Record<number, Product> = {
  9001: buildNormalizedProduct({
    tabId: 9001,
    site: 'amazon_in',
    siteName: 'Amazon India',
    snapshot: {
      url: DEMO_PRODUCT_TABS[0].url,
      pageTitle: DEMO_PRODUCT_TABS[0].title,
      title: 'Enduro X5 5G (8GB / 128GB)',
      modelNumber: 'EX5-DEMO-128',
      priceText: '₹19,999',
      mrpText: '₹24,999',
      deliveryText: 'FREE delivery Tomorrow',
      ratingText: '4.5 out of 5 stars',
      reviewCountText: '2,410 ratings',
      availabilityText: 'In stock',
      sellerText: 'Appario Retail Private Ltd',
      returnPolicyText: '7 days replacement',
      breadcrumbsText: 'Electronics > Mobiles & Accessories > Smartphones',
      selectedVariant: {
        size: '8GB / 128GB',
        color: 'Slate Teal',
        availability: 'In stock',
      },
      specifications: {
        Battery: '6000 mAh',
        RAM: '8 GB',
        Storage: '128 GB',
        Processor: 'Snapdragon 6 Gen 1',
        Display: '6.67 inch FHD+ AMOLED 120Hz',
        Warranty: '1 Year manufacturer warranty',
      },
      warrantyText: '1 Year manufacturer warranty',
      imageUrl: null,
      accessRestriction: null,
    },
    now: new Date('2026-12-23T12:00:00.000Z'),
  }),
  9002: buildNormalizedProduct({
    tabId: 9002,
    site: 'flipkart',
    siteName: 'Flipkart',
    snapshot: {
      url: DEMO_PRODUCT_TABS[1].url,
      pageTitle: DEMO_PRODUCT_TABS[1].title,
      title: 'Apex Turbo Pro 5G (16GB / 512GB)',
      modelNumber: 'ATP-DEMO-512',
      priceText: '₹27,499',
      mrpText: '₹32,999',
      deliveryText: '₹99 delivery charge',
      ratingText: '4.6 out of 5 stars',
      reviewCountText: '1,180 ratings',
      availabilityText: 'In stock',
      sellerText: 'SuperComNet',
      returnPolicyText: '7 Days Service Center Replacement',
      breadcrumbsText: 'Mobiles & Accessories > Mobiles > Smartphones',
      selectedVariant: {
        size: '16GB / 512GB',
        color: 'Obsidian Black',
        availability: 'In stock',
      },
      specifications: {
        Battery: '4500 mAh',
        RAM: '16 GB',
        Storage: '512 GB',
        Processor: 'Snapdragon 8 Gen 2',
        Display: '6.7 inch 1.5K OLED 144Hz',
        Warranty: '2 Years manufacturer warranty',
      },
      warrantyText: '2 Years manufacturer warranty',
      imageUrl: null,
      accessRestriction: null,
    },
    now: new Date('2026-12-23T12:00:00.000Z'),
  }),
  9003: buildNormalizedProduct({
    tabId: 9003,
    site: 'amazon_in',
    siteName: 'Amazon India',
    snapshot: {
      url: DEMO_PRODUCT_TABS[2].url,
      pageTitle: DEMO_PRODUCT_TABS[2].title,
      title: 'Aero Lite 5G (Incomplete listing)',
      modelNumber: null,
      priceText: '₹20,499',
      mrpText: '₹25,999',
      deliveryText: null,
      ratingText: '4.2 out of 5 stars',
      reviewCountText: '640 ratings',
      availabilityText: 'In stock',
      sellerText: null,
      returnPolicyText: null,
      breadcrumbsText: 'Electronics > Mobiles & Accessories > Smartphones',
      specifications: {
        Storage: '128 GB',
        Warranty: '1 Year',
      },
      warrantyText: '1 Year',
      imageUrl: null,
      accessRestriction: null,
    },
    now: new Date('2026-12-23T12:00:00.000Z'),
  }),
  9101: buildNormalizedProduct({
    tabId: 9101,
    site: 'amazon_in',
    siteName: 'Amazon India',
    snapshot: {
      url: DEMO_LAPTOP_TABS[0].url,
      pageTitle: DEMO_LAPTOP_TABS[0].title,
      title: 'SwiftBook 14 Laptop (Ryzen 7, 16GB RAM, 512GB SSD)',
      modelNumber: 'SB14-R7-DEMO',
      priceText: '₹54,990',
      mrpText: '₹68,990',
      deliveryText: 'FREE delivery Tomorrow',
      ratingText: '4.5 out of 5 stars',
      reviewCountText: '1,340 ratings',
      availabilityText: 'In stock',
      sellerText: 'Clicktech Retail Private Ltd',
      returnPolicyText: '7 days replacement',
      breadcrumbsText: 'Electronics > Computers & Accessories > Laptops',
      selectedVariant: {
        size: '16GB / 512GB SSD',
        color: 'Silver',
        availability: 'In stock',
      },
      specifications: {
        Processor: 'AMD Ryzen 7 7730U',
        RAM: '16 GB LPDDR4X',
        Storage: '512 GB NVMe SSD',
        Battery: '56 Wh (up to 10 hours claimed)',
        Display: '14 inch FHD IPS Anti-glare',
        Weight: '1.38 kg',
        Warranty: '1 Year onsite warranty',
      },
      warrantyText: '1 Year onsite warranty',
      imageUrl: null,
      accessRestriction: null,
    },
    now: new Date('2026-12-23T12:00:00.000Z'),
  }),
  9102: buildNormalizedProduct({
    tabId: 9102,
    site: 'flipkart',
    siteName: 'Flipkart',
    snapshot: {
      url: DEMO_LAPTOP_TABS[1].url,
      pageTitle: DEMO_LAPTOP_TABS[1].title,
      title: 'WorkMate Air 15 Laptop (Core i5, 16GB RAM, 1TB SSD)',
      modelNumber: 'WMA15-I5-DEMO',
      priceText: '₹58,490',
      mrpText: '₹72,000',
      deliveryText: 'FREE delivery',
      ratingText: '4.3 out of 5 stars',
      reviewCountText: '890 ratings',
      availabilityText: 'In stock',
      sellerText: 'TBL Online',
      returnPolicyText: '7 Days Replacement Policy',
      breadcrumbsText: 'Laptops > Thin and Light Laptops',
      selectedVariant: {
        size: '16GB / 1TB SSD',
        color: 'Graphite Grey',
        availability: 'In stock',
      },
      specifications: {
        Processor: 'Intel Core i5-1335U',
        RAM: '16 GB DDR4',
        Storage: '1 TB NVMe SSD',
        Battery: '42 Wh',
        Display: '15.6 inch FHD LED',
        Weight: '1.65 kg',
        Warranty: '2 Years warranty',
      },
      warrantyText: '2 Years warranty',
      imageUrl: null,
      accessRestriction: null,
    },
    now: new Date('2026-12-23T12:00:00.000Z'),
  }),
  9201: buildNormalizedProduct({
    tabId: 9201,
    site: 'amazon_in',
    siteName: 'Amazon India',
    snapshot: {
      url: DEMO_FOOTWEAR_TABS[0].url,
      pageTitle: DEMO_FOOTWEAR_TABS[0].title,
      title: 'StrideRun Pro Running Shoes (UK 9, Navy Blue)',
      modelNumber: 'SRP-UK9-DEMO',
      priceText: '₹2,799',
      mrpText: '₹4,499',
      deliveryText: 'FREE delivery Tomorrow',
      ratingText: '4.4 out of 5 stars',
      reviewCountText: '3,120 ratings',
      availabilityText: 'In stock',
      sellerText: 'Cocoblu Retail',
      returnPolicyText: '10 days return & exchange',
      breadcrumbsText: 'Shoes & Handbags > Shoes > Men > Running Shoes',
      selectedVariant: {
        size: 'UK 9',
        color: 'Navy Blue',
        availability: 'In stock',
      },
      specifications: {
        'Outer Material': 'Engineered Mesh',
        'Closure Type': 'Lace-Up',
        'Sole Material': 'EVA Foam & Rubber',
        'Intended Use': 'Road Running',
        Warranty: '90 days manufacturer warranty',
      },
      warrantyText: '90 days manufacturer warranty',
      imageUrl: null,
      accessRestriction: null,
    },
    now: new Date('2026-12-23T12:00:00.000Z'),
  }),
  9202: buildNormalizedProduct({
    tabId: 9202,
    site: 'flipkart',
    siteName: 'Flipkart',
    snapshot: {
      url: DEMO_FOOTWEAR_TABS[1].url,
      pageTitle: DEMO_FOOTWEAR_TABS[1].title,
      title: 'TrailFlex Knit Running Shoes (UK 10, Black)',
      modelNumber: 'TFK-UK10-DEMO',
      priceText: '₹2,499',
      mrpText: '₹3,999',
      deliveryText: '₹60 delivery charge',
      ratingText: '4.1 out of 5 stars',
      reviewCountText: '1,405 ratings',
      availabilityText: 'In stock',
      sellerText: 'RetailNet',
      returnPolicyText: '10 days return policy',
      breadcrumbsText: 'Footwear > Sports Shoes > Running Shoes',
      selectedVariant: {
        size: 'UK 10',
        color: 'Black',
        availability: null, // Intentionally unknown variant stock
      },
      specifications: {
        Material: 'Knit Mesh',
        Closure: 'Lace-Up',
        Sole: 'TPR Rubber',
        Warranty: '6 months warranty',
      },
      warrantyText: '6 months warranty',
      imageUrl: null,
      accessRestriction: null,
    },
    now: new Date('2026-12-23T12:00:00.000Z'),
  }),
};

export function extractDemoProductFixture(tabId: number): Product | null {
  return DEMO_PRODUCTS_BY_TAB_ID[tabId] ?? null;
}
