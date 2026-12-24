import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {JSDOM} from 'jsdom';
import {detectProductCategory} from '../src/config/categories.ts';
import {runBuyWiseAgentLoop} from '../src/services/agent/agentLoop.ts';
import {
  canonicalizeAttributeName,
  normalizeAndDeduplicateAttributes,
  normalizeAttributeValue,
} from '../src/services/extractors/attributeNormalizer.ts';
import {deepExtractProductFromTab} from '../src/services/extractors/index.ts';
import {buildNormalizedProduct} from '../src/services/extractors/shared.ts';
import {getSiteSelectorConfig} from '../src/services/extractors/siteSelectors.ts';
import {runSmartDomExtractionInPage} from '../src/services/extractors/smartDomPipeline.ts';
import {deepExtractProductDetailsTool} from '../src/services/tools/deepExtractProductDetails.ts';
import {fail, ok} from '../src/services/tools/types.ts';
import type {AgentModelClient} from '../src/types/agent.ts';
import type {ProductTab} from '../src/types/product.ts';

async function withDom<T>(
  html: string,
  url: string,
  setup: (dom: JSDOM) => void | Promise<void>,
  fn: (dom: JSDOM) => Promise<T>
): Promise<T> {
  const dom = new JSDOM(html, {url, runScripts: 'dangerously', pretendToBeVisual: true});
  const win = dom.window;

  // Stub scrollTo so jsdom doesn't emit "Not implemented" noise
  win.scrollTo = () => {};
  if (!win.HTMLElement.prototype.scrollIntoView) {
    win.HTMLElement.prototype.scrollIntoView = () => {};
  }

  const saved = {
    window: (globalThis as Record<string, unknown>).window,
    document: (globalThis as Record<string, unknown>).document,
    location: (globalThis as Record<string, unknown>).location,
    Element: (globalThis as Record<string, unknown>).Element,
    HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
    HTMLButtonElement: (globalThis as Record<string, unknown>).HTMLButtonElement,
    HTMLAnchorElement: (globalThis as Record<string, unknown>).HTMLAnchorElement,
    HTMLInputElement: (globalThis as Record<string, unknown>).HTMLInputElement,
    HTMLDetailsElement: (globalThis as Record<string, unknown>).HTMLDetailsElement,
    Node: (globalThis as Record<string, unknown>).Node,
    MutationObserver: (globalThis as Record<string, unknown>).MutationObserver,
    Event: (globalThis as Record<string, unknown>).Event,
    getComputedStyle: (globalThis as Record<string, unknown>).getComputedStyle,
  };

  Object.assign(globalThis, {
    window: win,
    document: win.document,
    location: win.location,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    HTMLButtonElement: win.HTMLButtonElement,
    HTMLAnchorElement: win.HTMLAnchorElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLDetailsElement: win.HTMLDetailsElement,
    Node: win.Node,
    MutationObserver: win.MutationObserver,
    Event: win.Event,
    getComputedStyle: win.getComputedStyle.bind(win),
  });

  try {
    await setup(dom);
    return await fn(dom);
  } finally {
    Object.assign(globalThis, saved);
    win.close();
  }
}

describe('Smart Multi-Stage Product Extractor DOM fixtures', () => {
  it('1. extracts collapsed technical specifications on Amazon India after safe expansion', async () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Amazon.in: GalaxyBook Pro 14</title>
          <meta property="og:title" content="GalaxyBook Pro 14 Laptop" />
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Product",
              "name": "GalaxyBook Pro 14 Laptop",
              "brand": {"@type": "Brand", "name": "TechCore"},
              "sku": "GBP14-IN",
              "offers": {"price": "54999", "priceCurrency": "INR", "availability": "https://schema.org/InStock"}
            }
          </script>
        </head>
        <body>
          <div id="dp-container">
            <h1 id="productTitle">TechCore GalaxyBook Pro 14 Laptop (16GB RAM, 512GB SSD)</h1>
            <a id="bylineInfo">Visit the TechCore Store</a>
            <div id="corePriceDisplay_desktop_feature_div">
              <span class="priceToPay"><span class="a-offscreen">₹54,999</span></span>
              <span class="basisPrice"><span class="a-offscreen">₹69,999</span></span>
            </div>
            <div id="mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE">FREE delivery Tomorrow</div>
            <span id="acrPopover"><span class="a-icon-alt">4.5 out of 5 stars</span></span>
            <span id="acrCustomerReviewText">1,240 ratings</span>
            <div id="availability"><span>In stock</span></div>

            <div id="productDetails_feature_div">
              <button id="expand-tech-btn" type="button" aria-expanded="false" aria-controls="collapsed-tech-panel">
                Technical Specifications
              </button>
              <div id="collapsed-tech-panel" class="a-expander-content" style="display:none" hidden aria-hidden="true">
                <table id="productDetails_techSpec_section_1">
                  <tr><th>Processor</th><td>Intel Core i5-1340P</td></tr>
                  <tr><th>RAM Memory Installed Size</th><td>16GB</td></tr>
                  <tr><th>Hard Disk Size</th><td>512GB</td></tr>
                  <tr><th>Battery Life</th><td>14 hours</td></tr>
                </table>
              </div>
            </div>
          </div>
        </body>
      </html>
    `;

    const product = await withDom(
      html,
      'https://www.amazon.in/dp/B0SMART001',
      (dom) => {
        const btn = dom.window.document.getElementById('expand-tech-btn')!;
        const panel = dom.window.document.getElementById('collapsed-tech-panel')!;
        btn.addEventListener('click', () => {
          btn.setAttribute('aria-expanded', 'true');
          panel.removeAttribute('hidden');
          panel.setAttribute('aria-hidden', 'false');
          panel.style.display = 'block';
        });
      },
      async () => {
        const snapshot = await runSmartDomExtractionInPage(getSiteSelectorConfig('amazon_in'), {
          maxInteractions: 6,
          maxScrollSteps: 1,
          settleWaitMs: 30,
        });
        return buildNormalizedProduct({
          tabId: 101,
          site: 'amazon_in',
          siteName: 'Amazon India',
          snapshot,
          requiredAttributes: ['RAM', 'Storage', 'Processor'],
        });
      }
    );

    assert.equal(product.priceInr, 54999);
    assert.equal(product.mrpInr, 69999);
    assert.equal(product.deliveryFeeStatus, 'free');
    assert.equal(product.specifications.Processor, 'Intel Core i5-1340P');
    assert.equal(product.specifications.RAM, '16 GB');
    assert.equal(product.specifications.Storage, '512 GB');
    assert.ok(product.extractionReport);
    assert.ok(product.extractionReport.interactionSummary.sectionsExpanded >= 1);
    const ramAttr = product.extractionReport.attributes.find((a) => a.name === 'RAM');
    assert.ok(ramAttr);
    assert.equal(ramAttr.normalizedValue, '16 GB');
    assert.equal(ramAttr.originalValue, '16GB');
    assert.ok(
      ramAttr.verificationStatus === 'extracted_after_expansion' ||
        ramAttr.verificationStatus === 'inferred_normalization'
    );
  });

  it('2. extracts Flipkart expandable specifications after clicking Read More / Specifications button', async () => {
    const html = `
      <!doctype html>
      <html>
        <head><title>Flipkart: AirPulse X9 5G</title></head>
        <body>
          <div class="_1YokD2">
            <h1><span class="VU-ZEz">AirPulse X9 5G Smartphone</span></h1>
            <span class="G6XhRU">AirPulse</span>
            <div class="Nx9bqj CxhGGd">₹22,999</div>
            <div class="yRaY8j A6+E6v">₹27,999</div>
            <div class="_3XINqE">Free delivery</div>
            <div class="XQDdHH">4.3</div>
            <span class="Wphh3N">2,100 Ratings & 310 Reviews</span>
            <div class="Z8JjpR">In Stock</div>
            <button id="fk-read-more" type="button">Read More Specifications</button>
            <div id="fk-spec-container" class="_3k-BhJ" hidden aria-hidden="true">
              <table class="_14cfVK">
                <tr><td>Battery Capacity</td><td>5000mAh</td></tr>
                <tr><td>Screen Size</td><td>6.7 inch AMOLED</td></tr>
                <tr><td>RAM</td><td>8GB</td></tr>
                <tr><td>Warranty Summary</td><td>1 Year Manufacturer Warranty</td></tr>
              </table>
            </div>
          </div>
        </body>
      </html>
    `;

    const product = await withDom(
      html,
      'https://www.flipkart.com/airpulse-x9-5g/p/itm123',
      (dom) => {
        const btn = dom.window.document.getElementById('fk-read-more')!;
        const box = dom.window.document.getElementById('fk-spec-container')!;
        btn.addEventListener('click', () => {
          box.removeAttribute('hidden');
          box.setAttribute('aria-hidden', 'false');
        });
      },
      async () => {
        const snapshot = await runSmartDomExtractionInPage(getSiteSelectorConfig('flipkart'), {
          maxInteractions: 6,
          maxScrollSteps: 1,
          settleWaitMs: 30,
        });
        return buildNormalizedProduct({
          tabId: 102,
          site: 'flipkart',
          siteName: 'Flipkart',
          snapshot,
        });
      }
    );

    assert.equal(product.priceInr, 22999);
    assert.equal(product.specifications.Battery, '5000 mAh');
    assert.equal(product.specifications.RAM, '8 GB');
    assert.ok(product.extractionReport);
    assert.ok(product.extractionReport.interactionSummary.sectionsExpanded >= 1);
    assert.equal(product.reviewCount, 310);
  });

  it('3. extracts clothing size and fabric details across [role="tab"] tabs', async () => {
    const html = `
      <!doctype html>
      <html>
        <head><title>Cotton Linen Casual Shirt</title></head>
        <body>
          <main id="dp-container">
            <h1 id="productTitle">LoomCraft Regular Fit Cotton Linen Shirt</h1>
            <div id="corePriceDisplay_desktop_feature_div">
              <span class="priceToPay"><span class="a-offscreen">₹1,499</span></span>
            </div>
            <div role="tablist">
              <button id="tab-overview" role="tab" aria-selected="true" aria-controls="panel-overview">Overview</button>
              <button id="tab-fabric" role="tab" aria-selected="false" aria-controls="panel-fabric">Fabric & Care</button>
              <button id="tab-size" role="tab" aria-selected="false" aria-controls="panel-size">Size & Fit</button>
            </div>
            <div id="panel-overview" role="tabpanel">
              <table><tr><th>Pattern</th><td>Solid</td></tr></table>
            </div>
            <div id="panel-fabric" role="tabpanel" hidden aria-hidden="true">
              <table>
                <tr><th>Fabric</th><td>70% Cotton, 30% Linen</td></tr>
                <tr><th>Care instructions</th><td>Machine wash cold</td></tr>
              </table>
            </div>
            <div id="panel-size" role="tabpanel" hidden aria-hidden="true">
              <table>
                <tr><th>Size</th><td>L</td></tr>
                <tr><th>Fit</th><td>Regular Fit</td></tr>
              </table>
            </div>
          </main>
        </body>
      </html>
    `;

    const product = await withDom(
      html,
      'https://www.amazon.in/dp/B0SHIRT01',
      (dom) => {
        const tabs = [
          ['tab-fabric', 'panel-fabric'],
          ['tab-size', 'panel-size'],
        ];
        for (const [tId, pId] of tabs) {
          const t = dom.window.document.getElementById(tId)!;
          const p = dom.window.document.getElementById(pId)!;
          t.addEventListener('click', () => {
            t.setAttribute('aria-selected', 'true');
            p.removeAttribute('hidden');
            p.setAttribute('aria-hidden', 'false');
          });
        }
      },
      async () => {
        const snapshot = await runSmartDomExtractionInPage(getSiteSelectorConfig('amazon_in'), {
          maxInteractions: 6,
          maxScrollSteps: 1,
          settleWaitMs: 30,
        });
        return buildNormalizedProduct({
          tabId: 103,
          site: 'amazon_in',
          siteName: 'Amazon India',
          snapshot,
        });
      }
    );

    assert.equal(product.detectedCategory, 'clothing');
    assert.equal(product.specifications.Fabric, '70% Cotton, 30% Linen');
    assert.equal(product.specifications.Fit, 'Regular Fit');
    assert.equal(product.specifications['Care instructions'], 'Machine wash cold');
    assert.ok(product.extractionReport);
    assert.ok(product.extractionReport.interactionSummary.tabsActivated >= 2);
  });

  it('4. detects conflicting footwear sole/material values without silently discarding either', async () => {
    const html = `
      <!doctype html>
      <html>
        <head><title>StrideX Running Shoes</title></head>
        <body>
          <div id="dp-container">
            <h1 id="productTitle">StrideX Velocity Running Shoes (UK 9)</h1>
            <div id="corePriceDisplay_desktop_feature_div">
              <span class="priceToPay"><span class="a-offscreen">₹2,899</span></span>
            </div>
            <div id="productOverview_feature_div">
              <table>
                <tr><td>Upper Material</td><td>Breathable Mesh</td></tr>
                <tr><td>Sole Material</td><td>EVA Foam</td></tr>
                <tr><td>Closure Type</td><td>Lace-Up</td></tr>
              </table>
            </div>
            <button id="shoe-specs-btn" type="button" aria-expanded="false" aria-controls="shoe-specs-panel">
              Product Details
            </button>
            <div id="shoe-specs-panel" hidden aria-hidden="true">
              <table id="productDetails_techSpec_section_1">
                <tr><th>Sole Material</th><td>Carbon Rubber</td></tr>
                <tr><th>Ideal For</th><td>Road Running</td></tr>
              </table>
            </div>
          </div>
        </body>
      </html>
    `;

    const product = await withDom(
      html,
      'https://www.amazon.in/dp/B0SHOE01',
      (dom) => {
        const btn = dom.window.document.getElementById('shoe-specs-btn')!;
        const panel = dom.window.document.getElementById('shoe-specs-panel')!;
        btn.addEventListener('click', () => {
          btn.setAttribute('aria-expanded', 'true');
          panel.removeAttribute('hidden');
          panel.setAttribute('aria-hidden', 'false');
        });
      },
      async () => {
        const snapshot = await runSmartDomExtractionInPage(getSiteSelectorConfig('amazon_in'), {
          maxInteractions: 6,
          maxScrollSteps: 1,
          settleWaitMs: 30,
        });
        return buildNormalizedProduct({
          tabId: 104,
          site: 'amazon_in',
          siteName: 'Amazon India',
          snapshot,
        });
      }
    );

    assert.equal(product.detectedCategory, 'footwear');
    assert.equal(product.specifications.Material, 'Breathable Mesh');
    assert.equal(product.specifications.Closure, 'Lace-Up');
    assert.ok(product.extractionReport);
    const soleConflict = product.extractionReport.conflicts.find((c) => c.attributeName === 'Sole');
    assert.ok(soleConflict, 'Expected Sole conflict to be preserved');
    assert.equal(soleConflict.values.length, 2);
    const soleAttr = product.extractionReport.attributes.find((a) => a.name === 'Sole');
    assert.equal(soleAttr?.verificationStatus, 'conflicting_information');
    assert.equal(soleAttr?.confidence, 'low');
    assert.ok(product.extractionReport.errors.some((e) => /conflicting/i.test(e)));
  });

  it('5. extracts already-visible specifications with zero unnecessary clicks', async () => {
    const html = `
      <!doctype html>
      <html>
        <head><title>Stainless Steel Electric Kettle</title></head>
        <body>
          <div id="dp-container">
            <h1 id="productTitle">BoilEase 1.5L Stainless Steel Electric Kettle</h1>
            <div id="corePriceDisplay_desktop_feature_div">
              <span class="priceToPay"><span class="a-offscreen">₹899</span></span>
            </div>
            <table id="productDetails_techSpec_section_1">
              <tr><th>Capacity</th><td>1.5 L</td></tr>
              <tr><th>Material</th><td>Stainless Steel</td></tr>
              <tr><th>Dimensions</th><td>20 x 16 x 22 cm</td></tr>
            </table>
          </div>
        </body>
      </html>
    `;

    const product = await withDom(
      html,
      'https://www.amazon.in/dp/B0KETTLE01',
      () => {},
      async () => {
        const snapshot = await runSmartDomExtractionInPage(getSiteSelectorConfig('amazon_in'), {
          maxInteractions: 6,
          maxScrollSteps: 1,
          settleWaitMs: 30,
        });
        return buildNormalizedProduct({
          tabId: 105,
          site: 'amazon_in',
          siteName: 'Amazon India',
          snapshot,
        });
      }
    );

    assert.equal(product.detectedCategory, 'home');
    assert.equal(product.specifications.Capacity, '1.5 L');
    assert.equal(product.specifications.Material, 'Stainless Steel');
    assert.ok(product.extractionReport);
    assert.equal(product.extractionReport.interactionSummary.sectionsExpanded, 0);
    assert.equal(product.extractionReport.interactionSummary.tabsActivated, 0);
  });

  it('6. captures dynamically loaded content triggered on scroll via MutationObserver', async () => {
    const html = `
      <!doctype html>
      <html>
        <head><title>Lazy Loaded Laptop</title></head>
        <body>
          <div id="dp-container">
            <h1 id="productTitle">AeroSlim 14 Laptop</h1>
            <div id="corePriceDisplay_desktop_feature_div">
              <span class="priceToPay"><span class="a-offscreen">₹49,990</span></span>
            </div>
            <div id="lazy-spec-mount"></div>
          </div>
        </body>
      </html>
    `;

    const product = await withDom(
      html,
      'https://www.amazon.in/dp/B0LAZY01',
      (dom) => {
        Object.defineProperty(dom.window.document.body, 'scrollHeight', {
          value: 1400,
          configurable: true,
        });
        let loaded = false;
        dom.window.addEventListener('scroll', () => {
          if (loaded) return;
          loaded = true;
          const mount = dom.window.document.getElementById('lazy-spec-mount')!;
          setTimeout(() => {
            mount.innerHTML = `
              <table id="productDetails_techSpec_section_1">
                <tr><th>Processor</th><td>Ryzen 5 7530U</td></tr>
                <tr><th>Weight</th><td>1.24 kg</td></tr>
              </table>
            `;
          }, 15);
        });
      },
      async () => {
        const snapshot = await runSmartDomExtractionInPage(getSiteSelectorConfig('amazon_in'), {
          maxInteractions: 4,
          maxScrollSteps: 2,
          settleWaitMs: 60,
        });
        return buildNormalizedProduct({
          tabId: 106,
          site: 'amazon_in',
          siteName: 'Amazon India',
          snapshot,
        });
      }
    );

    assert.equal(product.specifications.Processor, 'Ryzen 5 7530U');
    assert.equal(product.specifications.Weight, '1.24 kg');
    assert.ok(product.extractionReport);
    assert.ok(product.extractionReport.interactionSummary.dynamicNodesObserved > 0);
  });

  it('7. rejects unsupported shopping sites in deepExtractProductFromTab and supports generic fallback DOM', async () => {
    // 7a: Generic DOM fallback succeeds when site selectors miss
    const genericHtml = `
      <!doctype html>
      <html>
        <head>
          <title>Example Store: Yoga Mat</title>
          <meta property="og:title" content="ProGrip Eco Yoga Mat 6mm" />
          <meta property="product:price:amount" content="1299" />
        </head>
        <body>
          <main>
            <h1 itemprop="name">ProGrip Eco Yoga Mat 6mm</h1>
            <span itemprop="price">₹1,299</span>
            <dl>
              <dt>Material</dt><dd>TPE Foam</dd>
              <dt>Dimensions</dt><dd>183 x 61 cm</dd>
              <dt>Intended use</dt><dd>Yoga and Pilates</dd>
            </dl>
          </main>
        </body>
      </html>
    `;

    const genericProduct = await withDom(
      genericHtml,
      'https://example-shop.test/yoga-mat',
      () => {},
      async () => {
        const snapshot = await runSmartDomExtractionInPage(getSiteSelectorConfig('generic'), {
          maxInteractions: 3,
          maxScrollSteps: 1,
          settleWaitMs: 25,
        });
        return buildNormalizedProduct({
          tabId: 107,
          site: 'amazon_in',
          siteName: 'Generic Product Page',
          snapshot,
        });
      }
    );

    assert.equal(genericProduct.title, 'ProGrip Eco Yoga Mat 6mm');
    assert.equal(genericProduct.priceInr, 1299);
    assert.equal(genericProduct.detectedCategory, 'sports');
    assert.equal(genericProduct.specifications.Material, 'TPE Foam');
    assert.ok(genericProduct.extractionReport?.genericFallbackUsed);

    // 7b: deepExtractProductFromTab refuses unsupported domains outside extension host permissions
    const prevChrome = (globalThis as Record<string, unknown>).chrome;
    (globalThis as Record<string, unknown>).chrome = {
      runtime: {id: 'test-ext'},
      scripting: {executeScript: async () => []},
      tabs: {
        query: async () => [],
        get: async (id: number) => ({
          id,
          url: 'https://www.unsupported-store.example/item/123',
          title: 'Unsupported Store Item',
        }),
      },
    };
    try {
      const outcome = await deepExtractProductFromTab(999);
      assert.equal(outcome.ok, false);
      if (!outcome.ok) {
        assert.equal(outcome.failure.code, 'UNSUPPORTED_PAGE');
      }
    } finally {
      (globalThis as Record<string, unknown>).chrome = prevChrome;
    }
  });
});

describe('Safety restrictions, CAPTCHA, and interaction caps', () => {
  it('never clicks Add to Cart, Buy Now, Checkout, Sign In, or form submit controls', async () => {
    const clicked: string[] = [];
    const html = `
      <!doctype html>
      <html>
        <head><title>Safe Test Product</title></head>
        <body>
          <div id="dp-container">
            <h1 id="productTitle">SafeCheck Bluetooth Speaker</h1>
            <div id="corePriceDisplay_desktop_feature_div">
              <span class="priceToPay"><span class="a-offscreen">₹3,499</span></span>
            </div>
            <button id="btn-cart" type="button" aria-expanded="false">Add to Cart</button>
            <button id="btn-buy" type="button" aria-expanded="false">Buy Now</button>
            <button id="btn-checkout" type="button" aria-expanded="false">Proceed to Checkout</button>
            <button id="btn-login" type="button" aria-expanded="false">Sign in to view</button>
            <form><button id="btn-submit" type="submit" aria-expanded="false">Specifications</button></form>
            <button id="btn-safe" type="button" aria-expanded="false" aria-controls="safe-panel">Show Specifications</button>
            <div id="safe-panel" hidden aria-hidden="true">
              <table id="productDetails_techSpec_section_1">
                <tr><th>Battery Life</th><td>12 hours</td></tr>
              </table>
            </div>
          </div>
        </body>
      </html>
    `;

    const snapshot = await withDom(
      html,
      'https://www.amazon.in/dp/B0SAFE01',
      (dom) => {
        for (const id of ['btn-cart', 'btn-buy', 'btn-checkout', 'btn-login', 'btn-submit']) {
          dom.window.document.getElementById(id)!.addEventListener('click', () => clicked.push(id));
        }
        const safeBtn = dom.window.document.getElementById('btn-safe')!;
        const safePanel = dom.window.document.getElementById('safe-panel')!;
        safeBtn.addEventListener('click', () => {
          clicked.push('btn-safe');
          safeBtn.setAttribute('aria-expanded', 'true');
          safePanel.removeAttribute('hidden');
          safePanel.setAttribute('aria-hidden', 'false');
        });
      },
      async () =>
        runSmartDomExtractionInPage(getSiteSelectorConfig('amazon_in'), {
          maxInteractions: 10,
          maxScrollSteps: 0,
          settleWaitMs: 30,
        })
    );

    assert.deepEqual(clicked, ['btn-safe']);
    assert.ok((snapshot.interactionSummary?.skippedUnsafeControls ?? 0) >= 4);
  });

  it('detects CAPTCHA and login walls without bypassing them', async () => {
    const captchaHtml = `
      <!doctype html>
      <html>
        <head><title>Robot Check</title></head>
        <body>
          <form action="/errors/validateCaptcha">
            <input id="captchacharacters" />
            <p>Enter the characters you see below</p>
          </form>
        </body>
      </html>
    `;
    const captchaSnap = await withDom(
      captchaHtml,
      'https://www.amazon.in/dp/B0CAP01',
      () => {},
      async () => runSmartDomExtractionInPage(getSiteSelectorConfig('amazon_in'))
    );
    assert.equal(captchaSnap.accessRestriction, 'captcha');

    const loginHtml = `
      <!doctype html>
      <html>
        <head><title>Sign in</title></head>
        <body><form name="signIn"><input type="password" /></form></body>
      </html>
    `;
    const loginSnap = await withDom(
      loginHtml,
      'https://www.amazon.in/ap/signin',
      () => {},
      async () => runSmartDomExtractionInPage(getSiteSelectorConfig('amazon_in'))
    );
    assert.equal(loginSnap.accessRestriction, 'login');
  });
});

describe('Attribute normalization, categories, tool validation, and agent integration', () => {
  it('canonicalizes aliases, normalizes units, and detects beauty & sports categories', () => {
    assert.deepEqual(canonicalizeAttributeName('RAM Memory Installed Size'), {
      name: 'RAM',
      mappedFromAlias: true,
    });
    assert.deepEqual(normalizeAttributeValue('5000mAh'), {
      value: '5000 mAh',
      unitNormalized: true,
    });
    assert.equal(
      detectProductCategory({
        title: 'Minimalist SPF 50 Sunscreen Gel Serum for Oily Skin 50g',
        url: 'https://www.amazon.in/dp/B0BEAUTY1',
      }),
      'beauty'
    );
    assert.equal(
      detectProductCategory({
        title: 'ProFlex Adjustable Dumbbells 20kg Pair Home Gym Set',
        url: 'https://www.flipkart.com/proflex-dumbbells/p/itm9',
      }),
      'sports'
    );

    const normalized = normalizeAndDeduplicateAttributes({
      candidates: [
        {
          rawName: 'Installed RAM',
          rawValue: '8GB',
          sourceSection: 'Overview Table',
          method: 'dom_table',
          afterExpansion: false,
        },
      ],
      sourceUrl: 'https://www.amazon.in/dp/B0NORM1',
      category: 'electronics',
      requiredAttributes: ['Battery'],
      extractedAt: '2026-12-24T00:00:00.000Z',
    });

    const ram = normalized.attributes.find((a) => a.name === 'RAM');
    assert.equal(ram?.normalizedValue, '8 GB');
    assert.equal(ram?.originalValue, '8GB');
    assert.equal(ram?.verificationStatus, 'verified_visible');

    const fallbackNorm = normalizeAndDeduplicateAttributes({
      candidates: [
        {
          rawName: 'Storage',
          rawValue: '256GB',
          sourceSection: 'Generic semantic fallback',
          method: 'generic_fallback',
          afterExpansion: false,
        },
      ],
      sourceUrl: 'https://www.amazon.in/dp/B0NORM1',
      category: 'electronics',
      requiredAttributes: [],
      extractedAt: '2026-12-24T00:00:00.000Z',
    });
    assert.equal(
      fallbackNorm.attributes.find((a) => a.name === 'Storage')?.verificationStatus,
      'inferred_normalization'
    );

    const battery = normalized.attributes.find((a) => a.name === 'Battery');
    assert.equal(battery?.verificationStatus, 'not_found');
    assert.equal(battery?.normalizedValue, null);
  });

  it('validates deep_extract_product_details input and integrates with runBuyWiseAgentLoop', async () => {
    const badRes = await deepExtractProductDetailsTool.execute({tabId: -5});
    assert.equal(badRes.ok, false);
    if (!badRes.ok) {
      assert.equal(badRes.error.code, 'INVALID_INPUT');
    }

    const tabs: ProductTab[] = [
      {
        tabId: 11,
        windowId: 1,
        active: true,
        title: 'Phone Alpha',
        url: 'https://www.amazon.in/dp/B0ALPHA1',
        siteId: 'amazon_in',
        siteName: 'Amazon India',
        productIdentifier: 'B0ALPHA1',
      },
      {
        tabId: 22,
        windowId: 1,
        active: false,
        title: 'Phone Beta',
        url: 'https://www.flipkart.com/phone-beta/p/itm22',
        siteId: 'flipkart',
        siteName: 'Flipkart',
        productIdentifier: 'itm22',
      },
    ];

    let callTurn = 0;
    const mockModel: AgentModelClient = {
      async createTurn() {
        callTurn += 1;
        if (callTurn === 1) {
          return {
            id: 'turn-1',
            model: 'mock-flash',
            status: 'completed',
            outputText: null,
            steps: [
              {
                type: 'function_call',
                id: 'fc-deep-1',
                name: 'deep_extract_product_details',
                arguments: {tabId: 11, requiredAttributes: ['RAM', 'Battery']},
              },
              {
                type: 'function_call',
                id: 'fc-deep-bad',
                name: 'deep_extract_product_details',
                arguments: {tabId: 999},
              },
            ],
          };
        }
        const jsonText = JSON.stringify({
          recommendedTabId: 11,
          recommendedTitle: 'Phone Alpha',
          siteName: 'Amazon India',
          headline: 'Phone Alpha meets your budget with verified 16 GB RAM and 5000 mAh battery.',
          summary:
            'Phone Alpha was extracted via the smart multi-stage pipeline with verified price, free delivery, 16 GB RAM, and 5000 mAh battery under your ₹25,000 budget.',
          budgetStatus: 'within_budget',
          costConfidence: 'complete',
          keyReasons: ['16 GB RAM and 5000 mAh battery extracted via smart pipeline.'],
          tradeOffs: ['Only one tab was extracted in this test scenario.'],
          missingDataCaveats: ['Second tab was not compared in this unit test.'],
          confidenceNote: 'Medium confidence because only one tab was extracted.',
        });
        return {
          id: 'turn-2',
          model: 'mock-flash',
          status: 'completed',
          outputText: jsonText,
          steps: [
            {
              type: 'model_output',
              text: jsonText,
            },
          ],
        };
      },
    };

    const result = await runBuyWiseAgentLoop({
      selectedTabs: tabs,
      budgetInr: 25000,
      preferencesText: 'Best battery life',
      modelClient: mockModel,
      deepExtractProductDetailsOverride: async (input) => {
        if (input.tabId !== 11) {
          return fail('TAB_NOT_FOUND', 'Tab not found.');
        }
        const product = buildNormalizedProduct({
          tabId: 11,
          site: 'amazon_in',
          siteName: 'Amazon India',
          snapshot: {
            url: 'https://www.amazon.in/dp/B0ALPHA1',
            pageTitle: 'Phone Alpha',
            title: 'Phone Alpha',
            modelNumber: 'PA-1',
            priceText: '₹19,999',
            mrpText: '₹24,999',
            deliveryText: 'FREE delivery',
            ratingText: '4.4 out of 5 stars',
            reviewCountText: '500 ratings',
            availabilityText: 'In stock',
            specifications: {RAM: '16GB', Battery: '5000mAh'},
            warrantyText: '1 Year Warranty',
            imageUrl: null,
            accessRestriction: null,
            attributeCandidates: [
              {
                rawName: 'RAM',
                rawValue: '16GB',
                sourceSection: 'Technical Specifications',
                method: 'dom_table',
                afterExpansion: true,
              },
              {
                rawName: 'Battery',
                rawValue: '5000mAh',
                sourceSection: 'Technical Specifications',
                method: 'dom_table',
                afterExpansion: true,
              },
            ],
          },
          requiredAttributes: input.requiredAttributes,
        });
        return ok({
          product,
          report: product.extractionReport!,
          attributes: product.extractionReport!.attributes,
          discoveredSections: product.extractionReport!.discoveredSections,
          interactionSummary: product.extractionReport!.interactionSummary,
          stageLog: product.extractionReport!.stageLog,
          missingFields: product.extractionReport!.missingFields,
          conflicts: product.extractionReport!.conflicts,
          confidence: product.extractionReport!.confidence,
          genericFallbackUsed: product.extractionReport!.genericFallbackUsed,
          errors: product.extractionReport!.errors,
        });
      },
    });

    assert.equal(result.status, 'completed', result.errorMessage ?? '');
    assert.ok(result.extractionReportsByTabId[11]);
    assert.equal(result.extractionReportsByTabId[11].attributes.some((a) => a.name === 'RAM'), true);
  });
});
