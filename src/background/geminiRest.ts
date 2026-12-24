import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentStreamEvent,
  InteractionStep,
  ModelUsageMetadata,
} from '@/src/types/agent';
import {
  DEFAULT_EXTENSION_MODEL,
  redactPotentialSecrets,
} from './storage';

export const GEMINI_INTERACTIONS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/interactions';

const DEFAULT_TURN_TIMEOUT_MS = 35_000;
const TEST_KEY_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RETRIES = 2;

export function extractGeminiUsageMetadata(raw: unknown): ModelUsageMetadata | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  const u = (rec.usage ?? rec.usage_metadata ?? rec.usageMetadata) as
    | Record<string, unknown>
    | undefined;
  if (!u || typeof u !== 'object') return undefined;

  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;

  const inputTokens =
    num(u.input_tokens) ?? num(u.total_input_tokens) ?? num(u.promptTokenCount) ?? num(u.prompt_token_count);
  const outputTokens =
    num(u.output_tokens) ?? num(u.total_output_tokens) ?? num(u.candidatesTokenCount) ?? num(u.candidates_token_count);
  const totalTokens =
    num(u.total_tokens) ?? num(u.totalTokenCount) ?? num(u.total_token_count);
  const cachedInputTokens =
    num(u.total_cached_tokens) ??
    num(u.cached_input_tokens) ??
    num(u.cachedContentTokenCount) ??
    num(u.cached_content_token_count);

  if (inputTokens === null && outputTokens === null && totalTokens === null) {
    return undefined;
  }
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cachedInputTokens !== null ? {cachedInputTokens} : {}),
  };
}

/**
 * Exponential backoff with full jitter, honoring numeric Retry-After headers when present.
 */
export function computeBackoffDelayMs(
  attempt: number,
  retryAfterHeader?: string | null,
  randomFn: () => number = Math.random
): number {
  if (retryAfterHeader) {
    const parsedSec = Number.parseFloat(retryAfterHeader.trim());
    if (Number.isFinite(parsedSec) && parsedSec > 0) {
      return Math.min(10_000, Math.round(parsedSec * 1000));
    }
  }
  const baseMs = 600 * Math.pow(2, Math.max(0, attempt));
  const capped = Math.min(8_000, baseMs);
  const jitter = Math.round(randomFn() * Math.min(400, capped * 0.5));
  return Math.min(10_000, capped + jitter);
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, {once: true});
  });
}

export interface ClassifiedGeminiError {
  code: string;
  message: string;
  retryable: boolean;
}

export function classifyGeminiRestError(
  status: number,
  rawBodyOrMessage: string
): ClassifiedGeminiError {
  const safeText = redactPotentialSecrets(rawBodyOrMessage || '').slice(0, 400);

  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|PERMISSION_DENIED|invalid api key|api key not valid/i.test(safeText)
  ) {
    return {
      code: 'API_KEY_INVALID',
      message:
        'Your Gemini API key was rejected or lacks permission. Open Settings to verify, update, or test your key.',
      retryable: false,
    };
  }

  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(safeText)) {
    return {
      code: 'RATE_LIMITED',
      message:
        'Gemini API quota or rate limit exceeded. Wait a moment and retry, or check your Google AI Studio quota/billing.',
      retryable: true,
    };
  }

  if (status === 404 || /NOT_FOUND/i.test(safeText)) {
    return {
      code: 'MODEL_NOT_FOUND',
      message: `Selected Gemini model was not found. Open Settings and choose ${DEFAULT_EXTENSION_MODEL} or gemini-3.5-flash-lite.`,
      retryable: false,
    };
  }

  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return {
      code: 'UPSTREAM_UNAVAILABLE',
      message: 'Gemini API is temporarily unavailable. Please retry in a few seconds.',
      retryable: true,
    };
  }

  return {
    code: status > 0 ? `HTTP_${status}` : 'UPSTREAM_ERROR',
    message:
      safeText.trim() ||
      'Gemini API request failed. Check your API key in Settings and try again.',
    retryable: false,
  };
}

export function classifyThrownGeminiError(error: unknown, timedOut: boolean): ClassifiedGeminiError {
  if (timedOut) {
    return {
      code: 'TIMEOUT',
      message: 'The Gemini API request timed out. Please retry.',
      retryable: true,
    };
  }
  if (
    (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')) ||
    (error instanceof Error && /abort|cancel/i.test(error.name))
  ) {
    return {
      code: 'CANCELLED',
      message: 'Request cancelled.',
      retryable: false,
    };
  }
  const msg = error instanceof Error ? redactPotentialSecrets(error.message) : String(error);
  if (error instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(msg)) {
    return {
      code: 'NETWORK_ERROR',
      message:
        'Network error reaching generativelanguage.googleapis.com. Check your internet connection and retry.',
      retryable: true,
    };
  }
  return {
    code: 'UPSTREAM_ERROR',
    message: msg.slice(0, 300) || 'Gemini API request failed.',
    retryable: false,
  };
}

function extractApiErrorMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as {
      error?: {message?: string; status?: string};
      message?: string;
    };
    const parts = [parsed.error?.status, parsed.error?.message ?? parsed.message].filter(Boolean);
    if (parts.length > 0) return parts.join(': ');
  } catch {
    // Plain text error response
  }
  return text;
}

interface AccumulatedStepEntry {
  index: number;
  step: InteractionStep;
  argsChunks: string[];
  textChunks: string[];
  summaryBlocks: Array<Record<string, unknown>>;
  finalized: boolean;
}

interface StreamAccumulator {
  interactionId: string | null;
  status: string;
  entriesByIndex: Map<number, AccumulatedStepEntry>;
  stepOrder: number[];
  authoritativeSteps: InteractionStep[] | null;
  textParts: string[];
  charsReceived: number;
  seenCallIds: Set<string>;
  usage?: ModelUsageMetadata;
}

function createAccumulator(): StreamAccumulator {
  return {
    interactionId: null,
    status: 'completed',
    entriesByIndex: new Map(),
    stepOrder: [],
    authoritativeSteps: null,
    textParts: [],
    charsReceived: 0,
    seenCallIds: new Set<string>(),
  };
}

function recordFunctionCallDetection(
  step: InteractionStep,
  acc: StreamAccumulator,
  onEvent: (ev: AgentStreamEvent) => void
): void {
  if (step.type !== 'function_call') return;
  const callId = typeof step.id === 'string' ? step.id : '';
  const name = typeof step.name === 'string' ? step.name : '';
  if (callId && name && !acc.seenCallIds.has(callId)) {
    acc.seenCallIds.add(callId);
    onEvent({type: 'tool_call_detected', id: callId, name});
  }
}

function ensureEntry(
  acc: StreamAccumulator,
  index: number,
  initialStep?: InteractionStep
): AccumulatedStepEntry {
  let entry = acc.entriesByIndex.get(index);
  if (!entry) {
    entry = {
      index,
      step: initialStep ? {...initialStep} : {type: 'unknown'},
      argsChunks: [],
      textChunks: [],
      summaryBlocks: [],
      finalized: false,
    };
    acc.entriesByIndex.set(index, entry);
    acc.stepOrder.push(index);
  } else if (
    initialStep &&
    typeof initialStep.type === 'string' &&
    (entry.step.type === 'unknown' || entry.step.type === initialStep.type)
  ) {
    entry.step = {
      ...entry.step,
      ...initialStep,
    };
  }
  return entry;
}

function finalizeEntry(entry: AccumulatedStepEntry): InteractionStep {
  if (entry.finalized) return entry.step;
  entry.finalized = true;

  const step: Record<string, unknown> = {...entry.step};

  if (step.type === 'function_call') {
    if (entry.argsChunks.length > 0) {
      const rawArgs = entry.argsChunks.join('').trim();
      if (rawArgs) {
        try {
          const parsed = JSON.parse(rawArgs) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            step.arguments = parsed as Record<string, unknown>;
          }
        } catch {
          // Keep existing arguments object if chunked JSON was malformed.
        }
      }
    }
    if (!step.arguments || typeof step.arguments !== 'object' || Array.isArray(step.arguments)) {
      step.arguments = {};
    }
  } else if (step.type === 'model_output' && entry.textChunks.length > 0) {
    const existingText =
      Array.isArray(step.content) &&
      step.content.some(
        (b) =>
          b &&
          typeof b === 'object' &&
          (b as {type?: string}).type === 'text' &&
          typeof (b as {text?: unknown}).text === 'string' &&
          (b as {text: string}).text.length > 0
      );
    if (!existingText) {
      step.content = [{type: 'text', text: entry.textChunks.join('')}];
    }
  } else if (step.type === 'thought' && entry.summaryBlocks.length > 0 && !step.summary) {
    step.summary = entry.summaryBlocks;
  }

  entry.step = step as InteractionStep;
  return entry.step;
}

function getFinalizedSteps(acc: StreamAccumulator): InteractionStep[] {
  if (acc.authoritativeSteps && acc.authoritativeSteps.length > 0) {
    return acc.authoritativeSteps;
  }
  const sortedIndexes = [...acc.stepOrder].sort((a, b) => a - b);
  return sortedIndexes
    .map((idx) => acc.entriesByIndex.get(idx))
    .filter((entry): entry is AccumulatedStepEntry => Boolean(entry))
    .map(finalizeEntry)
    .filter((step) => typeof step.type === 'string' && step.type !== 'unknown');
}

function processInteractionEvent(
  event: Record<string, unknown>,
  acc: StreamAccumulator,
  onEvent: (ev: AgentStreamEvent) => void
): void {
  const eventType = typeof event.event_type === 'string' ? event.event_type : '';
  const eventInteraction = event.interaction as
    | {id?: string; status?: string; steps?: unknown[]; output_text?: string}
    | undefined;

  const eventUsage =
    extractGeminiUsageMetadata(eventInteraction) ?? extractGeminiUsageMetadata(event);
  if (eventUsage) {
    acc.usage = eventUsage;
  }

  if (eventInteraction?.id) {
    acc.interactionId = eventInteraction.id;
  }
  if (eventInteraction?.status) {
    acc.status = eventInteraction.status;
  }

  if (eventType === 'step.start') {
    const rawStep = event.step as InteractionStep | undefined;
    const index = typeof event.index === 'number' ? event.index : acc.stepOrder.length;
    if (rawStep && typeof rawStep.type === 'string') {
      const entry = ensureEntry(acc, index, rawStep);
      recordFunctionCallDetection(entry.step, acc, onEvent);
      // Capture any inline text already present on model_output step.start
      if (rawStep.type === 'model_output' && Array.isArray(rawStep.content)) {
        for (const block of rawStep.content) {
          if (
            block &&
            typeof block === 'object' &&
            (block as {type?: string}).type === 'text' &&
            typeof (block as {text?: unknown}).text === 'string' &&
            (block as {text: string}).text.length > 0
          ) {
            const text = (block as {text: string}).text;
            entry.textChunks.push(text);
            acc.charsReceived += text.length;
            acc.textParts.push(text);
            onEvent({type: 'output_progress', charsReceived: acc.charsReceived});
          }
        }
      }
    }
  } else if (eventType === 'step.delta') {
    const delta = event.delta as
      | {
          type?: string;
          text?: string;
          arguments?: string;
          signature?: string;
          content?: Record<string, unknown>;
        }
      | undefined;
    if (!delta || typeof delta.type !== 'string') return;

    const pickDeltaIndex = (expectedType: string): number => {
      if (typeof event.index === 'number') return event.index;
      const lastIdx = acc.stepOrder.length > 0 ? acc.stepOrder[acc.stepOrder.length - 1] : undefined;
      if (lastIdx !== undefined) {
        const lastEntry = acc.entriesByIndex.get(lastIdx);
        if (
          lastEntry &&
          !lastEntry.finalized &&
          (lastEntry.step.type === 'unknown' || lastEntry.step.type === expectedType)
        ) {
          return lastIdx;
        }
      }
      return acc.stepOrder.length;
    };

    if (delta.type === 'text' && typeof delta.text === 'string' && delta.text.length > 0) {
      const index = pickDeltaIndex('model_output');
      const entry = ensureEntry(acc, index, {type: 'model_output', content: []});
      entry.textChunks.push(delta.text);
      acc.charsReceived += delta.text.length;
      acc.textParts.push(delta.text);
      onEvent({type: 'output_progress', charsReceived: acc.charsReceived});
    } else if (delta.type === 'arguments_delta' && typeof delta.arguments === 'string') {
      const index =
        typeof event.index === 'number'
          ? event.index
          : acc.stepOrder.length > 0
            ? acc.stepOrder[acc.stepOrder.length - 1]
            : 0;
      const entry = ensureEntry(acc, index);
      entry.argsChunks.push(delta.arguments);
    } else if (delta.type === 'thought_signature' && typeof delta.signature === 'string') {
      const index = pickDeltaIndex('thought');
      const entry = ensureEntry(acc, index, {type: 'thought'});
      entry.step.signature = delta.signature;
    } else if (delta.type === 'thought_summary' && delta.content && typeof delta.content === 'object') {
      const index = pickDeltaIndex('thought');
      const entry = ensureEntry(acc, index, {type: 'thought'});
      entry.summaryBlocks.push(delta.content);
    }
  } else if (eventType === 'step.stop') {
    const rawStep = event.step as InteractionStep | undefined;
    const index =
      typeof event.index === 'number'
        ? event.index
        : acc.stepOrder.length > 0
          ? acc.stepOrder[acc.stepOrder.length - 1]
          : 0;
    if (rawStep && typeof rawStep.type === 'string') {
      const entry = ensureEntry(acc, index, rawStep);
      recordFunctionCallDetection(entry.step, acc, onEvent);
      finalizeEntry(entry);
    } else if (acc.entriesByIndex.has(index)) {
      finalizeEntry(acc.entriesByIndex.get(index)!);
    }
  } else if (eventType === 'interaction.completed' || eventType === 'interaction.complete') {
    if (Array.isArray(eventInteraction?.steps) && eventInteraction.steps.length > 0) {
      const authoritative: InteractionStep[] = [];
      for (const rawStep of eventInteraction.steps) {
        if (rawStep && typeof rawStep === 'object') {
          const step = rawStep as InteractionStep;
          authoritative.push(step);
          recordFunctionCallDetection(step, acc, onEvent);
        }
      }
      acc.authoritativeSteps = authoritative;
    }
    if (typeof eventInteraction?.output_text === 'string' && eventInteraction.output_text) {
      acc.textParts.length = 0;
      acc.textParts.push(eventInteraction.output_text);
    }
  }
}

export function buildInteractionsRequestBody(
  request: Omit<AgentModelTurnRequest, 'signal' | 'onStreamEvent'>,
  model: string,
  stream: boolean
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model,
    input: request.input,
    store: false,
    stream,
  };
  if (request.systemInstruction) {
    payload.system_instruction = request.systemInstruction;
  }
  if (Array.isArray(request.tools) && request.tools.length > 0) {
    payload.tools = request.tools;
  }
  if (request.responseFormat) {
    payload.response_format = request.responseFormat;
  }
  const generationConfig: Record<string, unknown> = {};
  if (
    request.thinkingLevel === 'minimal' ||
    request.thinkingLevel === 'low' ||
    request.thinkingLevel === 'medium' ||
    request.thinkingLevel === 'high'
  ) {
    generationConfig.thinking_level = request.thinkingLevel;
  }
  if (
    typeof request.maxOutputTokens === 'number' &&
    Number.isFinite(request.maxOutputTokens) &&
    request.maxOutputTokens > 0
  ) {
    generationConfig.max_output_tokens = Math.round(request.maxOutputTokens);
  }
  if (Object.keys(generationConfig).length > 0) {
    payload.generation_config = generationConfig;
  }
  return payload;
}

/**
 * Executes a single streaming Gemini Interactions REST API turn directly from
 * the MV3 background service worker. Uses the x-goog-api-key header (never URL
 * query strings) and never logs or echoes the key.
 */
export async function runGeminiRestTurn(params: {
  apiKey: string;
  model: string;
  request: Omit<AgentModelTurnRequest, 'signal' | 'onStreamEvent'>;
  signal: AbortSignal;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
  onEvent: (event: AgentStreamEvent) => void;
}): Promise<AgentModelTurnResponse> {
  const {
    apiKey,
    model,
    request,
    signal,
    timeoutMs = DEFAULT_TURN_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    fetchImpl = fetch,
    sleepImpl = sleepWithAbort,
    onEvent,
  } = params;

  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (signal.aborted) {
    controller.abort();
  } else {
    signal.addEventListener('abort', onParentAbort, {once: true});
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let retriesUsed = 0;

  try {
    onEvent({type: 'turn_start', model});

    let response: Response | null = null;
    const requestBody = JSON.stringify(buildInteractionsRequestBody(request, model, true));

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      response = await fetchImpl(`${GEMINI_INTERACTIONS_ENDPOINT}?alt=sse`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          'x-goog-api-key': apiKey,
        },
        body: requestBody,
        signal: controller.signal,
      });

      if (response.ok) break;

      const errorText = await response.text().catch(() => '');
      const classified = classifyGeminiRestError(
        response.status,
        extractApiErrorMessage(errorText)
      );

      if (
        classified.retryable &&
        (response.status === 429 || response.status === 503 || response.status === 502 || response.status === 500) &&
        attempt < maxRetries &&
        !controller.signal.aborted
      ) {
        retriesUsed += 1;
        const retryAfter = response.headers?.get?.('retry-after') ?? null;
        const delayMs = computeBackoffDelayMs(attempt, retryAfter);
        await sleepImpl(delayMs, controller.signal);
        continue;
      }

      const err = new Error(classified.message);
      (err as {code?: string}).code = classified.code;
      throw err;
    }

    if (!response || !response.ok) {
      const err = new Error('Gemini API request failed after retries.');
      (err as {code?: string}).code = 'RATE_LIMITED';
      throw err;
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream') || !response.body) {
      const data = (await response.json()) as {
        id?: string;
        status?: string;
        steps?: InteractionStep[];
        output_text?: string;
        usage?: unknown;
        usage_metadata?: unknown;
        usageMetadata?: unknown;
      };
      const usage = extractGeminiUsageMetadata(data);
      const turnResponse: AgentModelTurnResponse = {
        id: data.id ?? null,
        model,
        status: data.status ?? 'completed',
        steps: Array.isArray(data.steps) ? data.steps : [],
        outputText: typeof data.output_text === 'string' ? data.output_text : null,
        ...(usage ? {usage} : {}),
        retries: retriesUsed,
      };
      onEvent({type: 'turn_complete', response: turnResponse});
      return turnResponse;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const acc = createAccumulator();

    const consumeFrame = (rawFrame: string) => {
      const dataLines: string[] = [];
      for (const line of rawFrame.split(/\r?\n/)) {
        if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      const rawJson = dataLines.join('\n');
      if (!rawJson || rawJson === '[DONE]') return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawJson) as Record<string, unknown>;
      } catch {
        return;
      }
      if (parsed.error && typeof parsed.error === 'object') {
        const errObj = parsed.error as {code?: number; status?: string; message?: string};
        const status = typeof errObj.code === 'number' ? errObj.code : 500;
        const classified = classifyGeminiRestError(
          status,
          `${errObj.status ?? ''} ${errObj.message ?? ''}`.trim()
        );
        const err = new Error(classified.message);
        (err as {code?: string}).code = classified.code;
        throw err;
      }
      processInteractionEvent(parsed, acc, onEvent);
    };

    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        let sep = buffer.indexOf('\n\n');
        while (sep !== -1) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          consumeFrame(frame);
          sep = buffer.indexOf('\n\n');
        }
      }
      if (buffer.trim()) {
        consumeFrame(buffer);
      }
    } finally {
      reader.releaseLock();
    }

    const finalResponse: AgentModelTurnResponse = {
      id: acc.interactionId,
      model,
      status: acc.status,
      steps: getFinalizedSteps(acc),
      outputText: acc.textParts.length > 0 ? acc.textParts.join('') : null,
      ...(acc.usage ? {usage: acc.usage} : {}),
      retries: retriesUsed,
    };
    onEvent({type: 'turn_complete', response: finalResponse});
    return finalResponse;
  } catch (err) {
    if ((err as {code?: string})?.code) {
      throw err;
    }
    const classified = classifyThrownGeminiError(err, timedOut);
    const wrapped = new Error(classified.message);
    (wrapped as {code?: string}).code = classified.code;
    throw wrapped;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Lightweight live validation call to verify a user-provided Gemini API key
 * against the Interactions REST endpoint without storing or logging it.
 */
export async function testGeminiRestApiKey(params: {
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
}): Promise<{ok: true; model: string} | {ok: false; code: string; message: string}> {
  const {apiKey, model, fetchImpl = fetch} = params;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TEST_KEY_TIMEOUT_MS);

  try {
    const response = await fetchImpl(GEMINI_INTERACTIONS_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model,
        input: [{type: 'user_input', content: [{type: 'text', text: 'Reply OK'}]}],
        store: false,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      const classified = classifyGeminiRestError(
        response.status,
        extractApiErrorMessage(errorText)
      );
      return {ok: false, code: classified.code, message: classified.message};
    }

    return {ok: true, model};
  } catch (err) {
    const classified = classifyThrownGeminiError(err, timedOut);
    return {ok: false, code: classified.code, message: classified.message};
  } finally {
    clearTimeout(timer);
  }
}
