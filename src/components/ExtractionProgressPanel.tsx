import {useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  EXTRACTION_STAGE_LABELS,
  VERIFICATION_STATUS_LABELS,
  type ExtractionStageProgress,
  type ExtractionVerificationStatus,
  type ProductExtractionReport,
} from '@/src/types/extraction';
import type {ExtractionFailure, Product, ProductTab} from '@/src/types/product';

interface ExtractionProgressPanelProps {
  selectedProducts: ProductTab[];
  extractedProducts: Product[];
  extractionReportsByTabId: Record<number, ProductExtractionReport>;
  failures: ExtractionFailure[];
  retryingTabIds: Set<number>;
  onRetryExtraction?: (tabId: number) => void;
}

const ORDERED_STAGE_IDS = [
  'initial_extraction',
  'section_discovery',
  'section_expansion',
  'loading_dynamic',
  'spec_extraction',
  'normalizing_attributes',
] as const;

function getStatusTone(status: ExtractionVerificationStatus): string {
  switch (status) {
    case 'verified_visible':
    case 'extracted_structured':
      return 'text-[#5EEAD4]';
    case 'extracted_after_expansion':
      return 'text-[#7DD3FC]';
    case 'inferred_normalization':
      return 'text-[#CBD5E1]';
    case 'conflicting_information':
      return 'text-amber-300';
    case 'not_found':
      return 'text-[#7D92AE]';
  }
}

function getStageIcon(status: ExtractionStageProgress['status']) {
  switch (status) {
    case 'completed':
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#5EEAD4]" aria-hidden="true" />;
    case 'running':
      return <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-[#2DD4BF]" aria-hidden="true" />;
    case 'failed':
      return <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />;
    case 'skipped':
      return <Clock className="h-3.5 w-3.5 shrink-0 text-[#64748B]" aria-hidden="true" />;
    default:
      return <Clock className="h-3.5 w-3.5 shrink-0 text-[#4B6284]" aria-hidden="true" />;
  }
}

function formatMethodLabel(method: string): string {
  return method.replace(/_/g, ' ');
}

export function ExtractionProgressPanel({
  selectedProducts,
  extractedProducts,
  extractionReportsByTabId,
  failures,
  retryingTabIds,
  onRetryExtraction,
}: ExtractionProgressPanelProps) {
  const [expandedTabIds, setExpandedTabIds] = useState<Set<number>>(() => new Set());

  const reports = Object.values(extractionReportsByTabId);
  const tabIds = Array.from(
    new Set<number>([
      ...selectedProducts.map((t) => t.tabId),
      ...extractedProducts.map((p) => p.tabId),
      ...reports.map((r) => r.tabId),
      ...failures.map((f) => f.tabId),
    ])
  );

  if (tabIds.length === 0) {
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

  return (
    <section
      aria-labelledby="extraction-progress-heading"
      className="space-y-3 border-b border-[#1E2F4F] pb-5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3
          id="extraction-progress-heading"
          className="text-[12.5px] font-semibold tracking-[0.01em] text-[#E6EDF7]"
        >
          Smart extraction status
        </h3>
        <span className="font-mono text-[11px] tabular-nums text-[#7D92AE]">
          {tabIds.length} {tabIds.length === 1 ? 'tab' : 'tabs'}
        </span>
      </div>

      <div className="space-y-3">
        {tabIds.map((tabId) => {
          const tabMeta = selectedProducts.find((t) => t.tabId === tabId);
          const product = extractedProducts.find((p) => p.tabId === tabId);
          const report = extractionReportsByTabId[tabId] ?? product?.extractionReport;
          const failure = failures.find((f) => f.tabId === tabId);
          const isExpanded = expandedTabIds.has(tabId);
          const isRetrying = retryingTabIds.has(tabId);

          const displayTitle =
            product?.title ?? tabMeta?.title ?? failure?.title ?? `Tab #${tabId}`;
          const siteName =
            report?.siteName ?? product?.siteName ?? tabMeta?.siteName ?? 'Shopping tab';

          const foundAttributes = report
            ? report.attributes.filter((attr) => attr.verificationStatus !== 'not_found')
            : [];
          const missingCount = report?.missingFields.length ?? product?.missingFields.length ?? 0;
          const conflictCount = report?.conflicts.length ?? 0;

          const overallStatus: 'completed' | 'partial' | 'failed' | 'pending' = isRetrying
            ? 'pending'
            : report
              ? report.status
              : failure
                ? 'failed'
                : product
                  ? product.priceInr !== null
                    ? 'completed'
                    : 'partial'
                  : 'pending';

          const overallLabel = isRetrying
            ? 'Retrying extraction…'
            : overallStatus === 'completed'
              ? EXTRACTION_STAGE_LABELS.completed
              : overallStatus === 'partial'
                ? EXTRACTION_STAGE_LABELS.partial
                : overallStatus === 'failed'
                  ? EXTRACTION_STAGE_LABELS.failed
                  : 'Waiting for extraction';

          const overallTone = isRetrying
            ? 'text-[#5EEAD4]'
            : overallStatus === 'completed'
              ? 'text-[#5EEAD4]'
              : overallStatus === 'partial'
                ? 'text-amber-300'
                : overallStatus === 'failed'
                  ? 'text-rose-300'
                  : 'text-[#8EA0B8]';

          const canRetry =
            Boolean(onRetryExtraction) &&
            (overallStatus === 'failed' ||
              overallStatus === 'partial' ||
              missingCount > 0 ||
              conflictCount > 0);

          const stageById = new Map<string, ExtractionStageProgress>();
          for (const stage of report?.stageLog ?? []) {
            stageById.set(stage.stage, stage);
          }

          return (
            <article
              key={tabId}
              className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-3 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-[12.5px] font-medium leading-[1.35] text-[#EDF3FA] line-clamp-1">
                    {displayTitle}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#8EA0B8]">
                    <span>{siteName}</span>
                    <span aria-hidden="true" className="text-[#4B6284]">
                      ·
                    </span>
                    <span className={`font-medium ${overallTone}`}>{overallLabel}</span>
                    {report ? (
                      <>
                        <span aria-hidden="true" className="text-[#4B6284]">
                          ·
                        </span>
                        <span className="capitalize text-[#9EB0C8]">
                          {report.confidence} confidence
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>

                {canRetry ? (
                  <button
                    type="button"
                    disabled={isRetrying}
                    onClick={() => onRetryExtraction?.(tabId)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#2A4068] bg-[#0D1628] px-2 py-1 text-[11px] font-medium text-[#5EEAD4] transition-colors hover:border-[#2DD4BF] hover:bg-[#10243C] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${isRetrying ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{isRetrying ? 'Retrying' : 'Retry Extraction'}</span>
                  </button>
                ) : null}
              </div>

              {failure && !report ? (
                <div className="rounded-lg border border-rose-500/35 bg-rose-950/25 px-2.5 py-2 text-[11.5px] leading-[1.4] text-rose-200">
                  {failure.message}
                </div>
              ) : null}

              <div className="grid grid-cols-3 gap-2 border-t border-[#1E2F4F] pt-2 text-[11px]">
                <div>
                  <span className="block text-[#7D92AE]">Attributes</span>
                  <span className="font-mono text-[12px] tabular-nums text-[#E6EDF7]">
                    {report ? foundAttributes.length : Object.keys(product?.specifications ?? {}).length}
                  </span>
                </div>
                <div>
                  <span className="block text-[#7D92AE]">Missing</span>
                  <span
                    className={`font-mono text-[12px] tabular-nums ${
                      missingCount > 0 ? 'text-amber-300' : 'text-[#5EEAD4]'
                    }`}
                  >
                    {missingCount}
                  </span>
                </div>
                <div>
                  <span className="block text-[#7D92AE]">Conflicts</span>
                  <span
                    className={`font-mono text-[12px] tabular-nums ${
                      conflictCount > 0 ? 'text-amber-300' : 'text-[#9EB0C8]'
                    }`}
                  >
                    {conflictCount}
                  </span>
                </div>
              </div>

              {report ? (
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#8EA0B8]">
                  <span className="font-mono tabular-nums">
                    {report.interactionSummary.sectionsExpanded} expanded
                  </span>
                  <span aria-hidden="true" className="text-[#4B6284]">
                    ·
                  </span>
                  <span className="font-mono tabular-nums">
                    {report.interactionSummary.tabsActivated} tabs
                  </span>
                  <span aria-hidden="true" className="text-[#4B6284]">
                    ·
                  </span>
                  <span className="font-mono tabular-nums">
                    {report.interactionSummary.scrollSteps} scrolls
                  </span>
                  {report.interactionSummary.skippedUnsafeControls > 0 ? (
                    <span className="inline-flex items-center gap-1 text-[#CBD5E1]">
                      <ShieldAlert className="h-3 w-3 text-[#5EEAD4]" aria-hidden="true" />
                      {report.interactionSummary.skippedUnsafeControls} unsafe skipped
                    </span>
                  ) : null}
                  {report.genericFallbackUsed ? (
                    <span className="text-amber-300">Generic fallback used</span>
                  ) : null}
                </div>
              ) : null}

              {report && report.errors.length > 0 ? (
                <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-950/20 px-2.5 py-1.5 text-[11px] leading-[1.4] text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                  <span>{report.errors.join(' ')}</span>
                </div>
              ) : null}

              {report ? (
                <button
                  type="button"
                  onClick={() => toggleExpand(tabId)}
                  aria-expanded={isExpanded}
                  className="flex w-full items-center justify-between border-t border-[#1E2F4F] pt-2 text-[11.5px] font-medium text-[#5EEAD4] transition-colors hover:text-[#99F6E4]"
                >
                  <span>
                    {isExpanded ? 'Hide extraction details' : 'Inspect stages & attributes'}
                  </span>
                  {isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              ) : null}

              {report && isExpanded ? (
                <div className="space-y-3 border-t border-[#1E2F4F] pt-2.5">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-[#8EA0B8]">Pipeline stages</p>
                    <ol className="space-y-1.5">
                      {ORDERED_STAGE_IDS.map((stageId) => {
                        const stage = stageById.get(stageId);
                        const status = stage?.status ?? 'pending';
                        return (
                          <li key={stageId} className="flex items-start gap-2 text-[11px]">
                            {getStageIcon(status)}
                            <div className="min-w-0 flex-1">
                              <span className="text-[#DCE6F2]">
                                {stage?.label ?? EXTRACTION_STAGE_LABELS[stageId]}
                              </span>
                              {stage?.detail ? (
                                <span className="block text-[10.5px] text-[#7D92AE]">
                                  {stage.detail}
                                </span>
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                      <li className="flex items-start gap-2 text-[11px]">
                        {getStageIcon(
                          report.status === 'failed'
                            ? 'failed'
                            : report.status === 'partial'
                              ? 'skipped'
                              : 'completed'
                        )}
                        <span className="text-[#DCE6F2]">
                          {EXTRACTION_STAGE_LABELS[report.status]}
                        </span>
                      </li>
                    </ol>
                  </div>

                  {report.discoveredSections.length > 0 ? (
                    <div className="space-y-1.5 border-t border-[#1E2F4F] pt-2.5">
                      <p className="text-[11px] font-medium text-[#8EA0B8]">
                        Discovered sections ({report.discoveredSections.length})
                      </p>
                      <ul className="space-y-1 text-[11px]">
                        {report.discoveredSections.map((sec) => (
                          <li
                            key={sec.id}
                            className="flex items-baseline justify-between gap-2 text-[#CBD5E1]"
                          >
                            <span className="truncate">{sec.label}</span>
                            <span className="shrink-0 font-mono text-[10.5px] text-[#7D92AE]">
                              {sec.expanded ? 'expanded' : sec.skippedReason ?? 'skipped'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {report.flipkartDiagnostics ? (
                    <div className="space-y-1.5 border-t border-[#1E2F4F] pt-2.5">
                      <p className="text-[11px] font-medium text-[#8EA0B8]">
                        Flipkart extraction diagnostics
                      </p>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg border border-[#1E2F4F] bg-[#0D1628] p-2.5 text-[10.5px]">
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">All details</dt>
                          <dd className="font-mono text-[#E6EDF7]">
                            {report.flipkartDiagnostics.allDetailsFound ? 'yes' : 'no'}
                            {report.flipkartDiagnostics.allDetailsFound
                              ? report.flipkartDiagnostics.allDetailsExpanded
                                ? ' (expanded)'
                                : ' (closed)'
                              : ''}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Specifications tab</dt>
                          <dd className="font-mono text-[#E6EDF7]">
                            {report.flipkartDiagnostics.specificationsTabFound ? 'yes' : 'no'}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Description tab</dt>
                          <dd className="font-mono text-[#E6EDF7]">
                            {report.flipkartDiagnostics.descriptionTabFound ? 'yes' : 'no'}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Warranty tab</dt>
                          <dd className="font-mono text-[#E6EDF7]">
                            {report.flipkartDiagnostics.warrantyTabFound ? 'yes' : 'no'}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Manufacturer tab</dt>
                          <dd className="font-mono text-[#E6EDF7]">
                            {report.flipkartDiagnostics.manufacturerInfoTabFound ? 'yes' : 'no'}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Show More</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.flipkartDiagnostics.showMoreProcessed}/{report.flipkartDiagnostics.showMoreFound}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">See more</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.flipkartDiagnostics.seeMoreProcessed}/{report.flipkartDiagnostics.seeMoreFound}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Spec groups</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.flipkartDiagnostics.specificationGroupsDiscovered}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Pairs extracted</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.flipkartDiagnostics.keyValuePairsExtracted}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Hidden found</dt>
                          <dd className="font-mono tabular-nums text-amber-300">
                            {report.flipkartDiagnostics.hiddenAttributesDiscovered}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Duplicates removed</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.flipkartDiagnostics.duplicateAttributesRemoved}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Conflicts</dt>
                          <dd
                            className={`font-mono tabular-nums ${
                              report.flipkartDiagnostics.conflictingAttributesDetected > 0
                                ? 'text-amber-300'
                                : 'text-[#5EEAD4]'
                            }`}
                          >
                            {report.flipkartDiagnostics.conflictingAttributesDetected}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  ) : null}

                  {report.amazonDiagnostics ? (
                    <div className="space-y-1.5 border-t border-[#1E2F4F] pt-2.5">
                      <p className="text-[11px] font-medium text-[#8EA0B8]">
                        Amazon extraction diagnostics
                      </p>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg border border-[#1E2F4F] bg-[#0D1628] p-2.5 text-[10.5px]">
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Amazon page</dt>
                          <dd className="font-mono text-[#E6EDF7]">
                            {report.amazonDiagnostics.amazonPageDetected ? 'yes' : 'no'}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">#prodDetails</dt>
                          <dd className="font-mono text-[#E6EDF7]">
                            {report.amazonDiagnostics.prodDetailsFound ? 'yes' : 'no'}
                          </dd>
                        </div>
                        <div className="col-span-2 flex justify-between gap-2">
                          <dt className="shrink-0 text-[#7D92AE]">Sections discovered</dt>
                          <dd className="text-right font-mono text-[#E6EDF7]">
                            {report.amazonDiagnostics.sectionsDiscovered.length}
                            {report.amazonDiagnostics.sectionsDiscovered.length > 0
                              ? ` (${report.amazonDiagnostics.sectionsDiscovered.join(', ')})`
                              : ''}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Spec tables</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.amazonDiagnostics.specificationTablesFound}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Rows extracted</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.amazonDiagnostics.rowsExtracted}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Collapsed inspected</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.amazonDiagnostics.collapsedSectionsInspected}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Dynamically expanded</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.amazonDiagnostics.dynamicallyExpandedSections}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Missing attrs</dt>
                          <dd
                            className={`font-mono tabular-nums ${
                              report.amazonDiagnostics.missingAttributesCount > 0
                                ? 'text-amber-300'
                                : 'text-[#5EEAD4]'
                            }`}
                          >
                            {report.amazonDiagnostics.missingAttributesCount}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Conflicting attrs</dt>
                          <dd
                            className={`font-mono tabular-nums ${
                              report.amazonDiagnostics.conflictingAttributesCount > 0
                                ? 'text-amber-300'
                                : 'text-[#5EEAD4]'
                            }`}
                          >
                            {report.amazonDiagnostics.conflictingAttributesCount}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Duplicates removed</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.amazonDiagnostics.duplicateAttributesRemoved}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#7D92AE]">Noise/feedback skipped</dt>
                          <dd className="font-mono tabular-nums text-[#E6EDF7]">
                            {report.amazonDiagnostics.excludedFeedbackOrNoiseRows}
                          </dd>
                        </div>
                        {report.amazonDiagnostics.errors.length > 0 ? (
                          <div className="col-span-2 border-t border-[#1E2F4F] pt-1.5 text-amber-200">
                            <dt className="text-[#7D92AE]">Errors</dt>
                            <dd className="mt-0.5 break-words">
                              {report.amazonDiagnostics.errors.join(' ')}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>
                  ) : null}

                  <div className="space-y-1.5 border-t border-[#1E2F4F] pt-2.5">
                    <p className="text-[11px] font-medium text-[#8EA0B8]">
                      Structured attributes ({report.attributes.length})
                    </p>
                    {report.attributes.length === 0 ? (
                      <p className="text-[11px] text-[#7D92AE]">No attributes recorded.</p>
                    ) : (
                      <ul className="divide-y divide-[#1E2F4F] rounded-lg border border-[#1E2F4F] bg-[#0D1628]">
                        {report.attributes.map((attr, idx) => (
                          <li
                            key={`${attr.name}-${attr.sourceSection}-${idx}`}
                            className="p-2 space-y-0.5 text-[11px]"
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-medium text-[#E6EDF7]">
                                {attr.name}
                                {attr.originalLabel && attr.originalLabel !== attr.name ? (
                                  <span className="ml-1.5 font-normal text-[10.5px] text-[#7D92AE]">
                                    (label: {attr.originalLabel})
                                  </span>
                                ) : null}
                              </span>
                              <span className={`shrink-0 text-[10.5px] ${getStatusTone(attr.verificationStatus)}`}>
                                {VERIFICATION_STATUS_LABELS[attr.verificationStatus]}
                              </span>
                            </div>
                            <p className="text-[#DCE6F2] break-words">
                              {attr.normalizedValue ?? 'Not found'}
                              {attr.originalValue &&
                              attr.normalizedValue &&
                              attr.originalValue !== attr.normalizedValue ? (
                                <span className="ml-1.5 text-[10.5px] text-[#7D92AE]">
                                  (raw: {attr.originalValue})
                                </span>
                              ) : null}
                            </p>
                            <p className="text-[10.5px] text-[#7D92AE]">
                              Source: {attr.sourceSection} · {formatMethodLabel(attr.extractionMethod)} · {attr.confidence} confidence
                              {attr.hiddenContent ? ' · Hidden/clipped DOM' : ''}
                            </p>
                            {attr.conflictingValues && attr.conflictingValues.length > 1 ? (
                              <div className="mt-1 rounded border border-amber-500/30 bg-amber-950/20 px-2 py-1 text-[10.5px] text-amber-200 space-y-0.5">
                                <p className="font-medium text-amber-100">Conflicting values found:</p>
                                {attr.conflictingValues.map((cv, cIdx) => (
                                  <p key={`${cv.sourceSection}-${cIdx}`}>
                                    • {cv.value} ({cv.sourceSection})
                                  </p>
                                ))}
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
