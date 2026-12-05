import type { LeakFlag, Puzzle } from '@tunegrid/core';

/**
 * What Tunegrid remembers about the puzzles it loaded into Crosstune, so the 🚩 buttons on Crosstune's own puzzle page can say
 * WHICH song window and clue a flag is about. (The play page only shows the clue text.)
 */
export interface ClueRef {
  /** the clue text exactly as sent to Crosstune */
  clue: string;
  /** the track whose preview plays for it */
  trackKey: string;
  start: number;
  end: number;
  answer: string;
}
export interface MadeSet {
  name: string;
  ts: number;
  refs: ClueRef[];
}

export const MADE_KEY = 'tunegrid_made';
export const LEAKS_KEY = 'tunegrid_leaks';
const MAX_SETS = 12;

/** clue text as the page shows it (whitespace folded) */
export const normClue = (s: string): string => s.replace(/\s+/g, ' ').trim();

export const refsFor = (p: Puzzle): ClueRef[] =>
  p.entries.map((e) => ({ clue: e.clue.text, trackKey: e.audio.trackKey, start: e.clip.startSec, end: e.clip.startSec + e.clip.durationSec, answer: e.answer }));

/** newest first, at most MAX_SETS puzzles kept */
export const addSet = (list: readonly MadeSet[], set: MadeSet): MadeSet[] => [set, ...list.filter((s) => s.name !== set.name || s.ts === set.ts)].slice(0, MAX_SETS);

/** the clue ref whose text equals what the page shows (newest puzzle first) */
export function findRef(sets: readonly MadeSet[], pageText: string): ClueRef | null {
  const t = normClue(pageText);
  if (t.length < 4) return null;
  for (const s of sets) {
    const hit = s.refs.find((r) => normClue(r.clue) === t);
    if (hit) return hit;
  }
  return null;
}

export const flagOf = (r: ClueRef): LeakFlag => ({ trackKey: r.trackKey, start: r.start, end: r.end, answer: r.answer, clue: r.clue });
const same = (f: LeakFlag, r: ClueRef) => f.trackKey === r.trackKey && f.start === r.start && f.answer === r.answer && f.clue === r.clue;
export const isFlagged = (flags: readonly LeakFlag[], r: ClueRef): boolean => flags.some((f) => same(f, r));
/** flag it, or take the flag off again */
export const toggleFlag = (flags: readonly LeakFlag[], r: ClueRef): LeakFlag[] => (isFlagged(flags, r) ? flags.filter((f) => !same(f, r)) : [...flags, flagOf(r)]);

export const asFlags = (v: unknown): LeakFlag[] => (Array.isArray(v) ? v.filter((x): x is LeakFlag => typeof x === 'object' && x !== null && typeof (x as LeakFlag).trackKey === 'string') : []);

/** remember a puzzle that is being loaded into Crosstune (storage is shared with the content scripts) */
export async function rememberMade(name: string, puzzle: Puzzle): Promise<void> {
  try {
    const cur = ((await chrome.storage.local.get(MADE_KEY))[MADE_KEY] as MadeSet[] | undefined) ?? [];
    await chrome.storage.local.set({ [MADE_KEY]: addSet(cur, { name, ts: Date.now(), refs: refsFor(puzzle) }) });
  } catch {
    /* not critical: only the 🚩 buttons on the Crosstune page need it */
  }
}
