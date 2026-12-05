import { normKey, type Track } from '@tunegrid/core';

/** A list read in full from a Spotify page open in the user's browser (the extension's page reader; any length). */
export interface PageRead {
  /** the page it was read from: "/playlist/<id>", "/album/<id>", "/collection/tracks" */
  id?: string;
  name: string;
  tracks: { title: string; artists: string[]; album?: string }[];
}

/**
 * Library tracks from full page reads. Every read is its own group in the even split; two reads with the same title get distinct
 * labels ("Mix", "Mix (2)") so they stay two groups. `known` maps each playlist id to its read, so a pasted link to that playlist
 * (or a profile listing it) can use the full read instead of the 100-song embed. Shared by the extension and the website.
 */
export function tracksFromReads(reads: readonly PageRead[], owner: string): { tracks: Track[]; known: Map<string, { name: string; tracks: Track[] }> } {
  const used = new Map<string, number>();
  const known = new Map<string, { name: string; tracks: Track[] }>();
  const tracks: Track[] = [];
  for (const g of reads) {
    const n = (used.get(g.name) ?? 0) + 1;
    used.set(g.name, n);
    const label = n > 1 ? `${g.name} (${n})` : g.name;
    const ts = g.tracks.map(
      (t, i): Track => ({ key: normKey(t.artists[0], t.title), title: t.title, artists: t.artists, album: t.album, sourceRank: i, sourceOwner: owner, source: 'text', collection: label, group: label }),
    );
    tracks.push(...ts);
    const pid = g.id?.match(/^\/playlist\/([A-Za-z0-9]{22})/)?.[1];
    if (pid) known.set(pid, { name: label, tracks: ts });
  }
  return { tracks, known };
}
