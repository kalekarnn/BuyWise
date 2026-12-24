const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

export function formatInr(amount: number): string {
  return inrFormatter.format(amount);
}

/**
 * Parses a user-entered budget string (allowing commas/spaces) into a positive INR integer or null.
 */
export function parseInrInput(raw: string): number | null {
  const cleaned = raw.replace(/[^\d]/g, '');
  if (!cleaned) {
    return null;
  }
  const value = Number.parseInt(cleaned, 10);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}

export function sanitizeBudgetDigits(raw: string): string {
  return raw.replace(/[^\d]/g, '').slice(0, 9);
}
