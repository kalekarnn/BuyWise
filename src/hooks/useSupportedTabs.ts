import {useCallback, useEffect, useMemo, useState} from 'react';
import {
  focusBrowserTab,
  querySupportedTabs,
  subscribeToTabChanges,
  type ExtensionRuntimeMode,
} from '@/src/services/tabs';
import type {ProductTab, SkippedSiteTab} from '@/src/types/product';

export interface UseSupportedTabsResult {
  runtime: ExtensionRuntimeMode;
  products: ProductTab[];
  skippedTabs: SkippedSiteTab[];
  selectedTabIds: Set<number>;
  selectedProducts: ProductTab[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  toggleSelection: (tabId: number) => void;
  selectAll: () => void;
  clearSelection: () => void;
  openTab: (tab: ProductTab) => Promise<void>;
}

export function useSupportedTabs(): UseSupportedTabsResult {
  const [runtime, setRuntime] = useState<ExtensionRuntimeMode>('browser-preview');
  const [products, setProducts] = useState<ProductTab[]>([]);
  const [skippedTabs, setSkippedTabs] = useState<SkippedSiteTab[]>([]);
  const [selectedTabIds, setSelectedTabIds] = useState<Set<number>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTabs = useCallback(async () => {
    try {
      setError(null);
      const result = await querySupportedTabs();
      setRuntime(result.runtime);
      setProducts(result.products);
      setSkippedTabs(result.skippedTabs);

      // Drop selections for tabs that were closed or navigated off a product page.
      setSelectedTabIds((prev) => {
        const validIds = new Set(result.products.map((p) => p.tabId));
        const next = new Set<number>();
        for (const id of prev) {
          if (validIds.has(id)) {
            next.add(id);
          }
        }
        return next.size === prev.size ? prev : next;
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to read open shopping tabs.';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTabs();
    const unsubscribe = subscribeToTabChanges(() => {
      void loadTabs();
    });
    return unsubscribe;
  }, [loadTabs]);

  const toggleSelection = useCallback((tabId: number) => {
    setSelectedTabIds((prev) => {
      const next = new Set(prev);
      if (next.has(tabId)) {
        next.delete(tabId);
      } else {
        next.add(tabId);
      }
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    setSelectedTabIds(new Set(products.map((p) => p.tabId)));
  }, [products]);

  const clearSelection = useCallback(() => {
    setSelectedTabIds(new Set());
  }, []);

  const openTab = useCallback(async (tab: ProductTab) => {
    await focusBrowserTab(tab.tabId, tab.windowId);
  }, []);

  const selectedProducts = useMemo(
    () => products.filter((p) => selectedTabIds.has(p.tabId)),
    [products, selectedTabIds]
  );

  return {
    runtime,
    products,
    skippedTabs,
    selectedTabIds,
    selectedProducts,
    loading,
    error,
    refresh: loadTabs,
    toggleSelection,
    selectAll,
    clearSelection,
    openTab,
  };
}
