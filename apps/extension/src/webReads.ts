/**
 * Handing the full page reads to the Tunegrid website (M3b). The site asks with `{ type: 'reads', max }` over
 * externally_connectable; the extension answers with the stored reads only (page id, list name, song titles and artists — no
 * settings, keys or puzzles), trimmed to the limits the site sent, and only to the origins externally_connectable allows.
 */
import type { PageRead } from '@tunegrid/sources';

/** the same origins as `externally_connectable` in wxt.config.ts (Chrome enforces those; this is a second check) */
export const WEB_ORIGINS = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export interface ReadsLimits {
  reads: number;
  songs: number;
}

/** the stored reads, trimmed to `max` lists and `max.songs` songs in all, with a note saying what was left out */
export function readsForWeb(grabs: readonly PageRead[], max: ReadsLimits): { reads: PageRead[]; note?: string } {
  const reads: PageRead[] = [];
  let left = max.songs;
  let cut = 0;
  for (const g of grabs) {
    if (reads.length >= max.reads || left <= 0) {
      cut += g.tracks.length;
      continue;
    }
    const tracks = g.tracks.slice(0, left).map((t) => ({ title: t.title, artists: t.artists, ...(t.album ? { album: t.album } : {}) }));
    cut += g.tracks.length - tracks.length;
    left -= tracks.length;
    reads.push({ ...(g.id ? { id: g.id } : {}), name: g.name, tracks });
  }
  return cut ? { reads, note: `${cut} song${cut === 1 ? ' was' : 's were'} left out: the website takes at most ${max.songs} songs in ${max.reads} lists per import.` } : { reads };
}

export type ReadsAnswer = { ok: true; reads: PageRead[]; note?: string } | { ok: false; error: string };

export async function answerReads(max: unknown, origin: string | undefined, loadGrabs: () => Promise<readonly PageRead[]>): Promise<ReadsAnswer> {
  if (!origin || !WEB_ORIGINS.test(origin)) return { ok: false, error: 'Not allowed from this site.' };
  const m = max as Partial<ReadsLimits> | undefined;
  if (!m || !Number.isInteger(m.reads) || !Number.isInteger(m.songs) || m.reads! < 1 || m.songs! < 1) return { ok: false, error: 'Bad request.' };
  const grabs = await loadGrabs();
  if (!grabs.length) return { ok: false, error: 'The extension has no full playlist reads yet. Read a playlist there first (Music → "Read every playlist in these links in full" or "Read all songs…").' };
  return { ok: true, ...readsForWeb(grabs, { reads: m.reads!, songs: m.songs! }) };
}
