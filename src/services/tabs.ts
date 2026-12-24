import {ALL_HOST_MATCH_PATTERNS, isSupportedProductUrl} from '@/src/config/supportedSites';
import type {ProductTab, SkippedSiteTab} from '@/src/types/product';

export type ExtensionRuntimeMode = 'chrome-extension' | 'browser-preview';

export interface SupportedTabsQueryResult {
  runtime: ExtensionRuntimeMode;
  products: ProductTab[];
  skippedTabs: SkippedSiteTab[];
}

export function isChromeExtensionRuntime(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.runtime?.id === 'string' &&
    typeof chrome.tabs?.query === 'function'
  );
}

/**
 * Queries open tabs scoped strictly to declared host_permissions (amazon.in, flipkart.com).
 * Does not require the broad "tabs" permission.
 */
export async function querySupportedTabs(): Promise<SupportedTabsQueryResult> {
  if (!isChromeExtensionRuntime()) {
    return {
      runtime: 'browser-preview',
      products: [],
      skippedTabs: [],
    };
  }

  const tabs = await chrome.tabs.query({url: ALL_HOST_MATCH_PATTERNS});
  const products: ProductTab[] = [];
  const skippedTabs: SkippedSiteTab[] = [];

  for (const tab of tabs) {
    if (typeof tab.id !== 'number' || !tab.url) {
      continue;
    }

    const {site, isProductPage, productIdentifier} = isSupportedProductUrl(tab.url);
    if (!site) {
      continue;
    }

    const normalizedTitle = (tab.title ?? '').trim() || site.name;

    if (isProductPage) {
      products.push({
        tabId: tab.id,
        windowId: tab.windowId ?? 0,
        title: normalizedTitle,
        url: tab.url,
        siteId: site.id,
        siteName: site.name,
        productIdentifier,
        active: Boolean(tab.active),
        favIconUrl: tab.favIconUrl,
      });
    } else {
      skippedTabs.push({
        tabId: tab.id,
        title: normalizedTitle,
        url: tab.url,
        siteId: site.id,
        siteName: site.name,
        reason: 'Not a product detail page',
      });
    }
  }

  products.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    if (a.siteName !== b.siteName) return a.siteName.localeCompare(b.siteName);
    return a.title.localeCompare(b.title);
  });

  return {
    runtime: 'chrome-extension',
    products,
    skippedTabs,
  };
}

/**
 * Focuses an existing browser tab when the user clicks "Open tab" on a card.
 */
export async function focusBrowserTab(tabId: number, windowId?: number): Promise<void> {
  if (!isChromeExtensionRuntime()) {
    return;
  }
  await chrome.tabs.update(tabId, {active: true});
  if (typeof windowId === 'number' && windowId > 0 && chrome.windows?.update) {
    await chrome.windows.update(windowId, {focused: true});
  }
}

/**
 * Subscribes to Chrome tab lifecycle updates so the side panel refreshes automatically.
 */
export function subscribeToTabChanges(onChange: () => void): () => void {
  if (!isChromeExtensionRuntime()) {
    return () => {};
  }

  const handleUpdated = (
    _tabId: number,
    changeInfo: chrome.tabs.OnUpdatedInfo
  ) => {
    if (changeInfo.url || changeInfo.title || changeInfo.status === 'complete') {
      onChange();
    }
  };

  const handleCreated = () => onChange();
  const handleRemoved = () => onChange();
  const handleActivated = () => onChange();

  chrome.tabs.onUpdated.addListener(handleUpdated);
  chrome.tabs.onCreated.addListener(handleCreated);
  chrome.tabs.onRemoved.addListener(handleRemoved);
  chrome.tabs.onActivated.addListener(handleActivated);

  return () => {
    chrome.tabs.onUpdated.removeListener(handleUpdated);
    chrome.tabs.onCreated.removeListener(handleCreated);
    chrome.tabs.onRemoved.removeListener(handleRemoved);
    chrome.tabs.onActivated.removeListener(handleActivated);
  };
}
