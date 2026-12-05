import type { ClueRef } from './made';

/**
 * Power-ups for a puzzle you made with Tunegrid, played on crosstune.io. Each one can be used once per puzzle. They work from what Tunegrid
 * remembers about the puzzle (the answers), shown in a small panel — nothing touches Crosstune's own grid.
 *   letter: one letter of the word, in its place
 *   vowels: where the vowels are (not which vowel)
 *   check:  type your guess; it says which letters are right and which are wrong
 */
export const PANEL_POWERUPS = [
  { kind: 'letter', icon: '🍀', name: 'Lucky Letter', blurb: 'Shows one letter of the word in its place.' },
  { kind: 'vowels', icon: '🧩', name: 'Vowel Map', blurb: 'Shows where the vowels are (not which vowel).' },
  { kind: 'check', icon: '🔎', name: 'Free Check', blurb: 'Type your guess; it marks the right and wrong letters.' },
] as const;
export type PanelPowerup = (typeof PANEL_POWERUPS)[number]['kind'];

const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);

/** letters spaced out, words separated by a wider gap when the word lengths are known */
export function pattern(chars: readonly string[], enumeration?: readonly number[]): string {
  if (!enumeration || enumeration.reduce((a, b) => a + b, 0) !== chars.length) return chars.join(' ');
  const out: string[] = [];
  let i = 0;
  for (const n of enumeration) {
    out.push(chars.slice(i, i + n).join(' '));
    i += n;
  }
  return out.join('   ');
}

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** the same letter every time for the same clue, so using it twice by accident never shows a second one */
export function luckyLetter(ref: ClueRef): { index: number; text: string } {
  const a = ref.answer;
  const index = hash(ref.clue) % a.length;
  const chars = [...a].map((c, i) => (i === index ? c : '_'));
  return { index, text: `Letter ${index + 1} of ${a.length}:  ${pattern(chars, ref.enumeration)}` };
}

export function vowelMap(ref: ClueRef): string {
  const chars = [...ref.answer].map((c) => (VOWELS.has(c) ? '◆' : '·'));
  return `Vowels (◆) and other letters (·):  ${pattern(chars, ref.enumeration)}`;
}

/** ok = the check really ran (and so uses the power-up up); a guess of the wrong length or an empty one does not */
export function checkGuess(ref: ClueRef, guess: string): { ok: boolean; text: string } {
  const g = guess.toUpperCase().replace(/[^A-Z]/g, '');
  const a = ref.answer;
  if (!g) return { ok: false, text: 'Type your guess first.' };
  if (g.length !== a.length) return { ok: false, text: `The word has ${a.length} letters; your guess has ${g.length}. Nothing was used.` };
  const right = [...g].every((c, i) => c === a[i]);
  if (right) return { ok: true, text: 'Free Check: that is right ✓' };
  const marks = [...g].map((c, i) => `${c}${c === a[i] ? '✓' : '✗'}`);
  return { ok: true, text: `Free Check:  ${pattern(marks, ref.enumeration)}` };
}

/** which power-ups of which puzzle are used, and what they said */
export interface PowerupState {
  used: PanelPowerup[];
  notes: string[];
}
export const POWERUPS_KEY = 'tunegrid_powerups';
export const setKey = (s: { name: string; ts: number }) => `${s.name}|${s.ts}`;
