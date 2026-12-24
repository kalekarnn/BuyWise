import {useEffect, useState} from 'react';
import {AlertCircle, AlertTriangle, ArrowLeft, ChevronDown, ChevronRight, Loader2, Square} from 'lucide-react';
import {CATEGORY_DEFINITIONS} from '@/src/config/categories';
import {
  checkAgentProxyHealth,
  resolveAgentProxyBaseUrl,
  saveAgentProxyUrl,
} from '@/src/services/agent';
import {isChromeExtensionRuntime} from '@/src/services/tabs';
import {
  inspectProductSpecsTool,
  type InspectProductSpecsOutput,
} from '@/src/services/tools';
import type {AgentActivityEvent} from '@/src/types/agent';
import type {ComparisonSession} from '@/src/types/comparison';
import {formatInr} from '@/src/utils/currency';
import {ActivityTimeline} from './ActivityTimeline';
import {AgentRecommendationCard} from './AgentRecommendationCard';
import {ExtractedProductCard} from './ExtractedProductCard';
import {ProductComparisonTable} from './ProductComparisonTable';
import {ProductScoringBreakdown} from './ProductScoringBreakdown';

interface ComparisonResultsViewProps {
  session: ComparisonSession;
  events: AgentActivityEvent[];
  onEditSelection: () => void;
  onResetSession: () => void;
  onStopAgent: () => void;
  onFocusTab: (tabId: number) => void;
  onRetry?: () => void;
  onOpenSettings?: () => void;
  onSwitchToDemo?: () => void;
}

export function ComparisonResultsView({
  session,
  events,
  onEditSelection,
  onResetSession,
  onStopAgent,
  onFocusTab,
  onRetry,
  onOpenSettings,
  onSwitchToDemo,
}: ComparisonResultsViewProps) {
  const activeCategory = session.comparison?.activeCategory ?? 'general';
  const defaultSpecQuery =
    CATEGORY_DEFINITIONS[activeCategory].attributes.length > 0
      ? CATEGORY_DEFINITIONS[activeCategory].attributes.map((a) => a.label).join(', ')
      : 'Material, Warranty, Seller, Return Policy';
  const [timelineExpanded, setTimelineExpanded] = useState(session.status === 'running');
  const [specQuery, setSpecQuery] = useState(defaultSpecQuery);
  const [specResults, setSpecResults] = useState<InspectProductSpecsOutput[] | null>(null);
  const [specError, setSpecError] = useState<string | null>(null);
  const [inspectingSpecs, setInspectingSpecs] = useState(false);
  const [proxyUrlInput, setProxyUrlInput] = useState(() => resolveAgentProxyBaseUrl());
  const [proxyCheckMessage, setProxyCheckMessage] = useState<string | null>(null);
  const [checkingProxy, setCheckingProxy] = useState(false);
  const inChromeExt = isChromeExtensionRuntime();

  const isKeyError = Boolean(
    session.agentError &&
      /api key|settings|rejected|model was not found/i.test(session.agentError)
  );
  const isConnectionError = Boolean(
    !inChromeExt &&
      session.agentError &&
      /could not reach|failed to fetch|network error|allowed_origins|cors|origin.*not allowed/i.test(
        session.agentError
      )
  );

  const handleTestAndSaveProxy = async () => {
    setCheckingProxy(true);
    setProxyCheckMessage(null);
    try {
      const saved = saveAgentProxyUrl(proxyUrlInput);
      const target = saved ?? resolveAgentProxyBaseUrl();
      const health = await checkAgentProxyHealth(target);
      if (health?.ok) {
        setProxyCheckMessage(
          health.configured
            ? `Connected to ${target || 'same-origin proxy'} (${health.model}).`
            : `Connected, but GEMINI_API_KEY is missing on the server.`
        );
      } else {
        setProxyCheckMessage(
          `Still unreachable at ${target || window.location.origin}/api/health. Check that the server is running and ALLOWED_ORIGINS includes "${window.location.origin}".`
        );
      }
    } catch (err) {
      setProxyCheckMessage(err instanceof Error ? err.message : 'Invalid proxy URL.');
    } finally {
      setCheckingProxy(false);
    }
  };

  useEffect(() => {
    setSpecQuery(defaultSpecQuery);
  }, [defaultSpecQuery]);

  // Auto-expand while streaming live, then collapse cleanly once final recommendation lands.
  useEffect(() => {
    if (session.status === 'running') {
      setTimelineExpanded(true);
    } else if (session.status === 'completed' && session.recommendation) {
      setTimelineExpanded(false);
    }
  }, [session.status, session.recommendation]);

  const handleInspectSpecs = async () => {
    const requiredSpecs = specQuery
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (requiredSpecs.length === 0) {
      setSpecError('Enter at least one specification name separated by commas.');
      return;
    }

    setInspectingSpecs(true);
    setSpecError(null);
    const results: InspectProductSpecsOutput[] = [];

    for (const product of session.extractedProducts) {
      const outcome = await inspectProductSpecsTool.execute({
        tabId: product.tabId,
        requiredSpecs,
        cachedProduct: product,
      });
      if (outcome.ok) {
        results.push(outcome.data);
      } else {
        setSpecError(outcome.error.message);
      }
    }

    setSpecResults(results);
    setInspectingSpecs(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-[14px] font-semibold text-[#EDF3FA]">
            {session.status === 'running'
              ? 'Running BuyWise Agent…'
              : session.status === 'cancelled'
                ? 'Comparison stopped'
                : session.status === 'max_turns'
                  ? 'Turn limit reached'
                  : session.status === 'error'
                    ? 'Comparison interrupted'
                    : 'Agent recommendation'}
          </h2>
          <p className="text-[12px] text-[#8EA0B8] tabular-nums">
            Turn {session.turnsUsed}/{session.maxTurns}
            {session.extractedProducts.length > 0
              ? ` · ${session.extractedProducts.length} extracted`
              : ''}
            {session.budgetInr ? ` · Budget ${formatInr(session.budgetInr)}` : ''}
          </p>
        </div>

        {session.status === 'running' ? (
          <button
            type="button"
            onClick={onStopAgent}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/30 px-2.5 py-1.5 text-[11.5px] font-medium text-rose-200 hover:bg-rose-950/50 transition-colors whitespace-nowrap"
          >
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onEditSelection}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#1E2F4F] bg-[#111C32] px-2.5 py-1.5 text-[11.5px] font-medium text-[#C8D6E8] hover:border-[#2A4068] hover:text-[#2DD4BF] whitespace-nowrap transition-colors"
          >
            <ArrowLeft className="h-3 w-3" aria-hidden="true" />
            <span>Edit</span>
          </button>
        )}
      </div>

      {session.dataSource === 'demo' ? (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-950/25 px-3.5 py-2.5 text-[11.5px] leading-[1.45] text-amber-200">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
          <p>
            <strong className="font-semibold text-amber-100">Demo Mode fixtures:</strong> Results
            below use synthetic product listings for repeatable testing and are separate from live
            browser tabs.
          </p>
        </div>
      ) : null}

      {session.status === 'running' ? (
        <div className="flex items-center gap-3 rounded-xl border border-[#2DD4BF]/35 bg-[#102036] p-3.5 text-[12px] text-[#DCE6F2]">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#2DD4BF]" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium text-[#EDF3FA]">Streaming live agent progress</p>
            <p className="mt-0.5 text-[11.5px] text-[#94A6BE]">
              Tool calls and results appear below as they execute.
            </p>
          </div>
        </div>
      ) : null}

      {session.agentError && session.status !== 'completed' ? (
        <div
          role="alert"
          className={`space-y-3 rounded-xl border p-3.5 text-[12px] leading-[1.45] ${
            session.status === 'cancelled'
              ? 'border-[#2A4068] bg-[#111C32] text-[#C8D6E8]'
              : 'border-rose-500/30 bg-rose-950/25 text-rose-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                session.status === 'cancelled' ? 'text-[#8EA0B8]' : 'text-rose-300'
              }`}
              aria-hidden="true"
            />
            <p className="break-words">{session.agentError}</p>
          </div>

          {isKeyError || isConnectionError || (session.status === 'error' && (onRetry || onSwitchToDemo)) ? (
            <div className="space-y-2.5 border-t border-rose-500/20 pt-2.5">
              {isConnectionError ? (
                <div className="space-y-1">
                  <label
                    htmlFor="proxy-url-recovery-input"
                    className="block text-[11px] font-medium text-rose-100/90"
                  >
                    Backend proxy URL (web preview)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="proxy-url-recovery-input"
                      type="url"
                      value={proxyUrlInput}
                      onChange={(event) => setProxyUrlInput(event.target.value)}
                      placeholder="http://localhost:3000"
                      className="min-w-0 flex-1 rounded-lg border border-rose-400/30 bg-[#0A1120] px-2.5 py-1.5 font-mono text-[11.5px] text-[#EDF3FA] placeholder:text-[#5F7491] focus:border-[#2DD4BF] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={checkingProxy}
                      onClick={() => void handleTestAndSaveProxy()}
                      className="shrink-0 rounded-lg border border-[#2DD4BF]/50 bg-[#102036] px-2.5 py-1.5 text-[11.5px] font-medium text-[#5EEAD4] hover:bg-[#162945] whitespace-nowrap"
                    >
                      {checkingProxy ? 'Checking…' : 'Test & save'}
                    </button>
                  </div>
                  {proxyCheckMessage ? (
                    <p className="text-[11px] text-[#C8D6E8] break-words">{proxyCheckMessage}</p>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
                {isKeyError && onOpenSettings ? (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="font-medium text-[#5EEAD4] underline decoration-[#2DD4BF]/40 underline-offset-4 hover:text-[#99F6E4]"
                  >
                    Open Settings
                  </button>
                ) : null}
                {onRetry ? (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="font-medium text-[#5EEAD4] underline decoration-[#2DD4BF]/40 underline-offset-4 hover:text-[#99F6E4]"
                  >
                    Retry comparison
                  </button>
                ) : null}
                {onSwitchToDemo ? (
                  <button
                    type="button"
                    onClick={onSwitchToDemo}
                    className="font-medium text-amber-200 underline decoration-amber-400/40 underline-offset-4 hover:text-amber-100"
                  >
                    Try Demo mode (offline)
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {session.comparison && !session.comparison.areCategoriesComparable ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-950/30 p-3.5 text-[12px] leading-[1.45] text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">Unrelated categories selected</p>
            <p className="text-amber-200/90">
              {session.comparison.categoryWarning ??
                'These products are not directly comparable. Please select products from the same category or override the category manually.'}
            </p>
          </div>
        </div>
      ) : null}

      {session.comparison && session.comparison.variantWarnings.length > 0 ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-sky-500/30 bg-sky-950/25 p-3 text-[11.5px] leading-[1.45] text-sky-100">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">Variant differences & stock notes</p>
            <ul className="list-disc pl-4 space-y-0.5 text-sky-200/90">
              {session.comparison.variantWarnings.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {session.recommendation ? (
        <AgentRecommendationCard
          recommendation={session.recommendation}
          validationReport={session.validationReport}
          model={session.model}
          turnsUsed={session.turnsUsed}
          maxTurns={session.maxTurns}
          onFocusTab={onFocusTab}
        />
      ) : null}

      <ProductScoringBreakdown fitScoresByTabId={session.fitScoresByTabId} />

      {events.length > 0 ? (
        <section className="rounded-xl border border-[#1E2F4F] bg-[#0D1628]">
          <button
            type="button"
            onClick={() => setTimelineExpanded((prev) => !prev)}
            aria-expanded={timelineExpanded}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[12.5px] font-medium text-[#DCE6F2] hover:text-[#5EEAD4] transition-colors"
          >
            <span className="inline-flex items-center gap-1.5">
              {timelineExpanded ? (
                <ChevronDown className="h-3.5 w-3.5 text-[#5EEAD4]" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-[#8EA0B8]" aria-hidden="true" />
              )}
              <span>Activity timeline</span>
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[#7D92AE]">
              {events.length} {events.length === 1 ? 'step' : 'steps'}
            </span>
          </button>

          {timelineExpanded ? (
            <div className="border-t border-[#1E2F4F] p-3">
              <ActivityTimeline events={events} />
            </div>
          ) : null}
        </section>
      ) : null}

      {session.failures.length > 0 ? (
        <div
          role="alert"
          className="space-y-2 rounded-xl border border-rose-500/30 bg-rose-950/25 p-3.5 text-[12px]"
        >
          <div className="flex items-center gap-2 font-medium text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
            <span>Extraction issues ({session.failures.length})</span>
          </div>
          <ul className="space-y-1.5 text-rose-200/85">
            {session.failures.map((failure) => (
              <li key={`${failure.tabId}-${failure.code}`} className="leading-[1.45]">
                <span className="font-mono text-[11px] text-rose-300">[{failure.code}]</span>{' '}
                {failure.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {session.comparison ? (
        <ProductComparisonTable comparison={session.comparison} />
      ) : session.status !== 'running' && session.extractedProducts.length === 1 ? (
        <p className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-3.5 text-[12px] leading-[1.5] text-[#94A6BE]">
          Only one product extracted successfully. Resolve the issue above or select another
          supported tab to generate a side-by-side comparison table.
        </p>
      ) : null}

      {session.extractedProducts.length > 0 ? (
        <section aria-labelledby="extracted-cards-heading" className="space-y-2.5">
          <h3 id="extracted-cards-heading" className="text-[12.5px] font-semibold text-[#EDF3FA]">
            Extracted products
          </h3>
          <div className="space-y-3">
            {session.extractedProducts.map((product) => (
              <ExtractedProductCard
                key={product.tabId}
                product={product}
                costBreakdown={session.comparison?.costBreakdownsByTabId[product.tabId]}
                budgetFit={session.comparison?.budgetFitByTabId[product.tabId]}
                onFocusTab={onFocusTab}
              />
            ))}
          </div>
        </section>
      ) : null}

      {session.extractedProducts.length > 0 ? (
        <section
          aria-labelledby="spec-inspector-heading"
          className="space-y-3 border-t border-[#1E2F4F] pt-4"
        >
          <div className="space-y-1">
            <h3 id="spec-inspector-heading" className="text-[12.5px] font-semibold text-[#EDF3FA]">
              Inspect required specs
            </h3>
            <p className="text-[11.5px] text-[#8EA0B8]">
              Checks extracted specifications for comma-separated requirements.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={specQuery}
              onChange={(event) => setSpecQuery(event.target.value)}
              placeholder="Battery, RAM, Storage, Weight"
              aria-label="Required specifications list"
              className="min-w-0 flex-1 rounded-lg border border-[#1E2F4F] bg-[#0D1628] px-3 py-2 text-[12px] text-[#EDF3FA] placeholder:text-[#5F7491] focus:border-[#2DD4BF] focus:outline-none focus:ring-2 focus:ring-[#2DD4BF]/25"
            />
            <button
              type="button"
              onClick={() => void handleInspectSpecs()}
              disabled={inspectingSpecs}
              className="shrink-0 rounded-lg border border-[#2DD4BF]/50 bg-[#112036] px-3 py-2 text-[12px] font-medium text-[#5EEAD4] hover:bg-[#162945] transition-colors whitespace-nowrap"
            >
              {inspectingSpecs ? 'Checking…' : 'Check'}
            </button>
          </div>

          {specError ? <p className="text-[11.5px] text-rose-300">{specError}</p> : null}

          {specResults ? (
            <div className="space-y-2.5">
              {specResults.map((res) => (
                <div
                  key={res.tabId}
                  className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-3 text-[11.5px] space-y-2"
                >
                  <p className="font-medium text-[#EDF3FA] line-clamp-1">
                    {res.productTitle ?? `Tab #${res.tabId}`}{' '}
                    <span className="font-mono text-[11px] text-[#5EEAD4] tabular-nums">
                      ({res.totalFound}/{res.totalRequested} found)
                    </span>
                  </p>
                  {res.found.length > 0 ? (
                    <ul className="space-y-1">
                      {res.found.map((entry) => (
                        <li
                          key={entry.requestedName}
                          className="flex items-baseline justify-between gap-2"
                        >
                          <span className="text-[#94A6BE] shrink-0">{entry.requestedName}</span>
                          <span className="text-[#DCE6F2] text-right truncate">
                            {entry.value}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {res.missing.length > 0 ? (
                    <p className="text-amber-300">
                      Missing: <span className="font-mono">{res.missing.join(', ')}</span>
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {session.status !== 'running' ? (
        <div className="flex items-center justify-between border-t border-[#1E2F4F] pt-3.5">
          <button
            type="button"
            onClick={onEditSelection}
            className="text-[12px] font-medium text-[#5EEAD4] hover:text-[#99F6E4] transition-colors"
          >
            Back to Products
          </button>
          <button
            type="button"
            onClick={onResetSession}
            className="text-[12px] font-medium text-[#8EA0B8] hover:text-[#E6EDF7] transition-colors"
          >
            Clear results
          </button>
        </div>
      ) : null}
    </div>
  );
}
