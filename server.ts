import 'dotenv/config';
import {GoogleGenAI} from '@google/genai';
import express, {type NextFunction, type Request, type Response} from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {createServer as createViteServer} from 'vite';
import {
  DEFAULT_GEMINI_MODEL,
  isOriginAllowed,
  parseAllowedOrigins,
  resolveConfiguredModel,
} from './server/config.ts';

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
const REQUEST_TIMEOUT_MS = 35_000;
const MAX_RETRIES = 2;
const ALLOWED_ORIGINS = parseAllowedOrigins();

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {'User-Agent': 'aistudio-build'},
    },
  });
}

function classifyUpstreamError(error: unknown): {
  status: number;
  code: string;
  message: string;
  retryable: boolean;
} {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return {
      status: 504,
      code: 'TIMEOUT',
      message: 'The Gemini request timed out or was cancelled.',
      retryable: false,
    };
  }

  const errObj = error as {status?: number; code?: number | string; message?: string};
  const status = typeof errObj?.status === 'number' ? errObj.status : 0;
  const rawMessage = errObj?.message || String(error);

  if (status === 401 || status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMessage)) {
    return {
      status: 403,
      code: 'API_KEY_INVALID',
      message:
        'Gemini API rejected the configured key. Check GEMINI_API_KEY on the server or in Settings > Secrets.',
      retryable: false,
    };
  }

  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(rawMessage)) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message:
        'Gemini API quota or rate limit exceeded. Wait briefly and retry, or check your billing tier.',
      retryable: true,
    };
  }

  if (status === 404 || /NOT_FOUND/i.test(rawMessage)) {
    return {
      status: 404,
      code: 'MODEL_NOT_FOUND',
      message: `Configured Gemini model was not found. Check GEMINI_MODEL on the server (default: ${DEFAULT_GEMINI_MODEL}).`,
      retryable: false,
    };
  }

  if (status === 503 || status === 500 || /UNAVAILABLE|INTERNAL/i.test(rawMessage)) {
    return {
      status: 502,
      code: 'UPSTREAM_UNAVAILABLE',
      message: 'Gemini API is temporarily unavailable. Please retry.',
      retryable: true,
    };
  }

  return {
    status: 502,
    code: 'UPSTREAM_ERROR',
    message: rawMessage.slice(0, 300) || 'Upstream Gemini request failed.',
    retryable: false,
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      {once: true}
    );
  });
}

function extractUsage(raw: unknown): {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  cachedInputTokens?: number | null;
} | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const u = (r.usage ?? r.usage_metadata ?? r.usageMetadata) as Record<string, unknown> | undefined;
  if (!u || typeof u !== 'object') return undefined;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const inputTokens =
    num(u.input_tokens) ?? num(u.total_input_tokens) ?? num(u.promptTokenCount) ?? num(u.prompt_token_count);
  const outputTokens =
    num(u.output_tokens) ?? num(u.total_output_tokens) ?? num(u.candidatesTokenCount) ?? num(u.candidates_token_count);
  const totalTokens =
    num(u.total_tokens) ?? num(u.totalTokenCount) ?? num(u.total_token_count);
  const cachedInputTokens =
    num(u.total_cached_tokens) ?? num(u.cached_input_tokens) ?? num(u.cachedContentTokenCount);
  if (inputTokens === null && outputTokens === null && totalTokens === null) return undefined;
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cachedInputTokens !== null ? {cachedInputTokens} : {}),
  };
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Restricted CORS middleware strictly scoped to /api routes.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const requestHost =
      (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host;

    res.setHeader('Vary', 'Origin');

    if (!isOriginAllowed(origin, requestHost, ALLOWED_ORIGINS)) {
      console.warn(
        `[BuyWise CORS] Denied origin: ${origin ?? '(none)'} (host: ${requestHost ?? '(unknown)'}). Add it to ALLOWED_ORIGINS and restart the server.`
      );
      res.status(403).json({
        error: {
          code: 'CORS_ORIGIN_DENIED',
          message: `Origin "${origin ?? ''}" is not allowed. Add "${origin ?? 'chrome-extension://<your-id>'}" to ALLOWED_ORIGINS in your server .env file and restart.`,
        },
      });
      return;
    }

    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  app.use(express.json({limit: '1mb'}));

  app.get('/api/health', (_req: Request, res: Response) => {
    const modelCheck = resolveConfiguredModel();
    res.json({
      ok: true,
      configured: getGeminiClient() !== null,
      model: modelCheck.ok ? modelCheck.model : DEFAULT_GEMINI_MODEL,
      allowedOriginsCount: ALLOWED_ORIGINS.size,
    });
  });

  app.post('/api/agent/turn', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: {
          code: 'API_KEY_MISSING',
          message:
            'Server GEMINI_API_KEY is not configured. Set it in your backend .env file or AI Studio Settings > Secrets.',
        },
      });
      return;
    }

    const body = req.body as {
      model?: unknown;
      input?: unknown;
      systemInstruction?: unknown;
      tools?: unknown;
      responseFormat?: unknown;
      thinkingLevel?: unknown;
      maxOutputTokens?: unknown;
    };

    const modelResolution = resolveConfiguredModel(body?.model);
    if (!modelResolution.ok) {
      res.status(400).json({
        error: {
          code: 'INVALID_MODEL',
          message: modelResolution.error,
        },
      });
      return;
    }

    if (!Array.isArray(body?.input) || body.input.length === 0) {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: 'Request body must include a non-empty interaction history array in "input".',
        },
      });
      return;
    }

    if (body.systemInstruction !== undefined && typeof body.systemInstruction !== 'string') {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: '"systemInstruction" must be a string.',
        },
      });
      return;
    }

    if (body.tools !== undefined && !Array.isArray(body.tools)) {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: '"tools" must be an array of tool declarations.',
        },
      });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    try {
      let lastError: ReturnType<typeof classifyUpstreamError> | null = null;

      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        try {
          const payload: Record<string, unknown> = {
            model: modelResolution.model,
            input: body.input,
            store: false,
          };

          if (body.systemInstruction) {
            payload.system_instruction = body.systemInstruction;
          }
          if (body.tools && body.tools.length > 0) {
            payload.tools = body.tools;
          }
          if (body.responseFormat) {
            payload.response_format = body.responseFormat;
          }
          const genConfig: Record<string, unknown> = {};
          if (
            body.thinkingLevel === 'minimal' ||
            body.thinkingLevel === 'low' ||
            body.thinkingLevel === 'medium' ||
            body.thinkingLevel === 'high'
          ) {
            genConfig.thinking_level = body.thinkingLevel;
          }
          if (
            typeof body.maxOutputTokens === 'number' &&
            Number.isFinite(body.maxOutputTokens) &&
            body.maxOutputTokens > 0
          ) {
            genConfig.max_output_tokens = Math.round(body.maxOutputTokens);
          }
          if (Object.keys(genConfig).length > 0) {
            payload.generation_config = genConfig;
          }

          const interaction = await Promise.race([
            ai.interactions.create(
              payload as Parameters<typeof ai.interactions.create>[0]
            ),
            new Promise<never>((_, reject) => {
              if (controller.signal.aborted) {
                reject(new DOMException('Aborted', 'AbortError'));
                return;
              }
              controller.signal.addEventListener(
                'abort',
                () => reject(new DOMException('Aborted', 'AbortError')),
                {once: true}
              );
            }),
          ]);

          const resolved = interaction as {
            id?: string;
            status?: string;
            steps?: unknown[];
            output_text?: string;
            usage?: unknown;
            usage_metadata?: unknown;
            usageMetadata?: unknown;
          };
          const usage = extractUsage(resolved);

          res.json({
            id: resolved.id ?? null,
            model: modelResolution.model,
            status: resolved.status ?? 'completed',
            steps: Array.isArray(resolved.steps) ? resolved.steps : [],
            outputText:
              typeof resolved.output_text === 'string' ? resolved.output_text : null,
            ...(usage ? {usage} : {}),
            retries: attempt,
          });
          return;
        } catch (err) {
          const classified = classifyUpstreamError(err);
          lastError = classified;
          if (!classified.retryable || attempt === MAX_RETRIES || controller.signal.aborted) {
            res.status(classified.status).json({
              error: {
                code: classified.code,
                message: classified.message,
              },
            });
            return;
          }
          const baseMs = 600 * Math.pow(2, attempt);
          const backoffMs = baseMs + Math.round(Math.random() * 300);
          await sleep(backoffMs, controller.signal);
        }
      }

      res.status(lastError?.status ?? 502).json({
        error: {
          code: lastError?.code ?? 'UPSTREAM_ERROR',
          message: lastError?.message ?? 'Gemini request failed.',
        },
      });
    } catch (err) {
      const classified = classifyUpstreamError(err);
      if (!res.headersSent) {
        res.status(classified.status).json({
          error: {
            code: classified.code,
            message: classified.message,
          },
        });
      }
    } finally {
      clearTimeout(timeout);
    }
  });

  // SSE streaming endpoint forwarding live non-reasoning events during each model turn.
  app.post('/api/agent/turn/stream', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: {
          code: 'API_KEY_MISSING',
          message:
            'Server GEMINI_API_KEY is not configured. Set it in your backend .env file or AI Studio Settings > Secrets.',
        },
      });
      return;
    }

    const body = req.body as {
      model?: unknown;
      input?: unknown;
      systemInstruction?: unknown;
      tools?: unknown;
      responseFormat?: unknown;
      thinkingLevel?: unknown;
      maxOutputTokens?: unknown;
    };

    const modelResolution = resolveConfiguredModel(body?.model);
    if (!modelResolution.ok) {
      res.status(400).json({error: {code: 'INVALID_MODEL', message: modelResolution.error}});
      return;
    }

    if (!Array.isArray(body?.input) || body.input.length === 0) {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: 'Request body must include a non-empty interaction history array in "input".',
        },
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    try {
      writeEvent('turn_start', {model: modelResolution.model});

      const payload: Record<string, unknown> = {
        model: modelResolution.model,
        input: body.input,
        store: false,
        stream: true,
      };
      if (typeof body.systemInstruction === 'string' && body.systemInstruction) {
        payload.system_instruction = body.systemInstruction;
      }
      if (Array.isArray(body.tools) && body.tools.length > 0) {
        payload.tools = body.tools;
      }
      if (body.responseFormat) {
        payload.response_format = body.responseFormat;
      }
      const streamGenConfig: Record<string, unknown> = {};
      if (
        body.thinkingLevel === 'minimal' ||
        body.thinkingLevel === 'low' ||
        body.thinkingLevel === 'medium' ||
        body.thinkingLevel === 'high'
      ) {
        streamGenConfig.thinking_level = body.thinkingLevel;
      }
      if (
        typeof body.maxOutputTokens === 'number' &&
        Number.isFinite(body.maxOutputTokens) &&
        body.maxOutputTokens > 0
      ) {
        streamGenConfig.max_output_tokens = Math.round(body.maxOutputTokens);
      }
      if (Object.keys(streamGenConfig).length > 0) {
        payload.generation_config = streamGenConfig;
      }

      const stream = (await ai.interactions.create(
        payload as Parameters<typeof ai.interactions.create>[0]
      )) as AsyncIterable<Record<string, unknown>>;

      interface StepAccEntry {
        index: number;
        step: Record<string, unknown>;
        argsChunks: string[];
        textChunks: string[];
        summaryBlocks: Array<Record<string, unknown>>;
        finalized: boolean;
      }
      const entriesByIndex = new Map<number, StepAccEntry>();
      const stepOrder: number[] = [];
      let authoritativeSteps: Record<string, unknown>[] | null = null;
      let interactionId: string | null = null;
      let status = 'completed';
      let charsReceived = 0;
      const textParts: string[] = [];
      const seenCallIds = new Set<string>();
      let streamUsage: ReturnType<typeof extractUsage> = undefined;

      const ensureStepEntry = (index: number, initial?: Record<string, unknown>): StepAccEntry => {
        let entry = entriesByIndex.get(index);
        if (!entry) {
          entry = {
            index,
            step: initial ? {...initial} : {type: 'unknown'},
            argsChunks: [],
            textChunks: [],
            summaryBlocks: [],
            finalized: false,
          };
          entriesByIndex.set(index, entry);
          stepOrder.push(index);
        } else if (
          initial &&
          typeof initial.type === 'string' &&
          (entry.step.type === 'unknown' || entry.step.type === initial.type)
        ) {
          entry.step = {...entry.step, ...initial};
        }
        return entry;
      };

      const detectCall = (step: Record<string, unknown>) => {
        if (step.type !== 'function_call') return;
        const callId = typeof step.id === 'string' ? step.id : '';
        const name = typeof step.name === 'string' ? step.name : '';
        if (callId && name && !seenCallIds.has(callId)) {
          seenCallIds.add(callId);
          writeEvent('tool_call_detected', {id: callId, name});
        }
      };

      const finalizeStepEntry = (entry: StepAccEntry): Record<string, unknown> => {
        if (entry.finalized) return entry.step;
        entry.finalized = true;
        const step = {...entry.step};
        if (step.type === 'function_call') {
          if (entry.argsChunks.length > 0) {
            const rawArgs = entry.argsChunks.join('').trim();
            if (rawArgs) {
              try {
                const parsed = JSON.parse(rawArgs) as unknown;
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  step.arguments = parsed;
                }
              } catch {
                // Keep existing arguments object.
              }
            }
          }
          if (!step.arguments || typeof step.arguments !== 'object' || Array.isArray(step.arguments)) {
            step.arguments = {};
          }
        } else if (step.type === 'model_output' && entry.textChunks.length > 0) {
          const hasText =
            Array.isArray(step.content) &&
            step.content.some(
              (b) =>
                b &&
                typeof b === 'object' &&
                (b as {type?: string}).type === 'text' &&
                typeof (b as {text?: unknown}).text === 'string' &&
                (b as {text: string}).text.length > 0
            );
          if (!hasText) {
            step.content = [{type: 'text', text: entry.textChunks.join('')}];
          }
        } else if (step.type === 'thought' && entry.summaryBlocks.length > 0 && !step.summary) {
          step.summary = entry.summaryBlocks;
        }
        entry.step = step;
        return step;
      };

      for await (const event of stream) {
        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        const eventType = typeof event.event_type === 'string' ? event.event_type : '';
        const eventInteraction = event.interaction as
          | {id?: string; status?: string; steps?: unknown[]; output_text?: string}
          | undefined;

        const evUsage = extractUsage(eventInteraction) ?? extractUsage(event);
        if (evUsage) {
          streamUsage = evUsage;
        }
        if (eventInteraction?.id) {
          interactionId = eventInteraction.id;
        }
        if (eventInteraction?.status) {
          status = eventInteraction.status;
        }

        if (eventType === 'step.start') {
          const step = event.step as Record<string, unknown> | undefined;
          const index = typeof event.index === 'number' ? event.index : stepOrder.length;
          if (step && typeof step.type === 'string') {
            const entry = ensureStepEntry(index, step);
            detectCall(entry.step);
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
          if (!delta || typeof delta.type !== 'string') continue;
          const pickDeltaIndex = (expectedType: string): number => {
            if (typeof event.index === 'number') return event.index;
            const lastIdx = stepOrder.length > 0 ? stepOrder[stepOrder.length - 1] : undefined;
            if (lastIdx !== undefined) {
              const lastEntry = entriesByIndex.get(lastIdx);
              if (
                lastEntry &&
                !lastEntry.finalized &&
                (lastEntry.step.type === 'unknown' || lastEntry.step.type === expectedType)
              ) {
                return lastIdx;
              }
            }
            return stepOrder.length;
          };
          if (delta.type === 'text' && typeof delta.text === 'string' && delta.text.length > 0) {
            const index = pickDeltaIndex('model_output');
            const entry = ensureStepEntry(index, {type: 'model_output', content: []});
            entry.textChunks.push(delta.text);
            charsReceived += delta.text.length;
            textParts.push(delta.text);
            writeEvent('output_progress', {charsReceived});
          } else if (delta.type === 'arguments_delta' && typeof delta.arguments === 'string') {
            const index =
              typeof event.index === 'number'
                ? event.index
                : stepOrder.length > 0
                  ? stepOrder[stepOrder.length - 1]
                  : 0;
            const entry = ensureStepEntry(index);
            entry.argsChunks.push(delta.arguments);
          } else if (delta.type === 'thought_signature' && typeof delta.signature === 'string') {
            const index = pickDeltaIndex('thought');
            const entry = ensureStepEntry(index, {type: 'thought'});
            entry.step.signature = delta.signature;
          } else if (
            delta.type === 'thought_summary' &&
            delta.content &&
            typeof delta.content === 'object'
          ) {
            const index = pickDeltaIndex('thought');
            const entry = ensureStepEntry(index, {type: 'thought'});
            entry.summaryBlocks.push(delta.content);
          }
        } else if (eventType === 'step.stop') {
          const step = event.step as Record<string, unknown> | undefined;
          const index =
            typeof event.index === 'number'
              ? event.index
              : stepOrder.length > 0
                ? stepOrder[stepOrder.length - 1]
                : 0;
          if (step && typeof step.type === 'string') {
            const entry = ensureStepEntry(index, step);
            detectCall(entry.step);
            finalizeStepEntry(entry);
          } else if (entriesByIndex.has(index)) {
            finalizeStepEntry(entriesByIndex.get(index)!);
          }
        } else if (eventType === 'interaction.completed' || eventType === 'interaction.complete') {
          if (Array.isArray(eventInteraction?.steps) && eventInteraction.steps.length > 0) {
            const list: Record<string, unknown>[] = [];
            for (const step of eventInteraction.steps) {
              if (step && typeof step === 'object') {
                const record = step as Record<string, unknown>;
                list.push(record);
                detectCall(record);
              }
            }
            authoritativeSteps = list;
          }
          if (typeof eventInteraction?.output_text === 'string' && eventInteraction.output_text) {
            textParts.length = 0;
            textParts.push(eventInteraction.output_text);
          }
        }
      }

      const assembledSteps =
        authoritativeSteps && authoritativeSteps.length > 0
          ? authoritativeSteps
          : [...stepOrder]
              .sort((a, b) => a - b)
              .map((idx) => entriesByIndex.get(idx))
              .filter((e): e is StepAccEntry => Boolean(e))
              .map(finalizeStepEntry)
              .filter((step) => typeof step.type === 'string' && step.type !== 'unknown');

      writeEvent('turn_complete', {
        id: interactionId,
        model: modelResolution.model,
        status,
        steps: assembledSteps,
        outputText: textParts.length > 0 ? textParts.join('') : null,
        ...(streamUsage ? {usage: streamUsage} : {}),
      });
    } catch (err) {
      const classified = classifyUpstreamError(err);
      writeEvent('error', {code: classified.code, message: classified.message});
    } finally {
      clearTimeout(timeout);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Mount Vite dev middleware in development, or serve dist/ statically in production.
  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({error: {code: 'NOT_FOUND', message: 'API route not found.'}});
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `BuyWise Agent proxy listening on http://localhost:${PORT} (model: ${
        process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL
      })`
    );
  });
}

void createApp();
