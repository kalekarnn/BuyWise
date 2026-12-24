import type {
  ExtensionGeminiModel,
  PublicExtensionSettings,
} from '@/src/background/storage';
import {isChromeExtensionRuntime} from '@/src/services/tabs';
import type {
  AgentModelClient,
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentStreamEvent,
} from '@/src/types/agent';

const GEMINI_TURN_PORT_NAME = 'buywise-gemini-turn';

function canUseRuntimeMessaging(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.runtime?.sendMessage === 'function' &&
    typeof chrome.runtime?.connect === 'function' &&
    isChromeExtensionRuntime()
  );
}

/**
 * AgentModelClient running inside the Chrome extension side panel that delegates
 * every Gemini API turn to the MV3 background service worker via runtime Port.
 * Zero API keys pass through this client or require a local backend server.
 */
export function createBackgroundGeminiClient(): AgentModelClient {
  return {
    createTurn(request: AgentModelTurnRequest): Promise<AgentModelTurnResponse> {
      if (!canUseRuntimeMessaging()) {
        return Promise.reject(
          new Error('Background service worker is unavailable outside the Chrome extension.')
        );
      }

      return new Promise<AgentModelTurnResponse>((resolve, reject) => {
        if (request.signal?.aborted) {
          reject(new DOMException('Cancelled by user', 'AbortError'));
          return;
        }

        let settled = false;
        let port: chrome.runtime.Port | null = null;

        const cleanup = () => {
          request.signal?.removeEventListener('abort', handleAbort);
          if (port) {
            try {
              port.disconnect();
            } catch {
              // Already disconnected
            }
            port = null;
          }
        };

        const finishResolve = (res: AgentModelTurnResponse) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(res);
        };

        const finishReject = (err: Error) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        };

        const handleAbort = () => {
          try {
            port?.postMessage({type: 'cancel'});
          } catch {
            // Port already closed
          }
          finishReject(new DOMException('Cancelled by user', 'AbortError'));
        };

        try {
          port = chrome.runtime.connect({name: GEMINI_TURN_PORT_NAME});
        } catch {
          finishReject(
            new Error(
              'Could not connect to the extension background service worker. Reload BuyWise Agent in chrome://extensions and retry.'
            )
          );
          return;
        }

        request.signal?.addEventListener('abort', handleAbort, {once: true});

        port.onDisconnect.addListener(() => {
          if (!settled) {
            const lastErr = chrome.runtime.lastError?.message;
            finishReject(
              new Error(
                lastErr ||
                  'Background service worker disconnected before the Gemini turn finished. Please retry.'
              )
            );
          }
        });

        port.onMessage.addListener((rawEvent: unknown) => {
          const event = rawEvent as AgentStreamEvent | undefined;
          if (!event || typeof event.type !== 'string') return;

          if (event.type === 'turn_complete') {
            request.onStreamEvent?.(event);
            finishResolve(event.response);
          } else if (event.type === 'error') {
            request.onStreamEvent?.(event);
            const err = new Error(event.message);
            (err as {code?: string}).code = event.code;
            finishReject(err);
          } else {
            request.onStreamEvent?.(event);
          }
        });

        try {
          port.postMessage({
            type: 'start',
            request: {
              input: request.input,
              systemInstruction: request.systemInstruction,
              tools: request.tools,
              responseFormat: request.responseFormat,
              thinkingLevel: request.thinkingLevel,
              maxOutputTokens: request.maxOutputTokens,
              purpose: request.purpose,
            },
          });
        } catch {
          finishReject(
            new Error('Failed to send request to the background service worker. Please retry.')
          );
        }
      });
    },
  };
}

function sendSettingsMessage<T>(payload: Record<string, unknown>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (!canUseRuntimeMessaging()) {
      reject(new Error('Extension settings are available when loaded in Chrome.'));
      return;
    }
    chrome.runtime.sendMessage(payload, (response: T) => {
      const lastErr = chrome.runtime.lastError?.message;
      if (lastErr) {
        reject(new Error(lastErr));
        return;
      }
      resolve(response);
    });
  });
}

export async function getExtensionSettings(): Promise<PublicExtensionSettings> {
  const res = await sendSettingsMessage<{
    ok: boolean;
    settings?: PublicExtensionSettings;
    error?: string;
  }>({type: 'BUYWISE_SETTINGS_GET'});
  if (!res.ok || !res.settings) {
    throw new Error(res.error || 'Could not load extension settings.');
  }
  return res.settings;
}

export async function saveExtensionApiKey(apiKey: string): Promise<PublicExtensionSettings> {
  const res = await sendSettingsMessage<{
    ok: boolean;
    settings?: PublicExtensionSettings;
    error?: string;
  }>({type: 'BUYWISE_SETTINGS_SAVE_KEY', apiKey});
  if (!res.ok || !res.settings) {
    throw new Error(res.error || 'Could not save Gemini API key.');
  }
  return res.settings;
}

export async function saveExtensionModel(
  model: ExtensionGeminiModel
): Promise<ExtensionGeminiModel> {
  const res = await sendSettingsMessage<{
    ok: boolean;
    model?: ExtensionGeminiModel;
    error?: string;
  }>({type: 'BUYWISE_SETTINGS_SAVE_MODEL', model});
  if (!res.ok || !res.model) {
    throw new Error(res.error || 'Could not save model preference.');
  }
  return res.model;
}

export async function removeExtensionApiKey(): Promise<PublicExtensionSettings> {
  const res = await sendSettingsMessage<{
    ok: boolean;
    settings?: PublicExtensionSettings;
    error?: string;
  }>({type: 'BUYWISE_SETTINGS_REMOVE_KEY'});
  if (!res.ok || !res.settings) {
    throw new Error(res.error || 'Could not remove Gemini API key.');
  }
  return res.settings;
}

export async function testExtensionApiKey(params: {
  apiKey?: string;
  model?: ExtensionGeminiModel;
}): Promise<{ok: true; model: string} | {ok: false; code: string; message: string}> {
  return sendSettingsMessage<
    {ok: true; model: string} | {ok: false; code: string; message: string}
  >({
    type: 'BUYWISE_SETTINGS_TEST_KEY',
    apiKey: params.apiKey,
    model: params.model,
  });
}
