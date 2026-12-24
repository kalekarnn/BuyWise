import {ArrowLeft, ArrowUpRight} from 'lucide-react';
import type {ComparisonSession} from '@/src/types/comparison';
import type {ProductTab} from '@/src/types/product';
import {formatInr} from '@/src/utils/currency';
import {formatDisplayUrl} from '@/src/utils/url';

interface ComparisonPlaceholderViewProps {
  session: ComparisonSession;
  onEditSelection: () => void;
  onResetSession: () => void;
  onOpenTab: (tab: ProductTab) => void;
}

export function ComparisonPlaceholderView({
  session,
  onEditSelection,
  onResetSession,
  onOpenTab,
}: ComparisonPlaceholderViewProps) {
  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[#2DD4BF]/40 bg-[#112036] p-4 space-y-2">
        <p className="text-[12px] font-medium text-[#5EEAD4]">
          Placeholder comparison view
        </p>
        <h2 className="text-[15px] font-semibold leading-[1.35] text-[#EDF3FA]">
          Comparison workspace ready for {session.selectedProducts.length} products
        </h2>
        <p className="text-[12.5px] leading-[1.55] text-[#A8B9CF]">
          This screen confirms your selected tabs and criteria are wired cleanly. Gemini analysis,
          product specification extraction, and tool execution are intentionally deferred to the
          next phase.
        </p>
      </div>

      <section aria-labelledby="selected-criteria-heading" className="space-y-2.5">
        <h3 id="selected-criteria-heading" className="text-[12px] font-medium text-[#8EA0B8]">
          Submitted criteria
        </h3>
        <dl className="divide-y divide-[#1E2F4F] border-y border-[#1E2F4F] text-[12.5px]">
          <div className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="text-[#8EA0B8] shrink-0">Budget</dt>
            <dd className="font-mono tabular-nums text-[#E6EDF7] text-right">
              {session.budgetInr ? formatInr(session.budgetInr) : 'No budget limit set'}
            </dd>
          </div>
          <div className="py-2.5 space-y-1">
            <dt className="text-[#8EA0B8]">Preferences</dt>
            <dd className="leading-[1.5] text-[#E6EDF7]">
              {session.preferencesText.trim() || 'No specific preferences entered.'}
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="queued-products-heading" className="space-y-2.5">
        <h3 id="queued-products-heading" className="text-[12px] font-medium text-[#8EA0B8]">
          Products queued ({session.selectedProducts.length})
        </h3>
        <ul className="space-y-2">
          {session.selectedProducts.map((product) => (
            <li
              key={product.tabId}
              className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-3.5"
            >
              <p className="text-[13px] font-medium leading-[1.4] text-[#EDF3FA] line-clamp-2">
                {product.title}
              </p>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                <div className="flex items-center gap-1.5 text-[#94A6BE] min-w-0">
                  <span
                    className={
                      product.siteId === 'amazon_in' ? 'text-[#5EEAD4]' : 'text-[#7DD3FC]'
                    }
                  >
                    {product.siteName}
                  </span>
                  {product.productIdentifier ? (
                    <>
                      <span aria-hidden="true" className="text-[#4B6284]">
                        ·
                      </span>
                      <span className="font-mono tabular-nums text-[#8396B0]">
                        {product.productIdentifier}
                      </span>
                    </>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => onOpenTab(product)}
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-[#9DB0C8] hover:text-[#2DD4BF] transition-colors whitespace-nowrap"
                >
                  <span>Focus</span>
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <p
                className="mt-1.5 truncate font-mono text-[11px] text-[#6F84A1]"
                title={product.url}
              >
                {formatDisplayUrl(product.url)}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <div className="flex items-center justify-between gap-3 border-t border-[#1E2F4F] pt-4">
        <button
          type="button"
          onClick={onEditSelection}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2F4F] bg-[#111C32] px-3.5 py-2 text-[12.5px] font-medium text-[#D5E0EE] transition-colors hover:border-[#2A4068] hover:bg-[#16233D] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Edit selection</span>
        </button>

        <button
          type="button"
          onClick={onResetSession}
          className="text-[12px] font-medium text-[#8EA0B8] hover:text-[#E6EDF7] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:text-[#2DD4BF]"
        >
          Clear preview
        </button>
      </div>
    </div>
  );
}
