import {useState} from 'react';
import {AlertTriangle, ArrowUpRight, ImageOff, Star} from 'lucide-react';
import {CATEGORY_DEFINITIONS} from '@/src/config/categories';
import type {ProductCostBreakdown} from '@/src/types/comparison';
import type {Product} from '@/src/types/product';
import {formatInr} from '@/src/utils/currency';

interface ExtractedProductCardProps {
  product: Product;
  costBreakdown?: ProductCostBreakdown;
  budgetFit?: 'within_budget' | 'over_budget' | 'unknown';
  onFocusTab: (tabId: number) => void;
}

export function ExtractedProductCard({
  product,
  costBreakdown,
  budgetFit,
  onFocusTab,
}: ExtractedProductCardProps) {
  const [imageFailed, setImageFailed] = useState(false);

  const discountPct =
    product.priceInr !== null &&
    product.mrpInr !== null &&
    product.mrpInr > product.priceInr
      ? Math.round(((product.mrpInr - product.priceInr) / product.mrpInr) * 100)
      : null;

  const deliveryDisplay =
    product.deliveryFeeStatus === 'free'
      ? {label: 'Free delivery', tone: 'text-[#5EEAD4]'}
      : product.deliveryFeeStatus === 'paid' && product.deliveryFeeInr !== null
        ? {label: `${formatInr(product.deliveryFeeInr)} delivery`, tone: 'text-[#DCE6F2]'}
        : {label: 'Delivery fee unknown', tone: 'text-amber-300'};

  const categoryAttrEntries = Object.entries(product.categoryAttributes ?? {}).filter(
    (entry): entry is [string, string] => Boolean(entry[1])
  );
  const topSpecs =
    categoryAttrEntries.length > 0
      ? categoryAttrEntries.slice(0, 5)
      : Object.entries(product.specifications).slice(0, 4);
  const variantSummary = [product.selectedVariant?.size, product.selectedVariant?.color]
    .filter(Boolean)
    .join(' · ');
  const categoryLabel = CATEGORY_DEFINITIONS[product.detectedCategory ?? 'general'].label;

  return (
    <article className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-3.5 space-y-3">
      <div className="flex items-start gap-3">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-[#1E2F4F] bg-[#0A1120] flex items-center justify-center">
          {product.imageUrl && !imageFailed ? (
            <img
              src={product.imageUrl}
              alt={product.title ?? `${product.siteName} product`}
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(true)}
              className="h-full w-full object-contain p-1 bg-white/95"
            />
          ) : (
            <ImageOff className="h-5 w-5 text-[#516787]" aria-hidden="true" />
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <h4 className="text-[13px] font-medium leading-[1.35] text-[#EDF3FA] line-clamp-2">
              {product.title ?? 'Untitled product'}
            </h4>
            <button
              type="button"
              onClick={() => onFocusTab(product.tabId)}
              aria-label={`Focus ${product.siteName} tab`}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#8EA0B8] hover:bg-[#0D1628] hover:text-[#2DD4BF] transition-colors"
            >
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-[#94A6BE]">
            <span className={product.site === 'amazon_in' ? 'text-[#5EEAD4]' : 'text-[#7DD3FC]'}>
              {product.siteName}
            </span>
            <span aria-hidden="true" className="text-[#4B6284]">
              ·
            </span>
            <span className="text-[#A8B8CE]">{categoryLabel}</span>
            {product.modelNumber ? (
              <>
                <span aria-hidden="true" className="text-[#4B6284]">
                  ·
                </span>
                <span className="font-mono text-[11px] text-[#9EB0C8] truncate max-w-[140px]">
                  {product.modelNumber}
                </span>
              </>
            ) : null}
          </div>

          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 pt-0.5">
            <span className="font-mono text-[16px] font-semibold tabular-nums text-[#F1F5FA]">
              {product.priceInr !== null ? formatInr(product.priceInr) : 'Price unavailable'}
            </span>
            {product.mrpInr !== null ? (
              <span className="font-mono text-[11.5px] tabular-nums text-[#7D92AE] line-through">
                {formatInr(product.mrpInr)}
              </span>
            ) : null}
            {discountPct !== null ? (
              <span className="font-mono text-[11.5px] tabular-nums text-[#5EEAD4]">
                -{discountPct}%
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[#1E2F4F] pt-3 text-[11.5px]">
        <div>
          <dt className="text-[#7D92AE]">Delivery</dt>
          <dd className={`mt-0.5 font-medium ${deliveryDisplay.tone}`}>{deliveryDisplay.label}</dd>
        </div>

        <div>
          <dt className="text-[#7D92AE]">Estimated total</dt>
          <dd className="mt-0.5 font-mono tabular-nums text-[#E6EDF7]">
            {costBreakdown?.knownTotalInr !== null && costBreakdown?.knownTotalInr !== undefined ? (
              <span>
                {formatInr(costBreakdown.knownTotalInr)}
                {!costBreakdown.isComplete ? (
                  <span className="ml-1 font-sans text-[11px] text-amber-300">(incomplete)</span>
                ) : null}
              </span>
            ) : (
              <span className="font-sans text-[#7D92AE]">Unavailable</span>
            )}
          </dd>
        </div>

        <div>
          <dt className="text-[#7D92AE]">Rating</dt>
          <dd className="mt-0.5 text-[#DCE6F2] inline-flex items-center gap-1">
            {product.rating !== null ? (
              <>
                <Star className="h-3 w-3 fill-amber-300 text-amber-300" aria-hidden="true" />
                <span className="font-mono tabular-nums">{product.rating.toFixed(1)}</span>
                {product.reviewCount !== null ? (
                  <span className="text-[#7D92AE] tabular-nums">
                    ({product.reviewCount.toLocaleString('en-IN')})
                  </span>
                ) : null}
              </>
            ) : (
              <span className="text-[#7D92AE]">Not available</span>
            )}
          </dd>
        </div>

        <div>
          <dt className="text-[#7D92AE]">Availability</dt>
          <dd className="mt-0.5 text-[#DCE6F2] line-clamp-1">
            {product.availability ?? <span className="text-[#7D92AE]">Not stated</span>}
          </dd>
        </div>

        {budgetFit && budgetFit !== 'unknown' ? (
          <div>
            <dt className="text-[#7D92AE]">Budget fit</dt>
            <dd
              className={`mt-0.5 font-medium ${
                budgetFit === 'within_budget' ? 'text-[#5EEAD4]' : 'text-rose-300'
              }`}
            >
              {budgetFit === 'within_budget' ? 'Within budget' : 'Over budget'}
            </dd>
          </div>
        ) : null}

        <div>
          <dt className="text-[#7D92AE]">Seller</dt>
          <dd className="mt-0.5 text-[#DCE6F2] line-clamp-1">
            {product.seller ?? <span className="text-[#7D92AE]">Not stated</span>}
          </dd>
        </div>

        <div>
          <dt className="text-[#7D92AE]">Return policy</dt>
          <dd className="mt-0.5 text-[#DCE6F2] line-clamp-2">
            {product.returnPolicy ?? <span className="text-[#7D92AE]">Not stated</span>}
          </dd>
        </div>

        {variantSummary ? (
          <div className="col-span-2">
            <dt className="text-[#7D92AE]">Selected variant</dt>
            <dd className="mt-0.5 text-[#DCE6F2]">
              {variantSummary}
              {product.selectedVariant?.availability ? (
                <span className="ml-1.5 text-[11px] text-[#5EEAD4]">
                  ({product.selectedVariant.availability})
                </span>
              ) : (
                <span className="ml-1.5 text-[11px] text-amber-300">
                  (variant stock unknown)
                </span>
              )}
            </dd>
          </div>
        ) : null}

        {product.warranty ? (
          <div className={budgetFit && budgetFit !== 'unknown' ? '' : 'col-span-2'}>
            <dt className="text-[#7D92AE]">Warranty</dt>
            <dd className="mt-0.5 text-[#DCE6F2] line-clamp-2">{product.warranty}</dd>
          </div>
        ) : null}
      </dl>

      {topSpecs.length > 0 ? (
        <div className="border-t border-[#1E2F4F] pt-2.5 space-y-1">
          <p className="text-[11px] font-medium text-[#7D92AE]">Key specifications</p>
          <ul className="space-y-1 text-[11.5px]">
            {topSpecs.map(([key, value]) => (
              <li key={key} className="flex items-baseline justify-between gap-2">
                <span className="text-[#8EA0B8] shrink-0 max-w-[42%] truncate">{key}</span>
                <span className="text-[#DCE6F2] text-right truncate">{value}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {product.extractionReport ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-[#1E2F4F] pt-2 text-[11px] text-[#8EA0B8]">
          <span className="font-mono tabular-nums text-[#CBD5E1]">
            {
              product.extractionReport.attributes.filter(
                (attr) => attr.verificationStatus !== 'not_found'
              ).length
            }{' '}
            extracted attributes
          </span>
          <span aria-hidden="true" className="text-[#4B6284]">
            ·
          </span>
          <span className="capitalize">{product.extractionReport.confidence} confidence</span>
          {product.extractionReport.conflicts.length > 0 ? (
            <>
              <span aria-hidden="true" className="text-[#4B6284]">
                ·
              </span>
              <span className="text-amber-300 font-medium">
                {product.extractionReport.conflicts.length}{' '}
                {product.extractionReport.conflicts.length === 1 ? 'conflict' : 'conflicts'}
              </span>
            </>
          ) : null}
          {product.extractionReport.interactionSummary.sectionsExpanded > 0 ? (
            <>
              <span aria-hidden="true" className="text-[#4B6284]">
                ·
              </span>
              <span>
                {product.extractionReport.interactionSummary.sectionsExpanded} expanded
              </span>
            </>
          ) : null}
        </div>
      ) : null}

      {product.missingFields.length > 0 ? (
        <div className="flex items-start gap-1.5 border-t border-[#1E2F4F] pt-2.5 text-[11px] leading-[1.45] text-amber-200/90">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
          <span>
            Missing on page: <span className="font-mono">{product.missingFields.join(', ')}</span>
          </span>
        </div>
      ) : null}
    </article>
  );
}
