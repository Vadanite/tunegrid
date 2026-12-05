import type { Track } from '@tunegrid/core';
import { normKey } from '@tunegrid/core';
import type { Fetcher } from './util';
import { fetchJson } from './util';
import { toMatch } from './itunes';
import { fetchSpotifyLink, type ProfileResolver } from './spotify/embed';
import { APPLE_PLAYLIST_RE, fetchApplePlaylist, parseApplePlaylistUrl } from './applePlaylist';

/**
 * Apple Music links give an exact track id, so they bypass search entirely (Apple's search index misses some songs that exist).
 *   https://music.apple.com/us/album/some-album/1111111111?i=2222222222   → song 2222222222
 *   https://music.apple.com/us/song/some-song/3333333333                   → song 3333333333
 *   https://music.apple.com/us/album/some-album/1111111111                  → every song of the album (first 60)
 */
export interface AppleLink {
  country: string;
  trackId?: string;
  albumId?: string;
}

const APPLE_RE = /https?:\/\/(?:embed\.)?music\.apple\.com\/([a-z]{2})\/(album|song)\/[^\s/?#]*\/(\d+)(?:\?([^\s#]*))?/i;
const SPOTIFY_RE = /https?:\/\/open\.spotify\.com\/[^\s]+|spotify:(?:playlist|album|artist|user|track):[A-Za-z0-9._~%-]+/gi;

export function parseAppleMusicUrl(s: string): AppleLink | null {
  const m = s.match(APPLE_RE);
  if (!m) return null;
  const country = m[1].toLowerCase();
  const i = m[4] ? new URLSearchParams(m[4]).get('i') : null;
  if (m[2].toLowerCase() === 'song') return { country, trackId: m[3] };
  return i ? { country, trackId: i } : { country, albumId: m[3] };
}

const splitArtists = (a: string) => a.split(/\s*(?:,|&| feat\. | ft\. )\s*/i).map((x) => x.trim()).filter(Boolean);

function toTrack(r: any, owner: string, rank: number): Track {
  const artists = splitArtists(String(r.artistName ?? ''));
  const m = toMatch(r, 1);
  return {
    key: normKey(artists[0] ?? r.artistName, r.trackName),
    title: r.trackName,
    artists: artists.length ? artists : [String(r.artistName)],
    album: r.collectionName,
    durationMs: r.trackTimeMillis,
    explicit: r.trackExplicitness === 'explicit' ? true : r.trackExplicitness === 'notExplicit' ? false : undefined,
    year: Number(String(r.releaseDate ?? '').slice(0, 4)) || undefined,
    genre: r.primaryGenreName,
    trackNumber: r.trackNumber,
    sourceRank: rank,
    sourceOwner: owner,
    source: 'apple',
    collection: 'Apple Music links',
    group: 'Apple Music links',
    preMatched: m,
  };
}

export async function fetchAppleLinks(f: Fetcher, urls: string[], owner: string): Promise<{ tracks: Track[]; notes: string[] }> {
  const notes: string[] = [];
  const links = urls.map((u) => ({ u, p: parseAppleMusicUrl(u) }));
  const ids: { id: string; country: string }[] = [];
  const albums: { id: string; country: string }[] = [];
  for (const { u, p } of links) {
    if (!p) notes.push(`Not an Apple Music song/album link: ${u}`);
    else if (p.trackId) ids.push({ id: p.trackId, country: p.country });
    else if (p.albumId) albums.push({ id: p.albumId, country: p.country });
  }
  const tracks: Track[] = [];
  const seen = new Set<string>();
  const add = (r: any) => {
    if (!r || r.wrapperType === 'collection' || !r.trackName || !r.previewUrl) return false;
    const t = toTrack(r, owner, tracks.length);
    if (seen.has(t.key)) return true;
    seen.add(t.key);
    tracks.push(t);
    return true;
  };
  // songs: one batched lookup per country (up to 50 ids per call)
  const byCountry = new Map<string, string[]>();
  for (const x of ids) (byCountry.get(x.country) ?? byCountry.set(x.country, []).get(x.country)!).push(x.id);
  for (const [country, list] of byCountry) {
    for (let i = 0; i < list.length; i += 50) {
      const chunk = list.slice(i, i + 50);
      const j = await fetchJson<any>(f, `https://itunes.apple.com/lookup?${new URLSearchParams({ id: chunk.join(','), country })}`);
      const got = new Set((j.results ?? []).map((r: any) => String(r.trackId)));
      for (const r of j.results ?? []) add(r);
      for (const id of chunk) if (!got.has(id)) notes.push(`Apple Music song ${id} was not found in the ${country.toUpperCase()} store (or has no preview).`);
    }
  }
  for (const a of albums) {
    const j = await fetchJson<any>(f, `https://itunes.apple.com/lookup?${new URLSearchParams({ id: a.id, entity: 'song', limit: '60', country: a.country })}`);
    let n = 0;
    for (const r of j.results ?? []) if (add(r)) n++;
    notes.push(`Album ${a.id}: ${n} songs`);
  }
  if (tracks.length) notes.unshift(`Apple Music links: ${tracks.length} song${tracks.length === 1 ? '' : 's'} read exactly (no searching needed)`);
  return { tracks, notes };
}

/** Pull every Apple Music / Spotify link out of free text; `rest` is what remains (song lines, CSV…). */
export function splitLinks(text: string): { apple: string[]; applePlaylists: string[]; spotify: string[]; rest: string } {
  const apple: string[] = [];
  const applePlaylists: string[] = [];
  const spotify: string[] = [];
  const rest: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const a = [...line.matchAll(new RegExp(APPLE_RE.source, 'gi'))].map((m) => m[0]);
    const pl = [...line.matchAll(new RegExp(APPLE_PLAYLIST_RE.source, 'gi'))].map((m) => m[0]);
    const s = line.match(SPOTIFY_RE) ?? [];
    if (a.length || pl.length || s.length) {
      apple.push(...a);
      applePlaylists.push(...pl);
      spotify.push(...s);
    } else rest.push(line);
  }
  return { apple, applePlaylists, spotify, rest: rest.join('\n') };
}

/** One entry point for "paste links": Apple Music song/album links and Spotify playlist/album/artist/profile links, mixed freely. */
export async function fetchMusicLinks(f: Fetcher, urlsText: string, owner: string, resolveProfile?: ProfileResolver, known?: ReadonlyMap<string, { name: string; tracks: Track[] }>, maxPlaylists = 12): Promise<{ tracks: Track[]; notes: string[]; rest: string }> {
  const { apple, applePlaylists, spotify, rest } = splitLinks(urlsText);
  const tracks: Track[] = [];
  const notes: string[] = [];
  if (apple.length) {
    try {
      const r = await fetchAppleLinks(f, apple, owner);
      tracks.push(...r.tracks);
      notes.push(...r.notes);
    } catch (e) {
      notes.push('Apple Music links: ' + (e as Error).message);
    }
  }
  // Apple Music playlists: every song from the public playlist page, each playlist its own share (A1)
  const usedNames = new Map<string, number>();
  for (const url of new Set(applePlaylists)) {
    try {
      const r = await fetchApplePlaylist(f, parseApplePlaylistUrl(url)!, owner);
      // two playlists with the same name (Apple shows some only as "Playlist") still get a share each
      const name = r.tracks[0]?.group ?? '';
      const n = (usedNames.get(name) ?? 0) + 1;
      usedNames.set(name, n);
      const group = n > 1 ? `${name} (${n})` : name;
      tracks.push(...r.tracks.map((t) => ({ ...t, group, collection: group, sourceRank: tracks.length + t.sourceRank })));
      notes.push(...r.notes);
    } catch (e) {
      notes.push(`Apple Music playlist ${url}: ${(e as Error).message}`);
    }
  }
  for (const url of spotify) {
    try {
      const r = await fetchSpotifyLink(f, url, owner, maxPlaylists, resolveProfile, known);
      tracks.push(...r.tracks.map((t) => ({ ...t, sourceRank: tracks.length + t.sourceRank })));
      notes.push(...r.notes);
    } catch (e) {
      notes.push(`${url}: ${(e as Error).message}`);
    }
  }
  return { tracks, notes, rest };
}
