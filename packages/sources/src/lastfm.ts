import type { Track } from '@tunegrid/core';
import { normKey } from '@tunegrid/core';
import type { Fetcher } from './util';
import { fetchJson } from './util';

export type LastfmKind = 'top' | 'loved' | 'recent';

const METHOD: Record<LastfmKind, string> = { top: 'user.gettoptracks', loved: 'user.getlovedtracks', recent: 'user.getrecenttracks' };
const LABEL: Record<LastfmKind, string> = { top: 'Last.fm top tracks', loved: 'Last.fm loved tracks', recent: 'Last.fm recent tracks' };

export async function fetchLastfm(
  f: Fetcher,
  o: { apiKey: string; user: string; kind: LastfmKind; period?: 'overall' | '12month' | '6month' | '3month' | '1month' | '7day'; limit?: number; owner?: string },
): Promise<Track[]> {
  const limit = Math.min(o.limit ?? 200, 1000);
  const q = new URLSearchParams({ method: METHOD[o.kind], user: o.user, api_key: o.apiKey, format: 'json', limit: String(limit) });
  if (o.kind === 'top') q.set('period', o.period ?? 'overall');
  const j: any = await fetchJson(f, 'https://ws.audioscrobbler.com/2.0/?' + q);
  if (j.error) throw new Error(`Last.fm: ${j.message ?? j.error}`);
  const raw: any[] = j.toptracks?.track ?? j.lovedtracks?.track ?? j.recenttracks?.track ?? [];
  const tracks: Track[] = [];
  const seen = new Set<string>();
  raw.forEach((t, i) => {
    const title = t.name as string;
    const artist = (t.artist?.name ?? t.artist?.['#text']) as string;
    if (!title || !artist) return;
    const key = normKey(artist, title);
    if (seen.has(key)) return;
    seen.add(key);
    tracks.push({
      key, title, artists: [artist], album: t.album?.['#text'] || undefined,
      durationMs: Number(t.duration) > 0 ? Number(t.duration) * 1000 : undefined,
      sourceRank: tracks.length, sourceOwner: o.owner ?? o.user, source: 'lastfm', collection: LABEL[o.kind],
    });
  });
  return tracks;
}
