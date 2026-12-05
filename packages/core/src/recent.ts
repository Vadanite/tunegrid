import type { Puzzle } from './types';

/**
 * Songs used by recent puzzles, most recent first, so the next puzzle can prefer others ("I keep seeing repeats").
 * It is an explicit input to `generate()` (`recentTracks`) and `pickTracksForEnrichment()`: the same music + settings + seed +
 * recent list still gives the same puzzle.
 */
export const RECENT_CAP = 80;

/**
 * Weight multiplier for an answer from a song at position `i` of the recent list (0 = the last puzzle). The last puzzle's songs are
 * picked last, older ones come back first, songs not on the list keep their full weight: a small library rotates instead of repeating.
 */
export const recencyWeight = (i: number, cap = RECENT_CAP): number => (i < 0 ? 1 : 0.04 + 0.96 * Math.min(1, i / cap) ** 2);

/** the recent-songs list after `puzzle`: its songs first (answer songs and the songs whose audio was played), then the older ones */
export function rememberSongs(prev: readonly string[], puzzle: Pick<Puzzle, 'entries'>, cap = RECENT_CAP): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (k: string | undefined) => {
    if (k && !seen.has(k)) (seen.add(k), out.push(k));
  };
  for (const e of puzzle.entries) (add(e.sourceTrackKey), add(e.audio.trackKey));
  for (const k of prev) add(k);
  return out.slice(0, cap);
}
