/**
 * Why a side-panel control is disabled, in words that say what to do next (H4b). null = the control can be used.
 * Pure functions, so the panel shows the text next to the control (and as its tooltip) and tests can check every case.
 */
import { CROSSTUNE_MAX, CROSSTUNE_MIN } from '@tunegrid/core';

/** "Load into Crosstune editor" */
export function loadBlocker(o: { issues: number; width: number; height: number; inExtension: boolean; working: boolean }): string | null {
  if (o.working) return null; // the button itself says "Loading into Crosstune…"
  if (!o.inExtension) return 'Loading into Crosstune only works in the installed extension (this page is a preview of the panel).';
  if (o.width > CROSSTUNE_MAX || o.height > CROSSTUNE_MAX || o.width < CROSSTUNE_MIN || o.height < CROSSTUNE_MIN)
    return `Crosstune takes grids from ${CROSSTUNE_MIN}×${CROSSTUNE_MIN} to ${CROSSTUNE_MAX}×${CROSSTUNE_MAX}; this one is ${o.width}×${o.height}. Set Width and Height on the Puzzle tab to ${CROSSTUNE_MAX} or less and generate again.`;
  if (o.issues > 0) return `Fix the ${o.issues === 1 ? 'problem' : `${o.issues} problems`} above first: reroll that clue or clip on the Preview tab, or generate again.`;
  return null;
}

/** "Restore my previous draft" */
export function restoreBlocker(o: { hasBackup: boolean; inExtension: boolean }): string | null {
  if (!o.inExtension) return 'Only works in the installed extension.';
  if (!o.hasBackup) return 'Nothing to restore yet: when Tunegrid loads a puzzle over a Crosstune draft that had your own work in it, a copy of that draft is kept here.';
  return null;
}

/** "Generate puzzle" */
export function generateBlocker(o: { busy: boolean; kinds: number }): string | null {
  if (o.busy) return null; // the button says "Working…" and Cancel is beside it
  if (!o.kinds) return 'Tick at least one kind of answer under “Answers” on the Puzzle tab.';
  return null;
}

/** the Preview and Send tabs before there is a puzzle */
export const NEEDS_PUZZLE = 'Generate a puzzle first (the button at the bottom).';

/** the 🔀 clue / 🎧 clip buttons of a puzzle brought back after the panel was closed: the matched songs they draw from are not kept (E6) */
export function rerollBlocker(o: { matchedSongs: number }): string | null {
  if (o.matchedSongs > 0) return null;
  return 'This puzzle was brought back after the panel closed; rerolling needs its matched songs, which are not kept. Generate again to reroll clues and clips.';
}
