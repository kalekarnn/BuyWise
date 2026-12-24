import type {
  DiscoveredSection,
  ExtractionConfidence,
  ExtractionStageId,
  ExtractionStageProgress,
  FlipkartExtractionDiagnostics,
  RawAttributeCandidate,
  SmartExtractionOptions,
  StructuredAttribute,
  AttributeConflictSummary,
} from '@/src/types/extraction';
import type {Product, ProductCategory, RawProductSnapshot} from '@/src/types/product';
import {normalizeAndDeduplicateAttributes} from './attributeNormalizer';
import {buildNormalizedProduct} from './shared';
import type {DeepRawProductSnapshot} from './types';

// ---------------------------------------------------------------------------
// Types for dedicated Flipkart modular extraction helpers
// ---------------------------------------------------------------------------

export type FlipkartTabKind =
  | 'specifications'
  | 'description'
  | 'warranty'
  | 'manufacturer_info';

export interface FlipkartInitialProductData {
  url: string;
  pageTitle: string | null;
  title: string | null;
  brandText: string | null;
  modelNumber: string | null;
  priceText: string | null;
  mrpText: string | null;
  deliveryText: string | null;
  ratingText: string | null;
  reviewCountText: string | null;
  availabilityText: string | null;
  warrantyText: string | null;
  imageUrl: string | null;
  sellerText: string | null;
  returnPolicyText: string | null;
  breadcrumbsText: string | null;
  selectedVariant: RawProductSnapshot['selectedVariant'];
  accessRestriction: 'captcha' | 'login' | 'blocked' | null;
  structuredCandidates: RawAttributeCandidate[];
}

export interface FlipkartDetailSectionInfo {
  allDetailsElement: Element | null;
  allDetailsContainer: Element | null;
  allDetailsClipped: boolean;
  specGroups: Element[];
  showMoreControls: Element[];
  seeMoreControls: Element[];
}

export interface FlipkartDiscoveredTab {
  kind: FlipkartTabKind;
  label: string;
  element: Element;
  controlsId: string | null;
  isActive: boolean;
}

export interface FlipkartSpecPairResult {
  groupsDiscovered: number;
  pairsExtracted: number;
  hiddenPairsDiscovered: number;
  duplicatesRemoved: number;
  conflictsDetected: number;
  candidates: RawAttributeCandidate[];
  specifications: Record<string, string>;
}

export interface FlipkartExpandControlsResult {
  showMoreFound: number;
  showMoreProcessed: number;
  seeMoreFound: number;
  seeMoreProcessed: number;
  dynamicNodesObserved: number;
  skippedUnsafeControls: number;
}

export interface FlipkartSectionTextResult {
  found: boolean;
  text: string | null;
  hiddenContent: boolean;
  candidates: RawAttributeCandidate[];
}

export interface FlipkartActiveInteractionOptions {
  settleWaitMs?: number;
  timeoutMs?: number;
  maxInteractions?: number;
  signal?: AbortSignal;
  /** For tests or custom MutationObserver wait budgets. */
  waitForMutations?: boolean;
}

// ---------------------------------------------------------------------------
// Internal helpers shared by the exported modular adapter functions
// ---------------------------------------------------------------------------

const UNSAFE_TEXT_RE =
  /\b(?:add\s+to\s+cart|buy\s+now|go\s+to\s+cart|checkout|proceed\s+to\s+(?:buy|pay|checkout)|pay\s+now|place\s+order|subscribe|apply\s+coupon|exchange|add\s+protection|sign\s*in|log\s*in|login|register|account|wishlist|notify\s+me|submit|delete|remove|cancel\s+order|track\s+order|download\s+app)\b/i;

const UNSAFE_ACTION_RE = /(?:cart|checkout|payment|buynow|signin|login|account|order)/i;

const SAFE_EXPANDER_LABEL_RE = /^(?:all\s+details|show\s+more|see\s+more|read\s+more|view\s+more)$/i;

const TAB_LABEL_PATTERNS: Array<{kind: FlipkartTabKind; re: RegExp}> = [
  {kind: 'specifications', re: /^(?:specifications?|product\s+specifications?|technical\s+specifications?|specs?)$/i},
  {kind: 'description', re: /^(?:description|product\s+description|overview)$/i},
  {kind: 'warranty', re: /^(?:warranty|warranty\s+details?|warranty\s+info(?:rmation)?)$/i},
  {kind: 'manufacturer_info', re: /^(?:manufacturer\s+info(?:rmation)?|manufacturer\s+details?|importer\s+info|manufacturer,\s*packer)/i},
];

function fkClean(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value.replace(/\u200e|\u200f|\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > 0 ? text : null;
}

function fkNormKey(value: string): string {
  return (fkClean(value) ?? '')
    .toLowerCase()
    .replace(/[:：]+$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function fkFirstText(root: ParentNode, selectors: string[]): string | null {
  for (const selector of selectors) {
    try {
      const node = root.querySelector(selector);
      if (!node) continue;
      if (node.tagName === 'META') {
        const content = fkClean(node.getAttribute('content'));
        if (content) return content;
      }
      const text = fkClean(node.textContent);
      if (text) return text;
    } catch {
      // Ignore invalid selectors
    }
  }
  return null;
}

function fkIsUnsafeControl(el: Element): string | null {
  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT') {
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'submit' || type === 'password' || type === 'email') {
      return `Unsafe input type="${type}"`;
    }
  }
  if (tag === 'BUTTON') {
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'submit' && el.closest('form')) {
      return 'Unsafe form submit button';
    }
  }
  if (tag === 'A') {
    const href = (el.getAttribute('href') || '').trim().toLowerCase();
    if (href && !href.startsWith('#') && !href.startsWith('javascript:') && UNSAFE_ACTION_RE.test(href)) {
      return 'Unsafe navigation link';
    }
  }
  const text = fkClean(el.textContent) ?? fkClean(el.getAttribute('aria-label')) ?? '';
  if (text && UNSAFE_TEXT_RE.test(text)) {
    return `Blocked unsafe control label: "${text.slice(0, 40)}"`;
  }
  if (el.closest('form[action*="cart"], form[action*="checkout"], form[action*="login"], form[name="signIn"]')) {
    return 'Inside unsafe purchase/login form';
  }
  return null;
}

function fkIsOverflowClipped(el: Element): boolean {
  const inlineStyle = (el.getAttribute('style') || '').toLowerCase();
  if (
    /overflow\s*:\s*hidden/.test(inlineStyle) &&
    /(?:^|;)\s*(?:max-)?height\s*:\s*\d+(?:\.\d+)?(?:px|rem|em)/.test(inlineStyle)
  ) {
    return true;
  }
  try {
    const style = window.getComputedStyle(el);
    const hasHiddenOverflow = style.overflow === 'hidden' || style.overflowY === 'hidden';
    if (hasHiddenOverflow) {
      const h = parseFloat(style.height || '');
      const maxH = parseFloat(style.maxHeight || '');
      if ((Number.isFinite(h) && h > 0 && h <= 220) || (Number.isFinite(maxH) && maxH > 0 && maxH <= 220)) {
        return true;
      }
    }
  } catch {
    // Ignore computed style failures in minimal DOM engines
  }
  return false;
}

function fkIsHiddenOrClipped(el: Element): boolean {
  let current: Element | null = el;
  while (current && current.tagName !== 'BODY' && current.tagName !== 'HTML') {
    if (current.hasAttribute('hidden') || current.getAttribute('aria-hidden') === 'true') {
      return true;
    }
    const inlineStyle = (current.getAttribute('style') || '').toLowerCase();
    if (/display\s*:\s*none/.test(inlineStyle) || /visibility\s*:\s*hidden/.test(inlineStyle)) {
      return true;
    }
    try {
      const style = window.getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return true;
      }
    } catch {
      // Ignore
    }
    if (fkIsOverflowClipped(current)) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function fkHasSvgChevron(el: Element): boolean {
  return Boolean(el.querySelector('svg'));
}

function fkDirectInteractiveText(el: Element): string {
  const txt = fkClean(el.textContent) ?? fkClean(el.getAttribute('aria-label')) ?? '';
  return txt;
}

function fkFindHeadingForGroup(group: Element): string {
  const directHeading = group.querySelector('h1, h2, h3, h4, h5, caption, [role="heading"], header');
  const directText = fkClean(directHeading?.textContent);
  if (directText && directText.length <= 70 && !UNSAFE_TEXT_RE.test(directText)) {
    return directText;
  }

  // Flipkart commonly puts a standalone short heading div immediately before the grid-formation pairs
  const prev = group.previousElementSibling;
  if (prev) {
    const prevText = fkClean(prev.textContent);
    if (
      prevText &&
      prevText.length >= 2 &&
      prevText.length <= 60 &&
      !prev.classList.contains('grid-formation-dynamic') &&
      !prev.querySelector('.grid-formation-dynamic') &&
      !UNSAFE_TEXT_RE.test(prevText)
    ) {
      return prevText;
    }
  }

  // Or as the first non-pair child inside the group itself
  for (const child of Array.from(group.children)) {
    if (child.classList.contains('grid-formation-dynamic') || child.querySelector('.grid-formation-dynamic')) {
      break;
    }
    const childText = fkClean(child.textContent);
    if (childText && childText.length >= 2 && childText.length <= 60 && !UNSAFE_TEXT_RE.test(childText)) {
      return childText;
    }
  }

  const ariaLabel = fkClean(group.getAttribute('aria-label'));
  if (ariaLabel && ariaLabel.length <= 70) return ariaLabel;

  return 'Specifications';
}

function fkFindPairFromDynamicNode(node: Element): {label: string; value: string} | null {
  // Prefer direct element children (sibling label div + sibling value div), regardless of generated CSS class names
  const children = Array.from(node.children).filter(
    (child) => child.tagName !== 'SCRIPT' && child.tagName !== 'STYLE' && child.tagName !== 'SVG'
  );
  if (children.length >= 2) {
    const label = fkClean(children[0].textContent)?.replace(/[:：]+$/, '');
    const value = fkClean(children.slice(1).map((c) => fkClean(c.textContent)).filter(Boolean).join(', '));
    if (label && value && label.length <= 80 && value.length <= 360 && label.toLowerCase() !== value.toLowerCase()) {
      return {label, value};
    }
  }

  // Fallback: descend one wrapper level if Flipkart wraps label+value in a single inner flex/grid div
  if (children.length === 1) {
    const innerChildren = Array.from(children[0].children).filter(
      (child) => child.tagName !== 'SCRIPT' && child.tagName !== 'STYLE' && child.tagName !== 'SVG'
    );
    if (innerChildren.length >= 2) {
      const label = fkClean(innerChildren[0].textContent)?.replace(/[:：]+$/, '');
      const value = fkClean(innerChildren.slice(1).map((c) => fkClean(c.textContent)).filter(Boolean).join(', '));
      if (label && value && label.length <= 80 && value.length <= 360 && label.toLowerCase() !== value.toLowerCase()) {
        return {label, value};
      }
    }
  }

  // Fallback: colon-separated text inside node
  const raw = fkClean(node.textContent);
  if (raw) {
    const m = raw.match(/^([^:：]{2,60})[:：]\s*(.{1,300})$/);
    if (m?.[1] && m[2]) {
      return {label: m[1].trim(), value: m[2].trim()};
    }
  }
  return null;
}

async function fkWaitForDomUpdate(
  observeRoot: Element | null,
  options: FlipkartActiveInteractionOptions = {}
): Promise<number> {
  const settleWaitMs = Math.max(10, Math.min(1000, options.settleWaitMs ?? 150));
  const timeoutMs = Math.max(50, Math.min(3000, options.timeoutMs ?? 600));
  if (options.signal?.aborted) return 0;

  let observed = 0;
  if (typeof MutationObserver !== 'function' || !observeRoot || options.waitForMutations === false) {
    await new Promise<void>((resolve) => setTimeout(resolve, settleWaitMs));
    return observed;
  }

  let observer: MutationObserver | null = null;
  try {
    await new Promise<void>((resolve) => {
      let finished = false;
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      const done = () => {
        if (finished) return;
        finished = true;
        if (idleTimer) clearTimeout(idleTimer);
        clearTimeout(hardTimer);
        if (options.signal) options.signal.removeEventListener('abort', done);
        resolve();
      };

      const hardTimer = setTimeout(done, timeoutMs);
      idleTimer = setTimeout(done, settleWaitMs);
      if (options.signal) {
        options.signal.addEventListener('abort', done, {once: true});
      }

      observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === 'childList') observed += m.addedNodes.length;
          else if (m.type === 'attributes') observed += 1;
        }
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(done, Math.min(120, settleWaitMs));
      });

      observer.observe(observeRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'aria-hidden', 'aria-expanded', 'aria-selected', 'style', 'class'],
      });
    });
  } finally {
    if (observer) (observer as MutationObserver).disconnect();
  }

  return observed;
}

function fkFindBestTabPanel(root: Document | Element, kind: FlipkartTabKind, controlsId: string | null): Element | null {
  const doc = root.ownerDocument ?? (root as Document);
  if (controlsId) {
    const controlled = doc.getElementById(controlsId);
    if (controlled) return controlled;
  }

  const labelRe =
    kind === 'specifications'
      ? /\b(?:specifications?|specs?|general|memory\s+and\s+storage)\b/i
      : kind === 'description'
        ? /\b(?:description|product\s+description|overview)\b/i
        : kind === 'warranty'
          ? /\b(?:warranty|warranty\s+summary|covered\s+in\s+warranty)\b/i
          : /\b(?:manufacturer|importer|packer|country\s+of\s+origin)\b/i;

  // Prefer explicit tabpanel or data attribute matches
  const panels = Array.from(
    root.querySelectorAll(
      '[role="tabpanel"], [data-tab-panel], [data-section], [data-testid*="spec" i], [data-testid*="desc" i], [data-testid*="warranty" i], [data-testid*="manufacturer" i]'
    )
  );
  for (const panel of panels) {
    const hint = [
      panel.getAttribute('id'),
      panel.getAttribute('data-tab-panel'),
      panel.getAttribute('data-section'),
      panel.getAttribute('data-testid'),
      panel.getAttribute('aria-label'),
    ]
      .filter(Boolean)
      .join(' ');
    if (labelRe.test(hint)) return panel;
  }

  // Structural fallback: look for headings whose parent section holds text or grid-formation nodes
  const headings = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, div, section'));
  for (const el of headings) {
    if (el.children.length > 0 && el.tagName === 'DIV') continue;
    const txt = fkClean(el.textContent);
    if (!txt || txt.length > 60) continue;
    if (
      (kind === 'description' && /^description$/i.test(txt)) ||
      (kind === 'warranty' && /^warranty(?:\s+details?|\s+info(?:rmation)?)?$/i.test(txt)) ||
      (kind === 'manufacturer_info' && /^(?:manufacturer\s+info(?:rmation)?|manufacturer\s+details?)$/i.test(txt))
    ) {
      return el.parentElement ?? el;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// 1. Exported modular Flipkart adapter functions (usable in DOM/jsdom tests)
// ---------------------------------------------------------------------------

/**
 * Extracts initial product metadata (JSON-LD, Open Graph, meta tags, visible
 * core fields, and access restriction checks) without clicking page controls.
 */
export function extractInitialProductData(
  doc: Document = document,
  url?: string
): FlipkartInitialProductData {
  const effectiveUrl = url ?? doc.defaultView?.location?.href ?? '';
  const pathname = (() => {
    try {
      return new URL(effectiveUrl).pathname.toLowerCase();
    } catch {
      return '';
    }
  })();
  const pageTitleLower = (doc.title || '').toLowerCase();
  const bodyTextLower = (doc.body?.textContent || '').slice(0, 1500).toLowerCase();

  let accessRestriction: FlipkartInitialProductData['accessRestriction'] = null;
  if (
    pageTitleLower.includes('are you a human') ||
    pageTitleLower.includes('recaptcha') ||
    bodyTextLower.includes('please verify you are a human') ||
    doc.querySelector('iframe[src*="recaptcha"], iframe[src*="captcha"]')
  ) {
    accessRestriction = 'captcha';
  } else if (pathname.startsWith('/account/login') || pathname === '/login') {
    accessRestriction = 'login';
  } else if (pageTitleLower.includes('access denied')) {
    accessRestriction = 'blocked';
  }

  if (accessRestriction) {
    return {
      url: effectiveUrl,
      pageTitle: fkClean(doc.title),
      title: null,
      brandText: null,
      modelNumber: null,
      priceText: null,
      mrpText: null,
      deliveryText: null,
      ratingText: null,
      reviewCountText: null,
      availabilityText: null,
      warrantyText: null,
      imageUrl: null,
      sellerText: null,
      returnPolicyText: null,
      breadcrumbsText: null,
      selectedVariant: null,
      accessRestriction,
      structuredCandidates: [],
    };
  }

  const structuredCandidates: RawAttributeCandidate[] = [];
  let ldProduct: Record<string, unknown> | null = null;

  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const parsed: unknown = JSON.parse(script.textContent || '');
      const queue: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length > 0) {
        const entry = queue.shift();
        if (!entry || typeof entry !== 'object') continue;
        const rec = entry as Record<string, unknown>;
        if (Array.isArray(rec['@graph'])) {
          queue.push(...rec['@graph']);
        }
        const typeField = rec['@type'];
        if (
          typeField === 'Product' ||
          (Array.isArray(typeField) && typeField.includes('Product'))
        ) {
          if (!ldProduct) ldProduct = rec;
          if (Array.isArray(rec.additionalProperty)) {
            for (const prop of rec.additionalProperty) {
              if (prop && typeof prop === 'object') {
                const pRec = prop as Record<string, unknown>;
                const name = typeof pRec.name === 'string' ? fkClean(pRec.name) : null;
                const val =
                  typeof pRec.value === 'string' || typeof pRec.value === 'number'
                    ? fkClean(String(pRec.value))
                    : null;
                if (name && val) {
                  structuredCandidates.push({
                    rawName: name,
                    rawValue: val,
                    sourceSection: 'JSON-LD Structured Data',
                    method: 'json_ld',
                    afterExpansion: false,
                    hiddenContent: false,
                    visibilityState: 'visible',
                  });
                }
              }
            }
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD
    }
  }

  const ldOffers =
    ldProduct?.offers && typeof ldProduct.offers === 'object'
      ? ((Array.isArray(ldProduct.offers) ? ldProduct.offers[0] : ldProduct.offers) as Record<
          string,
          unknown
        >)
      : null;
  const ldAgg =
    ldProduct?.aggregateRating && typeof ldProduct.aggregateRating === 'object'
      ? (ldProduct.aggregateRating as Record<string, unknown>)
      : null;

  const title =
    fkFirstText(doc, ['h1 span.VU-ZEz', 'h1 span.B_NuCI', 'h1[itemprop="name"]', 'h1']) ??
    (typeof ldProduct?.name === 'string' ? fkClean(ldProduct.name) : null) ??
    fkFirstText(doc, ['meta[property="og:title"]']);

  let brandText = fkFirstText(doc, ['span.G6XhRU', 'span.mEh187', 'div._2WkVRV', '[itemprop="brand"]']);
  if (!brandText && ldProduct?.brand) {
    if (typeof ldProduct.brand === 'string') brandText = fkClean(ldProduct.brand);
    else if (typeof ldProduct.brand === 'object') {
      brandText = fkClean((ldProduct.brand as Record<string, unknown>).name as string | undefined);
    }
  }

  let priceText = fkFirstText(doc, [
    'div.Nx9bqj.CxhGGd',
    'div._30jeq3._16Jk6d',
    'div.Nx9bqj',
    'div._30jeq3',
    '[itemprop="price"]',
  ]);
  if (!priceText && ldOffers?.price !== undefined) {
    priceText = `₹${String(ldOffers.price)}`;
  }
  if (!priceText) {
    const metaPrice = fkFirstText(doc, ['meta[property="product:price:amount"]']);
    if (metaPrice) priceText = `₹${metaPrice}`;
  }

  let mrpText = fkFirstText(doc, [
    'div.yRaY8j.A6\\+E6v',
    'div._3I9_wc._2p6lqe',
    'div.yRaY8j',
    'div._3I9_wc',
  ]);
  if (!mrpText) {
    const struck = Array.from(doc.querySelectorAll('div, span, del, s')).find((el) => {
      const txt = fkClean(el.textContent);
      if (!txt || !/^₹\s*[\d,]+$/.test(txt)) return false;
      if (el.tagName === 'DEL' || el.tagName === 'S') return true;
      try {
        return doc.defaultView?.getComputedStyle(el).textDecorationLine.includes('line-through');
      } catch {
        return false;
      }
    });
    mrpText = fkClean(struck?.textContent);
  }

  let deliveryText = fkFirstText(doc, ['div._3XINqE', 'span._1TPvTK', 'div.Y8v7Fl']);
  if (!deliveryText) {
    const deliveryEl = Array.from(doc.querySelectorAll('div, span')).find((el) => {
      if (el.children.length > 2) return false;
      const txt = fkClean(el.textContent);
      return Boolean(
        txt &&
          txt.length <= 90 &&
          /\b(?:free\s+delivery|delivery\s+in|delivery\s+charge|₹\s*\d+\s*delivery)\b/i.test(txt)
      );
    });
    deliveryText = fkClean(deliveryEl?.textContent);
  }

  let ratingText = fkFirstText(doc, ['div.XQDdHH', 'div._3LWZlK', 'span[id^="productRating"] div']);
  if (!ratingText && ldAgg?.ratingValue !== undefined) ratingText = String(ldAgg.ratingValue);

  let reviewCountText = fkFirstText(doc, ['span.Wphh3N', 'span._2_R_DZ', 'span._13vcmD']);
  if (!reviewCountText && ldAgg) {
    if (ldAgg.reviewCount !== undefined) reviewCountText = `${String(ldAgg.reviewCount)} Reviews`;
    else if (ldAgg.ratingCount !== undefined) reviewCountText = `${String(ldAgg.ratingCount)} Ratings`;
  }

  let availabilityText = fkFirstText(doc, ['div.Z8JjpR', 'div._16FRp0', 'div._1dVbu9']);
  if (!availabilityText && typeof ldOffers?.availability === 'string') {
    if (/instock/i.test(ldOffers.availability)) availabilityText = 'In stock';
    else if (/outofstock/i.test(ldOffers.availability)) availabilityText = 'Out of stock';
  }
  if (!availabilityText) {
    const btnTexts = Array.from(doc.querySelectorAll('button, [role="button"]')).map((b) =>
      (b.textContent || '').trim().toLowerCase()
    );
    if (btnTexts.some((t) => t.includes('buy now') || t.includes('add to cart'))) {
      availabilityText = 'In stock';
    } else if (btnTexts.some((t) => t.includes('notify me'))) {
      availabilityText = 'Currently unavailable';
    }
  }

  const warrantyText = fkFirstText(doc, ['div._352bdz', 'div.im32c-']);
  const sellerText = fkFirstText(doc, ['#sellerName span span', '#sellerName span', '#sellerName']);

  const returnCandidate = Array.from(doc.querySelectorAll('div, li, span')).find((el) => {
    if (el.children.length > 2) return false;
    const txt = fkClean(el.textContent);
    return Boolean(
      txt &&
        txt.length <= 120 &&
        /\b(?:\d+\s*day[s]?\s*(?:return|replacement)|no\s+return|return\s+policy)\b/i.test(txt)
    );
  });
  const returnPolicyText = fkClean(returnCandidate?.textContent);

  const breadcrumbsText = fkClean(
    Array.from(doc.querySelectorAll('div._7dPnhA a, div._1MR4o5 a, nav a'))
      .map((a) => fkClean(a.textContent))
      .filter(Boolean)
      .join(' > ')
  );

  let imageUrl: string | null = null;
  const heroImg = doc.querySelector(
    'img.DByuf4.IZexXJ.jLEJ7H, img._396cs4._2amPTt._3qGmMb, img.DByuf4, img._2r_T1I, main img'
  ) as HTMLImageElement | null;
  if (heroImg) imageUrl = fkClean(heroImg.currentSrc) ?? fkClean(heroImg.getAttribute('src'));
  if (!imageUrl) {
    if (typeof ldProduct?.image === 'string') imageUrl = fkClean(ldProduct.image);
    else if (Array.isArray(ldProduct?.image) && typeof ldProduct.image[0] === 'string') {
      imageUrl = fkClean(ldProduct.image[0]);
    }
  }
  if (!imageUrl) imageUrl = fkFirstText(doc, ['meta[property="og:image"]']);

  const selectedSize = fkFirstText(doc, [
    'a.CDDksN.zmLe5G.dpZEpc',
    'li[id^="swatch-"] a[class*="selected"]',
    'div._2C41yO + span',
  ]);
  const selectedColor =
    fkFirstText(doc, ['span.VU-ZEz', 'div._3V2wfe.selected']) && /\(([^)]+)\)/.test(title ?? '')
      ? (title ?? '').match(/\(([^)]+)\)/)?.[1]?.split(',')[0]?.trim() ?? null
      : null;

  const selectedVariant =
    selectedSize || selectedColor
      ? {size: selectedSize, color: selectedColor, style: null, availability: availabilityText}
      : null;

  const modelNumber =
    (typeof ldProduct?.mpn === 'string' ? fkClean(ldProduct.mpn) : null) ??
    (typeof ldProduct?.sku === 'string' ? fkClean(ldProduct.sku) : null) ??
    null;

  if (brandText) {
    structuredCandidates.push({
      rawName: 'Brand',
      rawValue: brandText,
      sourceSection: 'Product Header',
      method: 'adapter_selector',
      afterExpansion: false,
      hiddenContent: false,
      visibilityState: 'visible',
    });
  }
  if (modelNumber) {
    structuredCandidates.push({
      rawName: 'Model Number',
      rawValue: modelNumber,
      sourceSection: 'JSON-LD Structured Data',
      method: 'json_ld',
      afterExpansion: false,
      hiddenContent: false,
      visibilityState: 'visible',
    });
  }

  return {
    url: effectiveUrl,
    pageTitle: fkClean(doc.title),
    title,
    brandText,
    modelNumber,
    priceText,
    mrpText,
    deliveryText,
    ratingText,
    reviewCountText,
    availabilityText,
    warrantyText,
    imageUrl,
    sellerText,
    returnPolicyText,
    breadcrumbsText,
    selectedVariant,
    accessRestriction: null,
    structuredCandidates,
  };
}

/**
 * Discovers Flipkart's non-standard "All details" accordion (tabindex="0", SVG
 * chevron, overflow:hidden clipped container), specification groups
 * (`grid-formation`), and `Show More` / `See more` expansion controls.
 */
export function findProductDetailSections(root: Document | Element = document): FlipkartDetailSectionInfo {
  const candidates = Array.from(
    root.querySelectorAll('[tabindex="0"], button, [role="button"], div, span, a')
  );

  let allDetailsElement: Element | null = null;
  let allDetailsScore = -1;
  const showMoreControls: Element[] = [];
  const seeMoreControls: Element[] = [];
  const seenControls = new WeakSet<Element>();

  for (const el of candidates) {
    const label = fkDirectInteractiveText(el);
    if (!label || label.length > 60) continue;
    if (fkIsUnsafeControl(el)) continue;

    // Prefer the tightest interactive container for "All details"
    if (/^all\s+details$/i.test(label)) {
      let score = 1;
      if (el.getAttribute('tabindex') === '0') score += 5;
      if (fkHasSvgChevron(el)) score += 3;
      if (el.getAttribute('role') === 'button' || el.tagName === 'BUTTON') score += 4;
      if (el.hasAttribute('aria-expanded')) score += 4;
      if (el.children.length <= 4) score += 2;
      if (score > allDetailsScore) {
        allDetailsScore = score;
        allDetailsElement = el;
      }
      continue;
    }

    // Match interactive "Show More" / "See more" controls narrowly
    if (SAFE_EXPANDER_LABEL_RE.test(label) && !seenControls.has(el)) {
      const hasInteractiveChild = Array.from(el.querySelectorAll('*')).some((child) => {
        const cLabel = fkDirectInteractiveText(child);
        return SAFE_EXPANDER_LABEL_RE.test(cLabel) && (child.getAttribute('tabindex') === '0' || child.tagName === 'BUTTON');
      });
      if (hasInteractiveChild) continue;
      if (el.children.length > 3) continue;

      const isShowMore = /^show\s+more$/i.test(label);
      const isSeeMore = /^(?:see\s+more|read\s+more|view\s+more)$/i.test(label);
      if (
        isShowMore ||
        isSeeMore
      ) {
        const looksInteractive =
          el.tagName === 'BUTTON' ||
          el.getAttribute('role') === 'button' ||
          el.getAttribute('tabindex') === '0' ||
          el.hasAttribute('aria-expanded') ||
          fkHasSvgChevron(el) ||
          el.children.length <= 1;
        if (!looksInteractive) continue;
        seenControls.add(el);
        if (isShowMore) showMoreControls.push(el);
        else seeMoreControls.push(el);
      }
    }
  }

  let allDetailsContainer: Element | null = null;
  let allDetailsClipped = false;
  if (allDetailsElement) {
    const controlsId = allDetailsElement.getAttribute('aria-controls');
    const doc = allDetailsElement.ownerDocument ?? document;
    const controlled = controlsId ? doc.getElementById(controlsId) : null;
    allDetailsContainer =
      controlled ??
      allDetailsElement.nextElementSibling ??
      allDetailsElement.parentElement;
    if (allDetailsContainer) {
      allDetailsClipped = fkIsOverflowClipped(allDetailsContainer) || allDetailsContainer.hasAttribute('hidden');
      if (!allDetailsClipped && allDetailsContainer.parentElement) {
        allDetailsClipped = fkIsOverflowClipped(allDetailsContainer.parentElement);
      }
    }
  }

  // Specification groups: `.grid-formation` containers holding `.grid-formation-dynamic` pairs (not nested duplicates)
  const rawGroups = Array.from(root.querySelectorAll('.grid-formation, [class*="grid-formation"]')).filter(
    (el) => !el.classList.contains('grid-formation-dynamic') && el.querySelector('.grid-formation-dynamic')
  );
  const specGroups = rawGroups.filter(
    (el) => !rawGroups.some((other) => other !== el && other.contains(el))
  );

  // Fallback: if dynamic pairs exist directly without a `.grid-formation` wrapper, group by nearest parent
  if (specGroups.length === 0) {
    const looseParents = new Set<Element>();
    root.querySelectorAll('.grid-formation-dynamic').forEach((pair) => {
      if (pair.parentElement) looseParents.add(pair.parentElement);
    });
    specGroups.push(...Array.from(looseParents));
  }

  return {
    allDetailsElement,
    allDetailsContainer,
    allDetailsClipped,
    specGroups,
    showMoreControls,
    seeMoreControls,
  };
}

/**
 * Safely activates Flipkart's "All details" accordion through real DOM click
 * interaction (never modifying CSS or stripping hidden attributes).
 */
export async function expandAllDetailsSection(
  target: Document | Element | FlipkartDetailSectionInfo = document,
  options: FlipkartActiveInteractionOptions = {}
): Promise<{found: boolean; expanded: boolean; dynamicNodesObserved: number; skippedReason?: string}> {
  if (options.signal?.aborted) {
    return {found: false, expanded: false, dynamicNodesObserved: 0, skippedReason: 'Cancelled'};
  }

  const info =
    'allDetailsElement' in target
      ? target
      : findProductDetailSections(target);

  const el = info.allDetailsElement;
  if (!el) {
    return {found: false, expanded: false, dynamicNodesObserved: 0};
  }

  const unsafe = fkIsUnsafeControl(el);
  if (unsafe) {
    return {found: true, expanded: false, dynamicNodesObserved: 0, skippedReason: unsafe};
  }

  if (el.getAttribute('aria-expanded') === 'true') {
    return {found: true, expanded: true, dynamicNodesObserved: 0};
  }

  const observeRoot = info.allDetailsContainer ?? el.parentElement ?? el.ownerDocument?.body ?? null;
  const waitPromise = fkWaitForDomUpdate(observeRoot, options);
  try {
    (el as HTMLElement).click?.();
  } catch {
    return {
      found: true,
      expanded: false,
      dynamicNodesObserved: 0,
      skippedReason: 'Click failed safely',
    };
  }
  const dynamicNodesObserved = await waitPromise;
  return {found: true, expanded: true, dynamicNodesObserved};
}

/**
 * Discovers Flipkart's product info tabs ("Specifications", "Description",
 * "Warranty", "Manufacturer info") whether rendered as native buttons,
 * role="tab", tabindex="0", or nested React-rendered div elements.
 */
export function discoverSpecificationTabs(root: Document | Element = document): FlipkartDiscoveredTab[] {
  const foundByKind = new Map<FlipkartTabKind, {tab: FlipkartDiscoveredTab; score: number}>();
  const candidates = Array.from(
    root.querySelectorAll('[role="tab"], [tabindex="0"], button, [role="button"], div, span, a')
  );

  for (const el of candidates) {
    if (fkIsUnsafeControl(el)) continue;
    const text = fkDirectInteractiveText(el);
    if (!text || text.length > 48) continue;

    // Skip leaf elements that are inside a table/grid pair value
    if (el.closest('.grid-formation-dynamic')) continue;

    const matched = TAB_LABEL_PATTERNS.find((entry) => entry.re.test(text));
    if (!matched) continue;

    // Skip heading-only labels inside a panel when there is no interactivity signal and children > 3
    if (el.children.length > 3) continue;

    let score = 1;
    if (el.getAttribute('role') === 'tab') score += 10;
    if (el.getAttribute('tabindex') === '0') score += 6;
    if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') score += 5;
    if (el.hasAttribute('aria-selected')) score += 5;
    if (el.hasAttribute('aria-controls')) score += 4;
    if (el.children.length === 0) score += 2;
    if (el.getAttribute('data-tab') || el.getAttribute('data-testid')) score += 3;

    // Prefer clickable parent div if it has tabindex="0" or role="tab" over inner text span
    const parentTab = el.parentElement;
    if (
      parentTab &&
      fkClean(parentTab.textContent) === text &&
      (parentTab.getAttribute('tabindex') === '0' || parentTab.getAttribute('role') === 'tab')
    ) {
      continue;
    }

    const isActive =
      el.getAttribute('aria-selected') === 'true' ||
      el.getAttribute('data-active') === 'true' ||
      /\bactive\b/i.test(el.className || '');

    const existing = foundByKind.get(matched.kind);
    if (!existing || score > existing.score) {
      foundByKind.set(matched.kind, {
        score,
        tab: {
          kind: matched.kind,
          label: text,
          element: el,
          controlsId: el.getAttribute('aria-controls'),
          isActive,
        },
      });
    }
  }

  return Array.from(foundByKind.values()).map((entry) => entry.tab);
}

/**
 * Safely clicks a discovered Flipkart tab element and waits via MutationObserver
 * for dynamically rendered or updated content before extraction.
 */
export async function activateSpecificationTab(
  tab: FlipkartDiscoveredTab,
  observeRoot?: Element | null,
  options: FlipkartActiveInteractionOptions = {}
): Promise<{activated: boolean; dynamicNodesObserved: number; skippedReason?: string}> {
  if (options.signal?.aborted) {
    return {activated: false, dynamicNodesObserved: 0, skippedReason: 'Cancelled'};
  }
  const unsafe = fkIsUnsafeControl(tab.element);
  if (unsafe) {
    return {activated: false, dynamicNodesObserved: 0, skippedReason: unsafe};
  }

  const doc = tab.element.ownerDocument ?? document;
  const controlled = tab.controlsId ? doc.getElementById(tab.controlsId) : null;
  const rootToObserve = observeRoot ?? controlled ?? doc.body ?? null;

  const waitPromise = fkWaitForDomUpdate(rootToObserve, options);
  try {
    (tab.element as HTMLElement).click?.();
  } catch {
    return {activated: false, dynamicNodesObserved: 0, skippedReason: 'Tab click failed safely'};
  }
  const dynamicNodesObserved = await waitPromise;
  return {activated: true, dynamicNodesObserved};
}

/**
 * Finds and safely clicks `Show More` and `See more` controls (never clicking
 * purchasing, cart, checkout, payment, login, or unrelated controls).
 */
export async function expandShowMoreSections(
  root: Document | Element = document,
  options: FlipkartActiveInteractionOptions = {}
): Promise<FlipkartExpandControlsResult> {
  const maxInteractions = Math.max(0, Math.min(20, options.maxInteractions ?? 8));
  const sections = findProductDetailSections(root);

  let showMoreProcessed = 0;
  let seeMoreProcessed = 0;
  let dynamicNodesObserved = 0;
  let skippedUnsafeControls = 0;
  let performed = 0;

  const processList = async (list: Element[], kind: 'show' | 'see') => {
    for (const control of list) {
      if (performed >= maxInteractions || options.signal?.aborted) break;
      const unsafe = fkIsUnsafeControl(control);
      if (unsafe) {
        skippedUnsafeControls += 1;
        continue;
      }
      const observeTarget = control.parentElement?.parentElement ?? control.ownerDocument?.body ?? null;
      const waitPromise = fkWaitForDomUpdate(observeTarget, {
        ...options,
        settleWaitMs: options.settleWaitMs ?? 120,
        timeoutMs: options.timeoutMs ?? 400,
      });
      try {
        (control as HTMLElement).click?.();
        performed += 1;
        if (kind === 'show') showMoreProcessed += 1;
        else seeMoreProcessed += 1;
      } catch {
        // Safe abort on click error
      }
      dynamicNodesObserved += await waitPromise;
    }
  };

  await processList(sections.showMoreControls, 'show');
  await processList(sections.seeMoreControls, 'see');

  return {
    showMoreFound: sections.showMoreControls.length,
    showMoreProcessed,
    seeMoreFound: sections.seeMoreControls.length,
    seeMoreProcessed,
    dynamicNodesObserved,
    skippedUnsafeControls,
  };
}

/**
 * Extracts key-value specification pairs from Flipkart `.grid-formation` groups
 * and `.grid-formation-dynamic` sibling elements (plus table/<dl> fallbacks),
 * preserving section heading context, hidden/clipped status, duplicates, and conflicts.
 */
export function extractSpecificationPairs(
  root: Document | Element = document,
  options: {afterExpansion?: boolean} = {}
): FlipkartSpecPairResult {
  const afterExpansion = Boolean(options.afterExpansion);
  const candidates: RawAttributeCandidate[] = [];
  const specifications: Record<string, string> = {};
  const seenKeyVal = new Set<string>();
  const keyValuesMap = new Map<string, Set<string>>();

  let hiddenPairsDiscovered = 0;
  let duplicatesRemoved = 0;

  const sections = findProductDetailSections(root);
  const groups = sections.specGroups;

  const recordPair = (
    rawLabel: string,
    rawValue: string,
    heading: string,
    method: RawAttributeCandidate['method'],
    el: Element
  ) => {
    const label = fkClean(rawLabel)?.replace(/[:：]+$/, '');
    const value = fkClean(rawValue);
    if (!label || !value || label.length > 80 || value.length > 360) return;

    const isHidden = fkIsHiddenOrClipped(el);
    if (isHidden) hiddenPairsDiscovered += 1;

    const nk = fkNormKey(label);
    const nv = fkNormKey(value);
    const sig = `${nk}::${nv}`;
    if (seenKeyVal.has(sig)) {
      duplicatesRemoved += 1;
      return;
    }
    seenKeyVal.add(sig);

    const valSet = keyValuesMap.get(nk) ?? new Set<string>();
    valSet.add(nv);
    keyValuesMap.set(nk, valSet);

    const visibilityState: RawAttributeCandidate['visibilityState'] = isHidden
      ? 'hidden_or_clipped'
      : afterExpansion
        ? 'expanded_active'
        : 'visible';

    candidates.push({
      rawName: label,
      rawValue: value,
      sourceSection: isHidden ? `${heading} (hidden/clipped DOM)` : heading,
      method,
      afterExpansion: afterExpansion && !isHidden,
      hiddenContent: isHidden,
      visibilityState,
    });

    if (!(label in specifications)) {
      specifications[label] = value;
    }
  };

  for (const group of groups) {
    const heading = fkFindHeadingForGroup(group);
    const pairNodes = Array.from(group.querySelectorAll('.grid-formation-dynamic'));
    for (const pairNode of pairNodes) {
      const pair = fkFindPairFromDynamicNode(pairNode);
      if (pair) {
        recordPair(pair.label, pair.value, heading, afterExpansion ? 'expanded_section' : 'dom_key_value', pairNode);
      }
    }
  }

  // Also capture any tables or definition lists (e.g. legacy Flipkart layout or fallback)
  let extraGroupCount = 0;
  root.querySelectorAll('table').forEach((table) => {
    const rows = table.querySelectorAll('tr');
    let rowHits = 0;
    const heading = fkFindHeadingForGroup(table);
    rows.forEach((row) => {
      const cells = row.querySelectorAll('td, th');
      if (cells.length === 2) {
        recordPair(
          cells[0].textContent ?? '',
          cells[1].textContent ?? '',
          heading,
          afterExpansion ? 'expanded_section' : 'dom_table',
          row
        );
        rowHits += 1;
      }
    });
    if (rowHits > 0) extraGroupCount += 1;
  });

  root.querySelectorAll('dl').forEach((dl) => {
    const dts = dl.querySelectorAll('dt');
    let dlHits = 0;
    const heading = fkFindHeadingForGroup(dl);
    dts.forEach((dt) => {
      const dd = dt.nextElementSibling;
      if (dd && dd.tagName === 'DD') {
        recordPair(
          dt.textContent ?? '',
          dd.textContent ?? '',
          heading,
          afterExpansion ? 'expanded_section' : 'dom_definition_list',
          dt
        );
        dlHits += 1;
      }
    });
    if (dlHits > 0) extraGroupCount += 1;
  });

  let conflictsDetected = 0;
  for (const vals of keyValuesMap.values()) {
    if (vals.size > 1) conflictsDetected += 1;
  }

  return {
    groupsDiscovered: groups.length + extraGroupCount,
    pairsExtracted: candidates.length,
    hiddenPairsDiscovered,
    duplicatesRemoved,
    conflictsDetected,
    candidates,
    specifications,
  };
}

/**
 * Extracts product description text from a Flipkart Description tab panel or section.
 */
export function extractDescription(
  root: Document | Element = document,
  options: {afterExpansion?: boolean} = {}
): FlipkartSectionTextResult {
  const panel = fkFindBestTabPanel(root, 'description', null);
  if (!panel) {
    return {found: false, text: null, hiddenContent: false, candidates: []};
  }
  const hidden = fkIsHiddenOrClipped(panel);
  const raw = fkClean(panel.textContent)?.replace(/^description\s*/i, '').trim() ?? null;
  if (!raw || raw.length < 10) {
    return {found: false, text: null, hiddenContent: hidden, candidates: []};
  }
  const truncated = raw.slice(0, 380);
  return {
    found: true,
    text: truncated,
    hiddenContent: hidden,
    candidates: [
      {
        rawName: 'Description',
        rawValue: truncated,
        sourceSection: hidden ? 'Description (hidden/clipped DOM)' : 'Description',
        method: options.afterExpansion ? 'expanded_section' : 'dom_text',
        afterExpansion: Boolean(options.afterExpansion) && !hidden,
        hiddenContent: hidden,
        visibilityState: hidden
          ? 'hidden_or_clipped'
          : options.afterExpansion
            ? 'expanded_active'
            : 'visible',
      },
    ],
  };
}

/**
 * Extracts warranty summary and coverage details from a Flipkart Warranty tab
 * panel, grid pairs, or dedicated warranty section.
 */
export function extractWarrantyDetails(
  root: Document | Element = document,
  options: {afterExpansion?: boolean} = {}
): FlipkartSectionTextResult {
  const candidates: RawAttributeCandidate[] = [];
  const panel = fkFindBestTabPanel(root, 'warranty', null);
  let hidden = false;
  let summaryText: string | null = null;

  if (panel) {
    hidden = fkIsHiddenOrClipped(panel);
    const pairResult = extractSpecificationPairs(panel, options);
    candidates.push(...pairResult.candidates);
    summaryText =
      pairResult.specifications['Warranty Summary'] ??
      pairResult.specifications['Warranty'] ??
      fkClean(panel.textContent)?.replace(/^warranty(?:\s+details?|\s+info(?:rmation)?)?\s*/i, '').trim() ??
      null;
  }

  // Fallback: scan any grid-formation-dynamic pair across the page mentioning "warranty"
  if (!summaryText) {
    const allPairs = extractSpecificationPairs(root, options);
    const wPair = allPairs.candidates.find((c) => /warranty/i.test(c.rawName));
    if (wPair) {
      summaryText = wPair.rawValue;
      hidden = Boolean(wPair.hiddenContent);
      candidates.push(wPair);
    }
  }

  if (!summaryText) {
    const warrantyEl = Array.from(root.querySelectorAll('div._352bdz, div.im32c-, div, li')).find(
      (el) => {
        if (el.children.length > 2) return false;
        const txt = fkClean(el.textContent);
        return Boolean(txt && txt.length <= 160 && /\bwarranty\b/i.test(txt) && !/^warranty$/i.test(txt));
      }
    );
    if (warrantyEl) {
      summaryText = fkClean(warrantyEl.textContent);
      hidden = fkIsHiddenOrClipped(warrantyEl);
      if (summaryText) {
        candidates.push({
          rawName: 'Warranty Summary',
          rawValue: summaryText,
          sourceSection: hidden ? 'Warranty (hidden/clipped DOM)' : 'Warranty',
          method: options.afterExpansion ? 'expanded_section' : 'dom_text',
          afterExpansion: Boolean(options.afterExpansion) && !hidden,
          hiddenContent: hidden,
          visibilityState: hidden
            ? 'hidden_or_clipped'
            : options.afterExpansion
              ? 'expanded_active'
              : 'visible',
        });
      }
    }
  }

  return {
    found: Boolean(summaryText),
    text: summaryText ? summaryText.slice(0, 300) : null,
    hiddenContent: hidden,
    candidates,
  };
}

/**
 * Extracts manufacturer, packer, importer, and country-of-origin details from a
 * Flipkart Manufacturer info tab panel or matching grid pairs.
 */
export function extractManufacturerDetails(
  root: Document | Element = document,
  options: {afterExpansion?: boolean} = {}
): FlipkartSectionTextResult {
  const candidates: RawAttributeCandidate[] = [];
  const panel = fkFindBestTabPanel(root, 'manufacturer_info', null);
  let hidden = false;
  let infoText: string | null = null;

  if (panel) {
    hidden = fkIsHiddenOrClipped(panel);
    const pairResult = extractSpecificationPairs(panel, options);
    candidates.push(...pairResult.candidates);
    const rawText = fkClean(panel.textContent)
      ?.replace(/^(?:manufacturer\s+info(?:rmation)?|manufacturer\s+details?)\s*/i, '')
      .trim();
    if (rawText && rawText.length >= 4) {
      infoText = rawText.slice(0, 380);
      if (candidates.length === 0) {
        candidates.push({
          rawName: 'Manufacturer Information',
          rawValue: infoText,
          sourceSection: hidden ? 'Manufacturer info (hidden/clipped DOM)' : 'Manufacturer info',
          method: options.afterExpansion ? 'expanded_section' : 'dom_text',
          afterExpansion: Boolean(options.afterExpansion) && !hidden,
          hiddenContent: hidden,
          visibilityState: hidden
            ? 'hidden_or_clipped'
            : options.afterExpansion
              ? 'expanded_active'
              : 'visible',
        });
      }
    }
  }

  if (!infoText) {
    const allPairs = extractSpecificationPairs(root, options);
    const mPairs = allPairs.candidates.filter((c) =>
      /\b(?:manufacturer|importer|packer|country\s+of\s+origin)\b/i.test(c.rawName)
    );
    if (mPairs.length > 0) {
      candidates.push(...mPairs);
      hidden = mPairs.every((p) => Boolean(p.hiddenContent));
      infoText = mPairs.map((p) => `${p.rawName}: ${p.rawValue}`).join('; ').slice(0, 380);
    }
  }

  return {
    found: Boolean(infoText),
    text: infoText,
    hiddenContent: hidden,
    candidates,
  };
}

/**
 * Normalizes, deduplicates, and conflict-checks extracted Flipkart attributes.
 */
export function normalizeExtractedAttributes(params: {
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
  return normalizeAndDeduplicateAttributes(params);
}

// ---------------------------------------------------------------------------
// 2. Self-contained MV3-injectable Flipkart smart extraction runner
// ---------------------------------------------------------------------------

/**
 * Dedicated self-contained async Flipkart DOM extraction runner for
 * chrome.scripting.executeScript({ func, args: [options] }).
 *
 * CRITICAL MV3 RULE: Must NOT reference any outer imports, helper functions,
 * constants, or closures. Every helper lives inside this function body so
 * Chrome serializes and runs it directly inside the Flipkart tab.
 *
 * Executes BOTH:
 * 1) Passive DOM extraction (reads JSON-LD, OG/meta, visible fields, and
 *    safe-to-read hidden/clipped grid-formation-dynamic pairs honestly tagged
 *    as hidden_or_clipped).
 * 2) Active extraction (safely clicks "All details", nested div tabs,
 *    "Show More" / "See more", waiting with MutationObserver + timeouts and
 *    never mutating hidden/CSS attributes to fake UI activation).
 */
export async function runFlipkartSmartExtractionInPage(
  options: SmartExtractionOptions = {}
): Promise<DeepRawProductSnapshot> {
  const startedAt = Date.now();
  const maxInteractions = Math.max(0, Math.min(20, options.maxInteractions ?? 10));
  const maxScrollSteps = Math.max(0, Math.min(6, options.maxScrollSteps ?? 3));
  const maxDurationMs = Math.max(500, Math.min(15000, options.maxDurationMs ?? 6500));
  const settleWaitMs = Math.max(10, Math.min(1000, options.settleWaitMs ?? 180));
  const skipInteraction = Boolean(options.skipInteraction);

  const stageLog: ExtractionStageProgress[] = [];
  const pushStage = (
    stage: ExtractionStageId,
    label: string,
    status: ExtractionStageProgress['status'],
    detail?: string
  ) => {
    stageLog.push({stage, label, status, detail, timestamp: new Date().toISOString()});
  };

  const clean = (value: string | null | undefined): string | null => {
    if (!value) return null;
    const text = value.replace(/\u200e|\u200f|\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    return text.length > 0 ? text : null;
  };
  const normKey = (value: string): string =>
    (clean(value) ?? '').toLowerCase().replace(/[:：]+$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const timedOutNow = () => Date.now() - startedAt >= maxDurationMs;

  const UNSAFE_RE =
    /\b(?:add\s+to\s+cart|buy\s+now|go\s+to\s+cart|checkout|proceed\s+to\s+(?:buy|pay|checkout)|pay\s+now|place\s+order|subscribe|apply\s+coupon|exchange|add\s+protection|sign\s*in|log\s*in|login|register|account|wishlist|notify\s+me|submit|delete|remove|cancel\s+order|track\s+order|download\s+app)\b/i;
  const UNSAFE_HREF_RE = /(?:cart|checkout|payment|buynow|signin|login|account|order)/i;

  const isUnsafe = (el: Element): string | null => {
    const tag = el.tagName.toUpperCase();
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (type === 'submit' || type === 'password' || type === 'email') return `Unsafe input type="${type}"`;
    }
    if (tag === 'BUTTON' && (el.getAttribute('type') || '').toLowerCase() === 'submit' && el.closest('form')) {
      return 'Unsafe form submit button';
    }
    if (tag === 'A') {
      const href = (el.getAttribute('href') || '').trim().toLowerCase();
      if (href && !href.startsWith('#') && !href.startsWith('javascript:') && UNSAFE_HREF_RE.test(href)) {
        return 'Unsafe navigation link';
      }
    }
    const text = clean(el.textContent) ?? clean(el.getAttribute('aria-label')) ?? '';
    if (text && UNSAFE_RE.test(text)) return `Blocked unsafe control: "${text.slice(0, 40)}"`;
    if (el.closest('form[action*="cart"], form[action*="checkout"], form[action*="login"], form[name="signIn"]')) {
      return 'Inside unsafe purchase/login form';
    }
    return null;
  };

  const isOverflowClipped = (el: Element): boolean => {
    const inlineStyle = (el.getAttribute('style') || '').toLowerCase();
    if (
      /overflow\s*:\s*hidden/.test(inlineStyle) &&
      /(?:^|;)\s*(?:max-)?height\s*:\s*\d+(?:\.\d+)?(?:px|rem|em)/.test(inlineStyle)
    ) {
      return true;
    }
    try {
      const style = window.getComputedStyle(el);
      if (style.overflow === 'hidden' || style.overflowY === 'hidden') {
        const h = parseFloat(style.height || '');
        const maxH = parseFloat(style.maxHeight || '');
        if ((Number.isFinite(h) && h > 0 && h <= 220) || (Number.isFinite(maxH) && maxH > 0 && maxH <= 220)) {
          return true;
        }
      }
    } catch {
      // Ignore
    }
    return false;
  };

  const isHiddenOrClipped = (el: Element): boolean => {
    let cur: Element | null = el;
    while (cur && cur.tagName !== 'BODY' && cur.tagName !== 'HTML') {
      if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true') return true;
      const st = (cur.getAttribute('style') || '').toLowerCase();
      if (/display\s*:\s*none/.test(st) || /visibility\s*:\s*hidden/.test(st)) return true;
      try {
        const cs = window.getComputedStyle(cur);
        if (cs.display === 'none' || cs.visibility === 'hidden') return true;
      } catch {
        // Ignore
      }
      if (isOverflowClipped(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  };

  const firstText = (selectors: string[]): string | null => {
    for (const sel of selectors) {
      try {
        const node = document.querySelector(sel);
        if (!node) continue;
        if (node.tagName === 'META') {
          const c = clean(node.getAttribute('content'));
          if (c) return c;
        }
        const t = clean(node.textContent);
        if (t) return t;
      } catch {
        // Ignore
      }
    }
    return null;
  };

  const findHeading = (group: Element): string => {
    const dHeading = group.querySelector('h1, h2, h3, h4, h5, caption, [role="heading"], header');
    const dText = clean(dHeading?.textContent);
    if (dText && dText.length <= 70 && !UNSAFE_RE.test(dText)) return dText;

    const prev = group.previousElementSibling;
    if (prev) {
      const pText = clean(prev.textContent);
      if (
        pText &&
        pText.length >= 2 &&
        pText.length <= 60 &&
        !prev.classList.contains('grid-formation-dynamic') &&
        !prev.querySelector('.grid-formation-dynamic') &&
        !UNSAFE_RE.test(pText)
      ) {
        return pText;
      }
    }
    for (const child of Array.from(group.children)) {
      if (child.classList.contains('grid-formation-dynamic') || child.querySelector('.grid-formation-dynamic')) {
        break;
      }
      const cText = clean(child.textContent);
      if (cText && cText.length >= 2 && cText.length <= 60 && !UNSAFE_RE.test(cText)) return cText;
    }
    return clean(group.getAttribute('aria-label')) || 'Specifications';
  };

  const extractPairFromDynamic = (node: Element): {label: string; value: string} | null => {
    const kids = Array.from(node.children).filter(
      (c) => c.tagName !== 'SCRIPT' && c.tagName !== 'STYLE' && c.tagName !== 'SVG'
    );
    if (kids.length >= 2) {
      const label = clean(kids[0].textContent)?.replace(/[:：]+$/, '');
      const value = clean(kids.slice(1).map((c) => clean(c.textContent)).filter(Boolean).join(', '));
      if (label && value && label.length <= 80 && value.length <= 360 && label.toLowerCase() !== value.toLowerCase()) {
        return {label, value};
      }
    }
    if (kids.length === 1) {
      const inner = Array.from(kids[0].children).filter(
        (c) => c.tagName !== 'SCRIPT' && c.tagName !== 'STYLE' && c.tagName !== 'SVG'
      );
      if (inner.length >= 2) {
        const label = clean(inner[0].textContent)?.replace(/[:：]+$/, '');
        const value = clean(inner.slice(1).map((c) => clean(c.textContent)).filter(Boolean).join(', '));
        if (label && value && label.length <= 80 && value.length <= 360 && label.toLowerCase() !== value.toLowerCase()) {
          return {label, value};
        }
      }
    }
    const raw = clean(node.textContent);
    if (raw) {
      const m = raw.match(/^([^:：]{2,60})[:：]\s*(.{1,300})$/);
      if (m?.[1] && m[2]) return {label: m[1].trim(), value: m[2].trim()};
    }
    return null;
  };

  // Restriction check first (never bypass CAPTCHA/login)
  const pathname = (window.location.pathname || '').toLowerCase();
  const pageTitleLower = (document.title || '').toLowerCase();
  const bodySnippetLower = (document.body?.textContent || '').slice(0, 1500).toLowerCase();
  let accessRestriction: 'captcha' | 'login' | 'blocked' | null = null;
  if (
    pageTitleLower.includes('are you a human') ||
    pageTitleLower.includes('recaptcha') ||
    bodySnippetLower.includes('please verify you are a human') ||
    document.querySelector('iframe[src*="recaptcha"], iframe[src*="captcha"]')
  ) {
    accessRestriction = 'captcha';
  } else if (pathname.startsWith('/account/login') || pathname === '/login') {
    accessRestriction = 'login';
  } else if (pageTitleLower.includes('access denied')) {
    accessRestriction = 'blocked';
  }

  const emptyDiagnostics: FlipkartExtractionDiagnostics = {
    allDetailsFound: false,
    allDetailsExpanded: false,
    specificationsTabFound: false,
    descriptionTabFound: false,
    warrantyTabFound: false,
    manufacturerInfoTabFound: false,
    showMoreFound: 0,
    showMoreProcessed: 0,
    seeMoreFound: 0,
    seeMoreProcessed: 0,
    specificationGroupsDiscovered: 0,
    keyValuePairsExtracted: 0,
    hiddenAttributesDiscovered: 0,
    duplicateAttributesRemoved: 0,
    conflictingAttributesDetected: 0,
    descriptionExtracted: false,
    warrantyExtracted: false,
    manufacturerInfoExtracted: false,
    passivePathPairs: 0,
    activePathPairs: 0,
  };

  if (accessRestriction) {
    return {
      url: window.location.href,
      pageTitle: clean(document.title),
      title: null,
      brandText: null,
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
      attributeCandidates: [],
      discoveredSections: [],
      interactionSummary: {
        maxInteractions,
        interactionsPerformed: 0,
        sectionsExpanded: 0,
        tabsActivated: 0,
        scrollSteps: 0,
        dynamicNodesObserved: 0,
        durationMs: Date.now() - startedAt,
        timedOut: false,
        cancelled: false,
        skippedUnsafeControls: 0,
      },
      stageLog,
      genericFallbackUsed: false,
      flipkartDiagnostics: emptyDiagnostics,
    };
  }

  // Stage 1: Initial metadata (JSON-LD, OG/meta, visible core info)
  const attributeCandidates: RawAttributeCandidate[] = [];
  const specifications: Record<string, string> = {};
  const seenKeyVal = new Set<string>();
  const keyValuesMap = new Map<string, Set<string>>();
  let duplicateAttributesRemoved = 0;
  let hiddenAttributesDiscovered = 0;
  let passivePathPairs = 0;
  let activePathPairs = 0;

  const pushCandidate = (c: RawAttributeCandidate, path: 'passive' | 'active' | 'initial') => {
    const label = clean(c.rawName)?.replace(/[:：]+$/, '');
    const value = clean(c.rawValue);
    if (!label || !value || label.length > 80 || value.length > 400) return;

    const nk = normKey(label);
    const nv = normKey(value);
    const sig = `${nk}::${nv}`;
    if (seenKeyVal.has(sig)) {
      // Allow active visible extraction to upgrade a previously hidden passive candidate without counting as discarded noise
      const prevIdx = attributeCandidates.findIndex(
        (existing) => normKey(existing.rawName) === nk && normKey(existing.rawValue) === nv
      );
      if (prevIdx !== -1 && attributeCandidates[prevIdx].hiddenContent && !c.hiddenContent) {
        attributeCandidates[prevIdx] = {...c, rawName: label, rawValue: value};
        if (path === 'active') activePathPairs += 1;
        return;
      }
      duplicateAttributesRemoved += 1;
      return;
    }
    seenKeyVal.add(sig);

    const valSet = keyValuesMap.get(nk) ?? new Set<string>();
    valSet.add(nv);
    keyValuesMap.set(nk, valSet);

    if (c.hiddenContent) hiddenAttributesDiscovered += 1;
    if (path === 'passive') passivePathPairs += 1;
    if (path === 'active') activePathPairs += 1;

    attributeCandidates.push({...c, rawName: label, rawValue: value});
    if (!(label in specifications)) {
      specifications[label] = value;
    }
  };

  let ldProduct: Record<string, unknown> | null = null;
  for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const parsed: unknown = JSON.parse(script.textContent || '');
      const queue: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length > 0) {
        const entry = queue.shift();
        if (!entry || typeof entry !== 'object') continue;
        const rec = entry as Record<string, unknown>;
        if (Array.isArray(rec['@graph'])) queue.push(...rec['@graph']);
        const t = rec['@type'];
        if (t === 'Product' || (Array.isArray(t) && t.includes('Product'))) {
          if (!ldProduct) ldProduct = rec;
          if (Array.isArray(rec.additionalProperty)) {
            for (const prop of rec.additionalProperty) {
              if (prop && typeof prop === 'object') {
                const p = prop as Record<string, unknown>;
                const n = typeof p.name === 'string' ? clean(p.name) : null;
                const v =
                  typeof p.value === 'string' || typeof p.value === 'number' ? clean(String(p.value)) : null;
                if (n && v) {
                  pushCandidate(
                    {
                      rawName: n,
                      rawValue: v,
                      sourceSection: 'JSON-LD Structured Data',
                      method: 'json_ld',
                      afterExpansion: false,
                      hiddenContent: false,
                      visibilityState: 'visible',
                    },
                    'initial'
                  );
                }
              }
            }
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD
    }
  }

  const ldOffers =
    ldProduct?.offers && typeof ldProduct.offers === 'object'
      ? ((Array.isArray(ldProduct.offers) ? ldProduct.offers[0] : ldProduct.offers) as Record<string, unknown>)
      : null;
  const ldAgg =
    ldProduct?.aggregateRating && typeof ldProduct.aggregateRating === 'object'
      ? (ldProduct.aggregateRating as Record<string, unknown>)
      : null;

  const title =
    firstText(['h1 span.VU-ZEz', 'h1 span.B_NuCI', 'h1[itemprop="name"]', 'h1']) ??
    (typeof ldProduct?.name === 'string' ? clean(ldProduct.name) : null) ??
    firstText(['meta[property="og:title"]']);

  let brandText = firstText(['span.G6XhRU', 'span.mEh187', 'div._2WkVRV', '[itemprop="brand"]']);
  if (!brandText && ldProduct?.brand) {
    if (typeof ldProduct.brand === 'string') brandText = clean(ldProduct.brand);
    else if (typeof ldProduct.brand === 'object') {
      brandText = clean((ldProduct.brand as Record<string, unknown>).name as string | undefined);
    }
  }

  let priceText = firstText([
    'div.Nx9bqj.CxhGGd',
    'div._30jeq3._16Jk6d',
    'div.Nx9bqj',
    'div._30jeq3',
    '[itemprop="price"]',
  ]);
  if (!priceText && ldOffers?.price !== undefined) priceText = `₹${String(ldOffers.price)}`;
  if (!priceText) {
    const mp = firstText(['meta[property="product:price:amount"]']);
    if (mp) priceText = `₹${mp}`;
  }

  let mrpText = firstText([
    'div.yRaY8j.A6\\+E6v',
    'div._3I9_wc._2p6lqe',
    'div.yRaY8j',
    'div._3I9_wc',
  ]);
  if (!mrpText) {
    const struck = Array.from(document.querySelectorAll('div, span, del, s')).find((el) => {
      const t = clean(el.textContent);
      if (!t || !/^₹\s*[\d,]+$/.test(t)) return false;
      if (el.tagName === 'DEL' || el.tagName === 'S') return true;
      try {
        return window.getComputedStyle(el).textDecorationLine.includes('line-through');
      } catch {
        return false;
      }
    });
    mrpText = clean(struck?.textContent);
  }

  let deliveryText = firstText(['div._3XINqE', 'span._1TPvTK', 'div.Y8v7Fl']);
  if (!deliveryText) {
    const delEl = Array.from(document.querySelectorAll('div, span')).find((el) => {
      if (el.children.length > 2) return false;
      const t = clean(el.textContent);
      return Boolean(t && t.length <= 90 && /\b(?:free\s+delivery|delivery\s+in|delivery\s+charge|₹\s*\d+\s*delivery)\b/i.test(t));
    });
    deliveryText = clean(delEl?.textContent);
  }

  let ratingText = firstText(['div.XQDdHH', 'div._3LWZlK', 'span[id^="productRating"] div']);
  if (!ratingText && ldAgg?.ratingValue !== undefined) ratingText = String(ldAgg.ratingValue);

  let reviewCountText = firstText(['span.Wphh3N', 'span._2_R_DZ', 'span._13vcmD']);
  if (!reviewCountText && ldAgg) {
    if (ldAgg.reviewCount !== undefined) reviewCountText = `${String(ldAgg.reviewCount)} Reviews`;
    else if (ldAgg.ratingCount !== undefined) reviewCountText = `${String(ldAgg.ratingCount)} Ratings`;
  }

  let availabilityText = firstText(['div.Z8JjpR', 'div._16FRp0', 'div._1dVbu9']);
  if (!availabilityText && typeof ldOffers?.availability === 'string') {
    if (/instock/i.test(ldOffers.availability)) availabilityText = 'In stock';
    else if (/outofstock/i.test(ldOffers.availability)) availabilityText = 'Out of stock';
  }
  if (!availabilityText) {
    const btnTexts = Array.from(document.querySelectorAll('button, [role="button"]')).map((b) =>
      (b.textContent || '').trim().toLowerCase()
    );
    if (btnTexts.some((t) => t.includes('buy now') || t.includes('add to cart'))) availabilityText = 'In stock';
    else if (btnTexts.some((t) => t.includes('notify me'))) availabilityText = 'Currently unavailable';
  }

  const sellerText = firstText(['#sellerName span span', '#sellerName span', '#sellerName']);
  const returnCandidate = Array.from(document.querySelectorAll('div, li, span')).find((el) => {
    if (el.children.length > 2) return false;
    const t = clean(el.textContent);
    return Boolean(
      t && t.length <= 120 && /\b(?:\d+\s*day[s]?\s*(?:return|replacement)|no\s+return|return\s+policy)\b/i.test(t)
    );
  });
  const returnPolicyText = clean(returnCandidate?.textContent);
  const breadcrumbsText = clean(
    Array.from(document.querySelectorAll('div._7dPnhA a, div._1MR4o5 a, nav a'))
      .map((a) => clean(a.textContent))
      .filter(Boolean)
      .join(' > ')
  );

  let imageUrl: string | null = null;
  const heroImg = document.querySelector(
    'img.DByuf4.IZexXJ.jLEJ7H, img._396cs4._2amPTt._3qGmMb, img.DByuf4, img._2r_T1I, main img'
  ) as HTMLImageElement | null;
  if (heroImg) imageUrl = clean(heroImg.currentSrc) ?? clean(heroImg.getAttribute('src'));
  if (!imageUrl) {
    if (typeof ldProduct?.image === 'string') imageUrl = clean(ldProduct.image);
    else if (Array.isArray(ldProduct?.image) && typeof ldProduct.image[0] === 'string') {
      imageUrl = clean(ldProduct.image[0]);
    }
  }
  if (!imageUrl) imageUrl = firstText(['meta[property="og:image"]']);

  let warrantyText = firstText(['div._352bdz', 'div.im32c-']);
  const selectedSize = firstText([
    'a.CDDksN.zmLe5G.dpZEpc',
    'li[id^="swatch-"] a[class*="selected"]',
    'div._2C41yO + span',
  ]);
  const selectedColor =
    firstText(['span.VU-ZEz', 'div._3V2wfe.selected']) && /\(([^)]+)\)/.test(title ?? '')
      ? (title ?? '').match(/\(([^)]+)\)/)?.[1]?.split(',')[0]?.trim() ?? null
      : null;

  pushStage(
    'initial_extraction',
    'Initial extraction',
    'completed',
    title ? `Flipkart metadata extracted for "${title.slice(0, 48)}".` : 'Flipkart initial metadata read.'
  );

  // Helper to scan grid-formation / tables / dl / section prose
  let specGroupsCount = 0;
  let descriptionExtracted = false;
  let warrantyExtracted = Boolean(warrantyText);
  let manufacturerInfoExtracted = false;

  const extractDomPairsPass = (path: 'passive' | 'active', afterExpansion: boolean) => {
    const rawGroups = Array.from(document.querySelectorAll('.grid-formation, [class*="grid-formation"]')).filter(
      (el) => !el.classList.contains('grid-formation-dynamic') && el.querySelector('.grid-formation-dynamic')
    );
    const groups = rawGroups.filter((el) => !rawGroups.some((other) => other !== el && other.contains(el)));
    if (groups.length === 0) {
      const parents = new Set<Element>();
      document.querySelectorAll('.grid-formation-dynamic').forEach((p) => {
        if (p.parentElement) parents.add(p.parentElement);
      });
      groups.push(...Array.from(parents));
    }

    let extraGroups = 0;
    for (const group of groups) {
      const heading = findHeading(group);
      group.querySelectorAll('.grid-formation-dynamic').forEach((pairNode) => {
        const pair = extractPairFromDynamic(pairNode);
        if (!pair) return;
        const hidden = isHiddenOrClipped(pairNode);
        pushCandidate(
          {
            rawName: pair.label,
            rawValue: pair.value,
            sourceSection: hidden ? `${heading} (hidden/clipped DOM)` : heading,
            method: afterExpansion && !hidden ? 'expanded_section' : 'dom_key_value',
            afterExpansion: afterExpansion && !hidden,
            hiddenContent: hidden,
            visibilityState: hidden
              ? 'hidden_or_clipped'
              : afterExpansion
                ? 'expanded_active'
                : 'visible',
          },
          path
        );
        if (/warranty/i.test(pair.label)) {
          warrantyExtracted = true;
          if (!warrantyText) warrantyText = pair.value;
        }
        if (/\b(?:manufacturer|importer|packer|country\s+of\s+origin)\b/i.test(pair.label)) {
          manufacturerInfoExtracted = true;
        }
      });
    }

    document.querySelectorAll('table').forEach((table) => {
      const heading = findHeading(table);
      let hits = 0;
      table.querySelectorAll('tr').forEach((row) => {
        const cells = row.querySelectorAll('td, th');
        if (cells.length === 2) {
          const hidden = isHiddenOrClipped(row);
          pushCandidate(
            {
              rawName: cells[0].textContent ?? '',
              rawValue: cells[1].textContent ?? '',
              sourceSection: hidden ? `${heading} (hidden/clipped DOM)` : heading,
              method: afterExpansion && !hidden ? 'expanded_section' : 'dom_table',
              afterExpansion: afterExpansion && !hidden,
              hiddenContent: hidden,
              visibilityState: hidden
                ? 'hidden_or_clipped'
                : afterExpansion
                  ? 'expanded_active'
                  : 'visible',
            },
            path
          );
          hits += 1;
        }
      });
      if (hits > 0) extraGroups += 1;
    });

    document.querySelectorAll('dl').forEach((dl) => {
      const heading = findHeading(dl);
      let hits = 0;
      dl.querySelectorAll('dt').forEach((dt) => {
        const dd = dt.nextElementSibling;
        if (dd && dd.tagName === 'DD') {
          const hidden = isHiddenOrClipped(dt);
          pushCandidate(
            {
              rawName: dt.textContent ?? '',
              rawValue: dd.textContent ?? '',
              sourceSection: hidden ? `${heading} (hidden/clipped DOM)` : heading,
              method: afterExpansion && !hidden ? 'expanded_section' : 'dom_definition_list',
              afterExpansion: afterExpansion && !hidden,
              hiddenContent: hidden,
              visibilityState: hidden
                ? 'hidden_or_clipped'
                : afterExpansion
                  ? 'expanded_active'
                  : 'visible',
            },
            path
          );
          hits += 1;
        }
      });
      if (hits > 0) extraGroups += 1;
    });

    // Dedicated prose panels for Description / Warranty / Manufacturer info
    const checkPanel = (
      kind: 'description' | 'warranty' | 'manufacturer_info',
      labelRe: RegExp,
      rawName: string,
      sectionTitle: string
    ) => {
      const candidates = Array.from(
        document.querySelectorAll('[role="tabpanel"], [data-tab-panel], [data-section], section, div')
      );
      for (const el of candidates) {
        const hint = [
          el.getAttribute('id'),
          el.getAttribute('data-tab-panel'),
          el.getAttribute('data-section'),
          el.getAttribute('aria-label'),
        ]
          .filter(Boolean)
          .join(' ');
        const isMatchedPanel = Boolean(hint && labelRe.test(hint));
        if (!isMatchedPanel) continue;
        if (el.querySelector('.grid-formation-dynamic')) continue; // Already extracted as structured pairs
        const txt = clean(el.textContent)?.replace(new RegExp(`^${sectionTitle}\\s*`, 'i'), '').trim();
        if (!txt || txt.length < 8 || txt.length > 500) continue;
        const hidden = isHiddenOrClipped(el);
        pushCandidate(
          {
            rawName,
            rawValue: txt.slice(0, 380),
            sourceSection: hidden ? `${sectionTitle} (hidden/clipped DOM)` : sectionTitle,
            method: afterExpansion && !hidden ? 'expanded_section' : 'dom_text',
            afterExpansion: afterExpansion && !hidden,
            hiddenContent: hidden,
            visibilityState: hidden
              ? 'hidden_or_clipped'
              : afterExpansion
                ? 'expanded_active'
                : 'visible',
          },
          path
        );
        if (kind === 'description') descriptionExtracted = true;
        if (kind === 'warranty') {
          warrantyExtracted = true;
          if (!warrantyText) warrantyText = txt.slice(0, 260);
        }
        if (kind === 'manufacturer_info') manufacturerInfoExtracted = true;
      }
    };

    checkPanel('description', /\bdescription\b/i, 'Description', 'Description');
    checkPanel('warranty', /\bwarranty\b/i, 'Warranty Summary', 'Warranty');
    checkPanel('manufacturer_info', /\b(?:manufacturer|importer|packer)\b/i, 'Manufacturer Information', 'Manufacturer info');

    specGroupsCount = Math.max(specGroupsCount, groups.length + extraGroups);
  };

  // PASS 1: Passive DOM extraction (reads hidden/clipped content honestly without faking visible state)
  extractDomPairsPass('passive', false);

  // Stage 2: Discover non-standard Flipkart interactive controls
  const discoveredSections: DiscoveredSection[] = [];
  let sectionId = 0;
  let allDetailsEl: Element | null = null;
  let allDetailsScore = -1;
  const showMoreEls: Element[] = [];
  const seeMoreEls: Element[] = [];
  const seenCtrl = new WeakSet<Element>();
  let skippedUnsafeControls = 0;

  const TAB_PATTERNS: Array<{kind: 'specifications' | 'description' | 'warranty' | 'manufacturer_info'; re: RegExp}> = [
    {kind: 'specifications', re: /^(?:specifications?|product\s+specifications?|technical\s+specifications?|specs?)$/i},
    {kind: 'description', re: /^(?:description|product\s+description|overview)$/i},
    {kind: 'warranty', re: /^(?:warranty|warranty\s+details?|warranty\s+info(?:rmation)?)$/i},
    {kind: 'manufacturer_info', re: /^(?:manufacturer\s+info(?:rmation)?|manufacturer\s+details?|importer\s+info|manufacturer,\s*packer)/i},
  ];
  const discoveredTabs = new Map<
    'specifications' | 'description' | 'warranty' | 'manufacturer_info',
    {el: Element; label: string; score: number}
  >();

  document.querySelectorAll('[tabindex="0"], [role="tab"], button, [role="button"], div, span, a').forEach((el) => {
    const label = clean(el.textContent) ?? clean(el.getAttribute('aria-label')) ?? '';
    if (!label || label.length > 60) return;
    if (el.closest('.grid-formation-dynamic')) return;

    const unsafeReason = isUnsafe(el);
    if (unsafeReason) {
      if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' || el.getAttribute('tabindex') === '0') {
        skippedUnsafeControls += 1;
      }
      return;
    }

    if (/^all\s+details$/i.test(label)) {
      let score = 1;
      if (el.getAttribute('tabindex') === '0') score += 5;
      if (el.querySelector('svg')) score += 3;
      if (el.getAttribute('role') === 'button' || el.tagName === 'BUTTON') score += 4;
      if (el.hasAttribute('aria-expanded')) score += 4;
      if (el.children.length <= 4) score += 2;
      if (score > allDetailsScore) {
        allDetailsScore = score;
        allDetailsEl = el;
      }
      return;
    }

    const tabMatch = TAB_PATTERNS.find((p) => p.re.test(label));
    if (tabMatch && el.children.length <= 3) {
      const parent = el.parentElement;
      if (
        parent &&
        clean(parent.textContent) === label &&
        (parent.getAttribute('tabindex') === '0' || parent.getAttribute('role') === 'tab')
      ) {
        return;
      }
      let score = 1;
      if (el.getAttribute('role') === 'tab') score += 10;
      if (el.getAttribute('tabindex') === '0') score += 6;
      if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') score += 5;
      if (el.hasAttribute('aria-selected')) score += 5;
      if (el.hasAttribute('aria-controls')) score += 4;
      if (el.children.length === 0) score += 2;
      const existing = discoveredTabs.get(tabMatch.kind);
      if (!existing || score > existing.score) {
        discoveredTabs.set(tabMatch.kind, {el, label, score});
      }
      return;
    }

    if (/^(?:show\s+more|see\s+more|read\s+more|view\s+more)$/i.test(label) && !seenCtrl.has(el)) {
      const hasBetterChild = Array.from(el.querySelectorAll('*')).some((c) => {
        const cl = clean(c.textContent) ?? '';
        return /^(?:show\s+more|see\s+more|read\s+more|view\s+more)$/i.test(cl) &&
          (c.getAttribute('tabindex') === '0' || c.tagName === 'BUTTON');
      });
      if (hasBetterChild || el.children.length > 3) return;
      seenCtrl.add(el);
      if (/^show\s+more$/i.test(label)) showMoreEls.push(el);
      else seeMoreEls.push(el);
    }
  });

  if (allDetailsEl) {
    sectionId += 1;
    discoveredSections.push({
      id: `fk-sec-${sectionId}`,
      label: 'All details',
      kind: 'accordion',
      selectorHint: 'tabindex=0 / SVG chevron',
      expanded: false,
    });
  }
  for (const [, t] of discoveredTabs) {
    sectionId += 1;
    discoveredSections.push({
      id: `fk-sec-${sectionId}`,
      label: t.label,
      kind: 'tab',
      selectorHint: t.el.getAttribute('role') === 'tab' ? '[role="tab"]' : 'nested div tab',
      expanded: false,
    });
  }
  for (const el of [...showMoreEls, ...seeMoreEls]) {
    sectionId += 1;
    discoveredSections.push({
      id: `fk-sec-${sectionId}`,
      label: clean(el.textContent) || 'Show More',
      kind: 'button',
      selectorHint: el.tagName.toLowerCase(),
      expanded: false,
    });
  }

  pushStage(
    'section_discovery',
    'Discovering expandable sections',
    'completed',
    `All details: ${allDetailsEl ? 'yes' : 'no'}; tabs: ${discoveredTabs.size}; Show More: ${showMoreEls.length}; See more: ${seeMoreEls.length}.`
  );

  // Stage 3: Active safe extraction (real UI clicks + MutationObserver, NEVER stripping hidden/CSS)
  let interactionsPerformed = 0;
  let sectionsExpanded = 0;
  let tabsActivated = 0;
  let scrollSteps = 0;
  let dynamicNodesObserved = 0;
  let timedOut = false;
  let allDetailsExpanded = false;
  let showMoreProcessed = 0;
  let seeMoreProcessed = 0;

  const waitForDom = async (target: Element | null, waitMs: number, maxWaitMs: number): Promise<void> => {
    if (typeof MutationObserver !== 'function' || !target) {
      await new Promise<void>((r) => setTimeout(r, waitMs));
      return;
    }
    let obs: MutationObserver | null = null;
    try {
      await new Promise<void>((resolve) => {
        let done = false;
        let idle: ReturnType<typeof setTimeout> | null = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (idle) clearTimeout(idle);
          clearTimeout(cap);
          resolve();
        };
        const cap = setTimeout(finish, maxWaitMs);
        idle = setTimeout(finish, waitMs);
        obs = new MutationObserver((mutations) => {
          for (const m of mutations) {
            if (m.type === 'childList') dynamicNodesObserved += m.addedNodes.length;
            else if (m.type === 'attributes') dynamicNodesObserved += 1;
          }
          if (idle) clearTimeout(idle);
          idle = setTimeout(finish, Math.min(120, waitMs));
        });
        obs.observe(target, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['hidden', 'aria-hidden', 'aria-expanded', 'aria-selected', 'style', 'class'],
        });
      });
    } finally {
      if (obs) (obs as MutationObserver).disconnect();
    }
  };

  if (skipInteraction) {
    pushStage('section_expansion', 'Expanding product details', 'skipped', 'Interaction skipped by caller.');
    pushStage('loading_dynamic', 'Loading additional information', 'skipped', 'Skipped by caller.');
  } else {
    // 3a. Expand "All details" first
    if (allDetailsEl && interactionsPerformed < maxInteractions && !timedOutNow()) {
      const targetEl = allDetailsEl as HTMLElement;
      const unsafe = isUnsafe(targetEl);
      if (!unsafe) {
        try {
          targetEl.click?.();
          interactionsPerformed += 1;
          sectionsExpanded += 1;
          allDetailsExpanded = true;
          const entry = discoveredSections.find((s) => s.label === 'All details');
          if (entry) entry.expanded = true;
        } catch {
          // Ignore click failure safely
        }
        await waitForDom(document.body, settleWaitMs, Math.min(700, maxDurationMs));
        extractDomPairsPass('active', true);
      }
    }

    // 3b. Activate each discovered Flipkart tab and re-extract updated DOM after MutationObserver settles
    for (const [, tabInfo] of discoveredTabs) {
      if (interactionsPerformed >= maxInteractions || timedOutNow()) {
        if (timedOutNow()) timedOut = true;
        break;
      }
      if (isUnsafe(tabInfo.el)) continue;
      try {
        (tabInfo.el as HTMLElement).click?.();
        interactionsPerformed += 1;
        tabsActivated += 1;
        const entry = discoveredSections.find((s) => s.label === tabInfo.label && s.kind === 'tab');
        if (entry) entry.expanded = true;
      } catch {
        continue;
      }
      const ctrlId = tabInfo.el.getAttribute('aria-controls');
      const obsRoot = (ctrlId ? document.getElementById(ctrlId) : null) ?? document.body;
      await waitForDom(obsRoot, settleWaitMs, Math.min(700, maxDurationMs));
      extractDomPairsPass('active', true);
    }

    // 3c. Click Show More / See more controls
    for (const el of showMoreEls) {
      if (interactionsPerformed >= maxInteractions || timedOutNow()) break;
      if (isUnsafe(el)) continue;
      try {
        (el as HTMLElement).click?.();
        interactionsPerformed += 1;
        showMoreProcessed += 1;
        sectionsExpanded += 1;
      } catch {
        // Ignore
      }
      await waitForDom(el.parentElement?.parentElement ?? document.body, settleWaitMs, 450);
    }
    for (const el of seeMoreEls) {
      if (interactionsPerformed >= maxInteractions || timedOutNow()) break;
      if (isUnsafe(el)) continue;
      try {
        (el as HTMLElement).click?.();
        interactionsPerformed += 1;
        seeMoreProcessed += 1;
        sectionsExpanded += 1;
      } catch {
        // Ignore
      }
      await waitForDom(el.parentElement?.parentElement ?? document.body, settleWaitMs, 450);
    }

    pushStage(
      'section_expansion',
      'Expanding product details',
      interactionsPerformed > 0 ? 'completed' : 'skipped',
      `Expanded ${sectionsExpanded} section(s), activated ${tabsActivated} tab(s), Show More ${showMoreProcessed}/${showMoreEls.length}, See more ${seeMoreProcessed}/${seeMoreEls.length}.`
    );

    // 3d. Gentle incremental scroll for lazy-loaded Flipkart sections
    const docHeight = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
    if (maxScrollSteps > 0 && docHeight > 0 && !timedOutNow()) {
      for (let i = 1; i <= maxScrollSteps; i++) {
        if (timedOutNow()) {
          timedOut = true;
          break;
        }
        try {
          const y = Math.round((docHeight * i) / (maxScrollSteps + 1));
          if (typeof window.scrollTo === 'function') window.scrollTo(0, y);
          window.dispatchEvent(new Event('scroll'));
          scrollSteps += 1;
        } catch {
          break;
        }
        await waitForDom(document.body, Math.min(140, settleWaitMs), 400);
      }
      try {
        if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
      } catch {
        // Ignore
      }
    }

    pushStage(
      'loading_dynamic',
      'Loading additional information',
      scrollSteps > 0 || dynamicNodesObserved > 0 ? 'completed' : 'skipped',
      `${scrollSteps} scroll step(s); ${dynamicNodesObserved} dynamic DOM update(s) observed.`
    );

    // PASS 2: Final active extraction after all tabs, accordions, Show More, See more, and scrolling
    extractDomPairsPass('active', true);
  }

  let conflictsDetected = 0;
  for (const vals of keyValuesMap.values()) {
    if (vals.size > 1) conflictsDetected += 1;
  }

  const modelKey = Object.keys(specifications).find((key) =>
    /^(?:model\s*(?:number|name|id)|part\s*number)$/i.test(key.trim())
  );
  const modelNumber =
    (modelKey ? specifications[modelKey] ?? null : null) ??
    (typeof ldProduct?.mpn === 'string' ? clean(ldProduct.mpn) : null) ??
    (typeof ldProduct?.sku === 'string' ? clean(ldProduct.sku) : null) ??
    null;

  const flipkartDiagnostics: FlipkartExtractionDiagnostics = {
    allDetailsFound: Boolean(allDetailsEl),
    allDetailsExpanded,
    specificationsTabFound: discoveredTabs.has('specifications'),
    descriptionTabFound: discoveredTabs.has('description'),
    warrantyTabFound: discoveredTabs.has('warranty'),
    manufacturerInfoTabFound: discoveredTabs.has('manufacturer_info'),
    showMoreFound: showMoreEls.length,
    showMoreProcessed,
    seeMoreFound: seeMoreEls.length,
    seeMoreProcessed,
    specificationGroupsDiscovered: specGroupsCount,
    keyValuePairsExtracted: attributeCandidates.length,
    hiddenAttributesDiscovered,
    duplicateAttributesRemoved,
    conflictingAttributesDetected: conflictsDetected,
    descriptionExtracted,
    warrantyExtracted,
    manufacturerInfoExtracted,
    passivePathPairs,
    activePathPairs,
  };

  pushStage(
    'spec_extraction',
    'Extracting specifications',
    attributeCandidates.length > 0 ? 'completed' : 'skipped',
    `Discovered ${specGroupsCount} group(s), extracted ${attributeCandidates.length} attribute(s) (${hiddenAttributesDiscovered} hidden, ${duplicateAttributesRemoved} duplicates removed, ${conflictsDetected} conflicts).`
  );

  const selectedVariant =
    selectedSize || selectedColor
      ? {size: selectedSize, color: selectedColor, style: null, availability: availabilityText}
      : null;

  return {
    url: window.location.href,
    pageTitle: clean(document.title),
    title,
    brandText,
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
    attributeCandidates,
    discoveredSections,
    interactionSummary: {
      maxInteractions,
      interactionsPerformed,
      sectionsExpanded,
      tabsActivated,
      scrollSteps,
      dynamicNodesObserved,
      durationMs: Date.now() - startedAt,
      timedOut,
      cancelled: false,
      skippedUnsafeControls,
    },
    stageLog,
    genericFallbackUsed: false,
    flipkartDiagnostics,
  };
}

// ---------------------------------------------------------------------------
// 3. Existing legacy snapshot extractor & normalizer (preserved verbatim)
// ---------------------------------------------------------------------------

/**
 * Self-contained non-interactive legacy DOM extractor kept as fallback for
 * Flipkart product tabs via chrome.scripting.executeScript({ func }).
 */
export function extractRawFlipkartSnapshot(): RawProductSnapshot {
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

  const initial = (() => {
    const pathname = window.location.pathname.toLowerCase();
    const pageTitle = (document.title || '').toLowerCase();
    const bodyText = (document.body?.innerText || '').slice(0, 1500).toLowerCase();
    if (
      pageTitle.includes('are you a human') ||
      pageTitle.includes('recaptcha') ||
      bodyText.includes('please verify you are a human') ||
      document.querySelector('iframe[src*="recaptcha"], iframe[src*="captcha"]')
    ) {
      return 'captcha' as const;
    }
    if (pathname.startsWith('/account/login') || pathname === '/login') {
      return 'login' as const;
    }
    if (pageTitle.includes('access denied') || bodyText.includes('something went wrong')) {
      return 'blocked' as const;
    }
    return null;
  })();

  if (initial) {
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
      accessRestriction: initial,
    };
  }

  const title =
    firstText(['h1 span.VU-ZEz', 'h1 span.B_NuCI', 'h1']) ??
    clean(document.querySelector('meta[property="og:title"]')?.getAttribute('content'));
  const priceText = firstText(['div.Nx9bqj.CxhGGd', 'div._30jeq3._16Jk6d', 'div.Nx9bqj', 'div._30jeq3']);
  const mrpText = firstText(['div.yRaY8j.A6\\+E6v', 'div._3I9_wc._2p6lqe', 'div.yRaY8j', 'div._3I9_wc']);
  const deliveryText = firstText(['div._3XINqE', 'span._1TPvTK', 'div.Y8v7Fl']);
  const ratingText = firstText(['div.XQDdHH', 'div._3LWZlK', 'span[id^="productRating"] div']);
  const reviewCountText = firstText(['span.Wphh3N', 'span._2_R_DZ', 'span._13vcmD']);
  const availabilityText = firstText(['div.Z8JjpR', 'div._16FRp0', 'div._1dVbu9']);
  const specifications: Record<string, string> = {};

  const addSpec = (key: string | null, value: string | null) => {
    const k = clean(key)?.replace(/[:：]+$/, '');
    const v = clean(value);
    if (k && v && k.length <= 70 && v.length <= 260 && !(k in specifications)) {
      specifications[k] = v;
    }
  };

  document.querySelectorAll('.grid-formation-dynamic').forEach((pair) => {
    const children = Array.from(pair.children);
    if (children.length >= 2) {
      addSpec(children[0].textContent ?? null, children[1].textContent ?? null);
    }
  });
  document.querySelectorAll('table tr').forEach((row) => {
    const cells = row.querySelectorAll('td, th');
    if (cells.length === 2) {
      addSpec(cells[0]?.textContent ?? null, cells[1]?.textContent ?? null);
    }
  });

  const warrantyText = firstText(['div._352bdz', 'div.im32c-']);
  const heroImg = document.querySelector(
    'img.DByuf4.IZexXJ.jLEJ7H, img._396cs4._2amPTt._3qGmMb, img.DByuf4, img._2r_T1I'
  ) as HTMLImageElement | null;
  const imageUrl =
    clean(heroImg?.currentSrc) ??
    clean(heroImg?.getAttribute('src')) ??
    clean(document.querySelector('meta[property="og:image"]')?.getAttribute('content'));
  const sellerText = firstText(['#sellerName span span', '#sellerName span', '#sellerName']);
  const breadcrumbsText = clean(
    Array.from(document.querySelectorAll('div._7dPnhA a, div._1MR4o5 a, nav a'))
      .map((a) => clean(a.textContent))
      .filter(Boolean)
      .join(' > ')
  );

  return {
    url: window.location.href,
    pageTitle: clean(document.title),
    title,
    modelNumber: null,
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
    breadcrumbsText,
  };
}

export function normalizeFlipkartSnapshot(
  tabId: number,
  snapshot: RawProductSnapshot,
  fallbackIdentifier?: string | null,
  now?: Date
): Product {
  return buildNormalizedProduct({
    tabId,
    site: 'flipkart',
    siteName: 'Flipkart',
    snapshot,
    fallbackIdentifier,
    now,
  });
}
