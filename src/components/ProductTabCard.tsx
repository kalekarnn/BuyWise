import {ArrowUpRight, Check} from 'lucide-react';
import type {ProductTab} from '@/src/types/product';
import {formatDisplayUrl} from '@/src/utils/url';

interface ProductTabCardProps {
  tab: ProductTab;
  selected: boolean;
  onToggle: (tabId: number) => void;
  onOpenTab: (tab: ProductTab) => void;
}

export function ProductTabCard({
  tab,
  selected,
  onToggle,
  onOpenTab,
}: ProductTabCardProps) {
  const checkboxId = `product-tab-${tab.tabId}`;
  const displayUrl = formatDisplayUrl(tab.url);

  return (
    <article
      className={`group relative rounded-xl border transition-colors duration-150 ${
        selected
          ? 'bg-[#122238] border-[#2DD4BF]/70'
          : 'bg-[#111C32] border-[#1E2F4F] hover:border-[#2A4068] hover:bg-[#14213A]'
      }`}
    >
      <div className="flex items-start gap-3 p-3.5">
        <label
          htmlFor={checkboxId}
          className="relative mt-0.5 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center"
        >
          <input
            id={checkboxId}
            type="checkbox"
            checked={selected}
            onChange={() => onToggle(tab.tabId)}
            aria-label={`Select ${tab.title} for comparison`}
            className="peer sr-only"
          />
          <span
            className={`flex h-5 w-5 items-center justify-center rounded-md border transition-colors duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-[#2DD4BF] peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[#111C32] ${
              selected
                ? 'border-[#2DD4BF] bg-[#14B8A6] text-[#05141A]'
                : 'border-[#334A70] bg-[#0A1120] group-hover:border-[#4B6896]'
            }`}
          >
            {selected ? <Check className="h-3.5 w-3.5 stroke-[2.75]" aria-hidden="true" /> : null}
          </span>
        </label>

        <div className="min-w-0 flex-1">
          <label
            htmlFor={checkboxId}
            className="block cursor-pointer text-[13.5px] font-medium leading-[1.4] text-[#EDF3FA] line-clamp-2"
          >
            {tab.title}
          </label>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#94A6BE]">
            <span className={tab.siteId === 'amazon_in' ? 'text-[#5EEAD4]' : 'text-[#7DD3FC]'}>
              {tab.siteName}
            </span>
            {tab.productIdentifier ? (
              <>
                <span aria-hidden="true" className="text-[#4B6284]">
                  ·
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#8396B0]">
                  {tab.productIdentifier}
                </span>
              </>
            ) : null}
            {tab.active ? (
              <>
                <span aria-hidden="true" className="text-[#4B6284]">
                  ·
                </span>
                <span className="text-[#C8D6E8]">Current tab</span>
              </>
            ) : null}
          </div>

          <div className="mt-2 flex items-center justify-between gap-2">
            <p
              className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#6F84A1]"
              title={tab.url}
            >
              {displayUrl}
            </p>
            <button
              type="button"
              onClick={() => onOpenTab(tab)}
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-[#9DB0C8] hover:text-[#2DD4BF] hover:bg-[#0D1628] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF]"
            >
              <span>Focus</span>
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
