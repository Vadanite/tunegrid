import type { AnswerKind } from './types';

export type ClueTier = 'easy' | 'medium' | 'hard';

/** One parameter profile drives every stage (candidate choice, clips, clues, grid fitness, prefill, website extras). */
export interface DifficultyProfile {
  level: number; // 1..10
  /** 0..1: how strongly to prefer familiar (top-ranked) tracks; 1 = only the hits */
  familiarityBias: number;
  kindMix: Record<AnswerKind, number>; // relative weights
  /** preferred answer length (letters) and how strongly length matters */
  lengthTarget: number;
  maxLength: number;
  /** 0..1: preference for rare (high-IDF) lyric words */
  rarityBias: number;
  clueTier: ClueTier;
  /** continuous tier position 0 (easy) .. 2 (hard) used to weight neighbouring tiers */
  tierPos: number;
  /** allowed clip durations in seconds, most likely first */
  clipDurations: number[];
  /** clip content preference */
  clipStyle: 'hook' | 'mixed' | 'verse';
  /** extra weight on crossings in the grid fitness */
  crossingWeight: number;
  /** fraction of letters pre-filled (Crosstune prefilledCells) */
  prefillFraction: number;
  /** website: first hint-ladder rung available to the player (1..5) */
  hintStartRung: number;
  /** website: multiplier on penalties (hints/checks/reveals) */
  penaltyScale: number;
  checkFree: boolean;
  suggestedTimeLimitMin: number | null;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

export const DIFFICULTY_PRESETS = { Easy: 2, Medium: 5, Hard: 7, Expert: 9 } as const;

/** clip lengths each level may use, most likely first: 15 s at level 1 down to 3 s at level 10 */
const CLIP_LENGTHS: number[][] = [[15, 10], [15, 10, 6], [10, 15, 6], [10, 6, 15], [6, 10, 3], [6, 10, 3], [6, 3, 10], [3, 6], [3, 6], [3, 6]];

export function profileFor(levelIn: number): DifficultyProfile {
  const level = clamp(Math.round(levelIn), 1, 10);
  const t = (level - 1) / 9; // 0..1
  // every level shortens the clips a little (most likely length first) instead of four big jumps (L1)
  const dur = CLIP_LENGTHS[level - 1];
  const tierPos = lerp(0, 2, t);
  return {
    level,
    familiarityBias: lerp(0.95, 0.05, t),
    // easy: song titles and artist names you can name from the clip; hard: lyric words and categories you have to work out (L1)
    kindMix: {
      TITLE: lerp(6, 2, t),
      ARTIST: lerp(4, 1, t),
      ALBUM: lerp(0.4, 0.6, t),
      LYRIC: lerp(0.35, 5, t),
      CATEGORY: lerp(0.7, 3, t),
    },
    lengthTarget: lerp(5.5, 8.5, t),
    maxLength: Math.round(lerp(9, 16, t)),
    rarityBias: lerp(0.05, 0.95, t),
    clueTier: tierPos < 0.67 ? 'easy' : tierPos < 1.34 ? 'medium' : 'hard',
    tierPos,
    clipDurations: dur,
    clipStyle: t < 0.35 ? 'hook' : t < 0.7 ? 'mixed' : 'verse',
    crossingWeight: lerp(1.6, 0.6, t),
    // letters given at the start: 25 % at level 1, about 4 points fewer each level, none from level 7 (L1)
    prefillFraction: Math.max(0, +(0.25 - 0.042 * (level - 1)).toFixed(3)),
    hintStartRung: level <= 3 ? 3 : level <= 6 ? 2 : 1,
    penaltyScale: lerp(0, 1.5, t),
    checkFree: level <= 3,
    suggestedTimeLimitMin: level >= 8 ? 20 : null,
  };
}

export interface EstimateInput {
  kind: AnswerKind;
  /** 0..1 */
  familiarity: number;
  length: number;
  /** 0..1 normalised IDF (lyric words), 0.5 if unknown */
  rarity: number;
  tierPos: number; // 0..2 clue tier actually used
  clipDuration: number;
  clipKind?: string;
  wordCount?: number;
}

/** How the clue tier and clip change a candidate's base estimate (tierPos 1 / 6 s clip = neutral). */
export function presentationDelta(tierPos: number, clipDuration: number, clipKind?: string): number {
  let d = (tierPos - 1) * 1.0 + clamp((6 - clipDuration) * 0.18, -1.6, 0.55);
  if (clipKind === 'FINISH_THE_LYRIC') d -= 0.4;
  if (clipKind === 'FALLBACK_ARTIST' || clipKind === 'INSTRUMENTAL') d += 0.4;
  return d;
}

const BASE: Record<AnswerKind, number> = { TITLE: 2.3, ARTIST: 1.7, ALBUM: 4, CATEGORY: 4.2, LYRIC: 5.4 };

/** Difficulty estimate for one entry (1..10), from familiarity, kind, length, rarity, clue tier and clip. */
export function estimateEntry(e: EstimateInput): number {
  let d = BASE[e.kind];
  d += (1 - e.familiarity) * 2.4;
  // length matters less for a title or name you recognise than for a word you have to work out
  d += clamp((e.length - 6) * 0.22, -1.2, 1.6) * (e.kind === 'TITLE' || e.kind === 'ARTIST' ? 0.5 : 1);
  if (e.kind === 'LYRIC' || e.kind === 'CATEGORY') d += (e.rarity - 0.5) * 1.6;
  if ((e.wordCount ?? 1) > 1) d += Math.min(1.2, (e.wordCount! - 1) * 0.5);
  d += (e.tierPos - 1) * 1.0; // easy clue −1, hard clue +1
  d += clamp((6 - e.clipDuration) * 0.18, -1.6, 0.55); // 15 s → −1.6 .. 3 s → +0.55
  if (e.clipKind === 'FINISH_THE_LYRIC') d -= 0.4;
  if (e.clipKind === 'FALLBACK_ARTIST' || e.clipKind === 'INSTRUMENTAL') d += 0.4;
  return clamp(d, 1, 10);
}

export const estimatePuzzle = (entries: readonly { estDifficulty: number }[]): number =>
  entries.length ? entries.reduce((s, e) => s + e.estDifficulty, 0) / entries.length : 1;

/** How well a candidate's own estimate matches the target (1 = perfect, falls to 0 about 4 levels away). */
export const targetFit = (est: number, target: number): number => Math.max(0, 1 - Math.abs(est - target) / 4);

export function describeLevel(level: number): string {
  return level <= 2 ? 'Easy' : level <= 4 ? 'Gentle' : level <= 6 ? 'Medium' : level <= 8 ? 'Hard' : 'Expert';
}
