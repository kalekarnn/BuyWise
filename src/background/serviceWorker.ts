import type {AgentModelTurnRequest, AgentStreamEvent} from '@/src/types/agent';
import {runGeminiRestTurn, testGeminiRestApiKey} from './geminiRest';
import {
  getPublicExtensionSettings,
  getStoredGeminiCredentials,
  normalizeExtensionModel,
  removeStoredApiKey,
  saveStoredApiKey,
  saveStoredModel,
  validateApiKeyFormat,
} from './storage';

export const GEMINI_TURN_PORT_NAME = 'buywise-gemini-turn';

function configureSidePanelBehavior(): void {
  if (!chrome.sidePanel?.setPanelBehavior) {
    return;
  }
  chrome.sidePanel
    .setPanelBehavior({openPanelOnActionClick: true})
    .catch((error: unknown) => {
      console.error('BuyWise Agent: failed to set side panel behavior', error);
    });
}

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanelBehavior();
});

configureSidePanelBehavior();

// Handle Settings CRUD & key testing exclusively in the background service worker.
chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') {
    return false;
  }
  const msg = message as {
    type?: string;
    apiKey?: unknown;
    model?: unknown;
  };

  if (msg.type === 'BUYWISE_SETTINGS_GET') {
    getPublicExtensionSettings()
      .then((settings) => sendResponse({ok: true, settings}))
      .catch(() => sendResponse({ok: false, error: 'Could not read extension settings.'}));
    return true;
  }

  if (msg.type === 'BUYWISE_SETTINGS_SAVE_KEY') {
    saveStoredApiKey(msg.apiKey)
      .then((result) => sendResponse(result))
      .catch(() => sendResponse({ok: false, error: 'Could not save Gemini API key.'}));
    return true;
  }

  if (msg.type === 'BUYWISE_SETTINGS_SAVE_MODEL') {
    saveStoredModel(msg.model)
      .then((result) => sendResponse(result))
      .catch(() => sendResponse({ok: false, error: 'Could not save model preference.'}));
    return true;
  }

  if (msg.type === 'BUYWISE_SETTINGS_REMOVE_KEY') {
    removeStoredApiKey()
      .then((settings) => sendResponse({ok: true, settings}))
      .catch(() => sendResponse({ok: false, error: 'Could not remove Gemini API key.'}));
    return true;
  }

  if (msg.type === 'BUYWISE_SETTINGS_TEST_KEY') {
    (async () => {
      const stored = await getStoredGeminiCredentials();
      const targetModel = msg.model ? normalizeExtensionModel(msg.model) : stored.model;
      let keyToTest: string | null = null;

      if (typeof msg.apiKey === 'string' && msg.apiKey.trim()) {
        const validation = validateApiKeyFormat(msg.apiKey);
        if (!validation.ok) {
          sendResponse({ok: false, code: 'INVALID_INPUT', message: validation.error});
          return;
        }
        keyToTest = validation.apiKey;
      } else {
        keyToTest = stored.apiKey;
      }

      if (!keyToTest) {
        sendResponse({
          ok: false,
          code: 'API_KEY_MISSING',
          message: 'No Gemini API key entered or saved yet. Paste your key and try again.',
        });
        return;
      }

      const outcome = await testGeminiRestApiKey({
        apiKey: keyToTest,
        model: targetModel,
      });
      sendResponse(outcome);
    })().catch(() => {
      sendResponse({
        ok: false,
        code: 'UPSTREAM_ERROR',
        message: 'Could not test Gemini API key. Check your network connection.',
      });
    });
    return true;
  }

  return false;
});

// Stream multi-turn Gemini Interactions API calls over a dedicated runtime Port
// so live non-reasoning events reach the side panel and Stop aborts immediately.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== GEMINI_TURN_PORT_NAME) {
    return;
  }

  let controller: AbortController | null = null;
  let closed = false;

  const safePost = (payload: AgentStreamEvent) => {
    if (closed) return;
    try {
      port.postMessage(payload);
    } catch {
      closed = true;
    }
  };

  port.onDisconnect.addListener(() => {
    closed = true;
    controller?.abort();
  });

  port.onMessage.addListener((message: unknown) => {
    if (!message || typeof message !== 'object') return;
    const msg = message as {
      type?: string;
      request?: Omit<AgentModelTurnRequest, 'signal' | 'onStreamEvent'>;
    };

    if (msg.type === 'cancel') {
      controller?.abort();
      return;
    }

    if (msg.type !== 'start' || !msg.request) {
      return;
    }

    const startRequest = msg.request;
    controller?.abort();
    controller = new AbortController();
    const activeController = controller;

    (async () => {
      const {apiKey, model} = await getStoredGeminiCredentials();
      if (!apiKey) {
        safePost({
          type: 'error',
          code: 'API_KEY_MISSING',
          message:
            'No Gemini API key configured. Open Settings in the side panel header to enter your key before comparing live tabs.',
        });
        return;
      }

      await runGeminiRestTurn({
        apiKey,
        model,
        request: startRequest,
        signal: activeController.signal,
        onEvent: (event) => safePost(event),
      });
    })().catch((err: unknown) => {
      if (activeController.signal.aborted && closed) {
        return;
      }
      const code =
        typeof (err as {code?: unknown})?.code === 'string'
          ? (err as {code: string}).code
          : 'UPSTREAM_ERROR';
      const message =
        err instanceof Error ? err.message : 'Gemini API request failed in background worker.';
      safePost({type: 'error', code, message});
    });
  });
});
