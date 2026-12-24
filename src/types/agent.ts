export type AgentActivityKind = 'navigation' | 'extraction' | 'tool' | 'reasoning' | 'verdict';

export type AgentActivityStatus = 'pending' | 'running' | 'completed' | 'failed';

export type AgentRunStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'cancelled'
  | 'max_turns'
  | 'error';

export interface ModelUsageMetadata {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  cachedInputTokens?: number | null;
}

export type AgentRequestPurpose =
  | 'preference_analysis'
  | 'product_extraction'
  | 'comparison_and_cost'
  | 'scoring_evaluation'
  | 'recommendation_validation'
  | 'final_recommendation'
  | 'schema_retry';

export interface TokenUsageRecord {
  turn: number;
  purpose: AgentRequestPurpose;
  model: string;
  estimatedInputTokens: number;
  actualInputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  cachedInputTokens: number | null;
  maxOutputTokens: number;
  retries: number;
  source: 'api_usage' | 'unavailable';
  timestamp: string;
}

export interface TokenUsageSummary {
  totalCalls: number;
  totalEstimatedInputTokens: number;
  totalActualInputTokens: number | null;
  totalOutputTokens: number | null;
  totalTokens: number | null;
  avgInputTokensPerCall: number;
  avgInputSource: 'api_usage' | 'estimated';
  hasActualMetadata: boolean;
  totalRetries: number;
  records: TokenUsageRecord[];
}

export interface AgentActivityEvent {
  id: string;
  stepNumber: number;
  timestamp: string;
  kind: AgentActivityKind;
  status: AgentActivityStatus;
  toolName?: string;
  turn?: number;
  summary: string;
  detail?: string;
  validatedArgs?: Record<string, unknown>;
  toolResult?: Record<string, unknown>;
  errorMessage?: string;
  durationMs?: number;
  tokenUsage?: TokenUsageRecord;
}

/**
 * Safe, non-reasoning progress events streamed over SSE from the backend proxy.
 * Hidden model thoughts/reasoning text are intentionally excluded.
 */
export type AgentStreamEvent =
  | {type: 'turn_start'; model: string}
  | {type: 'tool_call_detected'; id: string; name: string}
  | {type: 'output_progress'; charsReceived: number}
  | {type: 'turn_complete'; response: AgentModelTurnResponse}
  | {type: 'error'; code: string; message: string};

/**
 * Matches the Google Gen AI Interactions API step structures verbatim so
 * thought signatures, tool calls, and tool results round-trip unchanged.
 */
export interface InteractionTextBlock {
  type: 'text';
  text: string;
  [key: string]: unknown;
}

export interface InteractionUserInputStep {
  type: 'user_input';
  content: InteractionTextBlock[];
  [key: string]: unknown;
}

export interface InteractionModelOutputStep {
  type: 'model_output';
  content?: Array<InteractionTextBlock | Record<string, unknown>>;
  [key: string]: unknown;
}

export interface InteractionThoughtStep {
  type: 'thought';
  signature?: string;
  summary?: Array<{type: string; text?: string; [key: string]: unknown}>;
  [key: string]: unknown;
}

export interface InteractionFunctionCallStep {
  type: 'function_call';
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  [key: string]: unknown;
}

export interface InteractionFunctionResultStep {
  type: 'function_result';
  call_id: string;
  name: string;
  result: string;
  [key: string]: unknown;
}

export type InteractionStep =
  | InteractionUserInputStep
  | InteractionModelOutputStep
  | InteractionThoughtStep
  | InteractionFunctionCallStep
  | InteractionFunctionResultStep
  | {type: string; [key: string]: unknown};

export interface GeminiFunctionToolDeclaration {
  type: 'function';
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface AgentModelTurnRequest {
  input: InteractionStep[];
  systemInstruction: string;
  tools: GeminiFunctionToolDeclaration[];
  responseFormat?: {
    type: 'text';
    mime_type: 'application/json';
    schema: Record<string, unknown>;
  };
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  maxOutputTokens?: number;
  purpose?: AgentRequestPurpose;
  signal?: AbortSignal;
  onStreamEvent?: (event: AgentStreamEvent) => void;
}

export interface AgentModelTurnResponse {
  id: string | null;
  model: string;
  status: string;
  steps: InteractionStep[];
  outputText: string | null;
  usage?: ModelUsageMetadata;
  retries?: number;
}

export interface AgentModelClient {
  createTurn(request: AgentModelTurnRequest): Promise<AgentModelTurnResponse>;
}

export interface AgentStructuredRecommendation {
  recommendedTabId: number | null;
  recommendedTitle: string | null;
  siteName: string | null;
  productUrl: string | null;
  observedPriceInr: number | null;
  knownTotalCostInr: number | null;
  isTotalCostComplete: boolean;
  deliveryFeeStatus: 'free' | 'paid' | 'unknown';
  headline: string;
  summary: string;
  budgetStatus: 'within_budget' | 'over_budget' | 'unknown' | 'no_budget_set';
  costConfidence: 'complete' | 'incomplete' | 'unavailable';
  keyReasons: string[];
  tradeOffs: string[];
  missingDataCaveats: string[];
  confidenceNote: string;
}
