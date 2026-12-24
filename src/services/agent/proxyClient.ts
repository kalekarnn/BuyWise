import {isChromeExtensionRuntime} from '@/src/services/tabs';
import type {
  AgentModelClient,
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentStreamEvent,
} from '@/src/types/agent';

const PROXY_URL_STORAGE_KEY = 'buywise_proxy_url';

export function getSavedAgentProxyUrl(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(PROXY_URL_STORAGE_KEY)?.trim();
    if (!raw) return null;
    return raw.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function saveAgentProxyUrl(rawUrl: string): string | null {
  const cleaned = rawUrl.trim().replace(/\/+$/, '');
  try {
    if (typeof localStorage === 'undefined') return cleaned || null;
    if (!cleaned) {
      localStorage.removeItem(PROXY_URL_STORAGE_KEY);
      return null;
    }
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Proxy URL must start with http:// or https://');
    }
    const normalized = parsed.origin + parsed.pathname.replace(/\/+$/, '');
    localStorage.setItem(PROXY_URL_STORAGE_KEY, normalized);
    return normalized;
  } catch (err) {
    if (err instanceof Error && err.message.includes('http://')) {
      throw err;
    }
    throw new Error('Enter a valid proxy URL, e.g. http://localhost:3000');
  }
}

export function resolveAgentProxyBaseUrl(): string {
  const saved = getSavedAgentProxyUrl();
  if (saved) {
    return saved;
  }
  const configured = (import.meta as {env?: Record<string, string | undefined>}).env
    ?.VITE_AGENT_PROXY_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  if (isChromeExtensionRuntime()) {
    return 'http://localhost:3000';
  }
  // Same-origin relative path in web preview
  return '';
}

function buildUnreachableProxyError(targetUrl: string): Error {
  const inExt = isChromeExtensionRuntime();
  const originHint =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'chrome-extension://<your-extension-id>';

  const message = inExt
    ? `Could not reach the BuyWise backend proxy at ${targetUrl}. Start the proxy server (npm run dev), confirm "${originHint}" is listed in ALLOWED_ORIGINS in its .env file, or update the Proxy URL below. You can also switch to Demo mode for offline scripted runs.`
    : `Network error reaching ${targetUrl}. Check that the BuyWise backend proxy is running and accessible, then retry.`;

  const err = new Error(message);
  (err as {code?: string}).code = 'PROXY_UNREACHABLE';
  return err;
}

export interface ProxyHealthResponse {
  ok: boolean;
  configured: boolean;
  model: string;
}

export async function checkAgentProxyHealth(
  baseUrlOverride?: string
): Promise<ProxyHealthResponse | null> {
  const baseUrl = (baseUrlOverride ?? resolveAgentProxyBaseUrl()).replace(/\/+$/, '');
  try {
    const response = await fetch(`${baseUrl}/api/health`, {
      method: 'GET',
      headers: {Accept: 'application/json'},
    });
    if (!response.ok) return null;
    return (await response.json()) as ProxyHealthResponse;
  } catch {
    return null;
  }
}

function dispatchSseFrame(
  rawFrame: string,
  onStreamEvent: ((event: AgentStreamEvent) => void) | undefined,
  onComplete: (response: AgentModelTurnResponse) => void,
  onError: (code: string, message: string) => void
): void {
  const lines = rawFrame.split(/\r?\n/);
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (dataLines.length === 0) return;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
  } catch {
    return;
  }

  if (eventName === 'turn_start') {
    const model = typeof parsed.model === 'string' ? parsed.model : 'gemini-helium';
    onStreamEvent?.({type: 'turn_start', model});
  } else if (eventName === 'tool_call_detected') {
    const id = typeof parsed.id === 'string' ? parsed.id : '';
    const name = typeof parsed.name === 'string' ? parsed.name : '';
    if (name) {
      onStreamEvent?.({type: 'tool_call_detected', id, name});
    }
  } else if (eventName === 'output_progress') {
    const charsReceived =
      typeof parsed.charsReceived === 'number' ? parsed.charsReceived : 0;
    onStreamEvent?.({type: 'output_progress', charsReceived});
  } else if (eventName === 'turn_complete') {
    const response: AgentModelTurnResponse = {
      id: typeof parsed.id === 'string' ? parsed.id : null,
      model: typeof parsed.model === 'string' ? parsed.model : 'gemini-helium',
      status: typeof parsed.status === 'string' ? parsed.status : 'completed',
      steps: Array.isArray(parsed.steps)
        ? (parsed.steps as AgentModelTurnResponse['steps'])
        : [],
      outputText: typeof parsed.outputText === 'string' ? parsed.outputText : null,
      ...(parsed.usage && typeof parsed.usage === 'object'
        ? {usage: parsed.usage as AgentModelTurnResponse['usage']}
        : {}),
      ...(typeof parsed.retries === 'number' ? {retries: parsed.retries} : {}),
    };
    onStreamEvent?.({type: 'turn_complete', response});
    onComplete(response);
  } else if (eventName === 'error') {
    const code = typeof parsed.code === 'string' ? parsed.code : 'UPSTREAM_ERROR';
    const message =
      typeof parsed.message === 'string' ? parsed.message : 'Streaming turn failed.';
    onStreamEvent?.({type: 'error', code, message});
    onError(code, message);
  }
}

/**
 * Browser/extension model client calling the Express SSE streaming endpoint
 * (/api/agent/turn/stream). Never imports @google/genai or embeds GEMINI_API_KEY.
 */
export function createProxyModelClient(baseUrlOverride?: string): AgentModelClient {
  const baseUrl = (baseUrlOverride ?? resolveAgentProxyBaseUrl()).replace(/\/+$/, '');

  return {
    async createTurn(request: AgentModelTurnRequest): Promise<AgentModelTurnResponse> {
      const targetUrl = `${baseUrl}/api/agent/turn/stream`;
      let response: Response;
      try {
        response = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify({
            input: request.input,
            systemInstruction: request.systemInstruction,
            tools: request.tools,
            responseFormat: request.responseFormat,
            thinkingLevel: request.thinkingLevel,
            maxOutputTokens: request.maxOutputTokens,
          }),
          signal: request.signal,
        });
      } catch (err) {
        if (request.signal?.aborted) {
          throw err;
        }
        const message = err instanceof Error ? err.message : '';
        if (err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(message)) {
          throw buildUnreachableProxyError(targetUrl);
        }
        throw err;
      }

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: {code?: string; message?: string};
        };
        const message =
          payload?.error?.message ||
          `Backend proxy returned HTTP ${response.status}. Ensure the BuyWise proxy server is running.`;
        const error = new Error(message);
        (error as {code?: string}).code = payload?.error?.code ?? `HTTP_${response.status}`;
        throw error;
      }

      // Fallback if proxy returned standard JSON instead of SSE.
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/event-stream') || !response.body) {
        const payload = (await response.json()) as AgentModelTurnResponse;
        const normalized: AgentModelTurnResponse = {
          id: payload.id ?? null,
          model: payload.model ?? 'gemini-helium',
          status: payload.status ?? 'completed',
          steps: Array.isArray(payload.steps) ? payload.steps : [],
          outputText: typeof payload.outputText === 'string' ? payload.outputText : null,
          ...(payload.usage ? {usage: payload.usage} : {}),
          ...(typeof payload.retries === 'number' ? {retries: payload.retries} : {}),
        };
        request.onStreamEvent?.({type: 'turn_complete', response: normalized});
        return normalized;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalResponse: AgentModelTurnResponse | null = null;
      let streamError: Error | null = null;

      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, {stream: true});

          let separatorIdx = buffer.indexOf('\n\n');
          while (separatorIdx !== -1) {
            const frame = buffer.slice(0, separatorIdx);
            buffer = buffer.slice(separatorIdx + 2);
            dispatchSseFrame(
              frame,
              request.onStreamEvent,
              (res) => {
                finalResponse = res;
              },
              (code, message) => {
                const err = new Error(message);
                (err as {code?: string}).code = code;
                streamError = err;
              }
            );
            separatorIdx = buffer.indexOf('\n\n');
          }
        }
      } finally {
        reader.releaseLock();
      }

      if (buffer.trim()) {
        dispatchSseFrame(
          buffer,
          request.onStreamEvent,
          (res) => {
            finalResponse = res;
          },
          (code, message) => {
            const err = new Error(message);
            (err as {code?: string}).code = code;
            streamError = err;
          }
        );
      }

      if (streamError) {
        throw streamError;
      }
      if (!finalResponse) {
        throw new Error('The proxy stream ended before returning a completed turn.');
      }

      return finalResponse;
    },
  };
}
