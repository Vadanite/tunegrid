import type { Track } from '@tunegrid/core';
import type { UnmatchedSong } from './unmatched';

/** the public embed lists at most this many songs of a playlist (same as EMBED_TRACK_CAP; kept here so the client bundle stays small) */
const EMBED_CAP = 100;

/** One line per source the player added, kept in view (H5): what came in and what became of it. */
export interface SourceRow {
  name: string;
  /** songs read from it */
  songs: number;
  /** read through the public embed and stopped at 100: the playlist probably has more */
  cut: boolean;
  /** matched on Apple Music (null before matching ran) */
  matched: number | null;
  /** Apple Music had no match (listed under "not found on Apple Music") */
  notFound: number;
  /** not looked up this time: beyond "Tracks to match" (null before matching ran) */
  untried: number | null;
}

const rowName = (t: Track) => (t.subgroup ? `${t.group} · ${t.subgroup}` : (t.group ?? t.collection ?? 'Other songs'));

export function sourceRows(library: readonly Track[], matchedKeys: ReadonlySet<string> | null, unmatched: readonly UnmatchedSong[]): SourceRow[] {
  const rows = new Map<string, { tracks: Track[] }>();
  for (const t of library) {
    const n = rowName(t);
    (rows.get(n) ?? rows.set(n, { tracks: [] }).get(n)!).tracks.push(t);
  }
  const missing = new Set(unmatched.map((u) => u.key));
  return [...rows.entries()].map(([name, { tracks }]) => {
    const matched = matchedKeys ? tracks.filter((t) => matchedKeys.has(t.key)).length : null;
    const notFound = tracks.filter((t) => missing.has(t.key)).length;
    return {
      name,
      songs: tracks.length,
      cut: tracks.length >= EMBED_CAP && tracks.every((t) => t.source === 'spotify-embed'),
      matched,
      notFound,
      untried: matched === null ? null : Math.max(0, tracks.length - matched - notFound),
    };
  });
}

/** "Road Trip — 100 songs (first 100 only) · 38 matched · 2 not found · 60 not tried" */
export function sourceRowText(r: SourceRow): string {
  const parts = [`${r.name} — ${r.songs} song${r.songs === 1 ? '' : 's'}${r.cut ? ' (the first 100 only: Spotify links stop there)' : ''}`];
  if (r.matched !== null) parts.push(`${r.matched} matched`);
  if (r.notFound) parts.push(`${r.notFound} not found on Apple Music`);
  if (r.untried) parts.push(`${r.untried} not tried (beyond "Tracks to match")`);
  return parts.join(' · ');
}
