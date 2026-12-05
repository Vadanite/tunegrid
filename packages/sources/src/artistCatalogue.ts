import type { ItunesMatch, Track } from '@tunegrid/core';
import { artistContains, primaryArtist } from '@tunegrid/core';
import type { Fetcher, Throttle } from './util';
import { fetchJson } from './util';
import { scoreMatch, toMatch } from './itunes';

/**
 * Fewer Apple Music requests for artist-heavy music (F2): when at least `CATALOGUE_MIN_SONGS` songs still to be looked up share an
 * artist, fetch that artist's catalogue once (2 requests: find the artist, list up to 200 songs) and match those songs in it.
 * Only a near-exact catalogue match (score >= `CATALOGUE_ACCEPT`: same title, same artist, length within a few seconds) is used;
 * anything else — remixes, live versions, songs past the 200 — goes to the normal per-song search, so matches stay as good.
 * Measured on 40 Britney Spears songs with Apple Music: 40 requests → 12, all 40 matched to the same recordings (sometimes another edition of the album; docs/loop/LOG.md entry 36).
 */
export const CATALOGUE_MIN_SONGS = 3;
export const CATALOGUE_ACCEPT = 0.9;

export const artistKey = (t: Track) => primaryArtist(t.artists[0] ?? '').toLowerCase();

/** artists worth a catalogue lookup among the songs that will be searched. Only songs with a known length count: without one a
 *  catalogue song can never score CATALOGUE_ACCEPT, so the lookup would be wasted (pasted text lists have no lengths). */
export function catalogueArtists(pending: readonly Track[]): Set<string> {
  const n = new Map<string, number>();
  for (const t of pending) {
    if (!t.durationMs) continue;
    const k = artistKey(t);
    if (k) n.set(k, (n.get(k) ?? 0) + 1);
  }
  return new Set([...n].filter(([, c]) => c >= CATALOGUE_MIN_SONGS).map(([k]) => k));
}

export class ArtistCatalogues {
  private lists = new Map<string, Promise<any[] | null>>();
  constructor(
    private f: Fetcher,
    private th: Throttle,
    private artists: ReadonlySet<string>,
    private country = 'US',
  ) {}

  /** a near-exact match from the artist's catalogue, or null (not an artist worth it, not found, or no near-exact song: search instead) */
  async match(t: Track): Promise<ItunesMatch | null> {
    const k = artistKey(t);
    if (!this.artists.has(k)) return null;
    if (!this.lists.has(k)) this.lists.set(k, this.fetchList(primaryArtist(t.artists[0])).catch(() => null));
    const songs = await this.lists.get(k)!;
    if (!songs) return null;
    let best: { r: any; s: number } | null = null;
    for (const r of songs) {
      const s = scoreMatch(t, r);
      if (!best || s > best.s) best = { r, s };
    }
    return best && best.s >= CATALOGUE_ACCEPT ? toMatch(best.r, best.s) : null;
  }

  private async fetchList(name: string): Promise<any[] | null> {
    const aj = await this.th.run(() => fetchJson<any>(this.f, 'https://itunes.apple.com/search?' + new URLSearchParams({ term: name, entity: 'musicArtist', limit: '5', country: this.country })));
    const art = (aj.results ?? []).find((x: any) => x.artistId && artistContains(String(x.artistName ?? ''), name) >= 1);
    if (!art) return null;
    const sj = await this.th.run(() => fetchJson<any>(this.f, `https://itunes.apple.com/lookup?${new URLSearchParams({ id: String(art.artistId), entity: 'song', limit: '200', country: this.country })}`));
    return (sj.results ?? []).filter((r: any) => r.trackId && r.previewUrl && r.wrapperType !== 'artist');
  }
}
