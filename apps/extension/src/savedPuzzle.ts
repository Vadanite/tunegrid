import type { Puzzle } from '@tunegrid/core';

/** where the last finished puzzle is kept (E6) */
export const PUZZLE_KEY = 'tunegrid_puzzle';

const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
const str = (x: unknown) => typeof x === 'string';

/**
 * The saved puzzle, if it has everything the Preview and Send tabs draw; otherwise null (it is then ignored, as if none was saved).
 * Storage turns NaN into null and keeps whatever an older version saved, so the shape is checked field by field (F6).
 */
export function restorablePuzzle(x: unknown): Puzzle | null {
  const p = x as Puzzle | null;
  if (!p || typeof p !== 'object') return null;
  if (!num(p.seed) || !num(p.width) || !num(p.height) || !Array.isArray(p.cells) || !Array.isArray(p.entries) || !p.entries.length) return null;
  if (!Array.isArray(p.prefilled) || !Array.isArray(p.warnings) || !p.difficulty || !num(p.difficulty.target) || !num(p.difficulty.estimated)) return null;
  if (!p.cells.every((row) => Array.isArray(row) && row.every(str))) return null;
  const ok = p.entries.every(
    (e) =>
      e && str(e.id) && str(e.answer) && num(e.row) && num(e.col) && num(e.number) && (e.dir === 'ACROSS' || e.dir === 'DOWN') && str(e.kind) &&
      Array.isArray(e.enumeration) && num(e.estDifficulty) && e.clue && str(e.clue.text) &&
      e.clip && num(e.clip.startSec) && num(e.clip.durationSec) && num(e.clip.safeConfidence) && str(e.clip.kind) &&
      e.audio && str(e.audio.trackKey) && str(e.audio.previewUrl),
  );
  return ok ? p : null;
}
