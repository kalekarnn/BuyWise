import type {Product, ProductTab} from '@/src/types/product';
import {formatInr} from '@/src/utils/currency';

function shortenTitle(title: string | null | undefined, max = 38): string {
  const cleaned = (title ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'the selected product';
  return cleaned.length <= max ? cleaned : `${cleaned.slice(0, max - 1).trim()}…`;
}

/**
 * Generates short, natural, user-facing action summaries for the live
 * activity timeline without exposing hidden model reasoning.
 */
export function buildToolActionSummary(
  toolName: string,
  args: Record<string, unknown>,
  context: {
    selectedTabs: ProductTab[];
    extractedByTabId: Map<number, Product>;
  }
): string {
  const tabId = typeof args.tabId === 'number' ? args.tabId : null;
  const tab = tabId !== null ? context.selectedTabs.find((t) => t.tabId === tabId) : undefined;
  const product = tabId !== null ? context.extractedByTabId.get(tabId) : undefined;
  const label = product?.title
    ? shortenTitle(product.title)
    : tab?.title
      ? shortenTitle(tab.title)
      : tab?.siteName ?? (tabId !== null ? `tab #${tabId}` : 'the selected tab');

  switch (toolName) {
    case 'list_shopping_tabs': {
      const site =
        args.siteFilter === 'amazon_in'
          ? 'Amazon India'
          : args.siteFilter === 'flipkart'
            ? 'Flipkart'
            : 'supported stores';
      return `Listing selected product tabs on ${site}.`;
    }
    case 'extract_product_details': {
      const store = tab?.siteName ? ` from ${tab.siteName}` : '';
      return `Extracting price, specs, and delivery details for ${label}${store}.`;
    }
    case 'deep_extract_product_details': {
      const store = tab?.siteName ? ` on ${tab.siteName}` : '';
      const attrs = Array.isArray(args.requiredAttributes)
        ? args.requiredAttributes
            .filter((s): s is string => typeof s === 'string')
            .slice(0, 3)
            .join(', ')
        : '';
      return `Running smart multi-stage extraction for ${label}${store}${attrs ? ` (checking ${attrs})` : ''}.`;
    }
    case 'inspect_product_specs': {
      const specs = Array.isArray(args.requiredSpecs)
        ? args.requiredSpecs
            .filter((s): s is string => typeof s === 'string')
            .slice(0, 3)
            .join(', ')
        : 'required specifications';
      return `Checking whether ${label} lists ${specs || 'the required specifications'}.`;
    }
    case 'calculate_total_cost': {
      const base =
        typeof args.priceInr === 'number' && Number.isFinite(args.priceInr)
          ? ` from ${formatInr(args.priceInr)}`
          : '';
      return `Calculating total cost in INR${base} and checking delivery fee completeness.`;
    }
    case 'compare_products': {
      const budget =
        typeof args.budgetInr === 'number' && Number.isFinite(args.budgetInr) && args.budgetInr > 0
          ? ` against your ${formatInr(args.budgetInr)} budget`
          : '';
      return `Comparing extracted products for factual differences${budget}.`;
    }
    case 'score_product_fit': {
      const preset = typeof args.presetId === 'string' ? args.presetId.replace(/_/g, ' ') : '';
      return `Scoring ${label} out of 100${preset ? ` for ${preset}` : ''} using verified specs and explicit weights.`;
    }
    case 'validate_recommendation': {
      const recTabId = typeof args.recommendedTabId === 'number' ? args.recommendedTabId : null;
      const recTab =
        recTabId !== null ? context.selectedTabs.find((t) => t.tabId === recTabId) : undefined;
      const recLabel = recTab ? shortenTitle(recTab.title) : recTabId !== null ? `tab #${recTabId}` : 'the proposed pick';
      return `Validating recommendation for ${recLabel} against extracted prices, specs, and budget.`;
    }
    default:
      return `Validating requested tool "${toolName}".`;
  }
}
