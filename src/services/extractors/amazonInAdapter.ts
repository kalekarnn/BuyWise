import type {Product, RawProductSnapshot} from '@/src/types/product';
import {buildNormalizedProduct} from './shared';

/**
 * Self-contained DOM extractor executed inside Amazon India product tabs via
 * chrome.scripting.executeScript({ func }).
 *
 * IMPORTANT: Must not reference any outer module imports or closures.
 */
export function extractRawAmazonInSnapshot(): RawProductSnapshot {
  const clean = (value: string | null | undefined): string | null => {
    if (!value) return null;
    const text = value.replace(/\u200e|\u200f|\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    return text.length > 0 ? text : null;
  };

  const firstText = (selectors: string[]): string | null => {
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      const text = clean(node?.textContent);
      if (text) return text;
    }
    return null;
  };

  const detectRestriction = (): 'captcha' | 'login' | 'blocked' | null => {
    const pathname = window.location.pathname.toLowerCase();
    const pageTitle = (document.title || '').toLowerCase();
    const bodyText = (document.body?.innerText || '').slice(0, 1500).toLowerCase();

    if (
      document.querySelector('form[action*="validateCaptcha"], input#captchacharacters') ||
      pageTitle.includes('robot check') ||
      bodyText.includes('enter the characters you see below')
    ) {
      return 'captcha';
    }
    if (pathname.startsWith('/ap/signin') || document.querySelector('form[name="signIn"]')) {
      return 'login';
    }
    if (pageTitle.includes('sorry! something went wrong') || bodyText.includes('access denied')) {
      return 'blocked';
    }
    return null;
  };

  const accessRestriction = detectRestriction();
  if (accessRestriction) {
    return {
      url: window.location.href,
      pageTitle: clean(document.title),
      title: null,
      modelNumber: null,
      priceText: null,
      mrpText: null,
      deliveryText: null,
      ratingText: null,
      reviewCountText: null,
      availabilityText: null,
      specifications: {},
      warrantyText: null,
      imageUrl: null,
      accessRestriction,
    };
  }

  const title = firstText([
    '#productTitle',
    '#title span',
    'h1#title',
    'meta[property="og:title"]',
  ]);

  // Price: prefer primary buy-box offscreen value, then whole/fraction assembly.
  let priceText = firstText([
    '#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen',
    '#corePriceDisplay_desktop_feature_div .apexPriceToPay .a-offscreen',
    '#corePrice_feature_div .priceToPay .a-offscreen',
    '#corePrice_feature_div .apexPriceToPay .a-offscreen',
    '#priceblock_dealprice',
    '#priceblock_ourprice',
    '#priceblock_saleprice',
    '.a-price.priceToPay .a-offscreen',
  ]);

  if (!priceText) {
    const whole = firstText([
      '#corePriceDisplay_desktop_feature_div .priceToPay .a-price-whole',
      '#corePrice_feature_div .priceToPay .a-price-whole',
      '.a-price.priceToPay .a-price-whole',
    ]);
    const fraction = firstText([
      '#corePriceDisplay_desktop_feature_div .priceToPay .a-price-fraction',
      '#corePrice_feature_div .priceToPay .a-price-fraction',
      '.a-price.priceToPay .a-price-fraction',
    ]);
    if (whole) {
      priceText = `₹${whole.replace(/\.$/, '')}${fraction ? `.${fraction}` : ''}`;
    }
  }

  // MRP (basis price / list price)
  const mrpText = firstText([
    '#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen',
    '#corePriceDisplay_desktop_feature_div .a-text-price .a-offscreen',
    '#corePrice_feature_div .basisPrice .a-offscreen',
    '#priceblock_listprice',
    '.basisPrice .a-text-price .a-offscreen',
  ]);

  // Delivery fee / free delivery line
  const deliveryText = firstText([
    '#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE',
    '#mir-layout-DELIVERY_BLOCK-slot-SECONDARY_DELIVERY_MESSAGE_LARGE',
    '#deliveryBlockMessage',
    '#ddmDeliveryMessage',
    '#ourprice_shippingmessage',
  ]);

  // Rating & review count
  const ratingText = firstText([
    '#acrPopover .a-icon-alt',
    '#averageCustomerReviews .a-icon-alt',
    'span[data-hook="rating-out-of-text"]',
    '#acrPopover',
  ]);

  const reviewCountText = firstText([
    '#acrCustomerReviewText',
    'span[data-hook="total-review-count"]',
  ]);

  // Availability
  const availabilityText = firstText([
    '#availability span',
    '#availability',
    '#outOfStock',
  ]);

  // Specifications collected from stable Amazon IN tables & bullet lists
  const specifications: Record<string, string> = {};
  const addSpec = (key: string | null, value: string | null) => {
    const k = clean(key)?.replace(/[:：]+$/, '');
    const v = clean(value);
    if (k && v && k.length <= 70 && v.length <= 260 && !(k in specifications)) {
      specifications[k] = v;
    }
  };

  // 1) Product overview attributes (e.g. Brand, Model Name, Screen Size, RAM)
  document.querySelectorAll('#productOverview_feature_div tr').forEach((row) => {
    const cells = row.querySelectorAll('td');
    if (cells.length >= 2) {
      addSpec(cells[0]?.textContent, cells[1]?.textContent);
    }
  });

  // 2) Technical specification tables
  document
    .querySelectorAll(
      '#productDetails_techSpec_section_1 tr, #productDetails_techSpec_section_2 tr, #productDetails_detailBullets_sections1 tr, #technicalSpecifications_section_1 tr'
    )
    .forEach((row) => {
      const th = row.querySelector('th');
      const td = row.querySelector('td');
      addSpec(th?.textContent ?? null, td?.textContent ?? null);
    });

  // 3) Detail bullets list fallback
  document.querySelectorAll('#detailBullets_feature_div li .a-list-item').forEach((item) => {
    const keyEl = item.querySelector('.a-text-bold');
    if (!keyEl) return;
    const keyText = clean(keyEl.textContent);
    const fullText = clean(item.textContent);
    if (keyText && fullText && fullText.startsWith(keyText)) {
      addSpec(keyText, fullText.slice(keyText.length));
    }
  });

  // Warranty text fallback from dedicated warranty badge/widget if not in specs table
  const warrantyText = firstText([
    '#WARRANTY .icon-content span',
    '#icon-farm-container #WARRANTY',
    '#warranty_feature_div',
  ]);

  // Model number fallback from explicit keys or meta
  const modelKey = Object.keys(specifications).find((key) =>
    /^(?:item\s+)?model\s*(?:number|name|id)?$/i.test(key.trim())
  );
  const modelNumber = modelKey ? specifications[modelKey] ?? null : null;

  // Image URL: prefer #landingImage high-res or src, then og:image
  let imageUrl: string | null = null;
  const landingImage = document.querySelector('#landingImage') as HTMLImageElement | null;
  if (landingImage) {
    imageUrl =
      clean(landingImage.getAttribute('data-old-hires')) ??
      clean(landingImage.currentSrc) ??
      clean(landingImage.getAttribute('src'));
  }
  if (!imageUrl) {
    const ogImage = document.querySelector('meta[property="og:image"]');
    imageUrl = clean(ogImage?.getAttribute('content'));
  }

  // Seller, return policy, breadcrumbs, and selected variant (size/color/style)
  const sellerText = firstText([
    '#sellerProfileTriggerId',
    '#merchant-info a',
    '#merchant-info',
    'div[tabular-attribute-name="Sold by"] .tabular-buybox-text',
  ]);

  const returnPolicyText = firstText([
    '#RETURNS_POLICY .icon-content span',
    '#icon-farm-container #RETURNS_POLICY',
    '#returnsInfoFeature',
  ]);

  const breadcrumbsText = firstText([
    '#wayfinding-breadcrumbs_feature_div',
    '#wayfinding-breadcrumbs_container',
  ]);

  const selectedSize =
    firstText([
      '#variation_size_name .selection',
      '#native_dropdown_selected_size_name option[selected]',
      '#size_name_selection',
    ]) ?? null;

  const selectedColor =
    firstText([
      '#variation_color_name .selection',
      '#variation_pattern_name .selection',
    ]) ?? null;

  const selectedStyle =
    firstText(['#variation_style_name .selection']) ?? null;

  const selectedVariant =
    selectedSize || selectedColor || selectedStyle
      ? {
          size: selectedSize,
          color: selectedColor,
          style: selectedStyle,
          availability: availabilityText,
        }
      : null;

  return {
    url: window.location.href,
    pageTitle: clean(document.title),
    title,
    modelNumber,
    priceText,
    mrpText,
    deliveryText,
    ratingText,
    reviewCountText,
    availabilityText,
    specifications,
    warrantyText,
    imageUrl,
    accessRestriction: null,
    sellerText,
    returnPolicyText,
    breadcrumbsText,
    selectedVariant,
  };
}

export function normalizeAmazonInSnapshot(
  tabId: number,
  snapshot: RawProductSnapshot,
  fallbackIdentifier?: string | null,
  now?: Date
): Product {
  return buildNormalizedProduct({
    tabId,
    site: 'amazon_in',
    siteName: 'Amazon India',
    snapshot,
    fallbackIdentifier,
    now,
  });
}

export {
  extractAmazonProdDetailsSections,
  extractAmazonAlternativeTables,
  extractAmazonDetailBullets,
  extractAmazonJsonLd,
  expandAmazonCollapsedHeadersIfNeeded,
  runAmazonSmartExtractionInPage,
} from './amazonAdapter';

