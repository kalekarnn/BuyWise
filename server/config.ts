export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export const ALLOWED_FLASH_MODELS = new Set<string>([
  'gemini-helium',
  'gemini-3.5-flash-lite',
]);

export function resolveConfiguredModel(requested?: unknown): {
  ok: true;
  model: string;
} | {
  ok: false;
  error: string;
} {
  const envModel = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  if (requested === undefined || requested === null || requested === '') {
    return {ok: true, model: envModel};
  }
  if (typeof requested !== 'string') {
    return {ok: false, error: 'Model must be a string.'};
  }
  const candidate = requested.trim();
  if (candidate === envModel || ALLOWED_FLASH_MODELS.has(candidate)) {
    return {ok: true, model: candidate};
  }
  return {
    ok: false,
    error: `Model "${candidate}" is not permitted by this proxy. Allowed models: ${Array.from(ALLOWED_FLASH_MODELS).join(', ')}.`,
  };
}

export function parseAllowedOrigins(): Set<string> {
  const defaults = [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ];
  const rawEnv = process.env.ALLOWED_ORIGINS ?? '';
  const appUrl = process.env.APP_URL?.trim();

  const entries = [
    ...defaults,
    ...rawEnv.split(',').map((entry) => entry.trim()).filter(Boolean),
  ];

  if (appUrl) {
    try {
      entries.push(new URL(appUrl).origin);
    } catch {
      // Ignore malformed APP_URL placeholder
    }
  }

  return new Set(entries.map((origin) => origin.replace(/\/+$/, '')));
}

export function isOriginAllowed(
  origin: string | undefined,
  requestHost: string | undefined,
  allowedOrigins: Set<string>
): boolean {
  // Same-origin non-CORS requests (e.g. curl health checks or same-origin server fetches)
  if (!origin) {
    return true;
  }

  const normalizedOrigin = origin.replace(/\/+$/, '');
  if (allowedOrigins.has(normalizedOrigin)) {
    return true;
  }

  // Allow exact host match (for AI Studio preview HTTPS hostnames)
  if (requestHost) {
    try {
      const parsedOrigin = new URL(normalizedOrigin);
      if (parsedOrigin.host === requestHost) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}
