export type PreferencePresetId =
  | 'best_value'
  | 'performance'
  | 'battery_life'
  | 'lowest_cost'
  | 'custom';

export interface ScoringWeights {
  cost: number;
  performance: number;
  battery: number;
  rating: number;
  warranty: number;
}

export interface PreferencePreset {
  id: PreferencePresetId;
  label: string;
  shortDescription: string;
  defaultPromptHint: string;
  weights: ScoringWeights;
  recommendedSpecs: string[];
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  cost: 30,
  performance: 25,
  battery: 20,
  rating: 15,
  warranty: 10,
};

export const PREFERENCE_PRESETS: PreferencePreset[] = [
  {
    id: 'best_value',
    label: 'Best value',
    shortDescription: 'Balanced cost, specs, battery, rating, and warranty.',
    defaultPromptHint: 'Prioritize overall value for money within budget.',
    weights: {cost: 30, performance: 25, battery: 20, rating: 15, warranty: 10},
    recommendedSpecs: ['Battery', 'RAM', 'Storage', 'Processor', 'Warranty'],
  },
  {
    id: 'performance',
    label: 'Performance',
    shortDescription: 'Heavy focus on processor, RAM, and storage.',
    defaultPromptHint: 'Prioritize performance (RAM, storage, processor) over lowest price.',
    weights: {cost: 20, performance: 45, battery: 10, rating: 15, warranty: 10},
    recommendedSpecs: ['Processor', 'RAM', 'Storage', 'Display', 'Warranty'],
  },
  {
    id: 'battery_life',
    label: 'Battery life',
    shortDescription: 'Prioritizes battery capacity and charging endurance.',
    defaultPromptHint: 'Prioritize battery life over performance.',
    weights: {cost: 20, performance: 15, battery: 45, rating: 10, warranty: 10},
    recommendedSpecs: ['Battery', 'Charging', 'RAM', 'Warranty'],
  },
  {
    id: 'lowest_cost',
    label: 'Lowest cost',
    shortDescription: 'Maximizes budget savings with verified total cost.',
    defaultPromptHint: 'Minimize total verified cost including delivery fees.',
    weights: {cost: 55, performance: 10, battery: 10, rating: 15, warranty: 10},
    recommendedSpecs: ['Warranty', 'Battery', 'RAM'],
  },
  {
    id: 'custom',
    label: 'Custom',
    shortDescription: 'Set explicit weights and custom spec priorities.',
    defaultPromptHint: '',
    weights: {...DEFAULT_SCORING_WEIGHTS},
    recommendedSpecs: ['Battery', 'RAM', 'Storage', 'Warranty'],
  },
];

export const WEIGHT_CRITERIA_META: Array<{
  key: keyof ScoringWeights;
  label: string;
  description: string;
}> = [
  {key: 'cost', label: 'Cost & budget', description: 'Total price vs budget'},
  {key: 'performance', label: 'Performance', description: 'Processor, RAM, storage'},
  {key: 'battery', label: 'Battery life', description: 'Capacity (mAh/Wh/hours)'},
  {key: 'rating', label: 'User rating', description: 'Verified star rating'},
  {key: 'warranty', label: 'Warranty', description: 'Manufacturer coverage'},
];

export function getPreferencePreset(id: PreferencePresetId): PreferencePreset {
  return PREFERENCE_PRESETS.find((preset) => preset.id === id) ?? PREFERENCE_PRESETS[0];
}

export function normalizeScoringWeights(raw: Partial<ScoringWeights> | undefined): ScoringWeights {
  const safe = (val: unknown, fallback: number) =>
    typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : fallback;

  const candidate: ScoringWeights = {
    cost: safe(raw?.cost, DEFAULT_SCORING_WEIGHTS.cost),
    performance: safe(raw?.performance, DEFAULT_SCORING_WEIGHTS.performance),
    battery: safe(raw?.battery, DEFAULT_SCORING_WEIGHTS.battery),
    rating: safe(raw?.rating, DEFAULT_SCORING_WEIGHTS.rating),
    warranty: safe(raw?.warranty, DEFAULT_SCORING_WEIGHTS.warranty),
  };

  const total =
    candidate.cost +
    candidate.performance +
    candidate.battery +
    candidate.rating +
    candidate.warranty;

  if (total <= 0) {
    return {...DEFAULT_SCORING_WEIGHTS};
  }

  return candidate;
}

export function parseCustomPrioritiesInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}
