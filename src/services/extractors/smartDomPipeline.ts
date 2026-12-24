import type {
  DiscoveredSection,
  ExtractionMethod,
  ExtractionStageId,
  ExtractionStageProgress,
  InteractionSummary,
  RawAttributeCandidate,
  SmartExtractionOptions,
} from '@/src/types/extraction';
import type {DeepRawProductSnapshot} from './types';
import type {SiteSelectorConfig} from './siteSelectors';

/**
 * Self-contained async multi-stage DOM extraction runner suitable for direct
 * injection via chrome.scripting.executeScript({ func, args: [config, options] }).
 *
 * CRITICAL MV3 RULE: This function MUST NOT reference any outer imports,
 * constants, or closures. Every helper lives inside this function body so
 * Chrome can serialize and execute it cleanly in the target tab.
 */
export async function runSmartDomExtractionInPage(
  config: SiteSelectorConfig,
  options: SmartExtractionOptions = {}
): Promise<DeepRawProductSnapshot> {
  const startedAt = Date.now();
  const maxInteractions = Math.max(0, Math.min(20, options.maxInteractions ?? 8));
  const maxScrollSteps = Math.max(0, Math.min(8, options.maxScrollSteps ?? 4));
  const maxDurationMs = Math.max(500, Math.min(15000, options.maxDurationMs ?? 5500));
  const settleWaitMs = Math.max(10, Math.min(1000, options.settleWaitMs ?? 180));
  const skipInteraction = Boolean(options.skipInteraction);

  const stageLog: ExtractionStageProgress[] = [];
  const pushStage = (
    stage: ExtractionStageId,
    label: string,
    status: ExtractionStageProgress['status'],
    detail?: string
  ) => {
    stageLog.push({
      stage,
      label,
      status,
      detail,
      timestamp: new Date().toISOString(),
    });
  };

  const clean = (value: string | null | undefined): string | null => {
    if (!value) return null;
    const text = value.replace(/\u200e|\u200f|\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    return text.length > 0 ? text : null;
  };

  const firstText = (selectors: string[]): string | null => {
    for (const selector of selectors) {
      try {
        const node = document.querySelector(selector);
        if (!node) continue;
        if (node.tagName === 'META') {
          const content = clean(node.getAttribute('content'));
          if (content) return content;
        }
        const text = clean(node.textContent);
        if (text) return text;
        const attrVal = clean(node.getAttribute('content') ?? node.getAttribute('data-price'));
        if (attrVal) return attrVal;
      } catch {
        // Ignore invalid selector in older DOM engines
      }
    }
    return null;
  };

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });

  const timedOutNow = () => Date.now() - startedAt >= maxDurationMs;

  const detectRestriction = (): 'captcha' | 'login' | 'blocked' | null => {
    const pathname = (window.location?.pathname || '').toLowerCase();
    const pageTitle = (document.title || '').toLowerCase();
    const bodyText = (document.body?.innerText || document.body?.textContent || '').slice(0, 1800).toLowerCase();

    if (
      config.captchaSelectors.some((sel) => {
        try {
          return Boolean(document.querySelector(sel));
        } catch {
          return false;
        }
      }) ||
      config.captchaTitleTerms.some((t) => pageTitle.includes(t)) ||
      config.captchaBodyTerms.some((t) => bodyText.includes(t))
    ) {
      return 'captcha';
    }
    if (
      config.loginPaths.some((p) => pathname.startsWith(p)) ||
      config.loginSelectors.some((sel) => {
        try {
          return Boolean(document.querySelector(sel));
        } catch {
          return false;
        }
      })
    ) {
      return 'login';
    }
    if (
      config.blockedTitleTerms.some((t) => pageTitle.includes(t)) ||
      config.blockedBodyTerms.some((t) => bodyText.includes(t))
    ) {
      return 'blocked';
    }
    return null;
  };

  const emptySummary: InteractionSummary = {
    maxInteractions,
    interactionsPerformed: 0,
    sectionsExpanded: 0,
    tabsActivated: 0,
    scrollSteps: 0,
    dynamicNodesObserved: 0,
    durationMs: 0,
    timedOut: false,
    cancelled: false,
    skippedUnsafeControls: 0,
  };

  const accessRestriction = detectRestriction();
  if (accessRestriction) {
    pushStage('initial_extraction', 'Initial extraction', 'failed', `Page restricted: ${accessRestriction}`);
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
        ...emptySummary,
        durationMs: Date.now() - startedAt,
      },
      stageLog,
      genericFallbackUsed: false,
    };
  }

  // Attribute candidate collector (deduplicated loosely in-page; full conflict detection runs in normalizer)
  const attributeCandidates: RawAttributeCandidate[] = [];
  const seenCandidateKey = new Set<string>();
  const specifications: Record<string, string> = {};

  const addCandidate = (
    rawName: string | null | undefined,
    rawValue: string | null | undefined,
    sourceSection: string,
    method: ExtractionMethod,
    afterExpansion: boolean
  ) => {
    const name = clean(rawName)?.replace(/[:：]+$/, '');
    const value = clean(rawValue);
    if (!name || !value || name.length < 2 || name.length > 80 || value.length > 400) return;
    if (/^(?:see more|read more|show more|show less|learn more|click here)$/i.test(name)) return;
    const dedupeKey = `${name.toLowerCase()}|${value.toLowerCase()}|${sourceSection.toLowerCase()}|${afterExpansion ? '1' : '0'}`;
    if (seenCandidateKey.has(dedupeKey)) return;
    seenCandidateKey.add(dedupeKey);
    attributeCandidates.push({rawName: name, rawValue: value, sourceSection, method, afterExpansion});
    if (!(name in specifications)) {
      specifications[name] = value;
    }
  };

  const findSectionLabel = (el: Element | null, fallback: string): string => {
    if (!el) return fallback;
    const explicitLabel = clean(el.getAttribute('data-buywise-section'));
    if (explicitLabel) return explicitLabel;
    const ariaLabel = clean(el.getAttribute('aria-label'));
    if (ariaLabel && ariaLabel.length <= 60) return ariaLabel;
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const ref = document.getElementById(labelledBy.split(/\s+/)[0]);
      const refText = clean(ref?.textContent);
      if (refText && refText.length <= 60) return refText;
    }
    // Check nearest preceding heading or summary inside parent containers
    let cur: Element | null = el;
    for (let depth = 0; depth < 4 && cur; depth++) {
      if (cur.tagName === 'DETAILS') {
        const sum = clean(cur.querySelector('summary')?.textContent);
        if (sum && sum.length <= 60) return sum;
      }
      const heading = cur.querySelector(':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > .a-expander-header');
      if (heading) {
        const ht = clean(heading.textContent);
        if (ht && ht.length <= 60) return ht;
      }
      let prev = cur.previousElementSibling;
      for (let hops = 0; hops < 2 && prev; hops++) {
        if (/^H[1-6]$/.test(prev.tagName)) {
          const ht = clean(prev.textContent);
          if (ht && ht.length <= 60) return ht;
        }
        prev = prev.previousElementSibling;
      }
      cur = cur.parentElement;
    }
    return fallback;
  };

  // =========================================================================
  // STAGE 1: INITIAL EXTRACTION (JSON-LD, Open Graph, Meta, Site Adapters)
  // =========================================================================
  type JsonLdRecord = Record<string, unknown>;
  let ldProduct: JsonLdRecord | null = null;

  const findProductInLd = (node: unknown): JsonLdRecord | null => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = findProductInLd(item);
        if (hit) return hit;
      }
      return null;
    }
    const rec = node as JsonLdRecord;
    const typeField = rec['@type'];
    if (typeField === 'Product' || (Array.isArray(typeField) && typeField.includes('Product'))) {
      return rec;
    }
    if (Array.isArray(rec['@graph'])) {
      return findProductInLd(rec['@graph']);
    }
    return null;
  };

  document.querySelectorAll('script[type="application/ld+json"]').forEach((script) => {
    if (ldProduct) return;
    try {
      const parsed: unknown = JSON.parse(script.textContent || '');
      ldProduct = findProductInLd(parsed);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  if (ldProduct) {
    const ld = ldProduct as JsonLdRecord;
    if (ld.brand) {
      const brandVal =
        typeof ld.brand === 'string'
          ? ld.brand
          : typeof (ld.brand as {name?: unknown}).name === 'string'
            ? (ld.brand as {name: string}).name
            : null;
      addCandidate('Brand', brandVal, 'JSON-LD Product Schema', 'json_ld', false);
    }
    if (typeof ld.sku === 'string') addCandidate('SKU', ld.sku, 'JSON-LD Product Schema', 'json_ld', false);
    if (typeof ld.mpn === 'string') addCandidate('Model', ld.mpn, 'JSON-LD Product Schema', 'json_ld', false);
    if (typeof ld.color === 'string') addCandidate('Color', ld.color, 'JSON-LD Product Schema', 'json_ld', false);
    if (typeof ld.material === 'string') addCandidate('Material', ld.material, 'JSON-LD Product Schema', 'json_ld', false);
    if (typeof ld.size === 'string') addCandidate('Size', ld.size, 'JSON-LD Product Schema', 'json_ld', false);
    if (Array.isArray(ld.additionalProperty)) {
      for (const prop of ld.additionalProperty) {
        if (prop && typeof prop === 'object') {
          const p = prop as {name?: unknown; value?: unknown};
          if (typeof p.name === 'string' && (typeof p.value === 'string' || typeof p.value === 'number')) {
            addCandidate(p.name, String(p.value), 'JSON-LD Product Schema', 'json_ld', false);
          }
        }
      }
    }
  }

  // Open Graph & meta tags
  const metaContent = (selector: string): string | null => {
    try {
      return clean(document.querySelector(selector)?.getAttribute('content'));
    } catch {
      return null;
    }
  };
  const ogTitle = metaContent('meta[property="og:title"]');
  const ogImage = metaContent('meta[property="og:image"]');
  const ogBrand = metaContent('meta[property="product:brand"]') ?? metaContent('meta[name="brand"]');
  const ogPrice = metaContent('meta[property="product:price:amount"]');
  const ogCurrency = metaContent('meta[property="product:price:currency"]');
  if (ogBrand) addCandidate('Brand', ogBrand, 'Open Graph Metadata', 'open_graph', false);

  const ldRec = ldProduct as JsonLdRecord | null;
  const ldOffers = (ldRec?.offers && typeof ldRec.offers === 'object'
    ? (Array.isArray(ldRec.offers) ? ldRec.offers[0] : ldRec.offers)
    : null) as Record<string, unknown> | null;
  const ldAgg = (ldRec?.aggregateRating && typeof ldRec.aggregateRating === 'object'
    ? ldRec.aggregateRating
    : null) as Record<string, unknown> | null;

  const title =
    firstText(config.titleSelectors) ??
    clean(typeof ldRec?.name === 'string' ? ldRec.name : null) ??
    ogTitle;

  const brandText =
    firstText(config.brandSelectors)?.replace(/^(?:visit the\s+|\bbrand:\s*)/i, '').replace(/\s+store$/i, '') ??
    clean(
      ldRec?.brand
        ? typeof ldRec.brand === 'string'
          ? ldRec.brand
          : typeof (ldRec.brand as {name?: unknown}).name === 'string'
            ? (ldRec.brand as {name: string}).name
            : null
        : null
    ) ??
    ogBrand;
  if (brandText) addCandidate('Brand', brandText, 'Visible Product Header', 'adapter_selector', false);

  let priceText = firstText(config.priceSelectors);
  if (!priceText && config.priceWholeSelectors.length > 0) {
    const whole = firstText(config.priceWholeSelectors);
    const fraction = firstText(config.priceFractionSelectors);
    if (whole) {
      priceText = `₹${whole.replace(/\.$/, '')}${fraction ? `.${fraction}` : ''}`;
    }
  }
  if (!priceText && ldOffers?.price !== undefined) {
    priceText = `₹${String(ldOffers.price)}`;
  }
  if (!priceText && ogPrice) {
    priceText = ogCurrency === 'INR' || !ogCurrency ? `₹${ogPrice}` : `${ogCurrency} ${ogPrice}`;
  }

  let mrpText = firstText(config.mrpSelectors);
  if (!mrpText && config.siteId === 'flipkart') {
    const struck = Array.from(document.querySelectorAll('div, span')).find((el) => {
      const text = clean(el.textContent);
      if (!text || !/^₹\s*[\d,]+$/.test(text)) return false;
      try {
        return window.getComputedStyle(el).textDecorationLine.includes('line-through');
      } catch {
        return false;
      }
    });
    if (struck) mrpText = clean(struck.textContent);
  }

  let deliveryText = firstText(config.deliverySelectors);
  if (!deliveryText) {
    const delivEl = Array.from(document.querySelectorAll('div, span')).find((el) => {
      if (el.children.length > 2) return false;
      const text = clean(el.textContent);
      if (!text || text.length > 90) return false;
      return /\b(?:free\s+delivery|delivery\s+in|delivery\s+charge|₹\s*\d+\s*delivery)\b/i.test(text);
    });
    deliveryText = clean(delivEl?.textContent);
  }

  let ratingText = firstText(config.ratingSelectors);
  if (!ratingText && ldAgg?.ratingValue !== undefined) {
    ratingText = String(ldAgg.ratingValue);
  }

  let reviewCountText = firstText(config.reviewCountSelectors);
  if (!reviewCountText && ldAgg) {
    if (ldAgg.reviewCount !== undefined) reviewCountText = `${String(ldAgg.reviewCount)} Reviews`;
    else if (ldAgg.ratingCount !== undefined) reviewCountText = `${String(ldAgg.ratingCount)} Ratings`;
  }

  let availabilityText = firstText(config.availabilitySelectors);
  if (!availabilityText && typeof ldOffers?.availability === 'string') {
    if (/instock/i.test(ldOffers.availability)) availabilityText = 'In stock';
    else if (/outofstock/i.test(ldOffers.availability)) availabilityText = 'Out of stock';
  }
  if (!availabilityText) {
    const btns = Array.from(document.querySelectorAll('button')).map((b) =>
      (b.textContent || '').trim().toLowerCase()
    );
    if (btns.some((t) => t.includes('buy now') || t.includes('add to cart'))) {
      availabilityText = 'In stock';
    } else if (btns.some((t) => t.includes('notify me'))) {
      availabilityText = 'Currently unavailable';
    }
  }

  let warrantyText = firstText(config.warrantySelectors);
  if (!warrantyText) {
    const wEl = Array.from(document.querySelectorAll('div, li')).find((el) => {
      if (el.children.length > 2) return false;
      const text = clean(el.textContent);
      return Boolean(text && text.length <= 160 && /\bwarranty\b/i.test(text));
    });
    warrantyText = clean(wEl?.textContent);
  }

  const sellerText = firstText(config.sellerSelectors);
  let returnPolicyText = firstText(config.returnPolicySelectors);
  if (!returnPolicyText) {
    const retEl = Array.from(document.querySelectorAll('div, li, span')).find((el) => {
      if (el.children.length > 2) return false;
      const text = clean(el.textContent);
      return Boolean(
        text &&
          text.length <= 120 &&
          /\b(?:\d+\s*day[s]?\s*(?:return|replacement)|no\s+return|return\s+policy)\b/i.test(text)
      );
    });
    returnPolicyText = clean(retEl?.textContent);
  }

  let breadcrumbsText: string | null = null;
  for (const sel of config.breadcrumbSelectors) {
    try {
      const nodes = document.querySelectorAll(sel);
      if (nodes.length > 0) {
        const joined = clean(
          Array.from(nodes)
            .map((n) => clean(n.textContent))
            .filter(Boolean)
            .join(' > ')
        );
        if (joined) {
          breadcrumbsText = joined;
          break;
        }
      }
    } catch {
      // Ignore
    }
  }

  let imageUrl: string | null = null;
  for (const sel of config.imageSelectors) {
    try {
      const img = document.querySelector(sel) as HTMLImageElement | null;
      if (img) {
        imageUrl =
          clean(img.getAttribute('data-old-hires')) ??
          clean(img.currentSrc) ??
          clean(img.getAttribute('src'));
        if (imageUrl) break;
      }
    } catch {
      // Ignore
    }
  }
  if (!imageUrl && ldRec?.image) {
    if (typeof ldRec.image === 'string') imageUrl = clean(ldRec.image);
    else if (Array.isArray(ldRec.image) && typeof ldRec.image[0] === 'string') {
      imageUrl = clean(ldRec.image[0]);
    }
  }
  if (!imageUrl) imageUrl = ogImage;

  const selectedSize = firstText(config.sizeVariantSelectors);
  const selectedColor = firstText(config.colorVariantSelectors);
  const selectedStyle = firstText(config.styleVariantSelectors);
  const selectedVariant =
    selectedSize || selectedColor || selectedStyle
      ? {
          size: selectedSize,
          color: selectedColor,
          style: selectedStyle,
          availability: availabilityText,
        }
      : null;

  const isElementHidden = (el: Element): boolean => {
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
    let cur: Element | null = el;
    for (let i = 0; i < 4 && cur; i++) {
      if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true') return true;
      const htmlEl = cur as HTMLElement;
      if (htmlEl.style && (htmlEl.style.display === 'none' || htmlEl.style.visibility === 'hidden')) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const extractStructuredFromScope = (
    root: ParentNode,
    defaultSection: string,
    afterExpansion: boolean,
    includeHidden: boolean
  ) => {
    const scopeMethod: ExtractionMethod = afterExpansion ? 'expanded_section' : 'dom_table';

    // Tables (th/td or 2-col td/td)
    root.querySelectorAll('table tr').forEach((row) => {
      if (!includeHidden && isElementHidden(row)) return;
      const th = row.querySelector('th');
      const tds = row.querySelectorAll('td');
      const section = findSectionLabel(row, defaultSection);
      if (th && tds.length >= 1) {
        addCandidate(th.textContent, tds[0].textContent, section, scopeMethod, afterExpansion);
      } else if (tds.length >= 2) {
        addCandidate(tds[0].textContent, tds[1].textContent, section, scopeMethod, afterExpansion);
      }
    });

    // Definition lists (dt/dd)
    root.querySelectorAll('dl').forEach((dl) => {
      if (!includeHidden && isElementHidden(dl)) return;
      const section = findSectionLabel(dl, defaultSection);
      const dts = dl.querySelectorAll('dt');
      const dds = dl.querySelectorAll('dd');
      const count = Math.min(dts.length, dds.length);
      for (let i = 0; i < count; i++) {
        addCandidate(
          dts[i].textContent,
          dds[i].textContent,
          section,
          afterExpansion ? 'expanded_section' : 'dom_definition_list',
          afterExpansion
        );
      }
    });

    // Bullet lists & Key: Value items
    root.querySelectorAll('li').forEach((li) => {
      if (!includeHidden && isElementHidden(li)) return;
      const section = findSectionLabel(li, defaultSection);
      const bold = li.querySelector('.a-text-bold, strong, b');
      const fullText = clean(li.textContent);
      if (bold && fullText) {
        const keyText = clean(bold.textContent);
        if (keyText && fullText.startsWith(keyText) && keyText.length < fullText.length) {
          addCandidate(
            keyText,
            fullText.slice(keyText.length),
            section,
            afterExpansion ? 'expanded_section' : 'dom_bullets',
            afterExpansion
          );
          return;
        }
      }
      if (fullText && fullText.length <= 220) {
        const kvMatch = fullText.match(/^([A-Za-z][A-Za-z0-9 /&()-]{1,40})\s*[:：]\s*(.{1,200})$/);
        if (kvMatch?.[1] && kvMatch?.[2]) {
          addCandidate(
            kvMatch[1],
            kvMatch[2],
            section,
            afterExpansion ? 'expanded_section' : 'dom_key_value',
            afterExpansion
          );
        }
      }
    });
  };

  // Run initial Stage 1 extraction on visible adapter containers
  for (const sel of config.overviewTableSelectors) {
    try {
      document.querySelectorAll(sel).forEach((row) => {
        if (isElementHidden(row)) return;
        const cells = row.querySelectorAll('td, th');
        if (cells.length >= 2) {
          addCandidate(
            cells[0].textContent,
            cells[1].textContent,
            'Product Overview',
            'dom_table',
            false
          );
        }
      });
    } catch {
      // Ignore
    }
  }
  for (const sel of config.specTableSelectors) {
    try {
      document.querySelectorAll(sel).forEach((row) => {
        if (isElementHidden(row)) return;
        const th = row.querySelector('th');
        const tds = row.querySelectorAll('td');
        const section = findSectionLabel(row, 'Technical Specifications');
        if (th && tds.length >= 1) {
          addCandidate(th.textContent, tds[0].textContent, section, 'dom_table', false);
        } else if (tds.length >= 2) {
          addCandidate(tds[0].textContent, tds[1].textContent, section, 'dom_table', false);
        }
      });
    } catch {
      // Ignore
    }
  }
  for (const sel of config.bulletListSelectors) {
    try {
      document.querySelectorAll(sel).forEach((item) => {
        if (isElementHidden(item)) return;
        const bold = item.querySelector('.a-text-bold, strong, b');
        const fullText = clean(item.textContent);
        if (!fullText) return;
        const section = findSectionLabel(item, 'Product Details');
        if (bold) {
          const keyText = clean(bold.textContent);
          if (keyText && fullText.startsWith(keyText) && keyText.length < fullText.length) {
            addCandidate(keyText, fullText.slice(keyText.length), section, 'dom_bullets', false);
            return;
          }
        }
        const kvMatch = fullText.match(/^([A-Za-z][A-Za-z0-9 /&()-]{1,40})\s*[:：]\s*(.{1,200})$/);
        if (kvMatch?.[1] && kvMatch?.[2]) {
          addCandidate(kvMatch[1], kvMatch[2], section, 'dom_key_value', false);
        }
      });
    } catch {
      // Ignore
    }
  }

  pushStage(
    'initial_extraction',
    'Initial extraction',
    'completed',
    `Found ${attributeCandidates.length} initial attributes from structured data and visible DOM.`
  );

  // =========================================================================
  // STAGE 2: DYNAMIC SECTION DISCOVERY
  // =========================================================================
  const SAFE_SECTION_RE =
    /\b(?:spec(?:ification)?s?|technical\s+details?|product\s+details?|more\s+information|more\s+details?|additional\s+information|read\s+more|view\s+more|show\s+more|see\s+more|full\s+specs?|description|features?|highlights?|overview|size(?:\s*(?:&|and)\s*fit)?|fabric|care(?:\s+instructions)?|material|sole|ingredients?|how\s+to\s+use|dimensions?|compatibility|warranty|what(?:'s|s)?\s+in\s+the\s+box|manufacturer\s+info|details|properties)\b|विवरण|विशेषता|स्पेसिफिकेशन|अधिक\s*जानकारी|détails|spécifications|caractéristiques|spezifikationen|detalles|características|dettagli|specifiche|仕様|詳細/i;

  const UNSAFE_CONTROL_RE =
    /\b(?:add\s+to\s+cart|add\s+to\s+bag|buy\s+now|purchase|checkout|proceed\s+to|order\s+now|pay\s+now|payment|emi\b|subscribe|sign\s*in|log\s*in|login|register|create\s+account|my\s+account|wishlist|save\s+for\s+later|notify\s+me|delete|remove|submit|apply\s+coupon|coupon|exchange|pincode|pin\s+code|deliver\s+to|quantity|qty|compare|share|write\s+a\s+review|report|ask\s+a\s+question|customer\s+service|help\s+centre|chat)\b/i;

  const isUnsafeControl = (el: Element): string | null => {
    const tag = el.tagName.toUpperCase();
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      return 'Form input control skipped';
    }
    if (tag === 'BUTTON' && (el.getAttribute('type') || '').toLowerCase() === 'submit') {
      return 'Submit button skipped';
    }
    const parentForm = el.closest('form');
    if (parentForm) {
      const action = (parentForm.getAttribute('action') || '').toLowerCase();
      if (/cart|checkout|buy|login|signin|pay|order|captcha/i.test(action)) {
        return 'Control inside purchase/auth form skipped';
      }
    }
    if (tag === 'A') {
      const href = (el.getAttribute('href') || '').trim();
      if (href && href !== '#' && !href.startsWith('javascript:')) {
        try {
          const parsed = new URL(href, window.location.href);
          if (parsed.origin !== window.location.origin) {
            return 'External link skipped';
          }
          if (/\/(?:cart|checkout|buy|gp\/buy|login|signin|ap\/|account|pay|wishlist)/i.test(parsed.pathname)) {
            return 'Navigation to purchase/account page skipped';
          }
        } catch {
          return 'Unparseable link skipped';
        }
      }
    }
    const combinedText = [
      el.textContent,
      el.getAttribute('aria-label'),
      el.getAttribute('title'),
      el.getAttribute('id'),
      el.getAttribute('name'),
      el.getAttribute('data-testid'),
    ]
      .filter(Boolean)
      .join(' ');
    if (UNSAFE_CONTROL_RE.test(combinedText)) {
      return 'Purchase/account/action control skipped for safety';
    }
    return null;
  };

  interface DiscoveredCandidate {
    element: Element;
    section: DiscoveredSection;
  }

  const discovered: DiscoveredCandidate[] = [];
  const discoveredSections: DiscoveredSection[] = [];
  const seenElements = new WeakSet<Element>();
  let skippedUnsafeControls = 0;
  let sectionCounter = 0;

  const registerCandidate = (
    el: Element,
    kind: DiscoveredSection['kind'],
    label: string,
    selectorHint: string
  ) => {
    if (seenElements.has(el)) return;
    seenElements.add(el);

    const cleanedLabel = clean(label)?.slice(0, 64) || kind;
    const unsafeReason = kind === 'hidden_container' ? null : isUnsafeControl(el);
    sectionCounter += 1;
    const section: DiscoveredSection = {
      id: `sec-${sectionCounter}`,
      label: cleanedLabel,
      kind,
      selectorHint,
      expanded: false,
      ...(unsafeReason ? {skippedReason: unsafeReason} : {}),
    };
    discoveredSections.push(section);
    if (unsafeReason) {
      skippedUnsafeControls += 1;
      return;
    }
    discovered.push({element: el, section});
  };

  // Scan buttons, tabs, accordions, details, and aria-controls
  const interactiveSelector =
    'details:not([open]), [aria-expanded="false"], [role="tab"][aria-selected="false"], [aria-controls], button, [role="button"], a[role="tab"]';

  document.querySelectorAll(interactiveSelector).forEach((el) => {
    const tag = el.tagName.toUpperCase();
    const label =
      clean(el.tagName === 'DETAILS' ? el.querySelector('summary')?.textContent : el.textContent) ??
      clean(el.getAttribute('aria-label')) ??
      clean(el.getAttribute('title')) ??
      '';
    if (!label || label.length > 90) return;

    const unsafeReason = isUnsafeControl(el);
    if (unsafeReason) {
      // Count unsafe controls only if they could look interactive on the page (avoid overcounting unrelated footer links)
      if (tag === 'BUTTON' || el.getAttribute('role') === 'button') {
        skippedUnsafeControls += 1;
      }
      return;
    }

    const matchesRelevantLabel = SAFE_SECTION_RE.test(label);
    const hasSpecControls =
      el.hasAttribute('aria-controls') &&
      SAFE_SECTION_RE.test(`${label} ${el.getAttribute('aria-controls') || ''}`);

    if (!matchesRelevantLabel && !hasSpecControls) return;

    if (tag === 'DETAILS') {
      registerCandidate(el, 'details', label, 'details:not([open])');
    } else if (el.getAttribute('role') === 'tab') {
      registerCandidate(el, 'tab', label, '[role="tab"][aria-selected="false"]');
    } else if (el.getAttribute('aria-expanded') === 'false') {
      registerCandidate(el, 'accordion', label, '[aria-expanded="false"]');
    } else {
      registerCandidate(el, 'button', label, tag.toLowerCase());
    }
  });

  // Also discover hidden product-detail containers already present in the DOM
  const hiddenContainers: Element[] = [];
  for (const sel of config.expandableContainerSelectors) {
    try {
      document.querySelectorAll(sel).forEach((el) => {
        if (isElementHidden(el)) {
          hiddenContainers.push(el);
          const lbl = findSectionLabel(el, 'Hidden product details');
          registerCandidate(el, 'hidden_container', lbl, sel);
        }
      });
    } catch {
      // Ignore
    }
  }

  pushStage(
    'section_discovery',
    'Discovering expandable sections',
    'completed',
    `Discovered ${discovered.length} safe expandable section(s) or hidden container(s)${skippedUnsafeControls > 0 ? ` (${skippedUnsafeControls} unsafe control(s) skipped)` : ''}.`
  );

  // =========================================================================
  // STAGE 3: CONTROLLED SAFE PAGE INTERACTION + MUTATION OBSERVER
  // =========================================================================
  let interactionsPerformed = 0;
  let sectionsExpanded = 0;
  let tabsActivated = 0;
  let scrollSteps = 0;
  let dynamicNodesObserved = 0;
  let timedOut = false;

  const contentRoot =
    config.contentRootSelectors
      .map((sel) => {
        try {
          return document.querySelector(sel);
        } catch {
          return null;
        }
      })
      .find(Boolean) ?? document.body;

  const expandedTargets: Element[] = [...hiddenContainers];
  const clickedSignature = new Set<string>();

  if (skipInteraction || (discovered.filter((d) => d.section.kind !== 'hidden_container').length === 0 && maxScrollSteps === 0)) {
    pushStage(
      'section_expansion',
      'Expanding product details',
      'skipped',
      skipInteraction ? 'Interaction skipped by caller.' : 'No collapsed sections required expansion.'
    );
    pushStage('loading_dynamic', 'Loading additional information', 'skipped', 'No dynamic interaction needed.');
  } else {
    let observer: MutationObserver | null = null;
    try {
      if (typeof MutationObserver === 'function' && contentRoot) {
        observer = new MutationObserver((mutations) => {
          for (const m of mutations) {
            if (m.type === 'childList') {
              dynamicNodesObserved += m.addedNodes.length;
            } else if (m.type === 'attributes') {
              dynamicNodesObserved += 1;
            }
          }
        });
        observer.observe(contentRoot, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['aria-expanded', 'aria-selected', 'hidden', 'open', 'class', 'style'],
        });
      }

      const interactiveItems = discovered.filter((d) => d.section.kind !== 'hidden_container');
      for (const item of interactiveItems) {
        if (interactionsPerformed >= maxInteractions) break;
        if (timedOutNow()) {
          timedOut = true;
          break;
        }
        const sig = `${item.section.kind}:${item.section.label.toLowerCase()}`;
        if (clickedSignature.has(sig)) continue;
        clickedSignature.add(sig);

        // Final safety check right before interacting
        const safetyErr = isUnsafeControl(item.element);
        if (safetyErr) {
          item.section.skippedReason = safetyErr;
          skippedUnsafeControls += 1;
          continue;
        }

        const beforeNodes = dynamicNodesObserved;
        try {
          if (item.section.kind === 'details') {
            (item.element as HTMLDetailsElement).open = true;
            item.section.expanded = true;
            sectionsExpanded += 1;
            expandedTargets.push(item.element);
          } else {
            const target = item.element as HTMLElement;
            if (typeof target.click === 'function') {
              target.click();
              item.section.expanded = true;
              if (item.section.kind === 'tab') tabsActivated += 1;
              else sectionsExpanded += 1;

              const controlsId = target.getAttribute('aria-controls');
              if (controlsId) {
                const panel = document.getElementById(controlsId);
                if (panel) expandedTargets.push(panel);
              }
              const parent = target.closest('section, div, article');
              if (parent) expandedTargets.push(parent);
            }
          }
          interactionsPerformed += 1;
          await sleep(settleWaitMs);
          if (dynamicNodesObserved > beforeNodes) {
            await sleep(Math.min(120, settleWaitMs));
          }
        } catch {
          item.section.skippedReason = 'Interaction threw an error and was aborted safely';
        }
      }

      pushStage(
        'section_expansion',
        'Expanding product details',
        interactionsPerformed > 0 ? 'completed' : 'skipped',
        interactionsPerformed > 0
          ? `Expanded ${sectionsExpanded} section(s) and activated ${tabsActivated} tab(s).`
          : 'All visible sections were already open.'
      );

      // Incremental scrolling to trigger lazy-loaded sections
      const docHeight =
        Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);
      if (maxScrollSteps > 0 && docHeight > 0 && !timedOutNow()) {
        const beforeScrollNodes = dynamicNodesObserved;
        for (let step = 1; step <= maxScrollSteps; step++) {
          if (timedOutNow()) {
            timedOut = true;
            break;
          }
          try {
            const y = Math.round((docHeight * step) / (maxScrollSteps + 1));
            if (typeof window.scrollTo === 'function') {
              window.scrollTo(0, y);
            }
            window.dispatchEvent(new Event('scroll'));
            scrollSteps += 1;
            await sleep(settleWaitMs);
          } catch {
            break;
          }
        }
        // Return gently to top
        try {
          if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
        } catch {
          // Ignore
        }
        pushStage(
          'loading_dynamic',
          'Loading additional information',
          'completed',
          `Completed ${scrollSteps} scroll step(s); observed ${Math.max(0, dynamicNodesObserved - beforeScrollNodes)} dynamic update(s).`
        );
      } else {
        pushStage(
          'loading_dynamic',
          'Loading additional information',
          timedOut ? 'failed' : 'skipped',
          timedOut ? 'Stopped early due to extraction time budget.' : 'Lazy-load scrolling skipped.'
        );
      }
    } finally {
      // ALWAYS disconnect MutationObserver to avoid memory leaks
      if (observer) observer.disconnect();
    }
  }

  // =========================================================================
  // STAGE 4: DEEP EXTRACTION (expanded sections, tables, dl, generic fallback)
  // =========================================================================
  const beforeDeepCount = attributeCandidates.length;

  // Extract from expanded containers & hidden DOM containers
  const seenTargets = new WeakSet<Element>();
  for (const target of expandedTargets) {
    if (seenTargets.has(target)) continue;
    seenTargets.add(target);
    const label = findSectionLabel(target, 'Expanded product details');
    extractStructuredFromScope(target, label, true, true);
  }

  // Extract from any newly revealed tables/panels/tabpanels anywhere in contentRoot
  if (contentRoot && (dynamicNodesObserved > 0 || interactionsPerformed > 0)) {
    contentRoot.querySelectorAll('[role="tabpanel"], table, dl').forEach((node) => {
      if (seenTargets.has(node)) return;
      if (isElementHidden(node)) return;
      seenTargets.add(node);
      const label = findSectionLabel(node, 'Expanded specifications');
      extractStructuredFromScope(node, label, true, false);
    });
  }

  // Also grab concise prose description snippets from expanded product description sections
  for (const target of expandedTargets) {
    const label = findSectionLabel(target, 'Product Description');
    if (/\b(?:description|highlights|features|care|ingredients)\b/i.test(label)) {
      if (target.querySelectorAll('table tr').length === 0) {
        const snippet = clean(target.textContent);
        if (snippet && snippet.length >= 20 && snippet.length <= 360) {
          addCandidate(`${label} Summary`, snippet, label, 'expanded_section', true);
        }
      }
    }
  }

  // Generic fallback extraction if site-specific selectors returned very few attributes
  let genericFallbackUsed = false;
  if (attributeCandidates.length < 2) {
    genericFallbackUsed = true;
    extractStructuredFromScope(contentRoot ?? document, 'Page Specifications (Fallback)', false, true);
  }

  pushStage(
    'spec_extraction',
    'Extracting specifications',
    'completed',
    `Captured ${attributeCandidates.length} total attribute candidate(s) (+${Math.max(0, attributeCandidates.length - beforeDeepCount)} from deep extraction${genericFallbackUsed ? ', generic fallback active' : ''}).`
  );

  // Model number fallback from extracted attributes
  const modelKey = Object.keys(specifications).find((key) =>
    /^(?:item\s+)?model\s*(?:number|name|id)?$|^(?:part\s*number|sku)$/i.test(key.trim())
  );
  const modelNumber =
    (modelKey ? specifications[modelKey] ?? null : null) ??
    clean(typeof ldRec?.mpn === 'string' ? ldRec.mpn : null) ??
    clean(typeof ldRec?.sku === 'string' ? ldRec.sku : null);

  return {
    url: window.location.href,
    pageTitle: clean(document.title),
    title,
    brandText: brandText ?? null,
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
    genericFallbackUsed,
  };
}
