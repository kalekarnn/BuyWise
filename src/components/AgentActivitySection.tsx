import type {AgentActivityEvent} from '@/src/types/agent';
import type {ComparisonSession} from '@/src/types/comparison';
import {ActivityTimeline} from './ActivityTimeline';
import {ExtractionProgressPanel} from './ExtractionProgressPanel';
import {TokenUsageSummaryPanel} from './TokenUsageSummaryPanel';

interface AgentActivitySectionProps {
  session: ComparisonSession | null;
  events: AgentActivityEvent[];
  retryingTabIds?: Set<number>;
  onRetryExtraction?: (tabId: number) => void;
  onGoToProducts: () => void;
  onGoToRecommendation: () => void;
}

const PLANNED_STAGES = [
  {
    step: '01',
    title: 'Multi-stage smart extraction',
    description:
      'extract_product_details and deep_extract_product_details read JSON-LD, Open Graph, visible DOM, and safely expanded specs with source tracking.',
  },
  {
    step: '02',
    title: 'Specs & cost verification',
    description:
      'inspect_product_specs and calculate_total_cost verify missing requirements, conflicts, and INR totals.',
  },
  {
    step: '03',
    title: 'Factual comparison & verdict',
    description:
      'compare_products, score_product_fit, and validate_recommendation verify facts before returning a structured recommendation.',
  },
];

export function AgentActivitySection({
  session,
  events,
  retryingTabIds = new Set<number>(),
  onRetryExtraction,
  onGoToProducts,
  onGoToRecommendation,
}: AgentActivitySectionProps) {
  return (
    <div className="space-y-5">
      <section className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-[13px] font-semibold tracking-[0.01em] text-[#E6EDF7]">
            Agent activity
          </h2>
          {events.length > 0 ? (
            <span className="font-mono text-[11px] tabular-nums text-[#7D92AE]">
              {events.length} {events.length === 1 ? 'step' : 'steps'}
            </span>
          ) : null}
        </div>
        <p className="text-[12.5px] leading-[1.55] text-[#94A6BE]">
          {events.length > 0
            ? 'Live timeline of extraction stages, tool calls, validated arguments, and results. Hidden model reasoning is never displayed.'
            : 'No activity yet. Select at least two shopping tabs and start a comparison to watch each step live.'}
        </p>
      </section>

      {session?.status === 'cancelled' ? (
        <div className="rounded-xl border border-[#2A4068] bg-[#111C32] p-3 text-[12px] text-[#C8D6E8]">
          Run stopped by user. Steps completed before cancellation remain below.
        </div>
      ) : null}

      {session ? (
        <ExtractionProgressPanel
          selectedProducts={session.selectedProducts}
          extractedProducts={session.extractedProducts}
          extractionReportsByTabId={session.extractionReportsByTabId ?? {}}
          failures={session.failures}
          retryingTabIds={retryingTabIds}
          onRetryExtraction={onRetryExtraction}
        />
      ) : null}

      {session?.tokenUsage && session.tokenUsage.totalCalls > 0 ? (
        <TokenUsageSummaryPanel summary={session.tokenUsage} />
      ) : null}

      {events.length > 0 ? (
        <div className="space-y-3">
          <ActivityTimeline events={events} />

          {session ? (
            <button
              type="button"
              onClick={onGoToRecommendation}
              className="text-[12.5px] font-medium text-[#5EEAD4] underline decoration-[#2DD4BF]/40 underline-offset-4 transition-colors hover:text-[#99F6E4] hover:decoration-[#2DD4BF]"
            >
              Open Recommendation view
            </button>
          ) : null}
        </div>
      ) : (
        <section aria-labelledby="planned-pipeline-heading" className="border-t border-[#1E2F4F] pt-5">
          <h3
            id="planned-pipeline-heading"
            className="mb-3 text-[12px] font-medium text-[#8EA0B8]"
          >
            What runs when you compare
          </h3>
          <ol className="divide-y divide-[#1E2F4F]">
            {PLANNED_STAGES.map((stage) => (
              <li key={stage.step} className="flex items-start gap-3.5 py-3.5 first:pt-0 last:pb-0">
                <span className="font-mono text-[12px] tabular-nums text-[#5EEAD4] pt-0.5 shrink-0">
                  {stage.step}.
                </span>
                <div className="min-w-0 space-y-1">
                  <p className="text-[13px] font-medium text-[#E6EDF7]">{stage.title}</p>
                  <p className="text-[12px] leading-[1.5] text-[#8EA0B8]">{stage.description}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="pt-1">
        <button
          type="button"
          onClick={onGoToProducts}
          className="text-[12.5px] font-medium text-[#5EEAD4] underline decoration-[#2DD4BF]/40 underline-offset-4 transition-colors hover:text-[#99F6E4] hover:decoration-[#2DD4BF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF] rounded-sm"
        >
          Back to product selection
        </button>
      </div>
    </div>
  );
}
