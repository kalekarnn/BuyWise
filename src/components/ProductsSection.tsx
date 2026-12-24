import {AlertCircle, RefreshCw, SearchX} from 'lucide-react';
import type {PreferencePresetId, ScoringWeights} from '@/src/config/preferencePresets';
import {SUPPORTED_SITES} from '@/src/config/supportedSites';
import type {ExtensionRuntimeMode} from '@/src/services/tabs';
import type {ProductCategory, ProductTab, SkippedSiteTab} from '@/src/types/product';
import {BudgetPreferencesForm} from './BudgetPreferencesForm';
import {ProductTabCard} from './ProductTabCard';

interface ProductsSectionProps {
  runtime: ExtensionRuntimeMode;
  products: ProductTab[];
  skippedTabs: SkippedSiteTab[];
  selectedTabIds: Set<number>;
  loading: boolean;
  error: string | null;
  categoryOverride: ProductCategory | 'auto';
  detectedCategory: ProductCategory;
  budgetInput: string;
  preferencesText: string;
  presetId: PreferencePresetId;
  weights: ScoringWeights;
  customPrioritiesInput: string;
  onCategoryOverrideChange: (value: ProductCategory | 'auto') => void;
  onBudgetChange: (rawDigits: string) => void;
  onPreferencesChange: (text: string) => void;
  onPresetChange: (presetId: PreferencePresetId, suggestedWeights?: ScoringWeights, hint?: string) => void;
  onWeightChange: (key: keyof ScoringWeights, value: number) => void;
  onCustomPrioritiesChange: (text: string) => void;
  onRefresh: () => void;
  onToggleSelection: (tabId: number) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onOpenTab: (tab: ProductTab) => void;
}

export function ProductsSection({
  runtime,
  products,
  skippedTabs,
  selectedTabIds,
  loading,
  error,
  categoryOverride,
  detectedCategory,
  budgetInput,
  preferencesText,
  presetId,
  weights,
  customPrioritiesInput,
  onCategoryOverrideChange,
  onBudgetChange,
  onPreferencesChange,
  onPresetChange,
  onWeightChange,
  onCustomPrioritiesChange,
  onRefresh,
  onToggleSelection,
  onSelectAll,
  onClearSelection,
  onOpenTab,
}: ProductsSectionProps) {
  const allSelected = products.length > 0 && selectedTabIds.size === products.length;
  const isBrowserPreview = runtime === 'browser-preview';

  return (
    <div className="space-y-5">
      <section aria-labelledby="open-tabs-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2
              id="open-tabs-heading"
              className="text-[13px] font-semibold tracking-[0.01em] text-[#E6EDF7]"
            >
              Open product tabs
            </h2>
            <p className="mt-0.5 text-[12px] text-[#7D92AE]">
              {isBrowserPreview
                ? 'Live tab scanning activates inside Chrome'
                : products.length === 0
                  ? 'Amazon India · Flipkart'
                  : `${products.length} supported ${products.length === 1 ? 'tab' : 'tabs'} · ${selectedTabIds.size} selected`}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {products.length > 1 ? (
              <button
                type="button"
                onClick={allSelected ? onClearSelection : onSelectAll}
                className="text-[12px] font-medium text-[#94A6BE] hover:text-[#2DD4BF] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:text-[#2DD4BF]"
              >
                {allSelected ? 'Clear all' : 'Select all'}
              </button>
            ) : null}

            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh open product tabs"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E2F4F] bg-[#111C32] text-[#A3B5CC] transition-colors duration-150 hover:border-[#2A4068] hover:text-[#2DD4BF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-950/25 p-3.5 text-[12.5px] leading-[1.45] text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
            <div>
              <p className="font-medium text-rose-100">Could not read open tabs</p>
              <p className="mt-0.5 text-rose-200/80">{error}</p>
            </div>
          </div>
        ) : null}

        {loading ? (
          <div className="space-y-2.5" aria-busy="true" aria-label="Scanning open tabs">
            {[0, 1].map((key) => (
              <div
                key={key}
                className="h-[104px] rounded-xl border border-[#1E2F4F] bg-[#111C32]/70 p-3.5"
              >
                <div className="flex items-start gap-3">
                  <div className="h-5 w-5 rounded-md bg-[#1B2B47]" />
                  <div className="flex-1 space-y-2.5">
                    <div className="h-3.5 w-4/5 rounded bg-[#1B2B47]" />
                    <div className="h-3 w-1/2 rounded bg-[#182640]" />
                    <div className="h-3 w-2/3 rounded bg-[#152138]" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : products.length > 0 ? (
          <div className="space-y-2.5">
            {products.map((tab) => (
              <ProductTabCard
                key={tab.tabId}
                tab={tab}
                selected={selectedTabIds.has(tab.tabId)}
                onToggle={onToggleSelection}
                onOpenTab={onOpenTab}
              />
            ))}
          </div>
        ) : isBrowserPreview ? (
          <div className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-4">
            <div className="flex items-start gap-3">
              <SearchX className="mt-0.5 h-4 w-4 shrink-0 text-[#5EEAD4]" aria-hidden="true" />
              <div className="space-y-1.5">
                <p className="text-[13px] font-medium text-[#E6EDF7]">
                  No live browser tabs in web preview
                </p>
                <p className="text-[12.5px] leading-[1.55] text-[#94A6BE]">
                  BuyWise Agent does not fabricate sample products. Build the extension and load{' '}
                  <span className="font-mono text-[11.5px] text-[#CBD5E1]">chrome-extension/</span>{' '}
                  in{' '}
                  <span className="font-mono text-[11.5px] text-[#CBD5E1]">chrome://extensions</span>{' '}
                  to scan your real Amazon India and Flipkart tabs.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-4">
            <div className="flex items-start gap-3">
              <SearchX className="mt-0.5 h-4 w-4 shrink-0 text-[#5EEAD4]" aria-hidden="true" />
              <div className="space-y-1.5">
                <p className="text-[13px] font-medium text-[#E6EDF7]">
                  No supported product tabs open
                </p>
                <p className="text-[12.5px] leading-[1.55] text-[#94A6BE]">
                  Open at least two product detail pages on{' '}
                  {SUPPORTED_SITES.map((site) => site.name).join(' or ')}. Tabs refresh
                  automatically as you browse.
                </p>
              </div>
            </div>
          </div>
        )}

        {skippedTabs.length > 0 ? (
          <p className="px-1 text-[11.5px] leading-[1.45] text-[#7D92AE]">
            {skippedTabs.length} other{' '}
            {skippedTabs.length === 1 ? 'tab' : 'tabs'} on supported domains skipped (open a
            specific product page to include it).
          </p>
        ) : null}
      </section>

      <BudgetPreferencesForm
        categoryOverride={categoryOverride}
        detectedCategory={detectedCategory}
        budgetInput={budgetInput}
        preferencesText={preferencesText}
        presetId={presetId}
        weights={weights}
        customPrioritiesInput={customPrioritiesInput}
        onCategoryOverrideChange={onCategoryOverrideChange}
        onBudgetChange={onBudgetChange}
        onPreferencesChange={onPreferencesChange}
        onPresetChange={onPresetChange}
        onWeightChange={onWeightChange}
        onCustomPrioritiesChange={onCustomPrioritiesChange}
      />
    </div>
  );
}
