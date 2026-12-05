/**
 * What a typed number field becomes when you leave it: a whole number within [min, max], or `fallback` when it is empty or not a
 * number (E2). Used by the extension's settings and the website's lobby (W6), which keep what you type and apply this only on
 * blur or Enter, so typing "12" no longer becomes 4 after the "1".
 */
export function commitNumber(text: string, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(text.trim()));
  if (!text.trim() || !Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}
