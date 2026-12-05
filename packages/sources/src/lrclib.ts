import type { Fetcher } from './util';
import { HttpError, Throttle, fetchJson } from './util';
import { cleanTitle, primaryArtist, tokenSetSimilarity } from '@tunegrid/core';

export const LRCLIB_UA = 'Tunegrid/0.1 (music crossword generator; personal project)';
export const lrclibThrottle = () => new Throttle(0, 3);

export interface RawLyrics {
  plain?: string;
  syncedRaw?: string;
  instrumental?: boolean;
  duration?: number;
}

const headers = { 'User-Agent': LRCLIB_UA };

function toRaw(j: any): RawLyrics {
  return { plain: j.plainLyrics || undefined, syncedRaw: j.syncedLyrics || undefined, instrumental: !!j.instrumental, duration: j.duration };
}

export async function fetchLyrics(
  f: Fetcher,
  th: Throttle,
  q: { title: string; artist: string; album?: string; durationSec?: number },
): Promise<RawLyrics | null> {
  const title = cleanTitle(q.title);
  const artist = primaryArtist(q.artist);
  const get = new URLSearchParams({ track_name: title, artist_name: artist });
  if (q.album) get.set('album_name', q.album);
  if (q.durationSec) get.set('duration', String(Math.round(q.durationSec)));
  try {
    return toRaw(await th.run(() => fetchJson<any>(f, 'https://lrclib.net/api/get?' + get, { headers })));
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 404) throw e;
  }
  // fallback: search, pick best title match whose duration is within 4 s (when known)
  const s = new URLSearchParams({ track_name: title, artist_name: artist });
  const list = await th.run(() => fetchJson<any[]>(f, 'https://lrclib.net/api/search?' + s, { headers }));
  let best: any = null;
  let bestScore = 0;
  for (const c of list ?? []) {
    let sc = tokenSetSimilarity(title, c.trackName ?? '') + (c.syncedLyrics ? 0.1 : 0);
    if (q.durationSec && c.duration) {
      const d = Math.abs(c.duration - q.durationSec);
      if (d > 4) continue;
      sc += 0.2 - d * 0.03;
    }
    if (sc > bestScore) (best = c, (bestScore = sc));
  }
  return best && bestScore >= 0.8 ? toRaw(best) : null;
}
