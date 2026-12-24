import {useState} from 'react';
import {AlertTriangle, ChevronDown, ChevronRight} from 'lucide-react';
import {CATEGORY_DEFINITIONS} from '@/src/config/categories';
import type {ProductFitScore, ProductScoreComponent} from '@/src/types/comparison';

interface ProductScoringBreakdownProps {
  fitScoresByTabId: Record<number, ProductFitScore>;
}

const BUDGET_TONES: Record<ProductFitScore['budgetStatus'], {label: string; cls: string}> = {
  within_budget: {label: 'Within budget', cls: 'text-[#5EEAD4]'},
  over_budget: {label: 'Over budget', cls: 'text-rose-300'},
  unknown: {label: 'Budget unknown', cls: 'text-amber-300'},
  no_budget_set: {label: 'No budget set', cls: 'text-[#94A6BE]'},
};

function ComponentRow({comp}: {comp: ProductScoreComponent}) {
  const isMissing = comp.status === 'missing' || comp.normalizedScore === null;

  return (
    <div className="space-y-1 py-2 border-b border-[#1A2945] last:border-b-0">
      <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
        <div className="min-w-0 flex items-baseline gap-1.5">
          <span className="font-medium text-[#DCE6F2] truncate">{comp.label}</span>
          <span className="font-mono text-[10.5px] text-[#7D92AE] tabular-nums shrink-0">
            {comp.normalizedWeight}% wt
          </span>
        </div>
        <span
          className={`font-mono text-[11.5px] font-medium tabular-nums shrink-0 ${
            isMissing
              ? 'text-amber-300'
              : comp.status === 'partial'
                ? 'text-amber-200'
                : 'text-[#5EEAD4]'
          }`}
        >
          {isMissing ? 'Unverified' : `${comp.normalizedScore}/100`}
        </span>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#16243D]">
        {!isMissing ? (
          <div
            className={`h-full rounded-full transition-all duration-200 ${
              comp.status === 'partial' ? 'bg-amber-400/80' : 'bg-[#2DD4BF]'
            }`}
            style={{width: `${Math.max(4, Math.min(100, comp.normalizedScore ?? 0))}%`}}
          />
        ) : (
          <div className="h-full w-full bg-[repeating-linear-gradient(45deg,#1E2F4F,#1E2F4F_4px,#132038_4px,#132038_8px)]" />
        )}
      </div>

      <p className="text-[11px] leading-[1.4] text-[#94A6BE]">
        {comp.rawValue ? (
          <span className="text-[#C8D6E8]">{comp.rawValue} · </span>
        ) : null}
        {comp.reason}
      </p>
    </div>
  );
}

export function ProductScoringBreakdown({fitScoresByTabId}: ProductScoringBreakdownProps) {
  const scores = Object.values(fitScoresByTabId).sort((a, b) => {
    const scoreA = a.scoreOutOf100 ?? -1;
    const scoreB = b.scoreOutOf100 ?? -1;
    return scoreB - scoreA;
  });

  const [expandedTabIds, setExpandedTabIds] = useState<Set<number>>(() => {
    const initial = new Set<number>();
    if (scores[0]) initial.add(scores[0].tabId);
    return initial;
  });

  if (scores.length === 0) {
    return null;
  }

  const toggleExpand = (tabId: number) => {
    setExpandedTabIds((prev) => {
      const next = new Set(prev);
      if (next.has(tabId)) next.delete(tabId);
      else next.add(tabId);
      return next;
    });
  };

  const presetLabel = scores[0].presetId.replace(/_/g, ' ');
  const activeCat = scores[0].category ?? 'general';
  const categoryLabel = CATEGORY_DEFINITIONS[activeCat].label;
  const disclaimer =
    scores[0].subjectiveDisclaimer ?? CATEGORY_DEFINITIONS[activeCat].subjectiveDisclaimer;

  return (
    <section aria-labelledby="scoring-breakdown-heading" className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="scoring-breakdown-heading" className="text-[12.5px] font-semibold text-[#EDF3FA]">
          Preference fit scores
        </h3>
        <span className="text-[11px] capitalize text-[#7D92AE]">
          {categoryLabel} · {presetLabel}
        </span>
      </div>

      {disclaimer ? (
        <p className="rounded-lg border border-[#1E2F4F] bg-[#0D1628] px-3 py-2 text-[11px] leading-[1.4] text-[#94A6BE]">
          {disclaimer}
        </p>
      ) : null}

      <div className="space-y-2.5">
        {scores.map((score, index) => {
          const isExpanded = expandedTabIds.has(score.tabId);
          const budgetMeta = BUDGET_TONES[score.budgetStatus];
          const isTop = index === 0 && score.scoreOutOf100 !== null;

          return (
            <div
              key={score.tabId}
              className={`rounded-xl border bg-[#111C32] ${
                isTop ? 'border-[#2DD4BF]/40' : 'border-[#1E2F4F]'
              }`}
            >
              <button
                type="button"
                onClick={() => toggleExpand(score.tabId)}
                aria-expanded={isExpanded}
                className="flex w-full items-start justify-between gap-3 p-3.5 text-left"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5">
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#5EEAD4]" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#8EA0B8]" aria-hidden="true" />
                    )}
                    <p className="truncate text-[12.5px] font-medium text-[#EDF3FA]">
                      {score.productTitle ?? `Tab #${score.tabId}`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-5 text-[11px] text-[#8EA0B8]">
                    <span>{score.siteName}</span>
                    <span aria-hidden="true">·</span>
                    <span className={budgetMeta.cls}>{budgetMeta.label}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {score.coveragePercent}% verified
                    </span>
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  {score.scoreOutOf100 !== null ? (
                    <p className="font-mono text-[16px] font-semibold tabular-nums text-[#5EEAD4]">
                      {score.scoreOutOf100}
                      <span className="text-[11px] font-normal text-[#7D92AE]">/100</span>
                    </p>
                  ) : (
                    <p className="text-[11.5px] font-medium text-amber-300">Unscored</p>
                  )}
                </div>
              </button>

              {isExpanded ? (
                <div className="border-t border-[#1E2F4F] px-3.5 pb-3.5 pt-2.5 space-y-3">
                  <p className="text-[11.5px] leading-[1.45] text-[#B8C7DC]">
                    {score.explanation}
                  </p>

                  <div>
                    {score.components.map((comp) => (
                      <ComponentRow key={comp.criterion} comp={comp} />
                    ))}
                  </div>

                  {score.tradeOffs.length > 0 ? (
                    <div className="space-y-1">
                      <p className="text-[11px] font-medium text-[#94A6BE]">Trade-offs</p>
                      <ul className="space-y-0.5 pl-4 text-[11px] leading-[1.4] text-[#B8C7DC] list-disc marker:text-[#6D819C]">
                        {score.tradeOffs.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {score.missingData.length > 0 ? (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-950/20 p-2.5 text-[11px] leading-[1.4] text-amber-200/90">
                      <AlertTriangle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300"
                        aria-hidden="true"
                      />
                      <p>
                        Excluded from verified score (not treated as 0):{' '}
                        <span className="font-medium">{score.missingData.join(', ')}</span>.
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
