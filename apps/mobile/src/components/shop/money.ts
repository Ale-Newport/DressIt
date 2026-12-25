/** "39,95" / "39.95" / "1.299,95" / "39 €" → cents. Returns null for empty input and NaN for invalid input. */
export function parseEurosToCents(input: string): number | null {
  let s = input.trim().replace(/\s|€/g, '');
  // Three digits after a separator are thousands, never cents: "1.299" is not 1,30 €.
  if (/^[1-9]\d{0,2}(?:[.,]\d{3})+(?:[.,]\d{1,2})?$/.test(s)) s = s.replace(/[.,](?=\d{3}(?!\d))/g, '');
  s = s.replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return Number.NaN;
  return Math.round(n * 100);
}

/** Euros (number) from a free-text input, for query filters. */
export function parseEuros(input: string): number | undefined {
  const cents = parseEurosToCents(input);
  return cents === null || Number.isNaN(cents) ? undefined : cents / 100;
}
