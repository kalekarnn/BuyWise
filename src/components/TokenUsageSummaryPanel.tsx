import {useState} from 'react';
import {ChevronDown, ChevronRight} from 'lucide-react';
import type {AgentRequestPurpose, TokenUsageSummary} from '@/src/types/agent';

interface TokenUsageSummaryPanelProps {
  summary: TokenUsageSummary;
}

const PURPOSE_LABELS: Record<AgentRequestPurpose, string> = {
  preference_analysis: 'Preferences',
  product_extraction: 'Extraction',
  comparison_and_cost: 'Compare & cost',
  scoring_evaluation: 'Scoring',
  recommendation_validation: 'Validation',
  final_recommendation: 'Final verdict',
  schema_retry: 'Schema retry',
};

function fmt(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-IN');
}

export function TokenUsageSummaryPanel({summary}: TokenUsageSummaryPanelProps) {
  const [expanded, setExpanded] = useState(false);

  if (summary.totalCalls === 0) return null;

  const totalDisplay =
    summary.hasActualMetadata && summary.totalTokens !== null
      ? `${fmt(summary.totalTokens)}`
      : `~${fmt(summary.totalEstimatedInputTokens)} in`;

  const inputDisplay =
    summary.hasActualMetadata && summary.totalActualInputTokens !== null
      ? fmt(summary.totalActualInputTokens)
      : `~${fmt(summary.totalEstimatedInputTokens)}`;

  const inputLabel =
    summary.hasActualMetadata && summary.totalActualInputTokens !== null
      ? 'Input tokens (API)'
      : 'Input tokens (est.)';

  const avgLabel =
    summary.avgInputSource === 'api_usage' ? 'Avg in / call (API)' : 'Avg in / call (est.)';

  return (
    <section
      aria-label="Token usage summary"
      className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-3 text-[12px] space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-[12px] font-semibold text-[#E6EDF7]">Token usage</h3>
          <span className="font-mono text-[10px] text-[#7D92AE]">
            {summary.hasActualMetadata ? 'API usage metadata' : 'Estimate (~4 chars/token)'}
          </span>
        </div>
        <span className="font-mono text-[11px] tabular-nums text-[#5EEAD4] shrink-0">
          {totalDisplay}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg border border-[#1E2F4F] bg-[#0A1120] px-2.5 py-1.5">
          <p className="text-[10px] text-[#7D92AE]">{inputLabel}</p>
          <p className="font-mono text-[12px] tabular-nums text-[#EDF3FA]">{inputDisplay}</p>
        </div>
        <div className="rounded-lg border border-[#1E2F4F] bg-[#0A1120] px-2.5 py-1.5">
          <p className="text-[10px] text-[#7D92AE]">Output tokens</p>
          <p className="font-mono text-[12px] tabular-nums text-[#EDF3FA]">
            {fmt(summary.totalOutputTokens)}
          </p>
        </div>
        <div className="rounded-lg border border-[#1E2F4F] bg-[#0A1120] px-2.5 py-1.5">
          <p className="text-[10px] text-[#7D92AE]">Model calls</p>
          <p className="font-mono text-[12px] tabular-nums text-[#EDF3FA]">
            {summary.totalCalls}
            {summary.totalRetries > 0 ? (
              <span className="ml-1 text-[10px] text-amber-300">
                (+{summary.totalRetries} {summary.totalRetries === 1 ? 'retry' : 'retries'})
              </span>
            ) : null}
          </p>
        </div>
        <div className="rounded-lg border border-[#1E2F4F] bg-[#0A1120] px-2.5 py-1.5">
          <p className="text-[10px] text-[#7D92AE]">{avgLabel}</p>
          <p className="font-mono text-[12px] tabular-nums text-[#EDF3FA]">
            {summary.avgInputSource === 'api_usage'
              ? fmt(summary.avgInputTokensPerCall)
              : `~${fmt(summary.avgInputTokensPerCall)}`}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5EEAD4] hover:text-[#99F6E4] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF] rounded-sm"
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{expanded ? 'Hide per-turn breakdown' : 'View per-turn breakdown'}</span>
      </button>

      {expanded ? (
        <div className="overflow-x-auto rounded-lg border border-[#1E2F4F] bg-[#060B16]">
          <table className="w-full text-left font-mono text-[10.5px] tabular-nums">
            <thead className="border-b border-[#1E2F4F] text-[#7D92AE]">
              <tr>
                <th className="px-2 py-1.5 font-medium">Turn</th>
                <th className="px-2 py-1.5 font-medium">Purpose</th>
                <th className="px-2 py-1.5 font-medium">Model</th>
                <th className="px-2 py-1.5 font-medium text-right">Est. in</th>
                <th className="px-2 py-1.5 font-medium text-right">API in</th>
                <th className="px-2 py-1.5 font-medium text-right">Out</th>
                <th className="px-2 py-1.5 font-medium text-right">Total</th>
                <th className="px-2 py-1.5 font-medium text-right">Retries</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#13203A] text-[#C8D6E8]">
              {summary.records.map((r) => (
                <tr key={`${r.turn}-${r.timestamp}`}>
                  <td className="px-2 py-1.5 text-[#E6EDF7]">{r.turn}</td>
                  <td className="px-2 py-1.5 font-sans text-[#94A6BE]">
                    {PURPOSE_LABELS[r.purpose] ?? r.purpose}
                  </td>
                  <td className="px-2 py-1.5 max-w-[110px] truncate text-[#94A6BE]" title={r.model}>
                    {r.model}
                  </td>
                  <td className="px-2 py-1.5 text-right text-[#94A6BE]">
                    {fmt(r.estimatedInputTokens)}
                  </td>
                  <td className="px-2 py-1.5 text-right text-[#5EEAD4]">
                    {fmt(r.actualInputTokens)}
                  </td>
                  <td className="px-2 py-1.5 text-right">{fmt(r.outputTokens)}</td>
                  <td className="px-2 py-1.5 text-right">{fmt(r.totalTokens)}</td>
                  <td className="px-2 py-1.5 text-right text-amber-300">
                    {r.retries > 0 ? r.retries : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
