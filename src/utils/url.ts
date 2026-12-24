/**
 * Formats a product URL cleanly for compact side panel cards while preserving
 * the host and leading path segments so users can verify the exact page.
 */
export function formatDisplayUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const combined = `${host}${path}`;
    if (combined.length <= 58) {
      return combined;
    }
    return `${combined.slice(0, 38)}…${combined.slice(-17)}`;
  } catch {
    return rawUrl;
  }
}

export function safeOpenExternalUrl(rawUrl: string): void {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = parsed.toString();
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.click();
  } catch {
    // Ignore malformed URLs
  }
}
