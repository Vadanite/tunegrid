import type { EnrichResult } from './enrich';

/** A song Apple Music could not match (so it is not used), kept so the user can check it and fix it (R2). */
export interface UnmatchedSong {
  key: string;
  title: string;
  artist: string;
  /** the playlist / list it came from, when known */
  from?: string;
  /** 'no-match': Apple Music has nothing that fits; 'error': the lookup failed (try again later) */
  reason: 'no-match' | 'error';
}

export function unmatchedSongs(dropped: EnrichResult['dropped']): UnmatchedSong[] {
  return dropped.map(({ track: t, reason }) => ({
    key: t.key,
    title: t.title,
    artist: t.artists[0] ?? '',
    ...(t.subgroup ?? t.group ?? t.collection ? { from: t.subgroup ?? t.group ?? t.collection } : {}),
    reason: reason === 'no-itunes-match' ? 'no-match' : 'error',
  }));
}

/** The list after a new match: songs that matched this time leave it, newly unmatched ones join it, each song once. */
export function mergeUnmatched(prev: readonly UnmatchedSong[], now: readonly UnmatchedSong[], matchedKeys: ReadonlySet<string>, cap = 500): UnmatchedSong[] {
  const out = new Map<string, UnmatchedSong>();
  for (const s of prev) if (!matchedKeys.has(s.key)) out.set(s.key, s);
  for (const s of now) out.set(s.key, s);
  return [...out.values()].slice(-cap);
}

/** One "Artist - Title" line per song: the format both apps' paste boxes read, so a corrected copy can be pasted back. */
export const unmatchedText = (list: readonly UnmatchedSong[]): string => list.map((s) => `${s.artist} - ${s.title}`).join('\n');

/** what to do about them, shown under the list */
export const UNMATCHED_HELP =
  'Check each one: paste the song\'s Apple Music link (music.apple.com, "Copy link" on the song) — it is matched exactly — or fix a misspelt title or artist and paste the line as "Artist - Title".';
