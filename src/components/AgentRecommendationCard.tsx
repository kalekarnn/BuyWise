import {AlertTriangle, ArrowUpRight, CheckCircle2, ExternalLink, XCircle} from 'lucide-react';
import type {AgentStructuredRecommendation} from '@/src/types/agent';
import type {RecommendationValidationReport} from '@/src/types/comparison';
import {formatInr} from '@/src/utils/currency';

interface AgentRecommendationCardProps {
  recommendation: AgentStructuredRecommendation;
  validationReport?: RecommendationValidationReport | null;
  model: string | null;
  turnsUsed: number;
  maxTurns: number;
  onFocusTab: (tabId: number) => void;
}

const BUDGET_STATUS_LABELS: Record<
  AgentStructuredRecommendation['budgetStatus'],
  {label: string; tone: string}
> = {
  within_budget: {label: 'Within budget', tone: 'text-[#5EEAD4]'},
  over_budget: {label: 'Over budget', tone: 'text-rose-300'},
  unknown: {label: 'Budget fit unknown', tone: 'text-amber-300'},
  no_budget_set: {label: 'No budget set', tone: 'text-[#94A6BE]'},
};

const DELIVERY_LABELS: Record<
  AgentStructuredRecommendation['deliveryFeeStatus'],
  string
> = {
  free: 'Free delivery',
  paid: 'Paid delivery included',
  unknown: 'Delivery fee unknown',
};

export function AgentRecommendationCard({
  recommendation,
  validationReport,
  model,
  turnsUsed,
  maxTurns,
  onFocusTab,
}: AgentRecommendationCardProps) {
  const budgetMeta = BUDGET_STATUS_LABELS[recommendation.budgetStatus];

  return (
    <section
      aria-labelledby="agent-recommendation-heading"
      className="rounded-xl border border-[#2DD4BF]/45 bg-[#102036] p-4 space-y-4"
    >
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#94A6BE]">
          <span className="font-medium text-[#5EEAD4]">Recommended</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {turnsUsed}/{maxTurns} turns
          </span>
          {model ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{model}</span>
            </>
          ) : null}
        </div>

        <h3
          id="agent-recommendation-heading"
          className="text-[15.5px] font-semibold leading-[1.35] text-[#F1F5FA]"
        >
          {recommendation.headline}
        </h3>

        {recommendation.recommendedTitle ? (
          <div className="space-y-1.5 pt-0.5">
            <p className="text-[13px] font-medium leading-[1.4] text-[#E6EDF7] line-clamp-2">
              {recommendation.recommendedTitle}
              {recommendation.siteName ? (
                <span className="font-normal text-[#8EA0B8]"> · {recommendation.siteName}</span>
              ) : null}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
              {recommendation.productUrl ? (
                <a
                  href={recommendation.productUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[#5EEAD4] hover:text-[#99F6E4] underline decoration-[#2DD4BF]/40 underline-offset-4 transition-colors"
                >
                  <span>View product listing</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              ) : null}
              {recommendation.recommendedTabId !== null ? (
                <button
                  type="button"
                  onClick={() => onFocusTab(recommendation.recommendedTabId as number)}
                  className="inline-flex items-center gap-1 font-medium text-[#9DB0C8] hover:text-[#2DD4BF] transition-colors whitespace-nowrap"
                >
                  <span>Focus open tab</span>
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-3 border-y border-[#1E2F4F] py-3 text-[11.5px]">
        <div>
          <dt className="text-[#7D92AE]">Observed price</dt>
          <dd className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums text-[#F1F5FA]">
            {recommendation.observedPriceInr !== null
              ? formatInr(recommendation.observedPriceInr)
              : 'Unavailable'}
          </dd>
        </div>

        <div>
          <dt className="text-[#7D92AE]">Known total cost</dt>
          <dd className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums text-[#F1F5FA]">
            {recommendation.knownTotalCostInr !== null ? (
              <span>
                {formatInr(recommendation.knownTotalCostInr)}
                {!recommendation.isTotalCostComplete ? (
                  <span className="ml-1 font-sans text-[10.5px] font-normal text-amber-300">
                    (incomplete)
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="font-sans text-[12px] font-normal text-[#7D92AE]">
                Unavailable
              </span>
            )}
          </dd>
        </div>

        <div>
          <dt className="text-[#7D92AE]">Budget status</dt>
          <dd className={`mt-0.5 font-medium ${budgetMeta.tone}`}>{budgetMeta.label}</dd>
        </div>

        <div>
          <dt className="text-[#7D92AE]">Delivery fee</dt>
          <dd
            className={`mt-0.5 font-medium ${
              recommendation.deliveryFeeStatus === 'unknown'
                ? 'text-amber-300'
                : 'text-[#DCE6F2]'
            }`}
          >
            {DELIVERY_LABELS[recommendation.deliveryFeeStatus]}
          </dd>
        </div>
      </dl>

      <div className="space-y-1">
        <h4 className="text-[11.5px] font-medium text-[#8EA0B8]">Why it fits your preferences</h4>
        <p className="text-[12.5px] leading-[1.55] text-[#C8D6E8]">{recommendation.summary}</p>
      </div>

      {recommendation.keyReasons.length > 0 ? (
        <ul className="space-y-1 text-[12px] leading-[1.45] text-[#DCE6F2] list-disc pl-4 marker:text-[#2DD4BF]">
          {recommendation.keyReasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}

      {recommendation.tradeOffs.length > 0 ? (
        <div className="space-y-1.5">
          <h4 className="text-[11.5px] font-medium text-[#8EA0B8]">Important trade-offs</h4>
          <ul className="space-y-1 text-[12px] leading-[1.45] text-[#B8C7DC] list-disc pl-4 marker:text-[#6D819C]">
            {recommendation.tradeOffs.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {recommendation.missingDataCaveats.length > 0 ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-950/20 p-3 text-[11.5px] leading-[1.45] text-amber-200/90">
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="font-medium text-amber-200">Missing or unverified information</p>
            <ul className="space-y-0.5 list-disc pl-3.5">
              {recommendation.missingDataCaveats.map((caveat) => (
                <li key={caveat}>{caveat}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {validationReport ? (
        <div
          className={`rounded-lg border p-3 text-[11px] space-y-1.5 ${
            validationReport.isValid
              ? 'border-[#2DD4BF]/25 bg-[#0D1A2D] text-[#C8D6E8]'
              : 'border-rose-500/35 bg-rose-950/20 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-1.5 font-medium">
            {validationReport.isValid ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-[#5EEAD4]" aria-hidden="true" />
            ) : (
              <XCircle className="h-3.5 w-3.5 text-rose-300" aria-hidden="true" />
            )}
            <span>
              {validationReport.isValid
                ? 'Recommendation checks passed'
                : `Validation flagged ${validationReport.issues.length} issue(s)`}
            </span>
          </div>
          {validationReport.unsupportedClaims.length > 0 ? (
            <ul className="space-y-0.5 pl-5 list-disc text-rose-200/90">
              {validationReport.unsupportedClaims.map((claim) => (
                <li key={claim}>{claim}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {recommendation.confidenceNote ? (
        <p className="text-[11px] leading-[1.45] text-[#8EA0B8]">
          {recommendation.confidenceNote}
        </p>
      ) : null}
    </section>
  );
}
