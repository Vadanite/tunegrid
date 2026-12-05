import type { Puzzle } from '../types';
import { detect, wordKey } from '../grid/detect';
import { hasProfanity } from '../profanity';
import { withSymbols } from '../symbols';

export const CROSSTUNE_MIN = 4;
export const CROSSTUNE_MAX = 15;
export const CROSSTUNE_STORAGE_KEY = 'crosstune_create_puzzle_state';
/** State format version we were verified against (live site, 2026-11). Bump when drift is detected. */
export const CROSSTUNE_STATE_FORMAT = 1;

export const CROSSTUNE_STATE_KEYS = [
  'gridWidth',
  'gridHeight',
  'gridData',
  'detectedWords',
  'trackSelections',
  'trackTiming',
  'finalDetails',
  'editPuzzleId',
  'draftId',
  'prefilledCells',
  'bars',
  'linkedPuzzles',
] as const;

export interface CrosstuneState {
  gridWidth: number;
  gridHeight: number;
  gridData: string[][];
  detectedWords: {
    word: string;
    direction: 'ACROSS' | 'DOWN';
    row: number;
    col: number;
    clue: string;
    song_title: string;
    artist_name: string;
    altAnswer: string;
  }[];
  trackSelections: Record<
    string,
    {
      status: 'valid';
      message: string;
      itunesId: string;
      previewUrl: string;
      title: string;
      artist: string;
      artworkUrl: string;
    }
  >;
  trackTiming: Record<string, { startAt: string; endAt: string; audioDuration: number }>;
  finalDetails: { boardTitle: string; creditUser: boolean; submitForReview: boolean };
  editPuzzleId: string | null;
  draftId: string;
  prefilledCells: string[];
  bars: string[];
  linkedPuzzles: unknown[];
}

/** Reference-only shape of Crosstune's POST /api/create-puzzle body. NEVER sent by us (tests only). */
export interface CreatePuzzlePayloadReference {
  grid: string[][];
  words: {
    word: string;
    direction: 'ACROSS' | 'DOWN';
    row: number;
    col: number;
    clue: string;
    song_title: string;
    artist_name: string;
    altAnswer: string;
    itunesId: string;
    startAt: string;
    audioDuration: number;
  }[];
  details: CrosstuneState['finalDetails'];
  size: { width: number; height: number };
  starting_characters: { characters: string; startX: number; startY: number; direction: 'ACROSS' | 'DOWN' }[];
  bars: { x: number; y: number; side: 'right' | 'bottom' }[];
  linked_puzzles: unknown[];
  client_draft_id: string;
}

export const fmtTime = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export class ExportError extends Error {}

export function canExportToCrosstune(p: Pick<Puzzle, 'width' | 'height'>): boolean {
  return p.width <= CROSSTUNE_MAX && p.height <= CROSSTUNE_MAX && p.width >= CROSSTUNE_MIN && p.height >= CROSSTUNE_MIN;
}

export interface PreflightIssue {
  code: 'size' | 'clue-empty' | 'clue-long' | 'clue-url' | 'clue-pii' | 'clue-profanity' | 'no-track' | 'word-mismatch' | 'timing' | 'answer-profanity';
  message: string;
  entryId?: string;
}

const URL_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|io|co|app|me|tv|fm|ly)\b)/i;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE_RE = /(?:\+?\d[\s().-]?){9,}/;
const HANDLE_RE = /(^|\s)@[a-z0-9_.]{2,}/i;

export function checkClueText(text: string): PreflightIssue['code'] | null {
  if (!text.trim()) return 'clue-empty';
  if (text.length > 150) return 'clue-long';
  if (EMAIL_RE.test(text) || PHONE_RE.test(text) || HANDLE_RE.test(text)) return 'clue-pii';
  if (URL_RE.test(text)) return 'clue-url';
  if (hasProfanity(text)) return 'clue-profanity';
  return null;
}

/** Mirrors Crosstune's pre-publish checks so we never inject something the editor will reject. */
export function preflight(p: Puzzle): PreflightIssue[] {
  const issues: PreflightIssue[] = [];
  if (!canExportToCrosstune(p)) {
    issues.push({ code: 'size', message: `Crosstune supports ${CROSSTUNE_MIN}–${CROSSTUNE_MAX} per side (got ${p.width}×${p.height}).` });
  }
  const det = detect(p.cells, p.bars);
  const keys = new Set(det.map(wordKey));
  const entryKeys = new Set(p.entries.map((e) => wordKey({ word: e.answer, direction: e.dir, row: e.row, col: e.col })));
  for (const k of keys) if (!entryKeys.has(k)) issues.push({ code: 'word-mismatch', message: `Grid contains an unplanned word: ${k}` });
  for (const k of entryKeys) if (!keys.has(k)) issues.push({ code: 'word-mismatch', message: `Entry missing from grid: ${k}` });
  for (const e of p.entries) {
    const code = checkClueText(e.clue.text);
    if (code) issues.push({ code, message: `Clue for ${e.answer}: ${code}`, entryId: e.id });
    if (!e.audio?.itunesId) issues.push({ code: 'no-track', message: `No Apple Music track for ${e.answer}`, entryId: e.id });
    if (e.clip.startSec < 0 || e.clip.startSec + e.clip.durationSec > 30 || e.clip.durationSec < 1) {
      issues.push({ code: 'timing', message: `Clip window for ${e.answer} outside 0–30 s`, entryId: e.id });
    }
    if (hasProfanity(e.answer)) issues.push({ code: 'answer-profanity', message: `Answer ${e.answer} may be rejected`, entryId: e.id });
  }
  return issues;
}

export interface ExportOptions {
  draftId?: string;
  boardTitle?: string;
}

/** Build the exact localStorage draft state Crosstune's editor expects (versioned; verified by spike S3). */
export function toCrosstuneState(puzzle: Puzzle, opts: ExportOptions = {}): CrosstuneState {
  const p = withSymbols(puzzle); // "Wi$hlist" keeps its $ in the grid and in the word
  if (!canExportToCrosstune(p)) throw new ExportError(`Crosstune supports ${CROSSTUNE_MIN}–${CROSSTUNE_MAX} per side`);
  const det = detect(p.cells, p.bars);
  const byKey = new Map(p.entries.map((e) => [wordKey({ word: e.answer, direction: e.dir, row: e.row, col: e.col }), e]));
  const detectedWords: CrosstuneState['detectedWords'] = [];
  const trackSelections: CrosstuneState['trackSelections'] = {};
  const trackTiming: CrosstuneState['trackTiming'] = {};
  det.forEach((w, i) => {
    const e = byKey.get(wordKey(w));
    if (!e) throw new ExportError(`Detected word ${w.word} has no entry`);
    const id = `word-${i}`;
    detectedWords.push({
      word: w.word,
      direction: w.direction,
      row: w.row,
      col: w.col,
      clue: e.clue.text,
      song_title: e.audio.title,
      artist_name: e.audio.artist,
      altAnswer: '',
    });
    trackSelections[id] = {
      status: 'valid',
      message: `✓ ${e.audio.title} — ${e.audio.artist}`,
      itunesId: e.audio.itunesId,
      previewUrl: e.audio.previewUrl,
      title: e.audio.title,
      artist: e.audio.artist,
      artworkUrl: e.audio.artworkUrl,
    };
    trackTiming[id] = {
      startAt: fmtTime(e.clip.startSec),
      endAt: fmtTime(e.clip.startSec + e.clip.durationSec),
      audioDuration: e.clip.durationSec,
    };
  });
  return {
    gridWidth: p.width,
    gridHeight: p.height,
    gridData: p.cells.map((r) => r.slice()),
    detectedWords,
    trackSelections,
    trackTiming,
    finalDetails: { boardTitle: opts.boardTitle ?? p.title ?? '', creditUser: true, submitForReview: false },
    editPuzzleId: null,
    draftId: opts.draftId ?? cryptoUuid(),
    prefilledCells: p.prefilled.slice(),
    bars: p.bars.slice(),
    linkedPuzzles: [],
  };
}

/** Reference payload for /api/create-puzzle (used only by tests to prove shape parity; never sent). */
export function toCreatePayloadReference(state: CrosstuneState): CreatePuzzlePayloadReference {
  const starting: CreatePuzzlePayloadReference['starting_characters'] = [];
  for (const rc of state.prefilledCells) {
    const [r, c] = rc.split(',').map(Number);
    starting.push({ characters: state.gridData[r][c], startX: c, startY: r, direction: 'ACROSS' });
  }
  return {
    grid: state.gridData,
    words: state.detectedWords.map((w, i) => ({
      ...w,
      itunesId: state.trackSelections[`word-${i}`].itunesId,
      startAt: state.trackTiming[`word-${i}`].startAt,
      audioDuration: state.trackTiming[`word-${i}`].audioDuration,
    })),
    details: state.finalDetails,
    size: { width: state.gridWidth, height: state.gridHeight },
    starting_characters: starting,
    bars: state.bars.map((b) => {
      const [x, y, side] = b.split(',');
      return { x: Number(x), y: Number(y), side: side as 'right' | 'bottom' };
    }),
    linked_puzzles: state.linkedPuzzles,
    client_draft_id: state.draftId,
  };
}

/** Format-drift guard: does an existing draft (or our own state) have exactly the key set we know? */
export function stateKeysMatch(obj: unknown): { ok: boolean; missing: string[]; extra: string[] } {
  if (!obj || typeof obj !== 'object') return { ok: false, missing: [...CROSSTUNE_STATE_KEYS], extra: [] };
  const keys = Object.keys(obj as object);
  const missing = CROSSTUNE_STATE_KEYS.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !(CROSSTUNE_STATE_KEYS as readonly string[]).includes(k));
  return { ok: !missing.length && !extra.length, missing, extra };
}

function cryptoUuid(): string {
  const c = (globalThis as any).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const h = '0123456789abcdef';
  let s = '';
  for (let i = 0; i < 36; i++) s += i === 8 || i === 13 || i === 18 || i === 23 ? '-' : h[Math.floor(Math.random() * 16)];
  return s;
}
