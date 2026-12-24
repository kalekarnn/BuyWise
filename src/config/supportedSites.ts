import type {SupportedSiteId} from '@/src/types/product';

export interface SupportedSiteConfig {
  id: SupportedSiteId;
  name: string;
  shortName: string;
  hostnameSuffix: string;
  matchPatterns: string[];
  exampleProductPath: string;
  /** Returns a product identifier (ASIN, PID, etc.) when the URL is a product page, or null otherwise. */
  extractProductIdentifier: (url: URL) => string | null;
}

function extractAmazonIdentifier(url: URL): string | null {
  const path = url.pathname;
  const dpMatch = path.match(/\/(?:dp|gp\/product|gp\/aw\/d|gp\/offer-listing)\/([A-Z0-9]{10})(?:[/?]|$)/i);
  if (dpMatch?.[1]) {
    return dpMatch[1].toUpperCase();
  }
  return null;
}

function extractFlipkartIdentifier(url: URL): string | null {
  const pidParam = url.searchParams.get('pid');
  if (pidParam && /^[A-Z0-9_-]{6,}$/i.test(pidParam)) {
    return pidParam.toUpperCase();
  }
  const pathMatch = url.pathname.match(/\/p\/(itm[a-z0-9]+)/i);
  if (pathMatch?.[1]) {
    return pathMatch[1].toUpperCase();
  }
  return null;
}

export const SUPPORTED_SITES: SupportedSiteConfig[] = [
  {
    id: 'amazon_in',
    name: 'Amazon India',
    shortName: 'amazon.in',
    hostnameSuffix: 'amazon.in',
    matchPatterns: ['https://*.amazon.in/*'],
    exampleProductPath: '/dp/B0XXXXXXXX',
    extractProductIdentifier: extractAmazonIdentifier,
  },
  {
    id: 'flipkart',
    name: 'Flipkart',
    shortName: 'flipkart.com',
    hostnameSuffix: 'flipkart.com',
    matchPatterns: ['https://*.flipkart.com/*'],
    exampleProductPath: '/product-name/p/itmxxxxxxxx',
    extractProductIdentifier: extractFlipkartIdentifier,
  },
];

export const ALL_HOST_MATCH_PATTERNS: string[] = SUPPORTED_SITES.flatMap(
  (site) => site.matchPatterns
);

export function matchSupportedSite(rawUrl: string): SupportedSiteConfig | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const hostname = parsed.hostname.toLowerCase();
    return (
      SUPPORTED_SITES.find(
        (site) => hostname === site.hostnameSuffix || hostname.endsWith(`.${site.hostnameSuffix}`)
      ) ?? null
    );
  } catch {
    return null;
  }
}

export function isSupportedProductUrl(rawUrl: string): {
  site: SupportedSiteConfig | null;
  isProductPage: boolean;
  productIdentifier: string | null;
} {
  const site = matchSupportedSite(rawUrl);
  if (!site) {
    return {site: null, isProductPage: false, productIdentifier: null};
  }
  try {
    const parsed = new URL(rawUrl);
    const productIdentifier = site.extractProductIdentifier(parsed);
    return {
      site,
      isProductPage: productIdentifier !== null,
      productIdentifier,
    };
  } catch {
    return {site, isProductPage: false, productIdentifier: null};
  }
}
