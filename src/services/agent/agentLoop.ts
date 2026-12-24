import {
  getPreferencePreset,
  normalizeScoringWeights,
  type PreferencePresetId,
  type ScoringWeights,
} from '@/src/config/preferencePresets';
import type {
  deepExtractProductDetailsTool,
  extractProductDetailsTool,
} from '@/src/services/tools';
import type {
  AgentActivityEvent,
  AgentModelClient,
  AgentRunStatus,
  AgentStructuredRecommendation,
  InteractionFunctionCallStep,
  InteractionFunctionResultStep,
  InteractionStep,
  TokenUsageRecord,
  TokenUsageSummary,
} from '@/src/types/agent';
import type {
  ProductComparisonResult,
  ProductFitScore,
  RecommendationValidationReport,
} from '@/src/types/comparison';
import type {ProductExtractionReport} from '@/src/types/extraction';
import type {
  ExtractionFailure,
  Product,
  ProductCategory,
  ProductTab,
} from '@/src/types/product';
import {buildToolActionSummary} from './actionSummary';
import {
  buildTokenUsageRecord,
  compactToolPayloadForModel,
  estimateRequestInputTokens,
  inferRequestPurpose,
  selectMaxOutputTokens,
  summarizeTokenUsage,
} from './contextOptimizer';
import {buildInitialUserPrompt, BUYWISE_SYSTEM_INSTRUCTION} from './prompts';
import {
  RECOMMENDATION_RESPONSE_FORMAT,
  validateStructuredRecommendation,
} from './recommendationSchema';
import {BUYWISE_GEMINI_TOOLS} from './toolDeclarations';
import {executeAgentToolCall, type ToolExecutionContext} from './toolExecutor';

export const DEFAULT_MAX_TURNS = 8;
export const DEFAULT_TURN_TIMEOUT_MS = 35_000;
export const DEFAULT_TOTAL_TIMEOUT_MS = 120_000;

export interface RunAgentLoopInput {
  selectedTabs: ProductTab[];
  budgetInr: number | null;
  preferencesText: string;
  presetId?: PreferencePresetId;
  weights?: ScoringWeights;
  customPriorities?: string[];
  categoryOverride?: ProductCategory | 'auto';
  modelClient: AgentModelClient;
  signal?: AbortSignal;
  maxTurns?: number;
  turnTimeoutMs?: number;
  totalTimeoutMs?: number;
  onActivity?: (event: AgentActivityEvent) => void;
  onPartialState?: (state: {
    extractedProducts: Product[];
    extractionReportsByTabId: Record<number, ProductExtractionReport>;
    failures: ExtractionFailure[];
    comparison: ProductComparisonResult | null;
    fitScoresByTabId: Record<number, ProductFitScore>;
    validationReport: RecommendationValidationReport | null;
    turnsUsed: number;
    model: string | null;
    tokenUsage: TokenUsageSummary;
  }) => void;
  /** Optional override for unit tests or custom environments. */
  extractProductDetailsOverride?: (
    tabId: number
  ) => ReturnType<typeof extractProductDetailsTool.execute>;
  deepExtractProductDetailsOverride?: (
    input: Parameters<typeof deepExtractProductDetailsTool.execute>[0]
  ) => ReturnType<typeof deepExtractProductDetailsTool.execute>;
}

export interface RunAgentLoopOutput {
  status: AgentRunStatus;
  turnsUsed: number;
  maxTurns: number;
  model: string | null;
  history: InteractionStep[];
  extractedProducts: Product[];
  extractionReportsByTabId: Record<number, ProductExtractionReport>;
  failures: ExtractionFailure[];
  comparison: ProductComparisonResult | null;
  fitScoresByTabId: Record<number, ProductFitScore>;
  validationReport: RecommendationValidationReport | null;
  recommendation: AgentStructuredRecommendation | null;
  errorMessage: string | null;
  tokenUsage: TokenUsageSummary;
}

function makeEventId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function extractCombinedModelText(steps: InteractionStep[], fallbackText: string | null): string {
  const parts: string[] = [];
  for (const step of steps) {
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        if (
          block &&
          typeof block === 'object' &&
          (block as {type?: string}).type === 'text' &&
          typeof (block as {text?: unknown}).text === 'string'
        ) {
          parts.push((block as {text: string}).text);
        }
      }
    }
  }
  const combined = parts.join('').trim();
  return combined || fallbackText?.trim() || '';
}

function createTurnAbortSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number
): {signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean} {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason ?? new DOMException('Cancelled by user', 'AbortError'));
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, {once: true});
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Turn timed out', 'TimeoutError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    },
  };
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException &&
      (error.name === 'AbortError' || error.name === 'TimeoutError')) ||
    (error instanceof Error && /abort|cancel/i.test(error.name))
  );
}

/**
 * Executes a real multi-turn Gemini tool-calling agent loop using stateless
 * full-history replay (store: false).
 *
 * - Never exposes hidden model thought/reasoning text in activity events.
 * - Streams live non-reasoning events from the backend SSE proxy.
 * - Validates final structured JSON against the recommendation schema and
 *   retries ONCE with validation errors + full history if validation fails.
 */
export async function runBuyWiseAgentLoop(
  input: RunAgentLoopInput
): Promise<RunAgentLoopOutput> {
  const {
    selectedTabs,
    budgetInr,
    preferencesText,
    presetId = 'best_value',
    weights,
    customPriorities = [],
    categoryOverride = 'auto',
    modelClient,
    signal,
    maxTurns = DEFAULT_MAX_TURNS,
    turnTimeoutMs = DEFAULT_TURN_TIMEOUT_MS,
    totalTimeoutMs = DEFAULT_TOTAL_TIMEOUT_MS,
    onActivity,
    onPartialState,
    extractProductDetailsOverride,
    deepExtractProductDetailsOverride,
  } = input;

  const activePreset = getPreferencePreset(presetId);
  const resolvedWeights = normalizeScoringWeights(weights ?? activePreset.weights);

  const context: ToolExecutionContext = {
    selectedTabs,
    allowedTabIds: new Set(selectedTabs.map((t) => t.tabId)),
    budgetInr,
    preferencesText,
    presetId,
    weights: resolvedWeights,
    customPriorities,
    categoryOverride,
    extractedByTabId: new Map(),
    extractionReportsByTabId: new Map(),
    failuresByTabId: new Map(),
    inspectedSpecsByTabId: new Map(),
    fitScoresByTabId: new Map(),
    latestComparison: null,
    latestValidation: null,
  };

  const history: InteractionStep[] = [
    {
      type: 'user_input',
      content: [
        {
          type: 'text',
          text: buildInitialUserPrompt({
            selectedTabs,
            budgetInr,
            preferencesText,
            presetId,
            weights: resolvedWeights,
            customPriorities,
            categoryOverride,
          }),
        },
      ],
    },
  ];

  const startedAt = Date.now();
  const tokenUsageRecords: TokenUsageRecord[] = [];
  const shallowExtractedTabIds = new Set<number>();
  const deepExtractedTabIds = new Set<number>();
  let turnsUsed = 0;
  let stepCounter = 0;
  let activeModel: string | null = null;
  let schemaRetryUsed = false;
  let schemaFormatRetryUsed = false;
  let anyToolCallMade = false;
  let lastRetryWasForExtraction = false;

  const nextStepNumber = () => {
    stepCounter += 1;
    return stepCounter;
  };

  const serializeFitScores = (): Record<number, ProductFitScore> =>
    Object.fromEntries(context.fitScoresByTabId.entries());

  const serializeExtractionReports = (): Record<number, ProductExtractionReport> =>
    Object.fromEntries((context.extractionReportsByTabId ?? new Map()).entries());

  const emitPartial = () => {
    onPartialState?.({
      extractedProducts: Array.from(context.extractedByTabId.values()),
      extractionReportsByTabId: serializeExtractionReports(),
      failures: Array.from(context.failuresByTabId.values()),
      comparison: context.latestComparison,
      fitScoresByTabId: serializeFitScores(),
      validationReport: context.latestValidation,
      turnsUsed,
      model: activeModel,
      tokenUsage: summarizeTokenUsage(tokenUsageRecords),
    });
  };

  const finish = (
    status: AgentRunStatus,
    recommendation: AgentStructuredRecommendation | null,
    errorMessage: string | null
  ): RunAgentLoopOutput => ({
    status,
    turnsUsed,
    maxTurns,
    model: activeModel,
    history,
    extractedProducts: Array.from(context.extractedByTabId.values()),
    extractionReportsByTabId: serializeExtractionReports(),
    failures: Array.from(context.failuresByTabId.values()),
    comparison: context.latestComparison,
    fitScoresByTabId: serializeFitScores(),
    validationReport: context.latestValidation,
    recommendation,
    errorMessage,
    tokenUsage: summarizeTokenUsage(tokenUsageRecords),
  });

  for (let turn = 1; turn <= maxTurns; turn++) {
    if (signal?.aborted) {
      onActivity?.({
        id: makeEventId('cancelled'),
        stepNumber: nextStepNumber(),
        timestamp: new Date().toISOString(),
        kind: 'navigation',
        status: 'failed',
        turn,
        summary: 'Comparison stopped before starting the next step.',
      });
      return finish('cancelled', null, 'Stopped by user.');
    }

    const remainingMs = totalTimeoutMs - (Date.now() - startedAt);
    if (remainingMs <= 0) {
      const msg = `Agent reached overall time limit (${Math.round(totalTimeoutMs / 1000)}s).`;
      onActivity?.({
        id: makeEventId('timeout'),
        stepNumber: nextStepNumber(),
        timestamp: new Date().toISOString(),
        kind: 'reasoning',
        status: 'failed',
        turn,
        summary: 'Stopped after reaching the overall time limit.',
        errorMessage: msg,
      });
      return finish('error', null, msg);
    }

    turnsUsed = turn;
    const modelStepNumber = nextStepNumber();
    const modelEventId = makeEventId(`model-turn-${turn}`);
    const turnStart = performance.now();
    const detectedToolNames: string[] = [];

    const hasAttemptedAnyTab =
      context.extractedByTabId.size > 0 || context.failuresByTabId.size > 0;
    const shouldAttachResponseFormat =
      schemaFormatRetryUsed ||
      (hasAttemptedAnyTab &&
        context.extractedByTabId.size + context.failuresByTabId.size >= selectedTabs.length &&
        (context.latestComparison !== null || context.extractedByTabId.size === 0));
    const responseFormatToSend = shouldAttachResponseFormat
      ? RECOMMENDATION_RESPONSE_FORMAT
      : undefined;
    const purpose = inferRequestPurpose({
      turn,
      extractedCount: context.extractedByTabId.size,
      failedCount: context.failuresByTabId.size,
      selectedCount: selectedTabs.length,
      hasComparison: context.latestComparison !== null,
      fitScoresCount: context.fitScoresByTabId.size,
      hasValidation: context.latestValidation !== null,
      isSchemaRetry: schemaRetryUsed,
      isExtractionRetry: lastRetryWasForExtraction,
    });
    const maxOutputTokens = selectMaxOutputTokens(purpose);
    const estimatedInputTokens = estimateRequestInputTokens({
      systemInstruction: BUYWISE_SYSTEM_INSTRUCTION,
      tools: BUYWISE_GEMINI_TOOLS,
      input: history,
      responseFormat: responseFormatToSend,
    });

    onActivity?.({
      id: modelEventId,
      stepNumber: modelStepNumber,
      timestamp: new Date().toISOString(),
      kind: 'reasoning',
      status: 'running',
      turn,
      summary:
        schemaRetryUsed && turn > 1 && history[history.length - 1]?.type === 'user_input'
          ? lastRetryWasForExtraction
            ? 'Retrying and requesting product extraction from selected tabs.'
            : 'Retrying final recommendation formatting with schema corrections.'
          : 'Analyzing selected products and choosing the next action.',
    });

    const turnAbort = createTurnAbortSignal(signal, Math.min(turnTimeoutMs, remainingMs));
    let response;
    try {
      response = await modelClient.createTurn({
        input: [...history],
        systemInstruction: BUYWISE_SYSTEM_INSTRUCTION,
        tools: BUYWISE_GEMINI_TOOLS,
        ...(responseFormatToSend ? {responseFormat: responseFormatToSend} : {}),
        maxOutputTokens,
        purpose,
        signal: turnAbort.signal,
        onStreamEvent: (streamEvent) => {
          if (streamEvent.type === 'tool_call_detected') {
            if (!detectedToolNames.includes(streamEvent.name)) {
              detectedToolNames.push(streamEvent.name);
            }
            onActivity?.({
              id: modelEventId,
              stepNumber: modelStepNumber,
              timestamp: new Date().toISOString(),
              kind: 'reasoning',
              status: 'running',
              turn,
              summary: `Preparing tool call: ${detectedToolNames.join(', ')}.`,
            });
          } else if (streamEvent.type === 'output_progress') {
            onActivity?.({
              id: modelEventId,
              stepNumber: modelStepNumber,
              timestamp: new Date().toISOString(),
              kind: 'reasoning',
              status: 'running',
              turn,
              summary: 'Drafting structured recommendation…',
              detail: `Received ${streamEvent.charsReceived.toLocaleString('en-IN')} characters`,
            });
          }
        },
      });
    } catch (err) {
      turnAbort.cleanup();
      const durationMs = Math.round(performance.now() - turnStart);
      if (signal?.aborted) {
        onActivity?.({
          id: modelEventId,
          stepNumber: modelStepNumber,
          timestamp: new Date().toISOString(),
          kind: 'reasoning',
          status: 'failed',
          turn,
          summary: 'Stopped by user while waiting for the next action.',
          durationMs,
        });
        return finish('cancelled', null, 'Stopped by user.');
      }

      const errorMessage = turnAbort.didTimeout()
        ? `Turn ${turn} timed out waiting for Gemini.`
        : isAbortError(err)
          ? 'Request was cancelled or timed out.'
          : err instanceof Error
            ? err.message
            : 'Gemini request failed.';

      onActivity?.({
        id: modelEventId,
        stepNumber: modelStepNumber,
        timestamp: new Date().toISOString(),
        kind: 'reasoning',
        status: 'failed',
        turn,
        summary: 'Model request failed.',
        errorMessage,
        durationMs,
      });
      return finish('error', null, errorMessage);
    }
    turnAbort.cleanup();

    activeModel = response.model;
    const turnDurationMs = Math.round(performance.now() - turnStart);
    const returnedSteps = Array.isArray(response.steps) ? response.steps : [];
    const tokenUsageRecord = buildTokenUsageRecord({
      turn,
      purpose,
      model: response.model,
      estimatedInputTokens,
      maxOutputTokens,
      usage: response.usage,
      retries: response.retries,
    });
    tokenUsageRecords.push(tokenUsageRecord);

    // Preserve ALL returned model steps verbatim in history for exact SDK replay.
    // Never surface hidden thought text in the UI timeline.
    history.push(...returnedSteps);

    const functionCalls = returnedSteps.filter(
      (step): step is InteractionFunctionCallStep => step.type === 'function_call'
    );

    if (functionCalls.length === 0) {
      const combinedText = extractCombinedModelText(returnedSteps, response.outputText);
      const validation = validateStructuredRecommendation({
        rawText: combinedText,
        extractedByTabId: context.extractedByTabId,
        comparison: context.latestComparison,
        budgetInr,
      });

      const noExtractionAttemptedYet =
        !anyToolCallMade &&
        context.extractedByTabId.size === 0 &&
        context.failuresByTabId.size === 0;

      // Guard: if the model tried to emit a final response (even with recommendedTabId: null)
      // on Turn 1 without calling ANY tool at all, nudge it once to extract product details first.
      if (
        noExtractionAttemptedYet &&
        !schemaRetryUsed &&
        turn < maxTurns &&
        (!validation.ok || validation.recommendation.recommendedTabId === null)
      ) {
        schemaRetryUsed = true;
        lastRetryWasForExtraction = true;
        const selectedIds = selectedTabs.map((t) => t.tabId).join(', ');
        const reasonText = validation.ok
          ? 'No tools were called before returning a null recommendation.'
          : validation.errors.join(' ');

        onActivity?.({
          id: modelEventId,
          stepNumber: modelStepNumber,
          timestamp: new Date().toISOString(),
          kind: 'verdict',
          status: 'failed',
          turn,
          summary: 'Skipped product extraction — requesting tool calls for selected tabs.',
          errorMessage: reasonText,
          durationMs: turnDurationMs,
          tokenUsage: tokenUsageRecord,
        });

        const hasModelOutputStep = returnedSteps.some((s) => s.type === 'model_output');
        if (!hasModelOutputStep && combinedText) {
          history.push({
            type: 'model_output',
            content: [{type: 'text', text: combinedText}],
          });
        }

        history.push({
          type: 'user_input',
          content: [
            {
              type: 'text',
              text: [
                `You have NOT called extract_product_details for any selected tab yet (selected tabIds: [${selectedIds}]).`,
                'Do NOT output a final JSON recommendation yet and do NOT invent or assume missing data.',
                'Call the extract_product_details tool right now for each selected tabId first, then compare and validate before finalizing.',
              ].join('\n'),
            },
          ],
        });
        continue;
      }

      if (validation.ok) {
        onActivity?.({
          id: modelEventId,
          stepNumber: modelStepNumber,
          timestamp: new Date().toISOString(),
          kind: 'verdict',
          status: 'completed',
          turn,
          summary: 'Final structured recommendation validated.',
          detail: validation.recommendation.headline,
          durationMs: turnDurationMs,
          tokenUsage: tokenUsageRecord,
        });
        emitPartial();
        return finish('completed', validation.recommendation, null);
      }

      const errorDetail = validation.errors.join(' ');
      if (!schemaRetryUsed && turn < maxTurns) {
        schemaRetryUsed = true;
        schemaFormatRetryUsed = true;
        lastRetryWasForExtraction = false;
        onActivity?.({
          id: modelEventId,
          stepNumber: modelStepNumber,
          timestamp: new Date().toISOString(),
          kind: 'verdict',
          status: 'failed',
          turn,
          summary: 'Final response failed validation — retrying once with schema feedback.',
          errorMessage: errorDetail,
          durationMs: turnDurationMs,
          tokenUsage: tokenUsageRecord,
        });

        // If the turn returned no model_output step (only outputText), append it so history stays complete.
        const hasModelOutputStep = returnedSteps.some((s) => s.type === 'model_output');
        if (!hasModelOutputStep && combinedText) {
          history.push({
            type: 'model_output',
            content: [{type: 'text', text: combinedText}],
          });
        }

        // Append exact validation errors to the full conversation history and retry once.
        history.push({
          type: 'user_input',
          content: [
            {
              type: 'text',
              text: [
                'Your previous final response failed structured JSON validation.',
                'Fix every error below and return ONLY a valid JSON object matching the required schema. Do not invent missing product values.',
                '',
                'Validation errors:',
                ...validation.errors.map((e, i) => `${i + 1}. ${e}`),
              ].join('\n'),
            },
          ],
        });
        continue;
      }

      const fatalMessage = `Final recommendation could not be validated after retry: ${errorDetail}`;
      onActivity?.({
        id: modelEventId,
        stepNumber: modelStepNumber,
        timestamp: new Date().toISOString(),
        kind: 'verdict',
        status: 'failed',
        turn,
        summary: 'Final recommendation failed schema validation.',
        errorMessage: fatalMessage,
        durationMs: turnDurationMs,
        tokenUsage: tokenUsageRecord,
      });
      emitPartial();
      return finish('error', null, fatalMessage);
    }

    anyToolCallMade = true;
    lastRetryWasForExtraction = false;
    onActivity?.({
      id: modelEventId,
      stepNumber: modelStepNumber,
      timestamp: new Date().toISOString(),
      kind: 'reasoning',
      status: 'completed',
      turn,
      summary: `Requested ${functionCalls.length} tool ${functionCalls.length === 1 ? 'action' : 'actions'}: ${functionCalls.map((c) => c.name).join(', ')}.`,
      durationMs: turnDurationMs,
      tokenUsage: tokenUsageRecord,
    });

    const toolResultSteps: InteractionFunctionResultStep[] = [];
    for (const call of functionCalls) {
      if (signal?.aborted) {
        onActivity?.({
          id: makeEventId('cancelled-tool'),
          stepNumber: nextStepNumber(),
          timestamp: new Date().toISOString(),
          kind: 'tool',
          status: 'failed',
          turn,
          toolName: call.name,
          summary: `Cancelled before running ${call.name}.`,
        });
        return finish('cancelled', null, 'Stopped by user.');
      }

      const callId = call.id || makeEventId(`call-${turn}`);
      const toolStepNumber = nextStepNumber();
      const toolEventId = makeEventId(`tool-${call.name}`);
      const toolStart = performance.now();
      const safeArgs =
        call.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments)
          ? call.arguments
          : {};
      const actionSummary = buildToolActionSummary(call.name, safeArgs, context);

      onActivity?.({
        id: toolEventId,
        stepNumber: toolStepNumber,
        timestamp: new Date().toISOString(),
        kind:
          call.name === 'extract_product_details' || call.name === 'deep_extract_product_details'
            ? 'extraction'
            : 'tool',
        status: 'running',
        turn,
        toolName: call.name,
        summary: actionSummary,
        validatedArgs: safeArgs,
      });

      const executed = await executeAgentToolCall(call.name, call.arguments, context, {
        extractProductDetails: extractProductDetailsOverride,
        deepExtractProductDetails: deepExtractProductDetailsOverride,
      });
      const toolDurationMs = Math.round(performance.now() - toolStart);

      onActivity?.({
        id: toolEventId,
        stepNumber: toolStepNumber,
        timestamp: new Date().toISOString(),
        kind:
          call.name === 'extract_product_details' || call.name === 'deep_extract_product_details'
            ? 'extraction'
            : 'tool',
        status: executed.ok ? 'completed' : 'failed',
        turn,
        toolName: call.name,
        summary: executed.ok
          ? actionSummary
          : `${call.name} could not complete.`,
        validatedArgs: executed.validatedArgs,
        toolResult: executed.payload,
        errorMessage: executed.ok ? undefined : executed.errorMessage,
        durationMs: toolDurationMs,
      });

      const rawTabId = executed.validatedArgs.tabId;
      const numericTabId = typeof rawTabId === 'number' && Number.isFinite(rawTabId) ? rawTabId : null;
      let modelPayload: Record<string, unknown>;

      if (executed.ok && call.name === 'extract_product_details' && numericTabId !== null) {
        if (shallowExtractedTabIds.has(numericTabId) || deepExtractedTabIds.has(numericTabId)) {
          modelPayload = {
            tabId: numericTabId,
            alreadyExtracted: true,
            note: 'Product data already present in earlier tool result. Do not re-extract; proceed with comparison/scoring.',
          };
        } else {
          shallowExtractedTabIds.add(numericTabId);
          modelPayload = compactToolPayloadForModel(call.name, executed.payload);
        }
      } else if (
        executed.ok &&
        call.name === 'deep_extract_product_details' &&
        numericTabId !== null
      ) {
        if (deepExtractedTabIds.has(numericTabId)) {
          modelPayload = {
            tabId: numericTabId,
            alreadyDeepExtracted: true,
            note: 'Deep extraction data already present in earlier tool result.',
          };
        } else {
          deepExtractedTabIds.add(numericTabId);
          modelPayload = compactToolPayloadForModel(call.name, executed.payload);
        }
      } else {
        modelPayload = compactToolPayloadForModel(call.name, executed.payload);
      }

      toolResultSteps.push({
        type: 'function_result',
        call_id: callId,
        name: call.name,
        result: JSON.stringify(modelPayload),
      });

      emitPartial();
    }

    history.push(...toolResultSteps);
  }

  const limitMessage = `Reached the maximum limit of ${maxTurns} model turns before receiving a validated recommendation.`;
  onActivity?.({
    id: makeEventId('max-turns'),
    stepNumber: nextStepNumber(),
    timestamp: new Date().toISOString(),
    kind: 'reasoning',
    status: 'failed',
    turn: maxTurns,
    summary: `Stopped at the ${maxTurns}-turn limit.`,
    errorMessage: limitMessage,
  });

  return finish('max_turns', null, limitMessage);
}
