import type { Track } from '@tunegrid/core';
import { normKey } from '@tunegrid/core';
import type { Fetcher } from '../util';
import { HttpError, fetchJson } from '../util';

/**
 * Spotify Web API (Dev Mode, 2026 limits). Only endpoints still available to a user token are used:
 * /me/top/tracks, /me/tracks, /me/player/recently-played, /me/playlists, /playlists/{id}/items (own playlists only).
 * No batch endpoints, no /users/*. `external_ids` (ISRC) is read if present.
 */
const BASE = 'https://api.spotify.com/v1';

export class SpotifyApi {
  constructor(
    private f: Fetcher,
    private getToken: () => Promise<string>,
    private owner: string,
  ) {}

  private async get<T>(path: string): Promise<T> {
    const token = await this.getToken();
    try {
      return await fetchJson<T>(this.f, BASE + path, { headers: { Authorization: `Bearer ${token}` } });
    } catch (e) {
      if (e instanceof HttpError && e.status === 403) {
        throw new Error('Spotify refused (403): the app is in Dev Mode — is this user on the allowlist, and does the app owner have Premium?');
      }
      throw e;
    }
  }

  private toTrack(t: any, rank: number, collection: string): Track | null {
    if (!t || !t.name || !t.artists?.length) return null;
    const artists = t.artists.map((a: any) => a.name as string);
    const year = Number(String(t.album?.release_date ?? '').slice(0, 4)) || undefined;
    return {
      key: normKey(artists[0], t.name),
      title: t.name,
      artists,
      album: t.album?.name,
      durationMs: t.duration_ms,
      explicit: !!t.explicit,
      year,
      trackNumber: t.track_number,
      isrc: t.external_ids?.isrc,
      sourceRank: rank,
      sourceOwner: this.owner,
      source: 'spotify',
      collection,
    };
  }

  private async paged(path: string, pick: (it: any) => any, collection: string, max: number): Promise<Track[]> {
    const out: Track[] = [];
    let offset = 0;
    while (out.length < max) {
      const j: any = await this.get(`${path}${path.includes('?') ? '&' : '?'}limit=50&offset=${offset}`);
      const items: any[] = j.items ?? [];
      for (const it of items) {
        const t = this.toTrack(pick(it), offset + out.length, collection);
        if (t) out.push(t);
      }
      if (!j.next || !items.length) break;
      offset += items.length;
    }
    return out.slice(0, max);
  }

  topTracks(range: 'short_term' | 'medium_term' | 'long_term' = 'medium_term', max = 99) {
    return this.paged(`/me/top/tracks?time_range=${range}`, (x) => x, `Top tracks (${range.replace('_term', '')})`, max);
  }
  /** all three time ranges merged (Spotify serves at most ~50 per range) */
  async topTracksAll(): Promise<Track[]> {
    const seen = new Set<string>();
    const out: Track[] = [];
    for (const r of ['short_term', 'medium_term', 'long_term'] as const) {
      for (const t of await this.topTracks(r, 99)) if (!seen.has(t.key)) (seen.add(t.key), out.push({ ...t, sourceRank: out.length }));
    }
    return out;
  }
  savedTracks(max = 5000) {
    return this.paged('/me/tracks', (x) => x.track, 'Saved tracks', max);
  }
  async recentlyPlayed(max = 50) {
    const j: any = await this.get(`/me/player/recently-played?limit=${Math.min(50, max)}`);
    const tracks: Track[] = [];
    (j.items ?? []).forEach((it: any, i: number) => {
      const t = this.toTrack(it.track, i, 'Recently played');
      if (t) tracks.push(t);
    });
    return tracks;
  }
  async myPlaylists(max = 50): Promise<{ id: string; name: string; tracks: number; owned: boolean }[]> {
    const j: any = await this.get(`/me/playlists?limit=${Math.min(50, max)}`);
    const me: any = await this.get('/me');
    return (j.items ?? []).map((p: any) => ({
      id: p.id,
      name: p.name,
      tracks: p.tracks?.total ?? p.items?.total ?? 0,
      owned: p.owner?.id === me.id || !!p.collaborative,
    }));
  }
  playlistItems(id: string, name: string, max = 5000) {
    return this.paged(`/playlists/${id}/items`, (x) => x.track ?? x.item, name, max);
  }
}
