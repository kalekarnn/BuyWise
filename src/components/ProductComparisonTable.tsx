import {useState} from 'react';
import {ExternalLink} from 'lucide-react';
import type {ProductComparisonResult} from '@/src/types/comparison';

interface ProductComparisonTableProps {
  comparison: ProductComparisonResult;
}

function formatExtractedTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function getSafeLink(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function ProductComparisonTable({comparison}: ProductComparisonTableProps) {
  const [showDiffsOnly, setShowDiffsOnly] = useState(false);

  const visibleRows = showDiffsOnly
    ? comparison.rows.filter((row) => row.differs)
    : comparison.rows;

  return (
    <section aria-labelledby="comparison-table-heading" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="comparison-table-heading" className="text-[12.5px] font-semibold text-[#EDF3FA]">
          Comparison table
        </h3>
        <div
          className="inline-flex items-center gap-0.5 rounded-lg border border-[#1E2F4F] bg-[#0D1628] p-0.5"
          role="group"
          aria-label="Filter comparison rows"
        >
          <button
            type="button"
            onClick={() => setShowDiffsOnly(false)}
            className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              !showDiffsOnly
                ? 'bg-[#16233D] text-[#E6EDF7]'
                : 'text-[#8EA0B8] hover:text-[#DCE6F2]'
            }`}
          >
            All ({comparison.rows.length})
          </button>
          <button
            type="button"
            onClick={() => setShowDiffsOnly(true)}
            className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              showDiffsOnly
                ? 'bg-[#16233D] text-[#E6EDF7]'
                : 'text-[#8EA0B8] hover:text-[#DCE6F2]'
            }`}
          >
            Diffs only
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[#1E2F4F] bg-[#0D1628]">
        <table className="w-full min-w-[340px] border-collapse text-left text-[11.5px]">
          <thead>
            <tr className="border-b border-[#1E2F4F] bg-[#111C32]">
              <th
                scope="col"
                className="sticky left-0 z-10 min-w-[104px] bg-[#111C32] px-3 py-2.5 font-medium text-[#8EA0B8] align-bottom"
              >
                Attribute
              </th>
              {comparison.products.map((product) => {
                const safeLink = getSafeLink(product.url);
                return (
                  <th
                    key={product.tabId}
                    scope="col"
                    className="min-w-[126px] px-3 py-2.5 align-bottom font-medium text-[#EDF3FA]"
                  >
                    <span
                      className={`block text-[10.5px] font-medium ${
                        product.site === 'amazon_in' ? 'text-[#5EEAD4]' : 'text-[#7DD3FC]'
                      }`}
                    >
                      {product.siteName}
                    </span>
                    <span className="mt-0.5 block line-clamp-2 text-[11.5px] leading-[1.3]">
                      {product.title ?? 'Untitled'}
                    </span>
                    {safeLink ? (
                      <a
                        href={safeLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-flex items-center gap-1 text-[10.5px] font-normal text-[#5EEAD4] hover:text-[#99F6E4] underline decoration-[#2DD4BF]/35 underline-offset-2"
                      >
                        <span>Source</span>
                        <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                      </a>
                    ) : null}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody className="divide-y divide-[#1E2F4F]">
            {visibleRows.length === 0 ? (
              <tr>
                <td
                  colSpan={comparison.products.length + 1}
                  className="px-3 py-4 text-center text-[#8EA0B8]"
                >
                  No differing rows found across the extracted fields.
                </td>
              </tr>
            ) : (
              visibleRows.map((row) => (
                <tr
                  key={row.field}
                  className={row.differs ? 'bg-[#0F1A2F]' : 'bg-[#0D1628]'}
                >
                  <th
                    scope="row"
                    className={`sticky left-0 z-10 px-3 py-2.5 font-medium text-[#94A6BE] align-top ${
                      row.differs ? 'bg-[#0F1A2F]' : 'bg-[#0D1628]'
                    }`}
                  >
                    {row.label}
                  </th>
                  {comparison.products.map((product) => {
                    const value = row.valuesByTabId[product.tabId];
                    const isWinner = row.highlightTabId === product.tabId;
                    const isNumeric =
                      row.category === 'pricing' || row.category === 'rating';
                    return (
                      <td
                        key={product.tabId}
                        className={`px-3 py-2.5 align-top leading-[1.4] ${
                          isNumeric ? 'font-mono tabular-nums' : ''
                        } ${
                          isWinner
                            ? 'text-[#5EEAD4] font-semibold'
                            : value
                              ? 'text-[#DCE6F2]'
                              : 'text-[#5F7491]'
                        }`}
                      >
                        {value ?? '—'}
                        {isWinner && row.highlightNote ? (
                          <span className="mt-0.5 block font-sans text-[10px] font-normal text-[#5EEAD4]/85">
                            {row.highlightNote}
                          </span>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}

            <tr className="bg-[#0A1120]">
              <th
                scope="row"
                className="sticky left-0 z-10 bg-[#0A1120] px-3 py-2.5 font-medium text-[#7D92AE] align-top"
              >
                Extracted
              </th>
              {comparison.products.map((product) => (
                <td
                  key={product.tabId}
                  className="px-3 py-2.5 font-mono text-[10.5px] tabular-nums text-[#7D92AE] align-top"
                >
                  {formatExtractedTimestamp(product.extractedAt)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
