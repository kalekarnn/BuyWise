import type {AgentActivityEvent} from '@/src/types/agent';
import type {ComparisonSession} from '@/src/types/comparison';
import {ComparisonResultsView} from './ComparisonResultsView';

interface RecommendationSectionProps {
  session: ComparisonSession | null;
  events: AgentActivityEvent[];
  selectedCount: number;
  onEditSelection: () => void;
  onResetSession: () => void;
  onStopAgent: () => void;
  onFocusTab: (tabId: number) => void;
  onRetry?: () => void;
  onOpenSettings?: () => void;
  onSwitchToDemo?: () => void;
}

export function RecommendationSection({
  session,
  events,
  selectedCount,
  onEditSelection,
  onResetSession,
  onStopAgent,
  onFocusTab,
  onRetry,
  onOpenSettings,
  onSwitchToDemo,
}: RecommendationSectionProps) {
  if (session) {
    return (
      <ComparisonResultsView
        session={session}
        events={events}
        onEditSelection={onEditSelection}
        onResetSession={onResetSession}
        onStopAgent={onStopAgent}
        onFocusTab={onFocusTab}
        onRetry={onRetry}
        onOpenSettings={onOpenSettings}
        onSwitchToDemo={onSwitchToDemo}
      />
    );
  }

  return (
    <div className="space-y-5">
      <section className="space-y-1.5">
        <h2 className="text-[13px] font-semibold tracking-[0.01em] text-[#E6EDF7]">
          Recommendation
        </h2>
        <p className="text-[12.5px] leading-[1.55] text-[#94A6BE]">
          Extracted product cards and your side-by-side comparison table appear here after you
          select at least two product tabs and start a comparison.
        </p>
      </section>

      <div className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-4 space-y-3">
        <p className="text-[13px] font-medium text-[#E6EDF7]">
          {selectedCount >= 2
            ? `${selectedCount} products selected and ready`
            : 'Waiting for product selection'}
        </p>
        <p className="text-[12.5px] leading-[1.55] text-[#94A6BE]">
          {selectedCount >= 2
            ? 'Click Start comparison below to extract product details and build the comparison table.'
            : 'In the Products section, check at least two open Amazon India or Flipkart product pages, then click Start comparison.'}
        </p>
        <button
          type="button"
          onClick={onEditSelection}
          className="text-[12.5px] font-medium text-[#5EEAD4] underline decoration-[#2DD4BF]/40 underline-offset-4 transition-colors hover:text-[#99F6E4] hover:decoration-[#2DD4BF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF] rounded-sm"
        >
          Go to Products
        </button>
      </div>
    </div>
  );
}
