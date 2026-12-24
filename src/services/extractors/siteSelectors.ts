import type {SupportedSiteId} from '@/src/types/product';

/**
 * Pure serializable selector configurations passed to the injected multi-stage
 * DOM extractor. Keeping site-specific selectors isolated here makes it easy
 * to maintain adapters and fall back cleanly to generic semantic extraction.
 */
export interface SiteSelectorConfig {
  siteId: SupportedSiteId | 'generic';
  siteName: string;
  captchaSelectors: string[];
  captchaTitleTerms: string[];
  captchaBodyTerms: string[];
  loginPaths: string[];
  loginSelectors: string[];
  blockedTitleTerms: string[];
  blockedBodyTerms: string[];
  titleSelectors: string[];
  brandSelectors: string[];
  priceSelectors: string[];
  priceWholeSelectors: string[];
  priceFractionSelectors: string[];
  mrpSelectors: string[];
  deliverySelectors: string[];
  ratingSelectors: string[];
  reviewCountSelectors: string[];
  availabilitySelectors: string[];
  warrantySelectors: string[];
  sellerSelectors: string[];
  returnPolicySelectors: string[];
  breadcrumbSelectors: string[];
  imageSelectors: string[];
  sizeVariantSelectors: string[];
  colorVariantSelectors: string[];
  styleVariantSelectors: string[];
  overviewTableSelectors: string[];
  specTableSelectors: string[];
  bulletListSelectors: string[];
  expandableContainerSelectors: string[];
  contentRootSelectors: string[];
}

export const AMAZON_IN_SELECTORS: SiteSelectorConfig = {
  siteId: 'amazon_in',
  siteName: 'Amazon India',
  captchaSelectors: ['form[action*="validateCaptcha"]', 'input#captchacharacters'],
  captchaTitleTerms: ['robot check'],
  captchaBodyTerms: ['enter the characters you see below'],
  loginPaths: ['/ap/signin'],
  loginSelectors: ['form[name="signIn"]'],
  blockedTitleTerms: ['sorry! something went wrong'],
  blockedBodyTerms: ['access denied'],
  titleSelectors: ['#productTitle', '#title span', 'h1#title', 'meta[property="og:title"]'],
  brandSelectors: ['#bylineInfo', 'tr.po-brand td.a-span9 span', 'a#brand'],
  priceSelectors: [
    '#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen',
    '#corePriceDisplay_desktop_feature_div .apexPriceToPay .a-offscreen',
    '#corePrice_feature_div .priceToPay .a-offscreen',
    '#corePrice_feature_div .apexPriceToPay .a-offscreen',
    '#priceblock_dealprice',
    '#priceblock_ourprice',
    '#priceblock_saleprice',
    '.a-price.priceToPay .a-offscreen',
  ],
  priceWholeSelectors: [
    '#corePriceDisplay_desktop_feature_div .priceToPay .a-price-whole',
    '#corePrice_feature_div .priceToPay .a-price-whole',
    '.a-price.priceToPay .a-price-whole',
  ],
  priceFractionSelectors: [
    '#corePriceDisplay_desktop_feature_div .priceToPay .a-price-fraction',
    '#corePrice_feature_div .priceToPay .a-price-fraction',
    '.a-price.priceToPay .a-price-fraction',
  ],
  mrpSelectors: [
    '#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen',
    '#corePriceDisplay_desktop_feature_div .a-text-price .a-offscreen',
    '#corePrice_feature_div .basisPrice .a-offscreen',
    '#priceblock_listprice',
    '.basisPrice .a-text-price .a-offscreen',
  ],
  deliverySelectors: [
    '#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE',
    '#mir-layout-DELIVERY_BLOCK-slot-SECONDARY_DELIVERY_MESSAGE_LARGE',
    '#deliveryBlockMessage',
    '#ddmDeliveryMessage',
    '#ourprice_shippingmessage',
  ],
  ratingSelectors: [
    '#acrPopover .a-icon-alt',
    '#averageCustomerReviews .a-icon-alt',
    'span[data-hook="rating-out-of-text"]',
    '#acrPopover',
  ],
  reviewCountSelectors: ['#acrCustomerReviewText', 'span[data-hook="total-review-count"]'],
  availabilitySelectors: ['#availability span', '#availability', '#outOfStock'],
  warrantySelectors: ['#WARRANTY .icon-content span', '#icon-farm-container #WARRANTY', '#warranty_feature_div'],
  sellerSelectors: [
    '#sellerProfileTriggerId',
    '#merchant-info a',
    '#merchant-info',
    'div[tabular-attribute-name="Sold by"] .tabular-buybox-text',
  ],
  returnPolicySelectors: [
    '#RETURNS_POLICY .icon-content span',
    '#icon-farm-container #RETURNS_POLICY',
    '#returnsInfoFeature',
  ],
  breadcrumbSelectors: ['#wayfinding-breadcrumbs_feature_div', '#wayfinding-breadcrumbs_container'],
  imageSelectors: ['#landingImage'],
  sizeVariantSelectors: [
    '#variation_size_name .selection',
    '#native_dropdown_selected_size_name option[selected]',
    '#size_name_selection',
  ],
  colorVariantSelectors: ['#variation_color_name .selection', '#variation_pattern_name .selection'],
  styleVariantSelectors: ['#variation_style_name .selection'],
  overviewTableSelectors: ['#productOverview_feature_div tr'],
  specTableSelectors: [
    '#productDetails_techSpec_section_1 tr',
    '#productDetails_techSpec_section_2 tr',
    '#productDetails_detailBullets_sections1 tr',
    '#productDetails_detailBullets_sections2 tr',
    '#technicalSpecifications_section_1 tr',
    '#technicalSpecifications_section_2 tr',
    '#productDetails_feature_div table tr',
  ],
  bulletListSelectors: [
    '#detailBullets_feature_div li .a-list-item',
    '#detailBulletsWrapper_feature_div li .a-list-item',
    '#feature-bullets li .a-list-item',
  ],
  expandableContainerSelectors: [
    '#productDetails_feature_div .a-expander-content',
    '#technicalSpecifications_feature_div .a-expander-content',
    '#productDescription .a-expander-content',
    '#aplus .a-expander-content',
    '#detailBullets_feature_div .a-expander-content',
    '[data-feature-name="productDetails"] .a-expander-content',
  ],
  contentRootSelectors: ['#dp-container', '#ppd', '#centerCol', '#productDetails_feature_div', 'main'],
};

export const FLIPKART_SELECTORS: SiteSelectorConfig = {
  siteId: 'flipkart',
  siteName: 'Flipkart',
  captchaSelectors: ['iframe[src*="recaptcha"]', 'iframe[src*="captcha"]'],
  captchaTitleTerms: ['are you a human', 'recaptcha'],
  captchaBodyTerms: ['please verify you are a human'],
  loginPaths: ['/account/login', '/login'],
  loginSelectors: [],
  blockedTitleTerms: ['access denied'],
  blockedBodyTerms: ['something went wrong'],
  titleSelectors: ['h1 span.VU-ZEz', 'h1 span.B_NuCI', 'h1'],
  brandSelectors: ['span.G6XhRU', 'span.mEh187', 'div._2WkVRV'],
  priceSelectors: ['div.Nx9bqj.CxhGGd', 'div._30jeq3._16Jk6d', 'div.Nx9bqj', 'div._30jeq3'],
  priceWholeSelectors: [],
  priceFractionSelectors: [],
  mrpSelectors: ['div.yRaY8j.A6\\+E6v', 'div._3I9_wc._2p6lqe', 'div.yRaY8j', 'div._3I9_wc'],
  deliverySelectors: ['div._3XINqE', 'span._1TPvTK', 'div.Y8v7Fl'],
  ratingSelectors: ['div.XQDdHH', 'div._3LWZlK', 'span[id^="productRating"] div'],
  reviewCountSelectors: ['span.Wphh3N', 'span._2_R_DZ', 'span._13vcmD'],
  availabilitySelectors: ['div.Z8JjpR', 'div._16FRp0', 'div._1dVbu9'],
  warrantySelectors: ['div._352bdz', 'div.im32c-'],
  sellerSelectors: ['#sellerName span span', '#sellerName span', '#sellerName'],
  returnPolicySelectors: [],
  breadcrumbSelectors: ['div._7dPnhA a', 'div._1MR4o5 a', 'nav a'],
  imageSelectors: ['img.DByuf4.IZexXJ.jLEJ7H', 'img._396cs4._2amPTt._3qGmMb', 'img.DByuf4', 'img._2r_T1I'],
  sizeVariantSelectors: ['a.CDDksN.zmLe5G.dpZEpc', 'li[id^="swatch-"] a[class*="selected"]', 'div._2C41yO + span'],
  colorVariantSelectors: ['div._3V2wfe.selected'],
  styleVariantSelectors: [],
  overviewTableSelectors: ['div._14cfVK table tr', 'div.GNDEQ- table tr'],
  specTableSelectors: ['table._14cfVK tr', 'div._3k-BhJ table tr', 'table tr'],
  bulletListSelectors: ['div._2418kt li', 'div._21Ahn- li', 'div.xFVion li'],
  expandableContainerSelectors: ['div._3k-BhJ', 'div.X3BRps', 'div._1AN87F', 'div.GNDEQ-'],
  contentRootSelectors: ['div._1YokD2', 'div.DOjaWF', 'div._39kFie', 'main'],
};

export const GENERIC_SELECTORS: SiteSelectorConfig = {
  siteId: 'generic',
  siteName: 'Generic Product Page',
  captchaSelectors: ['iframe[src*="recaptcha"]', 'iframe[src*="captcha"]'],
  captchaTitleTerms: ['robot check', 'are you a human', 'verify you are human'],
  captchaBodyTerms: ['enter the characters you see below', 'please verify you are a human'],
  loginPaths: ['/login', '/signin', '/account/login'],
  loginSelectors: ['form[name="signIn"]'],
  blockedTitleTerms: ['access denied'],
  blockedBodyTerms: ['access denied'],
  titleSelectors: ['h1[itemprop="name"]', 'h1', 'meta[property="og:title"]'],
  brandSelectors: ['[itemprop="brand"]', 'meta[property="product:brand"]'],
  priceSelectors: ['[itemprop="price"]', '.price', '[data-price]', 'meta[property="product:price:amount"]'],
  priceWholeSelectors: [],
  priceFractionSelectors: [],
  mrpSelectors: ['.mrp', '.compare-price', '.original-price', 'del'],
  deliverySelectors: ['.delivery', '.shipping', '[data-delivery]'],
  ratingSelectors: ['[itemprop="ratingValue"]', '.rating'],
  reviewCountSelectors: ['[itemprop="reviewCount"]', '.review-count'],
  availabilitySelectors: ['[itemprop="availability"]', '.availability', '.stock-status'],
  warrantySelectors: ['.warranty'],
  sellerSelectors: ['.seller', '[itemprop="seller"]'],
  returnPolicySelectors: ['.return-policy', '.returns'],
  breadcrumbSelectors: ['nav[aria-label*="breadcrumb"] a', '.breadcrumb a'],
  imageSelectors: ['[itemprop="image"]', 'main img'],
  sizeVariantSelectors: ['[data-selected-size]', '[aria-checked="true"][data-size]'],
  colorVariantSelectors: ['[data-selected-color]', '[aria-checked="true"][data-color]'],
  styleVariantSelectors: [],
  overviewTableSelectors: [],
  specTableSelectors: ['table tr'],
  bulletListSelectors: ['[id*="spec" i] li', '[class*="spec" i] li', '[id*="detail" i] li', '[class*="detail" i] li'],
  expandableContainerSelectors: ['[aria-hidden="true"]', '[hidden]', 'details', '.accordion-content', '.tab-panel', '[role="tabpanel"]'],
  contentRootSelectors: ['main', 'article', '[role="main"]', 'body'],
};

export function getSiteSelectorConfig(siteId: SupportedSiteId | 'generic'): SiteSelectorConfig {
  if (siteId === 'amazon_in') return AMAZON_IN_SELECTORS;
  if (siteId === 'flipkart') return FLIPKART_SELECTORS;
  return GENERIC_SELECTORS;
}
