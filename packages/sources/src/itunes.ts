import type { ItunesMatch, Track } from '@tunegrid/core';
import { artistContains, cleanTitle, fold, primaryArtist, tokenSetSimilarity } from '@tunegrid/core';
import type { Fetcher } from './util';
import { Throttle, fetchJson } from './util';
import { VERSION_PENALTY, versionMismatch } from './versions';

/** Public iTunes Search API (never Crosstune's own /api/search-apple-music). ~20 req/min/IP → throttle ~18/min. */
export const itunesThrottle = () => new Throttle(3400, 1);

export const MATCH_THRESHOLD = 0.62;

const compact = (x: string) => fold(cleanTitle(x)).toLowerCase().replace(/[^a-z0-9]/g, '');

export function scoreMatch(t: Track, r: any): number {
  let title = tokenSetSimilarity(t.title, String(r.trackName ?? ''));
  // "F.N" vs "FN", "Step back!" vs "Step Back": identical once punctuation/spacing is dropped
  if (compact(t.title) && compact(t.title) === compact(String(r.trackName ?? ''))) title = Math.max(title, 1);
  // any credited artist may be the one Apple lists first ("Into Your Arms" is Witt Lowry feat. Ava Max)
  const artist = Math.max(...t.artists.map((a) => artistContains(String(r.artistName ?? ''), primaryArtist(a))), 0);
  let s = title * 0.5 + artist * 0.3;
  if (t.durationMs && r.trackTimeMillis) {
    const d = Math.abs(t.durationMs - r.trackTimeMillis) / 1000;
    s += d <= 3 ? 0.15 : d <= 8 ? 0.08 : d <= 20 ? 0.02 : -0.05;
  } else s += 0.05;
  if (t.explicit !== undefined && r.trackExplicitness) {
    const re = r.trackExplicitness === 'explicit';
    s += re === t.explicit ? 0.05 : -0.03;
  }
  if (t.album && r.collectionName && tokenSetSimilarity(t.album, r.collectionName) > 0.6) s += 0.03;
  // a remix, live take, sped-up edit… when the song is the plain original (or the reverse) ranks below the right version (H8)
  if (versionMismatch(t, { title: String(r.trackName ?? ''), album: r.collectionName })) s -= VERSION_PENALTY;
  // hard gates: wrong song entirely
  if (title < 0.5 || artist < 0.5) return Math.min(s, 0.5);
  return s;
}

export function toMatch(r: any, score: number): ItunesMatch {
  return {
    id: String(r.trackId),
    previewUrl: r.previewUrl,
    artworkUrl: String(r.artworkUrl100 ?? r.artworkUrl60 ?? '').replace(/\/\d+x\d+bb\./, '/60x60bb.'),
    title: r.trackName,
    artist: r.artistName,
    album: r.collectionName,
    year: Number(String(r.releaseDate ?? '').slice(0, 4)) || undefined,
    genre: r.primaryGenreName,
    trackNumber: r.trackNumber,
    durationMs: r.trackTimeMillis,
    score,
  };
}

export async function searchItunes(f: Fetcher, th: Throttle, t: Track, country = 'US'): Promise<ItunesMatch | null> {
  const title = cleanTitle(t.title);
  const bare = title.replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
  const artists = t.artists.map((a) => primaryArtist(a)).filter(Boolean);
  // first query is the precise one; the rest only run when nothing matched well enough
  const queries = [
    ...new Set(
      [`${title} ${artists[0] ?? ''}`, `${bare} ${artists[0] ?? ''}`, ...artists.slice(1).map((a) => `${bare} ${a}`), bare, `${bare} ${artists.join(' ')}`]
        .map((q) => q.trim())
        .filter(Boolean),
    ),
  ];
  let best: { r: any; s: number } | null = null;
  // good enough to stop looking: over the threshold and the right kind of version (an alternate keeps the search going, H8)
  const good = (b: { r: any; s: number } | null) => !!b && b.s >= MATCH_THRESHOLD && !versionMismatch(t, { title: String(b.r.trackName ?? ''), album: b.r.collectionName });
  for (const term of queries) {
    const url = 'https://itunes.apple.com/search?' + new URLSearchParams({ term, entity: 'song', limit: '15', country });
    const j = await th.run(() => fetchJson<any>(f, url));
    for (const r of j.results ?? []) {
      if (!r.previewUrl || !r.trackId) continue;
      const sc = scoreMatch(t, r);
      if (!best || sc > best.s) best = { r, s: sc };
    }
    if (good(best)) break;
  }
  // Apple's search index misses some songs that do exist (e.g. newer indie releases). The artist's catalogue lookup is more
  // complete, so: find the artist, list their songs, and match the title in that list.
  if (!good(best)) {
    for (const a of artists.slice(0, 3)) {
      const aj = await th.run(() => fetchJson<any>(f, 'https://itunes.apple.com/search?' + new URLSearchParams({ term: a, entity: 'musicArtist', limit: '5', country })));
      const arts = (aj.results ?? []).filter((x: any) => x.artistId && artistContains(String(x.artistName ?? ''), a) >= 1).slice(0, 2);
      for (const art of arts) {
        const sj = await th.run(() => fetchJson<any>(f, `https://itunes.apple.com/lookup?${new URLSearchParams({ id: String(art.artistId), entity: 'song', limit: '200', country })}`));
        for (const r of sj.results ?? []) {
          if (!r.trackId || !r.previewUrl || r.wrapperType === 'artist') continue;
          const sc = scoreMatch(t, r);
          if (!best || sc > best.s) best = { r, s: sc };
        }
        if (good(best)) break;
      }
      if (good(best)) break;
    }
  }
  return best && best.s >= MATCH_THRESHOLD ? toMatch(best.r, best.s) : null;
}
