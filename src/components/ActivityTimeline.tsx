import {useState} from 'react';
import {AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Loader2} from 'lucide-react';
import type {AgentActivityEvent} from '@/src/types/agent';

interface ActivityTimelineProps {
  events: AgentActivityEvent[];
}

function formatEventTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatJson(value: Record<string, unknown>): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function StatusLabel({status}: {status: AgentActivityEvent['status']}) {
  if (status === 'running') {
    return <span className="text-[#5EEAD4]">Running</span>;
  }
  if (status === 'completed') {
    return <span className="text-[#9EEBD9]">Done</span>;
  }
  if (status === 'failed') {
    return <span className="text-rose-300">Failed</span>;
  }
  return <span className="text-[#8EA0B8]">Pending</span>;
}

export function ActivityTimeline({events}: ActivityTimelineProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <ol className="space-y-2.5" aria-label="Agent activity steps">
      {events.map((event) => {
        const hasArgs =
          event.validatedArgs !== undefined &&
          Object.keys(event.validatedArgs).length > 0;
        const hasResult = event.toolResult !== undefined;
        const isExpanded = expandedIds.has(event.id);
        const stepLabel = String(event.stepNumber).padStart(2, '0');

        return (
          <li
            key={event.id}
            className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-3 text-[12px]"
          >
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 shrink-0">
                {event.status === 'running' ? (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin text-[#2DD4BF]"
                    aria-hidden="true"
                  />
                ) : event.status === 'completed' ? (
                  <CheckCircle2
                    className="h-3.5 w-3.5 text-[#5EEAD4]"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="h-3.5 w-3.5 text-rose-300"
                    aria-hidden="true"
                  />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-[#8EA0B8]">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    <span className="font-mono tabular-nums text-[#E6EDF7]">
                      Step {stepLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <StatusLabel status={event.status} />
                    {event.toolName ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[#5EEAD4]">{event.toolName}</span>
                      </>
                    ) : null}
                  </div>
                  <span className="font-mono text-[10.5px] tabular-nums text-[#7D92AE] shrink-0">
                    {formatEventTime(event.timestamp)}
                    {event.durationMs !== undefined ? ` · ${event.durationMs}ms` : ''}
                  </span>
                </div>

                <p className="text-[12.5px] font-medium leading-[1.4] text-[#EDF3FA]">
                  {event.summary}
                </p>

                {event.detail ? (
                  <p className="text-[11.5px] leading-[1.45] text-[#94A6BE]">
                    {event.detail}
                  </p>
                ) : null}

                {event.tokenUsage ? (
                  <p className="font-mono text-[10.5px] tabular-nums text-[#7D92AE]">
                    Turn {event.tokenUsage.turn} · {event.tokenUsage.purpose} · est.{' '}
                    {event.tokenUsage.estimatedInputTokens.toLocaleString('en-IN')} in
                    {event.tokenUsage.source === 'api_usage' &&
                    event.tokenUsage.actualInputTokens !== null ? (
                      <>
                        {' · '}
                        <span className="text-[#5EEAD4]">
                          actual {event.tokenUsage.actualInputTokens.toLocaleString('en-IN')} in
                        </span>
                        {event.tokenUsage.outputTokens !== null
                          ? ` · ${event.tokenUsage.outputTokens.toLocaleString('en-IN')} out`
                          : ''}
                      </>
                    ) : null}
                    {event.tokenUsage.retries > 0
                      ? ` · ${event.tokenUsage.retries} ${event.tokenUsage.retries === 1 ? 'retry' : 'retries'}`
                      : ''}
                  </p>
                ) : null}

                {hasArgs ? (
                  <div className="rounded-lg border border-[#1E2F4F] bg-[#0A1120] px-2.5 py-2">
                    <p className="text-[10.5px] font-medium text-[#7D92AE] mb-1">
                      Validated arguments
                    </p>
                    <pre className="overflow-x-auto font-mono text-[10.5px] leading-[1.45] text-[#C8D6E8]">
                      {formatJson(event.validatedArgs as Record<string, unknown>)}
                    </pre>
                  </div>
                ) : null}

                {event.errorMessage ? (
                  <p className="rounded-lg border border-rose-500/30 bg-rose-950/25 px-2.5 py-1.5 text-[11.5px] leading-[1.45] text-rose-200">
                    {event.errorMessage}
                  </p>
                ) : null}

                {hasResult ? (
                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={() => toggleExpand(event.id)}
                      aria-expanded={isExpanded}
                      className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#5EEAD4] hover:text-[#99F6E4] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF] rounded-sm"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{isExpanded ? 'Hide tool result' : 'View tool result'}</span>
                    </button>

                    {isExpanded ? (
                      <pre className="mt-1.5 max-h-56 overflow-auto rounded-lg border border-[#1E2F4F] bg-[#060B16] p-2.5 font-mono text-[10.5px] leading-[1.45] text-[#B8C7DC]">
                        {formatJson(event.toolResult as Record<string, unknown>)}
                      </pre>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
