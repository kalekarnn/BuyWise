import {CATEGORY_DEFINITIONS, CATEGORY_LIST} from '@/src/config/categories';
import {
  type PreferencePresetId,
  type ScoringWeights,
} from '@/src/config/preferencePresets';
import type {ProductCategory} from '@/src/types/product';
import {formatInr, parseInrInput, sanitizeBudgetDigits} from '@/src/utils/currency';

interface BudgetPreferencesFormProps {
  categoryOverride: ProductCategory | 'auto';
  detectedCategory: ProductCategory;
  budgetInput: string;
  preferencesText: string;
  presetId: PreferencePresetId;
  weights: ScoringWeights;
  customPrioritiesInput: string;
  onCategoryOverrideChange: (value: ProductCategory | 'auto') => void;
  onBudgetChange: (rawDigits: string) => void;
  onPreferencesChange: (text: string) => void;
  onPresetChange: (presetId: PreferencePresetId, suggestedWeights?: ScoringWeights, hint?: string) => void;
  onWeightChange: (key: keyof ScoringWeights, value: number) => void;
  onCustomPrioritiesChange: (text: string) => void;
}

function summarizeWeights(weights: ScoringWeights, category: ProductCategory): string {
  const total =
    weights.cost + weights.performance + weights.battery + weights.rating + weights.warranty;
  if (total <= 0) return 'Balanced';
  const pct = (v: number) => Math.round((v / total) * 100);
  const shortLabel =
    category === 'electronics'
      ? {cost: 'Cost', perf: 'Perf', batt: 'Battery', rate: 'Rating', warr: 'Warranty'}
      : {cost: 'Cost', perf: 'Specs', batt: 'Variant', rate: 'Rating', warr: 'Returns'};
  return `${shortLabel.cost} ${pct(weights.cost)}% · ${shortLabel.perf} ${pct(weights.performance)}% · ${shortLabel.batt} ${pct(weights.battery)}% · ${shortLabel.rate} ${pct(weights.rating)}% · ${shortLabel.warr} ${pct(weights.warranty)}%`;
}

export function BudgetPreferencesForm({
  categoryOverride,
  detectedCategory,
  budgetInput,
  preferencesText,
  presetId,
  weights,
  customPrioritiesInput,
  onCategoryOverrideChange,
  onBudgetChange,
  onPreferencesChange,
  onPresetChange,
  onWeightChange,
  onCustomPrioritiesChange,
}: BudgetPreferencesFormProps) {
  const parsedBudget = parseInrInput(budgetInput);
  const activeCategory: ProductCategory =
    categoryOverride === 'auto' ? detectedCategory : categoryOverride;
  const categoryDef = CATEGORY_DEFINITIONS[activeCategory];

  const categoryPresetOptions = categoryDef.presetOptions;
  const activePresetOption =
    categoryPresetOptions.find((p) => p.id === presetId) ?? categoryPresetOptions[0];

  const suggestions = categoryPresetOptions
    .slice(0, 3)
    .map((option) => option.promptHint);

  const customPlaceholder =
    categoryDef.attributes.length > 0
      ? `e.g. ${categoryDef.attributes
          .slice(0, 3)
          .map((a) => a.label)
          .join(', ')}`
      : 'e.g. Material, Warranty, Dimensions';

  return (
    <section
      aria-labelledby="comparison-criteria-heading"
      className="space-y-4 border-t border-[#1E2F4F] pt-5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2
          id="comparison-criteria-heading"
          className="text-[13px] font-semibold tracking-[0.01em] text-[#E6EDF7]"
        >
          Buying criteria
        </h2>
        <span className="text-[11.5px] text-[#7D92AE]">Optional</span>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor="category-override-select"
            className="text-[12.5px] font-medium text-[#B8C7DC]"
          >
            Product category
          </label>
          <span className="text-[11px] text-[#7D92AE]">
            {categoryOverride === 'auto'
              ? `Detected: ${CATEGORY_DEFINITIONS[detectedCategory].label}`
              : 'Manual override'}
          </span>
        </div>
        <select
          id="category-override-select"
          value={categoryOverride}
          onChange={(event) =>
            onCategoryOverrideChange(event.target.value as ProductCategory | 'auto')
          }
          className="w-full rounded-lg border border-[#1E2F4F] bg-[#0D1628] px-3 py-2 text-[12.5px] text-[#EDF3FA] transition-colors duration-150 focus:border-[#2DD4BF] focus:outline-none focus:ring-2 focus:ring-[#2DD4BF]/25"
        >
          <option value="auto">
            Auto-detect ({CATEGORY_DEFINITIONS[detectedCategory].label})
          </option>
          {CATEGORY_LIST.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.label}
            </option>
          ))}
        </select>
        {categoryDef.subjectiveDisclaimer ? (
          <p className="text-[11px] leading-[1.4] text-[#7D92AE]">
            {categoryDef.subjectiveDisclaimer}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <span className="block text-[12.5px] font-medium text-[#B8C7DC]">
          Decision preset
        </span>
        <div
          role="radiogroup"
          aria-label="Preference preset"
          className="grid grid-cols-2 gap-2"
        >
          {categoryPresetOptions.map((preset) => {
            const active = preset.id === presetId;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onPresetChange(preset.id, preset.weights, preset.promptHint)}
                className={`rounded-lg border px-3 py-2 text-left text-[12px] font-medium transition-colors duration-150 ${
                  active
                    ? 'border-[#2DD4BF] bg-[#10243C] text-[#5EEAD4]'
                    : 'border-[#1E2F4F] bg-[#0D1628] text-[#B8C7DC] hover:border-[#2A4068] hover:text-[#EDF3FA]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={presetId === 'custom'}
            onClick={() => onPresetChange('custom')}
            className={`col-span-2 rounded-lg border px-3 py-2 text-left text-[12px] font-medium transition-colors duration-150 ${
              presetId === 'custom'
                ? 'border-[#2DD4BF] bg-[#10243C] text-[#5EEAD4]'
                : 'border-[#1E2F4F] bg-[#0D1628] text-[#B8C7DC] hover:border-[#2A4068] hover:text-[#EDF3FA]'
            }`}
          >
            Custom weights
          </button>
        </div>

        <p className="text-[11px] leading-[1.4] text-[#7D92AE]">
          {presetId === 'custom'
            ? 'Set explicit weights and optional attribute priorities below.'
            : activePresetOption.shortDescription}
        </p>
        <p className="font-mono text-[10.5px] tabular-nums text-[#8EA0B8]">
          {summarizeWeights(weights, activeCategory)}
        </p>
      </div>

      {presetId === 'custom' ? (
        <div className="space-y-3 rounded-xl border border-[#1E2F4F] bg-[#0D1628] p-3">
          <div className="space-y-2.5">
            {(['cost', 'performance', 'battery', 'rating', 'warranty'] as const).map((key) => (
              <div key={key} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
                  <label
                    htmlFor={`weight-${key}`}
                    className="font-medium text-[#C8D6E8]"
                  >
                    {categoryDef.weightLabels[key]}
                  </label>
                  <span className="font-mono tabular-nums text-[#5EEAD4]">
                    {weights[key]}
                  </span>
                </div>
                <input
                  id={`weight-${key}`}
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  value={weights[key]}
                  onChange={(event) =>
                    onWeightChange(key, Number.parseInt(event.target.value, 10))
                  }
                  className="h-1.5 w-full cursor-pointer accent-[#2DD4BF]"
                />
              </div>
            ))}
          </div>

          <div className="space-y-1 border-t border-[#1E2F4F] pt-2.5">
            <label
              htmlFor="custom-priorities-input"
              className="block text-[11.5px] font-medium text-[#C8D6E8]"
            >
              Custom attribute priorities
            </label>
            <input
              id="custom-priorities-input"
              type="text"
              placeholder={customPlaceholder}
              value={customPrioritiesInput}
              onChange={(event) => onCustomPrioritiesChange(event.target.value)}
              className="w-full rounded-lg border border-[#1E2F4F] bg-[#0A1120] px-3 py-2 text-[12px] text-[#EDF3FA] placeholder:text-[#5F7491] focus:border-[#2DD4BF] focus:outline-none focus:ring-2 focus:ring-[#2DD4BF]/25"
            />
          </div>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor="budget-inr-input"
            className="text-[12.5px] font-medium text-[#B8C7DC]"
          >
            Budget (INR)
          </label>
          {parsedBudget ? (
            <span className="font-mono text-[11.5px] tabular-nums text-[#5EEAD4]">
              {formatInr(parsedBudget)}
            </span>
          ) : null}
        </div>
        <div className="relative flex items-center">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 text-[14px] font-medium text-[#7D92AE]"
          >
            ₹
          </span>
          <input
            id="budget-inr-input"
            type="text"
            inputMode="numeric"
            placeholder="e.g. 25000"
            value={budgetInput}
            onChange={(event) => onBudgetChange(sanitizeBudgetDigits(event.target.value))}
            className="w-full rounded-lg border border-[#1E2F4F] bg-[#0D1628] py-2.5 pl-8 pr-3.5 font-mono text-[13.5px] tabular-nums text-[#EDF3FA] placeholder:font-sans placeholder:text-[#5F7491] transition-colors duration-150 focus:border-[#2DD4BF] focus:outline-none focus:ring-2 focus:ring-[#2DD4BF]/25"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="preferences-textarea"
          className="block text-[12.5px] font-medium text-[#B8C7DC]"
        >
          Preferences
        </label>
        <textarea
          id="preferences-textarea"
          rows={3}
          placeholder={activePresetOption.promptHint}
          value={preferencesText}
          onChange={(event) => onPreferencesChange(event.target.value)}
          className="w-full resize-none rounded-lg border border-[#1E2F4F] bg-[#0D1628] px-3.5 py-2.5 text-[13px] leading-[1.5] text-[#EDF3FA] placeholder:text-[#5F7491] transition-colors duration-150 focus:border-[#2DD4BF] focus:outline-none focus:ring-2 focus:ring-[#2DD4BF]/25"
        />
        <div className="flex flex-wrap gap-x-3 gap-y-1 pt-0.5">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onPreferencesChange(suggestion)}
              className="text-left text-[11.5px] text-[#7D92AE] underline decoration-[#2A4068] underline-offset-4 transition-colors hover:text-[#5EEAD4] hover:decoration-[#2DD4BF] focus-visible:outline-none focus-visible:text-[#2DD4BF]"
            >
              Use: {suggestion}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
