export const DEFAULT_EXTENSION_MODEL = 'gemini-helium';

export const ALLOWED_EXTENSION_MODELS = [
  'gemini-helium',
  'gemini-3.5-flash-lite',
] as const;

export type ExtensionGeminiModel = (typeof ALLOWED_EXTENSION_MODELS)[number];

export const STORAGE_KEY_API_KEY = 'buywise_gemini_api_key';
export const STORAGE_KEY_MODEL = 'buywise_gemini_model';

export interface PublicExtensionSettings {
  hasKey: boolean;
  maskedKey: string | null;
  model: ExtensionGeminiModel;
}

export function normalizeExtensionModel(raw: unknown): ExtensionGeminiModel {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if ((ALLOWED_EXTENSION_MODELS as readonly string[]).includes(trimmed)) {
      return trimmed as ExtensionGeminiModel;
    }
  }
  return DEFAULT_EXTENSION_MODEL;
}

export function validateApiKeyFormat(raw: unknown): {
  ok: true;
  apiKey: string;
} | {
  ok: false;
  error: string;
} {
  if (typeof raw !== 'string') {
    return {ok: false, error: 'Enter a valid Gemini API key.'};
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return {ok: false, error: 'Gemini API key cannot be empty.'};
  }
  if (/\s/.test(trimmed)) {
    return {ok: false, error: 'Gemini API key must not contain spaces or line breaks.'};
  }
  if (trimmed.length < 20) {
    return {
      ok: false,
      error: 'That key looks too short. Paste the full Gemini API key from Google AI Studio.',
    };
  }
  return {ok: true, apiKey: trimmed};
}

export function maskApiKey(apiKey: string | null | undefined): string | null {
  if (!apiKey) return null;
  const trimmed = apiKey.trim();
  if (trimmed.length < 8) return '••••••••';
  return `••••${trimmed.slice(-4)}`;
}

export function redactPotentialSecrets(text: string): string {
  return text.replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]');
}

export async function getStoredGeminiCredentials(): Promise<{
  apiKey: string | null;
  model: ExtensionGeminiModel;
}> {
  const result = await chrome.storage.local.get([STORAGE_KEY_API_KEY, STORAGE_KEY_MODEL]);
  const rawKey = result[STORAGE_KEY_API_KEY];
  const apiKey = typeof rawKey === 'string' && rawKey.trim() ? rawKey.trim() : null;
  const model = normalizeExtensionModel(result[STORAGE_KEY_MODEL]);
  return {apiKey, model};
}

export async function getPublicExtensionSettings(): Promise<PublicExtensionSettings> {
  const {apiKey, model} = await getStoredGeminiCredentials();
  return {
    hasKey: apiKey !== null,
    maskedKey: maskApiKey(apiKey),
    model,
  };
}

export async function saveStoredApiKey(rawKey: unknown): Promise<{
  ok: true;
  settings: PublicExtensionSettings;
} | {
  ok: false;
  error: string;
}> {
  const check = validateApiKeyFormat(rawKey);
  if (!check.ok) {
    return check;
  }
  await chrome.storage.local.set({[STORAGE_KEY_API_KEY]: check.apiKey});
  const settings = await getPublicExtensionSettings();
  return {ok: true, settings};
}

export async function saveStoredModel(rawModel: unknown): Promise<{
  ok: true;
  model: ExtensionGeminiModel;
} | {
  ok: false;
  error: string;
}> {
  if (
    typeof rawModel !== 'string' ||
    !(ALLOWED_EXTENSION_MODELS as readonly string[]).includes(rawModel.trim())
  ) {
    return {
      ok: false,
      error: `Model must be one of: ${ALLOWED_EXTENSION_MODELS.join(', ')}.`,
    };
  }
  const model = rawModel.trim() as ExtensionGeminiModel;
  await chrome.storage.local.set({[STORAGE_KEY_MODEL]: model});
  return {ok: true, model};
}

export async function removeStoredApiKey(): Promise<PublicExtensionSettings> {
  await chrome.storage.local.remove(STORAGE_KEY_API_KEY);
  return getPublicExtensionSettings();
}
