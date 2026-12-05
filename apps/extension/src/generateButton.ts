/**
 * The footer's Generate button (E1). A seed you typed yourself is used ("same music + settings + seed = same puzzle"); otherwise
 * the first press uses the panel's seed and later presses draw a new one, as before.
 */
export function generateButton(o: { hasPuzzle: boolean; seed: number; seedPinned?: boolean }): { label: string; newSeed: boolean } {
  if (o.seedPinned) return { label: `${o.hasPuzzle ? '↻' : '✨'} Generate with seed ${o.seed}`, newSeed: false };
  return o.hasPuzzle ? { label: '↻ Generate again (new seed)', newSeed: true } : { label: '✨ Generate puzzle', newSeed: false };
}
