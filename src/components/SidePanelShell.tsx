import {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowRight, Settings, Square} from 'lucide-react';
import {CATEGORY_DEFINITIONS, detectProductCategory} from '@/src/config/categories';
import {
  DEFAULT_SCORING_WEIGHTS,
  getPreferencePreset,
  parseCustomPrioritiesInput,
  type PreferencePresetId,
  type ScoringWeights,
} from '@/src/config/preferencePresets';
import {useSupportedTabs} from '@/src/hooks/useSupportedTabs';
import {
  createBackgroundGeminiClient,
  createProxyModelClient,
  DEFAULT_MAX_TURNS,
  getExtensionSettings,
  runBuyWiseAgentLoop,
} from '@/src/services/agent';
import {deepExtractProductFromTab} from '@/src/services/extractors';
import {focusBrowserTab, isChromeExtensionRuntime} from '@/src/services/tabs';
import type {AgentActivityEvent} from '@/src/types/agent';
import type {ComparisonSession, SidePanelSection} from '@/src/types/comparison';
import type {Product, ProductCategory} from '@/src/types/product';
import {parseInrInput} from '@/src/utils/currency';
import {AgentActivitySection} from './AgentActivitySection';
import {ProductsSection} from './ProductsSection';
import {RecommendationSection} from './RecommendationSection';
import {SectionNav} from './SectionNav';
import {SettingsScreen} from './SettingsScreen';

function BrandMark() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="1"
        y="1"
        width="30"
        height="30"
        rx="8"
        fill="#0D1628"
        stroke="#223556"
        strokeWidth="1.5"
      />
      <rect x="7.5" y="11" width="6.5" height="12" rx="2" fill="#2DD4BF" />
      <rect x="18" y="6.5" width="6.5" height="16.5" rx="2" fill="#E6EDF7" />
      <rect x="7.5" y="24.5" width="17" height="2" rx="1" fill="#14B8A6" />
    </svg>
  );
}

interface SidePanelShellProps {
  className?: string;
}

export function SidePanelShell({className = ''}: SidePanelShellProps) {
  const {
    runtime,
    products,
    skippedTabs,
    selectedTabIds,
    selectedProducts,
    loading,
    error,
    refresh,
    toggleSelection,
    selectAll,
    clearSelection,
    openTab,
  } = useSupportedTabs();

  const [activeSection, setActiveSection] = useState<SidePanelSection>('products');
  const [showSettings, setShowSettings] = useState(false);
  const [extensionHasKey, setExtensionHasKey] = useState<boolean | null>(null);
  const [categoryOverride, setCategoryOverride] = useState<ProductCategory | 'auto'>('auto');
  const [budgetInput, setBudgetInput] = useState('');
  const [preferencesText, setPreferencesText] = useState('');
  const [presetId, setPresetId] = useState<PreferencePresetId>('best_value');
  const [weights, setWeights] = useState<ScoringWeights>({...DEFAULT_SCORING_WEIGHTS});
  const [customPrioritiesInput, setCustomPrioritiesInput] = useState('');
  const [comparisonSession, setComparisonSession] = useState<ComparisonSession | null>(null);
  const [activityEvents, setActivityEvents] = useState<AgentActivityEvent[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [retryingTabIds, setRetryingTabIds] = useState<Set<number>>(() => new Set());

  const inChromeExt = isChromeExtensionRuntime();

  useEffect(() => {
    if (!inChromeExt) return;
    let mounted = true;
    getExtensionSettings()
      .then((s) => {
        if (mounted) setExtensionHasKey(s.hasKey);
      })
      .catch(() => {
        if (mounted) setExtensionHasKey(false);
      });
    return () => {
      mounted = false;
    };
  }, [inChromeExt]);

  const detectedCategory = useMemo<ProductCategory>(() => {
    const source = selectedProducts.length > 0 ? selectedProducts : products;
    if (source.length === 0) return 'general';
    const counts = new Map<ProductCategory, number>();
    for (const tab of source) {
      const cat = detectProductCategory({title: tab.title, url: tab.url});
      if (cat !== 'general') {
        counts.set(cat, (counts.get(cat) ?? 0) + 1);
      }
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    return sorted[0]?.[0] ?? 'general';
  }, [selectedProducts, products]);

  const handlePresetChange = (
    nextPresetId: PreferencePresetId,
    suggestedWeights?: ScoringWeights,
    hint?: string
  ) => {
    setPresetId(nextPresetId);
    if (nextPresetId !== 'custom') {
      const activeCat = categoryOverride === 'auto' ? detectedCategory : categoryOverride;
      const catPreset = CATEGORY_DEFINITIONS[activeCat].presetOptions.find(
        (p) => p.id === nextPresetId
      );
      const fallbackPreset = getPreferencePreset(nextPresetId);
      setWeights({...(suggestedWeights ?? catPreset?.weights ?? fallbackPreset.weights)});
      const chosenHint = hint ?? catPreset?.promptHint ?? fallbackPreset.defaultPromptHint;
      if (!preferencesText.trim() && chosenHint) {
        setPreferencesText(chosenHint);
      }
    }
  };

  const handleWeightChange = (key: keyof ScoringWeights, value: number) => {
    setWeights((prev) => ({...prev, [key]: value}));
  };

  const abortControllerRef = useRef<AbortController | null>(null);

  const canStartComparison = selectedProducts.length >= 2 && !isRunning;

  const ctaHelperText = useMemo(() => {
    if (isRunning) {
      return comparisonSession
        ? `Agent turn ${comparisonSession.turnsUsed}/${comparisonSession.maxTurns} · click Stop to cancel`
        : 'Agent running · click Stop to cancel';
    }
    if (runtime === 'browser-preview' && products.length === 0) {
      return 'Load in Chrome for live tabs';
    }
    if (selectedProducts.length === 0) {
      return 'Select at least 2 products to compare';
    }
    if (selectedProducts.length === 1) {
      return 'Select 1 more product to compare';
    }
    return `${selectedProducts.length} products selected`;
  }, [isRunning, comparisonSession, runtime, products.length, selectedProducts.length]);

  const upsertActivityEvent = (event: AgentActivityEvent) => {
    setActivityEvents((prev) => {
      const idx = prev.findIndex((item) => item.id === event.id);
      if (idx === -1) {
        return [...prev, event];
      }
      const next = [...prev];
      next[idx] = event;
      return next;
    });
  };

  const handleStopAgent = () => {
    abortControllerRef.current?.abort();
  };

  const handleStartComparison = async () => {
    if (!canStartComparison) {
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const sessionId = `session-${Date.now()}`;
    const budgetInr = parseInrInput(budgetInput);
    const snapshotSelected = [...selectedProducts];
    const snapshotWeights = {...weights};
    const snapshotCustomPriorities =
      presetId === 'custom' ? parseCustomPrioritiesInput(customPrioritiesInput) : [];
    const dataSource: 'live' = 'live';

    if (inChromeExt && extensionHasKey === false) {
      setShowSettings(true);
      return;
    }

    setShowSettings(false);
    setIsRunning(true);
    setActivityEvents([]);
    setComparisonSession({
      id: sessionId,
      createdAt: new Date().toISOString(),
      dataSource,
      status: 'running',
      selectedProducts: snapshotSelected,
      budgetInr,
      preferencesText,
      presetId,
      weights: snapshotWeights,
      customPriorities: snapshotCustomPriorities,
      categoryOverride,
      extractedProducts: [],
      extractionReportsByTabId: {},
      failures: [],
      comparison: null,
      fitScoresByTabId: {},
      validationReport: null,
      recommendation: null,
      turnsUsed: 0,
      maxTurns: DEFAULT_MAX_TURNS,
      model: null,
      agentError: null,
    });
    setActiveSection('recommendation');

    try {
      const modelClient = inChromeExt
        ? createBackgroundGeminiClient()
        : createProxyModelClient();

      const result = await runBuyWiseAgentLoop({
        selectedTabs: snapshotSelected,
        budgetInr,
        preferencesText,
        presetId,
        weights: snapshotWeights,
        customPriorities: snapshotCustomPriorities,
        categoryOverride,
        modelClient,
        signal: controller.signal,
        maxTurns: DEFAULT_MAX_TURNS,
        onActivity: upsertActivityEvent,
        onPartialState: (partial) => {
          setComparisonSession((prev) =>
            prev && prev.id === sessionId
              ? {
                  ...prev,
                  extractedProducts: partial.extractedProducts,
                  extractionReportsByTabId: partial.extractionReportsByTabId,
                  failures: partial.failures,
                  comparison: partial.comparison,
                  fitScoresByTabId: partial.fitScoresByTabId,
                  validationReport: partial.validationReport,
                  turnsUsed: partial.turnsUsed,
                  model: partial.model,
                  tokenUsage: partial.tokenUsage,
                }
              : prev
          );
        },
      });

      setComparisonSession({
        id: sessionId,
        createdAt: new Date().toISOString(),
        dataSource,
        status: result.status,
        selectedProducts: snapshotSelected,
        budgetInr,
        preferencesText,
        presetId,
        weights: snapshotWeights,
        customPriorities: snapshotCustomPriorities,
        categoryOverride,
        extractedProducts: result.extractedProducts,
        extractionReportsByTabId: result.extractionReportsByTabId,
        failures: result.failures,
        comparison: result.comparison,
        fitScoresByTabId: result.fitScoresByTabId,
        validationReport: result.validationReport,
        recommendation: result.recommendation,
        turnsUsed: result.turnsUsed,
        maxTurns: result.maxTurns,
        model: result.model,
        agentError: result.errorMessage,
        tokenUsage: result.tokenUsage,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected agent failure.';
      setComparisonSession((prev) =>
        prev && prev.id === sessionId
          ? {
              ...prev,
              status: controller.signal.aborted ? 'cancelled' : 'error',
              agentError: controller.signal.aborted ? 'Stopped by user.' : message,
            }
          : prev
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsRunning(false);
    }
  };

  const handleRetryExtraction = async (tabId: number) => {
    if (retryingTabIds.has(tabId)) return;
    const startedAt = Date.now();
    const stepId = `retry-extract-${tabId}-${startedAt}`;
    const stepNumber = activityEvents.length + 1;

    setRetryingTabIds((prev) => new Set(prev).add(tabId));
    upsertActivityEvent({
      id: stepId,
      stepNumber,
      timestamp: new Date(startedAt).toISOString(),
      kind: 'extraction',
      status: 'running',
      toolName: 'deep_extract_product_details',
      summary: `Retrying smart extraction for tab #${tabId}.`,
      validatedArgs: {tabId, maxInteractions: 10, maxScrollSteps: 5},
    });

    try {
      const outcome = await deepExtractProductFromTab(tabId, {
        maxInteractions: 10,
        maxScrollSteps: 5,
        maxDurationMs: 6500,
        settleWaitMs: 220,
      });
      const completedAt = Date.now();

      if (!outcome.ok) {
        setComparisonSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            failures: [
              ...prev.failures.filter((f) => f.tabId !== tabId),
              outcome.failure,
            ],
          };
        });
        upsertActivityEvent({
          id: stepId,
          stepNumber,
          timestamp: new Date(completedAt).toISOString(),
          kind: 'extraction',
          status: 'failed',
          toolName: 'deep_extract_product_details',
          summary: `Retry extraction failed for tab #${tabId}.`,
          validatedArgs: {tabId, maxInteractions: 10, maxScrollSteps: 5},
          toolResult: {code: outcome.failure.code},
          errorMessage: outcome.failure.message,
          durationMs: completedAt - startedAt,
        });
        return;
      }

      const {product, report} = outcome;
      setComparisonSession((prev) => {
        if (!prev) return prev;
        const remaining = prev.extractedProducts.filter((p) => p.tabId !== tabId);
        return {
          ...prev,
          extractedProducts: [...remaining, product],
          extractionReportsByTabId: {
            ...(prev.extractionReportsByTabId ?? {}),
            [tabId]: report,
          },
          failures: prev.failures.filter((f) => f.tabId !== tabId),
        };
      });
      upsertActivityEvent({
        id: stepId,
        stepNumber,
        timestamp: new Date(completedAt).toISOString(),
        kind: 'extraction',
        status: 'completed',
        toolName: 'deep_extract_product_details',
        summary: `Smart extraction retry ${report.status} for tab #${tabId} (${report.attributes.filter((a) => a.verificationStatus !== 'not_found').length} attributes).`,
        validatedArgs: {tabId, maxInteractions: 10, maxScrollSteps: 5},
        toolResult: {
          status: report.status,
          confidence: report.confidence,
          foundAttributes: report.attributes.filter((a) => a.verificationStatus !== 'not_found').length,
          missingFields: report.missingFields,
          conflicts: report.conflicts.length,
        },
        durationMs: completedAt - startedAt,
      });
    } catch (err) {
      const completedAt = Date.now();
      const message = err instanceof Error ? err.message : 'Retry extraction failed.';
      upsertActivityEvent({
        id: stepId,
        stepNumber,
        timestamp: new Date(completedAt).toISOString(),
        kind: 'extraction',
        status: 'failed',
        toolName: 'deep_extract_product_details',
        summary: `Retry extraction failed for tab #${tabId}.`,
        validatedArgs: {tabId},
        errorMessage: message,
        durationMs: completedAt - startedAt,
      });
    } finally {
      setRetryingTabIds((prev) => {
        const next = new Set(prev);
        next.delete(tabId);
        return next;
      });
    }
  };

  const handleFocusTabById = async (tabId: number) => {
    const match = products.find((p) => p.tabId === tabId);
    await focusBrowserTab(tabId, match?.windowId);
  };

  return (
    <div
      className={`flex h-full min-h-0 flex-col bg-[#0A1120] text-[#E6EDF7] ${className}`}
    >
      <header className="shrink-0 space-y-3.5 border-b border-[#1E2F4F] px-4 pb-3.5 pt-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark />
            <h1 className="truncate text-[16px] font-semibold tracking-[-0.01em] text-[#F1F5FA] whitespace-nowrap">
              BuyWise Agent
            </h1>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowSettings((prev) => !prev)}
              aria-label="Open extension settings"
              aria-pressed={showSettings}
              className={`relative inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
                showSettings
                  ? 'border-[#2DD4BF] bg-[#10243C] text-[#5EEAD4]'
                  : 'border-[#1E2F4F] bg-[#0D1628] text-[#8EA0B8] hover:border-[#2A4068] hover:text-[#EDF3FA]'
              }`}
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <SectionNav
          activeSection={activeSection}
          onChange={(section) => {
            setShowSettings(false);
            setActiveSection(section);
          }}
          productCount={products.length}
          selectedCount={selectedProducts.length}
          hasComparison={comparisonSession !== null && comparisonSession.status === 'completed'}
        />
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
        {showSettings ? (
          <SettingsScreen
            onBack={() => setShowSettings(false)}
            onSettingsUpdated={(updated) => setExtensionHasKey(updated.hasKey)}
          />
        ) : activeSection === 'products' ? (
          <ProductsSection
            runtime={runtime}
            products={products}
            skippedTabs={skippedTabs}
            selectedTabIds={selectedTabIds}
            loading={loading}
            error={error}
            categoryOverride={categoryOverride}
            detectedCategory={detectedCategory}
            budgetInput={budgetInput}
            preferencesText={preferencesText}
            presetId={presetId}
            weights={weights}
            customPrioritiesInput={customPrioritiesInput}
            onCategoryOverrideChange={setCategoryOverride}
            onBudgetChange={setBudgetInput}
            onPreferencesChange={setPreferencesText}
            onPresetChange={handlePresetChange}
            onWeightChange={handleWeightChange}
            onCustomPrioritiesChange={setCustomPrioritiesInput}
            onRefresh={() => {
              void refresh();
            }}
            onToggleSelection={toggleSelection}
            onSelectAll={selectAll}
            onClearSelection={clearSelection}
            onOpenTab={(tab) => {
              void openTab(tab);
            }}
          />
        ) : activeSection === 'activity' ? (
          <AgentActivitySection
            session={comparisonSession}
            events={activityEvents}
            retryingTabIds={retryingTabIds}
            onRetryExtraction={(tabId) => void handleRetryExtraction(tabId)}
            onGoToProducts={() => setActiveSection('products')}
            onGoToRecommendation={() => setActiveSection('recommendation')}
          />
        ) : (
          <RecommendationSection
            session={comparisonSession}
            events={activityEvents}
            selectedCount={selectedProducts.length}
            onEditSelection={() => setActiveSection('products')}
            onResetSession={() => {
              abortControllerRef.current?.abort();
              setComparisonSession(null);
              setActivityEvents([]);
            }}
            onStopAgent={handleStopAgent}
            onFocusTab={(tabId) => {
              void handleFocusTabById(tabId);
            }}
            onRetry={() => void handleStartComparison()}
            onOpenSettings={() => setShowSettings(true)}
          />
        )}
      </main>

      <footer className="shrink-0 border-t border-[#1E2F4F] bg-[#0D1628] px-4 py-3.5">
        <div className="space-y-2">
          {isRunning ? (
            <button
              type="button"
              onClick={handleStopAgent}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-rose-500/50 bg-rose-950/35 px-4 py-2.5 text-[13.5px] font-semibold text-rose-200 transition-colors duration-150 hover:bg-rose-950/55 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D1628]"
            >
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canStartComparison}
              onClick={() => void handleStartComparison()}
              className={`w-full inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-[13.5px] font-semibold transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D1628] ${
                canStartComparison
                  ? 'bg-[#14B8A6] text-[#041419] hover:bg-[#2DD4BF] cursor-pointer'
                  : 'bg-[#16233D] text-[#6B809C] border border-[#1E2F4F] cursor-not-allowed'
              }`}
            >
              <span>Start comparison</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          <p className="text-center text-[11.5px] text-[#7D92AE]" aria-live="polite">
            {ctaHelperText}
          </p>
        </div>
      </footer>
    </div>
  );
}
