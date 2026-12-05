/**
 * Puzzle generation off the side panel's UI thread (F5). Measured in Node: 0.3–0.5 s for 40 matched songs and 1.0–1.3 s for 100,
 * all of it blocking the panel (no repaint, no Cancel) when run inline. The same `generate()` runs in a Web Worker; its input and
 * output are plain data (structured clone), so the puzzle is identical for the same seed.
 */
import { generate, type EnrichedTrack, type GenerateSettings, type Puzzle } from '@tunegrid/core';

export interface GenerateRequest {
  tracks: EnrichedTrack[];
  settings: GenerateSettings;
}
export type GenerateReply = { ok: true; puzzle: Puzzle } | { ok: false; message: string; name: string };

/** what the worker does with one request; also the inline fallback */
export function runGenerate(req: GenerateRequest): GenerateReply {
  try {
    return { ok: true, puzzle: generate(req.tracks, req.settings) };
  } catch (e) {
    const err = e as Error;
    return { ok: false, message: err?.message ?? String(e), name: err?.name ?? 'Error' };
  }
}

/** a reply turned back into the puzzle, or the same error the inline call would have thrown */
export function unwrap(r: GenerateReply): Puzzle {
  if (r.ok) return r.puzzle;
  const err = new Error(r.message);
  err.name = r.name;
  throw err;
}
