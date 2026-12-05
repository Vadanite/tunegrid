import { toCrosstuneState, type CrosstuneState, type Puzzle } from '@tunegrid/core';
import { rememberMade } from './made';

/** Settings the draft builder needs, read straight from storage (so the side panel and the website bridge behave the same). */
export interface SendPrefs {
  /** typed puzzle name; blank = automatic ("Tunegrid 7") */
  puzzleName?: string;
  /** after loading, click Crosstune's own "Continue editing" so you land in the editor (never publishes). Default on. */
  autoOpenEditor?: boolean;
  /** also click Crosstune's "Create Puzzle" under the name above. Off by default: it saves the puzzle to your profile without a review. */
  autoCreate?: boolean;
  /** create automatically even when some clips are marked "check by ear" (could not be verified) */
  autoCreateUnverified?: boolean;
}

/** clips the generator could not prove safe ("check by ear") */
export const uncheckedClips = (puzzle: Puzzle): number => puzzle.entries.filter((e) => /UNSAFE|unverified/i.test(e.clip.note ?? '')).length;

const COUNTER_KEY = 'tunegrid_counter';

/** the next automatic name: "<theme or Tunegrid> <n>", n counting up per load */
export async function nextAutoName(base: string): Promise<string> {
  const n = (((await chrome.storage.local.get(COUNTER_KEY))[COUNTER_KEY] as number | undefined) ?? 0) + 1;
  await chrome.storage.local.set({ [COUNTER_KEY]: n });
  return `${base.trim() || 'Tunegrid'} ${n}`;
}

/** the draft for Crosstune with its board title filled in, plus whether to open the editor for the user */
export async function prepareState(puzzle: Puzzle): Promise<{ state: CrosstuneState; autoOpen: boolean; autoCreate: boolean; autoCreateBlocked: string | null; name: string }> {
  const prefs = ((await chrome.storage.local.get('tunegrid_settings')).tunegrid_settings ?? {}) as SendPrefs;
  const typed = (prefs.puzzleName ?? '').trim();
  const name = typed || (await nextAutoName(puzzle.title));
  await rememberMade(name, puzzle); // so the 🚩 buttons on Crosstune's puzzle page know which clip and clue each line is
  // never publish on its own a puzzle that contains a clip nobody could verify ("check by ear"), or one that is not clean
  const n = uncheckedClips(puzzle);
  const unverified = n > 0 && prefs.autoCreateUnverified !== true;
  const wants = prefs.autoCreate === true;
  const autoCreateBlocked = wants && unverified ? `This puzzle has ${n} clip${n === 1 ? '' : 's'} marked “check by ear”, so Tunegrid will NOT press Create for you. Listen to them first (Preview tab), or tick “create anyway” in the Send tab.` : null;
  return { state: toCrosstuneState(puzzle, { boardTitle: name }), autoOpen: prefs.autoOpenEditor !== false || wants, autoCreate: wants && !unverified, autoCreateBlocked, name };
}
