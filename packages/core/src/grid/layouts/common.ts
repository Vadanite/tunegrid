import type { Candidate, LayoutKind } from '../../types';
import type { Rng } from '../../rng';
import type { PlacedWord } from '../builder';

export interface PoolItem {
  cand: Candidate;
  /** desirability from the difficulty profile / theme / clip safety (> 0) */
  weight: number;
  /** clip is provably safe (or safely swappable) */
  safe: boolean;
  /** the song whose audio will play (differs from the answer's song on a same-artist swap) */
  audioKey?: string;
  /** lower-cased primary artist of the answer's song (an ARTIST answer may not share a puzzle with any other answer by that artist) */
  artistKey?: string;
  /** CATEGORY answers: the category (a puzzle holds at most 2 per category so clues do not repeat "a part of the body") */
  categoryKey?: string;
}

export interface LayoutInput {
  pool: PoolItem[];
  width: number;
  height: number;
  rng: Rng;
  /** desired number of words (upper bound) */
  targetWords: number;
  /** difficulty target 1..10 */
  targetDifficulty: number;
  /** extra weight on crossings (from profile) */
  crossingWeight: number;
  /** max answers coming from one song */
  maxPerSong: number;
  /** soft per-owner share cap for mixed/co-op puzzles (ceil(share * target)) */
  ownerCap?: number;
  /** deterministic restarts (not time based, so a seed always gives the same puzzle) */
  attempts: number;
  /** hard wall-clock safety valve in ms (only trips on very slow machines) */
  maxMs?: number;
  mask?: boolean[][];
}

export interface LayoutResult {
  layout: LayoutKind;
  width: number;
  height: number;
  words: PlacedWord[];
  /** solution cells, '' = void */
  cells: string[][];
  bars: string[];
  warnings: string[];
  fitness: number;
}

export function fitnessOf(
  words: PlacedWord[],
  intersections: number,
  filled: number,
  bboxArea: number,
  inp: Pick<LayoutInput, 'targetWords' | 'targetDifficulty' | 'crossingWeight'>,
  pool: Map<string, PoolItem>,
  compactMode: boolean,
  maskArea?: number,
): number {
  const n = Math.max(1, words.length);
  const placed = Math.min(1, words.length / Math.max(1, inp.targetWords)) * 100;
  const cross = intersections / n;
  let est = 0, theme = 0, safe = 0;
  for (const w of words) {
    est += w.cand.estDifficulty;
    theme += w.cand.themeScore;
    safe += pool.get(w.cand.id)?.safe ? 1 : 0;
  }
  const diff = 1 - Math.abs(est / n - inp.targetDifficulty) / 9;
  const compact = bboxArea > 0 ? filled / bboxArea : 0;
  let f = placed + inp.crossingWeight * 20 * Math.min(2, cross) + 25 * diff + 10 * (theme / n) + 10 * (safe / n);
  f += compactMode ? 140 * compact : 8 * compact;
  if (maskArea) f += 40 * (filled / maskArea);
  return f;
}

export const poolMap = (pool: PoolItem[]) => new Map(pool.map((p) => [p.cand.id, p]));

export class Deadline {
  private start = Date.now();
  constructor(private maxMs: number) {}
  hit(): boolean {
    return Date.now() - this.start > this.maxMs;
  }
}
