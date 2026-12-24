import type {
  AmazonExtractionDiagnostics,
  DiscoveredSection,
  ExtractionStageId,
  ExtractionStageProgress,
  RawAttributeCandidate,
  SmartExtractionOptions,
} from '@/src/types/extraction';
import type {DeepRawProductSnapshot} from './types';

export interface AmazonRawSectionAttribute {
  name: string;
  value: string;
}

export interface AmazonProdDetailsSection {
  section: string;
  collapsed: boolean;
  headerElement: Element | null;
  contentElement: Element | null;
  tableCount: number;
  attributes: AmazonRawSectionAttribute[];
  candidates: RawAttributeCandidate[];
}

export interface AmazonProdDetailsResult {
  prodDetailsFound: boolean;
  sections: AmazonProdDetailsSection[];
  sectionNames: string[];
  tableCount: number;
  rowCount: number;
  collapsedSectionsInspected: number;
  excludedFeedbackOrNoiseRows: number;
  candidates: RawAttributeCandidate[];
}

export interface AmazonExpandOptions {
  maxInteractions?: number;
  settleWaitMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

// ---------------------------------------------------------------------------
// Internal helpers shared by the modular exported Amazon adapter functions
// ---------------------------------------------------------------------------

const AMZ_UNSAFE_TEXT_RE =
  /\b(?:add\s+to\s+cart|buy\s+now|proceed\s+to\s+(?:buy|checkout)|checkout|pay\s+now|place\s+order|subscribe|apply\s+coupon|sign\s*in|log\s*in|login|register|account|wishlist|report\s+an\s+issue|lower\s+price|submit|feedback|delete|remove|cancel\s+order)\b/i;

const AMZ_NOISE_KEY_RE =
  /^(?:customer\s+reviews?|best\s+sellers?\s+rank|feedback|would\s+you\s+like\s+to\s+tell\s+us|csrf|anti-?csrftoken|session-?id|merchant-?id|asin\s+feedback|report\s+incorrect|pricing\s+feedback)/i;

const AMZ_NOISE_VAL_RE =
  /(?:would\s+you\s+like\s+to\s+tell\s+us\s+about\s+a\s+lower\s+price|tell\s+us\s+about\s+a\s+lower\s+price|submit\s+feedback|csrf)/i;

function amzClean(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value.replace(/\u200e|\u200f|\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > 0 ? text : null;
}

function amzFirstText(root: ParentNode, selectors: string[]): string | null {
  for (const selector of selectors) {
    try {
      const node = root.querySelector(selector);
      if (!node) continue;
      if (node.tagName === 'META') {
        const content = amzClean(node.getAttribute('content'));
        if (content) return content;
      }
      const text = amzClean(node.textContent);
      if (text) return text;
    } catch {
      // Ignore invalid selector
    }
  }
  return null;
}

function amzIsFeedbackOrNoiseNode(el: Element): boolean {
  if (
    el.closest(
      'form, #pricingFeedbackDiv, .pricing-feedback, [id*="feedback" i], [class*="feedback" i], [id*="csrf" i], [data-feature-name*="feedback" i]'
    )
  ) {
    return true;
  }
  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'SCRIPT' || tag === 'STYLE') {
    return true;
  }
  return false;
}

function amzIsNoisePair(rawKey: string, rawVal: string): boolean {
  if (!rawKey || !rawVal) return true;
  if (rawKey.length > 80 || rawVal.length > 400) return true;
  if (AMZ_NOISE_KEY_RE.test(rawKey)) return true;
  if (AMZ_NOISE_VAL_RE.test(rawVal)) return true;
  // Exclude long token-like CSRF values accidentally captured in hidden rows
  if (/^[a-zA-Z0-9+/=_-]{48,}$/.test(rawVal)) return true;
  return false;
}

function amzIsCollapsedContainer(
  headerEl: Element | null,
  contentEl: Element | null
): boolean {
  if (headerEl) {
    if (
      headerEl.getAttribute('aria-expanded') === 'false' ||
      headerEl.getAttribute('data-expanded') === 'false'
    ) {
      return true;
    }
  }
  if (contentEl) {
    if (
      contentEl.hasAttribute('hidden') ||
      contentEl.getAttribute('aria-hidden') === 'true' ||
      contentEl.getAttribute('aria-expanded') === 'false' ||
      contentEl.getAttribute('data-expanded') === 'false'
    ) {
      return true;
    }
    const inlineStyle = (contentEl.getAttribute('style') || '').toLowerCase();
    if (/display\s*:\s*none/.test(inlineStyle) || /visibility\s*:\s*hidden/.test(inlineStyle)) {
      return true;
    }
    try {
      const style = contentEl.ownerDocument?.defaultView?.getComputedStyle(contentEl);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) {
        return true;
      }
    } catch {
      // Ignore computed style errors in minimal DOM engines
    }
  }
  return false;
}

function amzExtractRowPair(row: Element): {label: string; value: string} | null {
  const keyCell =
    row.querySelector('td.prodDetSectionEntry, th.prodDetSectionEntry') ??
    row.querySelector('th') ??
    row.querySelectorAll('td')[0] ??
    null;
  const valCell =
    row.querySelector('td.prodDetAttrValue') ??
    (keyCell && keyCell.tagName === 'TH' ? row.querySelector('td') : row.querySelectorAll('td')[1]) ??
    null;

  if (!keyCell || !valCell || keyCell === valCell) return null;
  const label = amzClean(keyCell.textContent)?.replace(/[:：]+$/, '') ?? '';
  const value = amzClean(valCell.textContent) ?? '';
  if (!label || !value) return null;
  return {label, value};
}

function amzIsUnsafeControl(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT' || tag === 'FORM') return true;
  if (tag === 'BUTTON' && (el.getAttribute('type') || '').toLowerCase() === 'submit' && el.closest('form')) {
    return true;
  }
  if (
    el.closest(
      'form[action*="cart"], form[action*="checkout"], form[action*="signin"], form[name="signIn"], #buybox, #addToCart, #pricingFeedbackDiv'
    )
  ) {
    return true;
  }
  const text = amzClean(el.textContent) ?? amzClean(el.getAttribute('aria-label')) ?? '';
  return Boolean(text && AMZ_UNSAFE_TEXT_RE.test(text));
}

// ---------------------------------------------------------------------------
// 1. Exported modular Amazon extraction functions (usable in DOM/jsdom tests)
// ---------------------------------------------------------------------------

/**
 * Inspects Amazon's `#prodDetails` container and extracts every
 * `.a-expander-container` section using `.a-expander-prompt` for headings and
 * `table.prodDetTable` (`td.prodDetSectionEntry` / `td.prodDetAttrValue`),
 * INCLUDING tables inside collapsed (`display:none`, `aria-expanded="false"`,
 * `data-expanded="false"`) accordions.
 */
export function extractAmazonProdDetailsSections(
  root: Document | Element = document
): AmazonProdDetailsResult {
  const prodDetails = root.querySelector('#prodDetails');
  if (!prodDetails) {
    return {
      prodDetailsFound: false,
      sections: [],
      sectionNames: [],
      tableCount: 0,
      rowCount: 0,
      collapsedSectionsInspected: 0,
      excludedFeedbackOrNoiseRows: 0,
      candidates: [],
    };
  }

  const sections: AmazonProdDetailsSection[] = [];
  const sectionNames: string[] = [];
  const candidates: RawAttributeCandidate[] = [];
  const processedTables = new WeakSet<Element>();
  let totalTables = 0;
  let totalRows = 0;
  let collapsedCount = 0;
  let excludedNoise = 0;

  const containers = Array.from(prodDetails.querySelectorAll('.a-expander-container'));
  for (const container of containers) {
    if (amzIsFeedbackOrNoiseNode(container)) {
      excludedNoise += 1;
      continue;
    }

    const headerEl = container.querySelector('.a-expander-header');
    const promptEl =
      container.querySelector('.a-expander-prompt') ??
      headerEl ??
      container.querySelector('h1, h2, h3, h4, h5');
    const contentEl = container.querySelector('.a-expander-content') ?? container;
    const sectionHeading = amzClean(promptEl?.textContent) ?? 'Product Details';

    if (AMZ_NOISE_KEY_RE.test(sectionHeading) || /\bfeedback\b/i.test(sectionHeading)) {
      excludedNoise += 1;
      continue;
    }

    const collapsed = amzIsCollapsedContainer(headerEl, contentEl);
    if (collapsed) collapsedCount += 1;

    const tables = Array.from(container.querySelectorAll('table.prodDetTable, table'));
    const attributes: AmazonRawSectionAttribute[] = [];
    const sectionCandidates: RawAttributeCandidate[] = [];
    let sectionTables = 0;

    for (const table of tables) {
      if (processedTables.has(table)) continue;
      if (amzIsFeedbackOrNoiseNode(table)) {
        excludedNoise += 1;
        continue;
      }
      processedTables.add(table);
      sectionTables += 1;
      totalTables += 1;

      table.querySelectorAll('tr').forEach((row) => {
        if (amzIsFeedbackOrNoiseNode(row)) {
          excludedNoise += 1;
          return;
        }
        const pair = amzExtractRowPair(row);
        if (!pair) return;
        if (amzIsNoisePair(pair.label, pair.value)) {
          excludedNoise += 1;
          return;
        }
        attributes.push({name: pair.label, value: pair.value});
        const candidate: RawAttributeCandidate = {
          rawName: pair.label,
          rawValue: pair.value,
          sourceSection: sectionHeading,
          method: 'dom_table',
          afterExpansion: false,
          hiddenContent: collapsed,
          visibilityState: collapsed ? 'hidden_or_clipped' : 'visible',
        };
        sectionCandidates.push(candidate);
        candidates.push(candidate);
        totalRows += 1;
      });
    }

    sections.push({
      section: sectionHeading,
      collapsed,
      headerElement: headerEl,
      contentElement: contentEl,
      tableCount: sectionTables,
      attributes,
      candidates: sectionCandidates,
    });
    if (!sectionNames.includes(sectionHeading)) {
      sectionNames.push(sectionHeading);
    }
  }

  // Also capture any `table.prodDetTable` sitting directly inside `#prodDetails` outside `.a-expander-container`
  const looseTables = Array.from(prodDetails.querySelectorAll('table.prodDetTable, table')).filter(
    (t) => !processedTables.has(t)
  );
  if (looseTables.length > 0) {
    const looseAttrs: AmazonRawSectionAttribute[] = [];
    const looseCandidates: RawAttributeCandidate[] = [];
    let looseCount = 0;
    for (const table of looseTables) {
      if (amzIsFeedbackOrNoiseNode(table)) {
        excludedNoise += 1;
        continue;
      }
      processedTables.add(table);
      looseCount += 1;
      totalTables += 1;
      const collapsed = amzIsCollapsedContainer(null, table.closest('.a-expander-content') ?? table);
      table.querySelectorAll('tr').forEach((row) => {
        if (amzIsFeedbackOrNoiseNode(row)) {
          excludedNoise += 1;
          return;
        }
        const pair = amzExtractRowPair(row);
        if (!pair) return;
        if (amzIsNoisePair(pair.label, pair.value)) {
          excludedNoise += 1;
          return;
        }
        looseAttrs.push({name: pair.label, value: pair.value});
        const cand: RawAttributeCandidate = {
          rawName: pair.label,
          rawValue: pair.value,
          sourceSection: 'Product Details',
          method: 'dom_table',
          afterExpansion: false,
          hiddenContent: collapsed,
          visibilityState: collapsed ? 'hidden_or_clipped' : 'visible',
        };
        looseCandidates.push(cand);
        candidates.push(cand);
        totalRows += 1;
      });
    }
    if (looseAttrs.length > 0) {
      sections.push({
        section: 'Product Details',
        collapsed: false,
        headerElement: null,
        contentElement: prodDetails,
        tableCount: looseCount,
        attributes: looseAttrs,
        candidates: looseCandidates,
      });
      if (!sectionNames.includes('Product Details')) sectionNames.push('Product Details');
    }
  }

  return {
    prodDetailsFound: true,
    sections,
    sectionNames,
    tableCount: totalTables,
    rowCount: totalRows,
    collapsedSectionsInspected: collapsedCount,
    excludedFeedbackOrNoiseRows: excludedNoise,
    candidates,
  };
}

/**
 * Fallback 2: extracts Amazon overview & technical specification tables outside
 * `#prodDetails`.
 */
export function extractAmazonAlternativeTables(root: Document | Element = document): {
  tableCount: number;
  rowCount: number;
  excludedNoise: number;
  candidates: RawAttributeCandidate[];
} {
  const candidates: RawAttributeCandidate[] = [];
  const selectors = [
    '#productOverview_feature_div table',
    '#productDetails_techSpec_section_1',
    '#productDetails_techSpec_section_2',
    '#productDetails_detailBullets_sections1',
    '#productDetails_detailBullets_sections2',
    '#technicalSpecifications_section_1',
    '#technicalSpecifications_section_2',
    '#productDetails_feature_div table',
  ];
  const seenTables = new WeakSet<Element>();
  const prodDetails = root.querySelector('#prodDetails');
  let tableCount = 0;
  let rowCount = 0;
  let excludedNoise = 0;

  for (const sel of selectors) {
    root.querySelectorAll(sel).forEach((table) => {
      if (seenTables.has(table)) return;
      if (prodDetails && prodDetails.contains(table)) return;
      if (amzIsFeedbackOrNoiseNode(table)) {
        excludedNoise += 1;
        return;
      }
      seenTables.add(table);
      tableCount += 1;

      const expanderContent = table.closest('.a-expander-content');
      const collapsed = amzIsCollapsedContainer(null, expanderContent);
      const heading =
        amzClean(table.closest('.a-expander-container')?.querySelector('.a-expander-prompt')?.textContent) ??
        (table.closest('#productOverview_feature_div') ? 'Product Overview' : 'Technical Specifications');

      table.querySelectorAll('tr').forEach((row) => {
        if (amzIsFeedbackOrNoiseNode(row)) {
          excludedNoise += 1;
          return;
        }
        const pair = amzExtractRowPair(row);
        if (!pair) return;
        if (amzIsNoisePair(pair.label, pair.value)) {
          excludedNoise += 1;
          return;
        }
        candidates.push({
          rawName: pair.label,
          rawValue: pair.value,
          sourceSection: heading,
          method: 'dom_table',
          afterExpansion: false,
          hiddenContent: collapsed,
          visibilityState: collapsed ? 'hidden_or_clipped' : 'visible',
        });
        rowCount += 1;
      });
    });
  }

  return {tableCount, rowCount, excludedNoise, candidates};
}

/**
 * Fallback 3: extracts product detail bullets (`#detailBullets_feature_div`, etc.).
 */
export function extractAmazonDetailBullets(root: Document | Element = document): {
  rowCount: number;
  excludedNoise: number;
  candidates: RawAttributeCandidate[];
} {
  const candidates: RawAttributeCandidate[] = [];
  let rowCount = 0;
  let excludedNoise = 0;

  const listItems = root.querySelectorAll(
    '#detailBullets_feature_div li .a-list-item, #detailBulletsWrapper_feature_div li .a-list-item'
  );
  listItems.forEach((item) => {
    if (amzIsFeedbackOrNoiseNode(item)) {
      excludedNoise += 1;
      return;
    }
    const keyEl = item.querySelector('.a-text-bold');
    if (!keyEl) return;
    const rawKeyText = amzClean(keyEl.textContent) ?? '';
    const fullText = amzClean(item.textContent) ?? '';
    if (!rawKeyText || !fullText.startsWith(rawKeyText)) return;
    const label = rawKeyText.replace(/[:：]+$/, '').trim();
    const value = fullText.slice(rawKeyText.length).replace(/^[:：\s]+/, '').trim();
    if (amzIsNoisePair(label, value)) {
      excludedNoise += 1;
      return;
    }
    candidates.push({
      rawName: label,
      rawValue: value,
      sourceSection: 'Product Detail Bullets',
      method: 'dom_bullets',
      afterExpansion: false,
      hiddenContent: false,
      visibilityState: 'visible',
    });
    rowCount += 1;
  });

  return {rowCount, excludedNoise, candidates};
}

/**
 * Fallback 4: extracts structured JSON-LD Product metadata when available.
 */
export function extractAmazonJsonLd(doc: Document = document): {
  product: Record<string, unknown> | null;
  candidates: RawAttributeCandidate[];
} {
  const candidates: RawAttributeCandidate[] = [];
  let ldProduct: Record<string, unknown> | null = null;

  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const parsed: unknown = JSON.parse(script.textContent || '');
      const queue: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length > 0) {
        const entry = queue.shift();
        if (!entry || typeof entry !== 'object') continue;
        const rec = entry as Record<string, unknown>;
        if (Array.isArray(rec['@graph'])) queue.push(...rec['@graph']);
        const typeField = rec['@type'];
        if (typeField === 'Product' || (Array.isArray(typeField) && typeField.includes('Product'))) {
          if (!ldProduct) ldProduct = rec;
          if (Array.isArray(rec.additionalProperty)) {
            for (const prop of rec.additionalProperty) {
              if (prop && typeof prop === 'object') {
                const p = prop as Record<string, unknown>;
                const name = typeof p.name === 'string' ? amzClean(p.name) : null;
                const val =
                  typeof p.value === 'string' || typeof p.value === 'number'
                    ? amzClean(String(p.value))
                    : null;
                if (name && val && !amzIsNoisePair(name, val)) {
                  candidates.push({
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

  return {product: ldProduct, candidates};
}

/**
 * Fallback interaction: safely clicks collapsed Amazon `.a-expander-header`
 * elements ONLY when the section has no extracted table rows yet (avoiding
 * unnecessary clicks when content is already present in the DOM).
 */
export async function expandAmazonCollapsedHeadersIfNeeded(
  root: Document | Element = document,
  options: AmazonExpandOptions = {}
): Promise<{expandedCount: number; dynamicNodesObserved: number}> {
  const maxInteractions = Math.max(0, Math.min(12, options.maxInteractions ?? 6));
  const settleWaitMs = Math.max(10, Math.min(800, options.settleWaitMs ?? 120));
  const timeoutMs = Math.max(40, Math.min(2000, options.timeoutMs ?? 450));
  if (maxInteractions === 0 || options.signal?.aborted) {
    return {expandedCount: 0, dynamicNodesObserved: 0};
  }

  const headers = Array.from(root.querySelectorAll('#prodDetails .a-expander-header, .a-expander-header'));
  const clicked = new WeakSet<Element>();
  let expandedCount = 0;
  let dynamicNodesObserved = 0;

  for (const header of headers) {
    if (expandedCount >= maxInteractions || options.signal?.aborted) break;
    if (clicked.has(header) || amzIsUnsafeControl(header) || amzIsFeedbackOrNoiseNode(header)) {
      continue;
    }
    const container = header.closest('.a-expander-container');
    const content = container?.querySelector('.a-expander-content') ?? null;
    const isCollapsed = amzIsCollapsedContainer(header, content);
    if (!isCollapsed) continue;

    // Skip clicking when table rows are ALREADY present in the DOM
    if (content && content.querySelectorAll('table tr').length > 0) {
      continue;
    }

    clicked.add(header);
    const observeRoot = container ?? content ?? header.ownerDocument?.body ?? null;
    let observer: MutationObserver | null = null;
    let nodesBefore = dynamicNodesObserved;

    try {
      const waitPromise = new Promise<void>((resolve) => {
        if (typeof MutationObserver !== 'function' || !observeRoot) {
          setTimeout(resolve, settleWaitMs);
          return;
        }
        let done = false;
        let idle: ReturnType<typeof setTimeout> | null = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (idle) clearTimeout(idle);
          clearTimeout(cap);
          resolve();
        };
        const cap = setTimeout(finish, timeoutMs);
        idle = setTimeout(finish, settleWaitMs);
        observer = new MutationObserver((mutations) => {
          for (const m of mutations) {
            if (m.type === 'childList') dynamicNodesObserved += m.addedNodes.length;
            else if (m.type === 'attributes') dynamicNodesObserved += 1;
          }
          if (idle) clearTimeout(idle);
          idle = setTimeout(finish, Math.min(100, settleWaitMs));
        });
        observer.observe(observeRoot, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['aria-expanded', 'data-expanded', 'style', 'hidden', 'class'],
        });
      });

      (header as HTMLElement).click?.();
      await waitPromise;

      const nowExpanded = !amzIsCollapsedContainer(header, content);
      const gotNodes = dynamicNodesObserved > nodesBefore;
      if (nowExpanded || gotNodes) {
        expandedCount += 1;
      }
    } finally {
      if (observer) (observer as MutationObserver).disconnect();
    }
  }

  return {expandedCount, dynamicNodesObserved};
}

// ---------------------------------------------------------------------------
// 2. Self-contained MV3-injectable Amazon smart extraction runner
// ---------------------------------------------------------------------------

/**
 * Self-contained async Amazon India extractor suitable for direct injection via
 * chrome.scripting.executeScript({ func, args: [options] }).
 *
 * CRITICAL MV3 RULE: Must NOT reference any outer imports, helper functions,
 * constants, or closures.
 */
export async function runAmazonSmartExtractionInPage(
  options: SmartExtractionOptions = {}
): Promise<DeepRawProductSnapshot> {
  const startedAt = Date.now();
  const maxInteractions = Math.max(0, Math.min(12, options.maxInteractions ?? 6));
  const maxDurationMs = Math.max(500, Math.min(15000, options.maxDurationMs ?? 5500));
  const settleWaitMs = Math.max(10, Math.min(1000, options.settleWaitMs ?? 150));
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

  const UNSAFE_RE =
    /\b(?:add\s+to\s+cart|buy\s+now|proceed\s+to\s+(?:buy|checkout)|checkout|pay\s+now|place\s+order|subscribe|apply\s+coupon|sign\s*in|log\s*in|login|register|account|wishlist|report\s+an\s+issue|lower\s+price|submit|feedback|delete|remove|cancel\s+order)\b/i;
  const NOISE_KEY_RE =
    /^(?:customer\s+reviews?|best\s+sellers?\s+rank|feedback|would\s+you\s+like\s+to\s+tell\s+us|csrf|anti-?csrftoken|session-?id|merchant-?id|asin\s+feedback|report\s+incorrect|pricing\s+feedback)/i;
  const NOISE_VAL_RE =
    /(?:would\s+you\s+like\s+to\s+tell\s+us\s+about\s+a\s+lower\s+price|tell\s+us\s+about\s+a\s+lower\s+price|submit\s+feedback|csrf)/i;

  const isFeedbackOrNoise = (el: Element): boolean => {
    if (
      el.closest(
        'form, #pricingFeedbackDiv, .pricing-feedback, [id*="feedback" i], [class*="feedback" i], [id*="csrf" i], [data-feature-name*="feedback" i]'
      )
    ) {
      return true;
    }
    const tag = el.tagName.toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'SCRIPT' || tag === 'STYLE';
  };
  const isNoisePair = (k: string, v: string): boolean =>
    !k || !v || k.length > 80 || v.length > 400 || NOISE_KEY_RE.test(k) || NOISE_VAL_RE.test(v) || /^[a-zA-Z0-9+/=_-]{48,}$/.test(v);

  const isCollapsed = (headerEl: Element | null, contentEl: Element | null): boolean => {
    if (headerEl && (headerEl.getAttribute('aria-expanded') === 'false' || headerEl.getAttribute('data-expanded') === 'false')) {
      return true;
    }
    if (contentEl) {
      if (
        contentEl.hasAttribute('hidden') ||
        contentEl.getAttribute('aria-hidden') === 'true' ||
        contentEl.getAttribute('aria-expanded') === 'false' ||
        contentEl.getAttribute('data-expanded') === 'false'
      ) {
        return true;
      }
      const st = (contentEl.getAttribute('style') || '').toLowerCase();
      if (/display\s*:\s*none/.test(st) || /visibility\s*:\s*hidden/.test(st)) return true;
      try {
        const cs = window.getComputedStyle(contentEl);
        if (cs.display === 'none' || cs.visibility === 'hidden') return true;
      } catch {
        // Ignore
      }
    }
    return false;
  };

  const isUnsafe = (el: Element): boolean => {
    const tag = el.tagName.toUpperCase();
    if (tag === 'INPUT' || tag === 'FORM') return true;
    if (tag === 'BUTTON' && (el.getAttribute('type') || '').toLowerCase() === 'submit' && el.closest('form')) return true;
    if (el.closest('form[action*="cart"], form[action*="checkout"], form[action*="signin"], form[name="signIn"], #buybox, #addToCart, #pricingFeedbackDiv')) {
      return true;
    }
    const text = clean(el.textContent) ?? clean(el.getAttribute('aria-label')) ?? '';
    return Boolean(text && UNSAFE_RE.test(text));
  };

  const extractRowPair = (row: Element): {label: string; value: string} | null => {
    const keyCell =
      row.querySelector('td.prodDetSectionEntry, th.prodDetSectionEntry') ??
      row.querySelector('th') ??
      row.querySelectorAll('td')[0] ??
      null;
    const valCell =
      row.querySelector('td.prodDetAttrValue') ??
      (keyCell && keyCell.tagName === 'TH' ? row.querySelector('td') : row.querySelectorAll('td')[1]) ??
      null;
    if (!keyCell || !valCell || keyCell === valCell) return null;
    const label = clean(keyCell.textContent)?.replace(/[:：]+$/, '') ?? '';
    const value = clean(valCell.textContent) ?? '';
    return label && value ? {label, value} : null;
  };

  // Restriction check (never bypass CAPTCHA/login)
  const pathname = (window.location.pathname || '').toLowerCase();
  const pageTitleLower = (document.title || '').toLowerCase();
  const bodySnippetLower = (document.body?.textContent || '').slice(0, 1500).toLowerCase();
  let accessRestriction: 'captcha' | 'login' | 'blocked' | null = null;
  if (
    document.querySelector('form[action*="validateCaptcha"], input#captchacharacters') ||
    pageTitleLower.includes('robot check') ||
    bodySnippetLower.includes('enter the characters you see below')
  ) {
    accessRestriction = 'captcha';
  } else if (pathname.startsWith('/ap/signin') || document.querySelector('form[name="signIn"]')) {
    accessRestriction = 'login';
  } else if (pageTitleLower.includes('sorry! something went wrong') || bodySnippetLower.includes('access denied')) {
    accessRestriction = 'blocked';
  }

  const amazonPageDetected = Boolean(
    /amazon\./i.test(window.location.hostname || '') ||
      document.querySelector('#dp-container, #prodDetails, #productTitle, #ppd')
  );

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
      amazonDiagnostics: {
        amazonPageDetected,
        prodDetailsFound: false,
        sectionsDiscovered: [],
        specificationTablesFound: 0,
        rowsExtracted: 0,
        collapsedSectionsInspected: 0,
        dynamicallyExpandedSections: 0,
        missingAttributesCount: 0,
        conflictingAttributesCount: 0,
        duplicateAttributesRemoved: 0,
        excludedFeedbackOrNoiseRows: 0,
        errors: [`Access restricted: ${accessRestriction}`],
      },
    };
  }

  // Stage 1: Core metadata + JSON-LD
  const attributeCandidates: RawAttributeCandidate[] = [];
  const specifications: Record<string, string> = {};
  const seenKeyVal = new Set<string>();
  const normKey = (v: string) => v.toLowerCase().replace(/[:：]+$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  let duplicateAttributesRemoved = 0;
  let excludedFeedbackOrNoiseRows = 0;
  let specificationTablesFound = 0;
  let rowsExtracted = 0;
  let collapsedSectionsInspected = 0;
  let dynamicallyExpandedSections = 0;
  let dynamicNodesObserved = 0;
  let skippedUnsafeControls = 0;
  let timedOut = false;
  const sectionsDiscovered: string[] = [];
  const discoveredSections: DiscoveredSection[] = [];
  const errors: string[] = [];

  const pushCandidate = (c: RawAttributeCandidate): 'added' | 'duplicate' | 'noise' | 'empty' => {
    const label = clean(c.rawName)?.replace(/[:：]+$/, '');
    const value = clean(c.rawValue);
    if (!label || !value) return 'empty';
    if (isNoisePair(label, value)) {
      excludedFeedbackOrNoiseRows += 1;
      return 'noise';
    }
    const sig = `${normKey(label)}::${normKey(value)}`;
    if (seenKeyVal.has(sig)) {
      duplicateAttributesRemoved += 1;
      return 'duplicate';
    }
    seenKeyVal.add(sig);
    attributeCandidates.push({...c, rawName: label, rawValue: value});
    if (!(label in specifications)) specifications[label] = value;
    return 'added';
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
                  pushCandidate({
                    rawName: n,
                    rawValue: v,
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
      ? ((Array.isArray(ldProduct.offers) ? ldProduct.offers[0] : ldProduct.offers) as Record<string, unknown>)
      : null;
  const ldAgg =
    ldProduct?.aggregateRating && typeof ldProduct.aggregateRating === 'object'
      ? (ldProduct.aggregateRating as Record<string, unknown>)
      : null;

  const title =
    firstText(['#productTitle', '#title span', 'h1#title', 'meta[property="og:title"]']) ??
    (typeof ldProduct?.name === 'string' ? clean(ldProduct.name) : null);

  let brandText = firstText(['#bylineInfo', 'tr.po-brand td.a-span9 span', 'a#brand']);
  if (brandText) {
    brandText = brandText.replace(/^(?:Visit the\s+|Brand:\s*)/i, '').replace(/\s+Store$/i, '').trim() || null;
  }
  if (!brandText && ldProduct?.brand) {
    if (typeof ldProduct.brand === 'string') brandText = clean(ldProduct.brand);
    else if (typeof ldProduct.brand === 'object') {
      brandText = clean((ldProduct.brand as Record<string, unknown>).name as string | undefined);
    }
  }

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
    const frac = firstText([
      '#corePriceDisplay_desktop_feature_div .priceToPay .a-price-fraction',
      '#corePrice_feature_div .priceToPay .a-price-fraction',
      '.a-price.priceToPay .a-price-fraction',
    ]);
    if (whole) priceText = `₹${whole.replace(/\.$/, '')}${frac ? `.${frac}` : ''}`;
  }
  if (!priceText && ldOffers?.price !== undefined) priceText = `₹${String(ldOffers.price)}`;

  const mrpText = firstText([
    '#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen',
    '#corePriceDisplay_desktop_feature_div .a-text-price .a-offscreen',
    '#corePrice_feature_div .basisPrice .a-offscreen',
    '#priceblock_listprice',
    '.basisPrice .a-text-price .a-offscreen',
  ]);
  const deliveryText = firstText([
    '#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE',
    '#mir-layout-DELIVERY_BLOCK-slot-SECONDARY_DELIVERY_MESSAGE_LARGE',
    '#deliveryBlockMessage',
    '#ddmDeliveryMessage',
    '#ourprice_shippingmessage',
  ]);
  let ratingText = firstText([
    '#acrPopover .a-icon-alt',
    '#averageCustomerReviews .a-icon-alt',
    'span[data-hook="rating-out-of-text"]',
    '#acrPopover',
  ]);
  if (!ratingText && ldAgg?.ratingValue !== undefined) ratingText = String(ldAgg.ratingValue);
  let reviewCountText = firstText(['#acrCustomerReviewText', 'span[data-hook="total-review-count"]']);
  if (!reviewCountText && ldAgg?.reviewCount !== undefined) reviewCountText = `${String(ldAgg.reviewCount)} ratings`;
  const availabilityText = firstText(['#availability span', '#availability', '#outOfStock']);
  const warrantyText = firstText(['#WARRANTY .icon-content span', '#icon-farm-container #WARRANTY', '#warranty_feature_div']);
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
  const breadcrumbsText = firstText(['#wayfinding-breadcrumbs_feature_div', '#wayfinding-breadcrumbs_container']);
  const landingImage = document.querySelector('#landingImage') as HTMLImageElement | null;
  let imageUrl =
    clean(landingImage?.getAttribute('data-old-hires')) ??
    clean(landingImage?.currentSrc) ??
    clean(landingImage?.getAttribute('src')) ??
    clean(document.querySelector('meta[property="og:image"]')?.getAttribute('content'));
  if (!imageUrl && typeof ldProduct?.image === 'string') imageUrl = clean(ldProduct.image);

  const selectedSize = firstText([
    '#variation_size_name .selection',
    '#native_dropdown_selected_size_name option[selected]',
    '#size_name_selection',
  ]);
  const selectedColor = firstText(['#variation_color_name .selection', '#variation_pattern_name .selection']);
  const selectedStyle = firstText(['#variation_style_name .selection']);

  pushStage(
    'initial_extraction',
    'Initial extraction',
    'completed',
    `Amazon page detected: ${amazonPageDetected ? 'yes' : 'no'}${title ? ` — "${title.slice(0, 48)}"` : ''}.`
  );

  // Stage 2 & passive #prodDetails + alternative tables + bullets pass
  const processedTables = new WeakSet<Element>();
  const prodDetails = document.querySelector('#prodDetails');
  const prodDetailsFound = Boolean(prodDetails);
  const emptyCollapsedHeaders: Array<{header: Element; content: Element | null; section: string; container: Element}> = [];

  const scanProdDetails = (afterExpansion: boolean) => {
    if (!prodDetails) return;
    const containers = Array.from(prodDetails.querySelectorAll('.a-expander-container'));
    for (const container of containers) {
      if (isFeedbackOrNoise(container)) {
        excludedFeedbackOrNoiseRows += 1;
        continue;
      }
      const headerEl = container.querySelector('.a-expander-header');
      const promptEl = container.querySelector('.a-expander-prompt') ?? headerEl ?? container.querySelector('h1, h2, h3, h4, h5');
      const contentEl = container.querySelector('.a-expander-content') ?? container;
      const heading = clean(promptEl?.textContent) ?? 'Product Details';
      if (NOISE_KEY_RE.test(heading) || /\bfeedback\b/i.test(heading)) {
        excludedFeedbackOrNoiseRows += 1;
        continue;
      }

      if (!sectionsDiscovered.includes(heading)) {
        sectionsDiscovered.push(heading);
      }

      const collapsed = isCollapsed(headerEl, contentEl);
      if (collapsed && !afterExpansion) collapsedSectionsInspected += 1;

      let secRows = 0;
      container.querySelectorAll('table.prodDetTable, table').forEach((table) => {
        if (processedTables.has(table)) return;
        if (isFeedbackOrNoise(table)) {
          excludedFeedbackOrNoiseRows += 1;
          return;
        }
        const rows = Array.from(table.querySelectorAll('tr'));
        if (rows.length === 0) {
          return;
        }
        processedTables.add(table);
        specificationTablesFound += 1;
        rows.forEach((row) => {
          if (isFeedbackOrNoise(row)) {
            excludedFeedbackOrNoiseRows += 1;
            return;
          }
          const pair = extractRowPair(row);
          if (!pair) return;
          const result = pushCandidate({
            rawName: pair.label,
            rawValue: pair.value,
            sourceSection: heading,
            method: afterExpansion ? 'expanded_section' : 'dom_table',
            afterExpansion: afterExpansion && !collapsed,
            hiddenContent: collapsed,
            visibilityState: collapsed ? 'hidden_or_clipped' : afterExpansion ? 'expanded_active' : 'visible',
          });
          if (result === 'added' || result === 'duplicate') {
            rowsExtracted += 1;
            secRows += 1;
          }
        });
      });

      if (!afterExpansion) {
        discoveredSections.push({
          id: `amz-sec-${discoveredSections.length + 1}`,
          label: heading,
          kind: 'accordion',
          selectorHint: '.a-expander-container',
          expanded: !collapsed,
          ...(collapsed && secRows > 0 ? {skippedReason: 'read directly from DOM without clicking'} : {}),
        });
        if (collapsed && secRows === 0 && headerEl) {
          emptyCollapsedHeaders.push({header: headerEl, content: contentEl, section: heading, container});
        }
      }
    }

    // Loose tables inside #prodDetails
    prodDetails.querySelectorAll('table.prodDetTable, table').forEach((table) => {
      if (processedTables.has(table)) return;
      if (isFeedbackOrNoise(table)) {
        excludedFeedbackOrNoiseRows += 1;
        return;
      }
      const rows = Array.from(table.querySelectorAll('tr'));
      if (rows.length === 0) return;
      processedTables.add(table);
      specificationTablesFound += 1;
      const collapsed = isCollapsed(null, table.closest('.a-expander-content') ?? table);
      rows.forEach((row) => {
        if (isFeedbackOrNoise(row)) {
          excludedFeedbackOrNoiseRows += 1;
          return;
        }
        const pair = extractRowPair(row);
        if (!pair) return;
        const result = pushCandidate({
          rawName: pair.label,
          rawValue: pair.value,
          sourceSection: 'Product Details',
          method: afterExpansion ? 'expanded_section' : 'dom_table',
          afterExpansion: afterExpansion && !collapsed,
          hiddenContent: collapsed,
          visibilityState: collapsed ? 'hidden_or_clipped' : 'visible',
        });
        if (result === 'added' || result === 'duplicate') rowsExtracted += 1;
      });
    });
  };

  scanProdDetails(false);

  // Fallback 2: Alternative Amazon tech spec tables outside #prodDetails
  const altTableSelectors = [
    '#productOverview_feature_div table',
    '#productDetails_techSpec_section_1',
    '#productDetails_techSpec_section_2',
    '#productDetails_detailBullets_sections1',
    '#productDetails_detailBullets_sections2',
    '#technicalSpecifications_section_1',
    '#technicalSpecifications_section_2',
    '#productDetails_feature_div table',
  ];
  for (const sel of altTableSelectors) {
    document.querySelectorAll(sel).forEach((table) => {
      if (processedTables.has(table)) return;
      if (prodDetails && prodDetails.contains(table)) return;
      if (isFeedbackOrNoise(table)) {
        excludedFeedbackOrNoiseRows += 1;
        return;
      }
      const rows = Array.from(table.querySelectorAll('tr'));
      if (rows.length === 0) return;
      processedTables.add(table);
      specificationTablesFound += 1;
      const collapsed = isCollapsed(null, table.closest('.a-expander-content'));
      const heading =
        clean(table.closest('.a-expander-container')?.querySelector('.a-expander-prompt')?.textContent) ??
        (table.closest('#productOverview_feature_div') ? 'Product Overview' : 'Technical Specifications');
      if (!sectionsDiscovered.includes(heading)) sectionsDiscovered.push(heading);

      rows.forEach((row) => {
        if (isFeedbackOrNoise(row)) {
          excludedFeedbackOrNoiseRows += 1;
          return;
        }
        const pair = extractRowPair(row);
        if (!pair) return;
        const result = pushCandidate({
          rawName: pair.label,
          rawValue: pair.value,
          sourceSection: heading,
          method: 'dom_table',
          afterExpansion: false,
          hiddenContent: collapsed,
          visibilityState: collapsed ? 'hidden_or_clipped' : 'visible',
        });
        if (result === 'added' || result === 'duplicate') rowsExtracted += 1;
      });
    });
  }

  // Fallback 3: Detail bullet lists
  document
    .querySelectorAll('#detailBullets_feature_div li .a-list-item, #detailBulletsWrapper_feature_div li .a-list-item')
    .forEach((item) => {
      if (isFeedbackOrNoise(item)) {
        excludedFeedbackOrNoiseRows += 1;
        return;
      }
      const keyEl = item.querySelector('.a-text-bold');
      if (!keyEl) return;
      const rawKey = clean(keyEl.textContent) ?? '';
      const full = clean(item.textContent) ?? '';
      if (!rawKey || !full.startsWith(rawKey)) return;
      const label = rawKey.replace(/[:：]+$/, '').trim();
      const value = full.slice(rawKey.length).replace(/^[:：\s]+/, '').trim();
      const result = pushCandidate({
        rawName: label,
        rawValue: value,
        sourceSection: 'Product Detail Bullets',
        method: 'dom_bullets',
        afterExpansion: false,
        hiddenContent: false,
        visibilityState: 'visible',
      });
      if (result === 'added' || result === 'duplicate') rowsExtracted += 1;
    });

  pushStage(
    'section_discovery',
    'Discovering expandable sections',
    'completed',
    `Discovered ${sectionsDiscovered.length} section(s) (${sectionsDiscovered.join(', ') || 'none'}), ${specificationTablesFound} table(s), ${collapsedSectionsInspected} collapsed section(s) inspected.`
  );

  // Stage 3: Fallback expansion ONLY for empty collapsed headers (never click already-populated/expanded headers)
  if (!skipInteraction && emptyCollapsedHeaders.length > 0) {
    for (const item of emptyCollapsedHeaders) {
      if (dynamicallyExpandedSections >= maxInteractions || Date.now() - startedAt >= maxDurationMs) {
        if (Date.now() - startedAt >= maxDurationMs) timedOut = true;
        break;
      }
      if (isUnsafe(item.header)) {
        skippedUnsafeControls += 1;
        continue;
      }
      const beforeNodes = dynamicNodesObserved;
      let observer: MutationObserver | null = null;
      try {
        const waitPromise = new Promise<void>((resolve) => {
          if (typeof MutationObserver !== 'function') {
            setTimeout(resolve, settleWaitMs);
            return;
          }
          let done = false;
          let idle: ReturnType<typeof setTimeout> | null = null;
          const finish = () => {
            if (done) return;
            done = true;
            if (idle) clearTimeout(idle);
            clearTimeout(cap);
            resolve();
          };
          const cap = setTimeout(finish, 500);
          idle = setTimeout(finish, settleWaitMs);
          observer = new MutationObserver((mutations) => {
            for (const m of mutations) {
              if (m.type === 'childList') dynamicNodesObserved += m.addedNodes.length;
              else if (m.type === 'attributes') dynamicNodesObserved += 1;
            }
            if (idle) clearTimeout(idle);
            idle = setTimeout(finish, Math.min(100, settleWaitMs));
          });
          observer.observe(item.container, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['aria-expanded', 'data-expanded', 'style', 'hidden', 'class'],
          });
        });
        (item.header as HTMLElement).click?.();
        await waitPromise;
        const expanded = !isCollapsed(item.header, item.content) || dynamicNodesObserved > beforeNodes;
        if (expanded) {
          dynamicallyExpandedSections += 1;
          const dEntry = discoveredSections.find((s) => s.label === item.section);
          if (dEntry) {
            dEntry.expanded = true;
            delete dEntry.skippedReason;
          }
        }
      } catch (err) {
        errors.push(`Failed to expand "${item.section}": ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        if (observer) (observer as MutationObserver).disconnect();
      }
    }
    scanProdDetails(true);
    pushStage(
      'section_expansion',
      'Expanding product details',
      dynamicallyExpandedSections > 0 ? 'completed' : 'skipped',
      `Dynamically expanded ${dynamicallyExpandedSections} empty collapsed section(s).`
    );
  } else {
    pushStage(
      'section_expansion',
      'Expanding product details',
      'skipped',
      'Specification tables were already present in the DOM; no unnecessary clicks performed.'
    );
  }

  pushStage(
    'loading_dynamic',
    'Loading additional information',
    dynamicNodesObserved > 0 ? 'completed' : 'skipped',
    `${dynamicNodesObserved} dynamic DOM update(s) observed.`
  );

  pushStage(
    'spec_extraction',
    'Extracting specifications',
    attributeCandidates.length > 0 ? 'completed' : 'skipped',
    `Extracted ${attributeCandidates.length} unique attribute(s) from ${specificationTablesFound} table(s) across ${sectionsDiscovered.join(', ') || 'fallback sections'}.`
  );

  const modelKey = Object.keys(specifications).find((key) =>
    /^(?:item\s+)?model\s*(?:number|name|id)?$/i.test(key.trim())
  );
  const modelNumber =
    (modelKey ? specifications[modelKey] ?? null : null) ??
    (typeof ldProduct?.mpn === 'string' ? clean(ldProduct.mpn) : null) ??
    (typeof ldProduct?.sku === 'string' ? clean(ldProduct.sku) : null) ??
    null;

  const amazonDiagnostics: AmazonExtractionDiagnostics = {
    amazonPageDetected,
    prodDetailsFound,
    sectionsDiscovered,
    specificationTablesFound,
    rowsExtracted,
    collapsedSectionsInspected,
    dynamicallyExpandedSections,
    missingAttributesCount: 0,
    conflictingAttributesCount: 0,
    duplicateAttributesRemoved,
    excludedFeedbackOrNoiseRows,
    errors,
  };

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
    selectedVariant:
      selectedSize || selectedColor || selectedStyle
        ? {size: selectedSize, color: selectedColor, style: selectedStyle, availability: availabilityText}
        : null,
    attributeCandidates,
    discoveredSections,
    interactionSummary: {
      maxInteractions,
      interactionsPerformed: dynamicallyExpandedSections,
      sectionsExpanded: dynamicallyExpandedSections,
      tabsActivated: 0,
      scrollSteps: 0,
      dynamicNodesObserved,
      durationMs: Date.now() - startedAt,
      timedOut,
      cancelled: false,
      skippedUnsafeControls,
    },
    stageLog,
    genericFallbackUsed: false,
    amazonDiagnostics,
  };
}
