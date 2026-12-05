import type { Track } from '@tunegrid/core';
import { normKey } from '@tunegrid/core';
import type { Fetcher } from './util';
import { fetchJson } from './util';
import { toMatch } from './itunes';

/**
 * Apple Music playlist links (A1), e.g. a playlist someone shared from the Music app:
 *   https://music.apple.com/us/playlist/my-playlist/pl.u-XXXXXXXXXXXXXXX
 * The public playlist page (what any visitor sees, no sign-in) carries the whole track list as JSON, with each song's exact Apple
 * Music id. One public lookup per 50 songs then gives the previews, so the songs need no searching. A song the lookup doesn't
 * return (not sold in that store, no preview) is kept as title + artists and searched like any other song.
 */
export const APPLE_PLAYLIST_RE = /https?:\/\/(?:embed\.)?music\.apple\.com\/([a-z]{2})\/playlist\/(?:[^\s/?#]+\/)?(pl\.[A-Za-z0-9._-]+)/i;

export interface ApplePlaylistLink {
  country: string;
  id: string;
  url: string;
}

export function parseApplePlaylistUrl(s: string): ApplePlaylistLink | null {
  const m = s.match(APPLE_PLAYLIST_RE);
  return m ? { country: m[1].toLowerCase(), id: m[2], url: m[0] } : null;
}

export interface ApplePlaylistSong {
  id?: string;
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  explicit?: boolean;
}

export interface ApplePlaylistPage {
  name: string;
  /** the song count the page states ("153 songs, 8 hours 37 minutes"), when it does */
  declared: number | null;
  songs: ApplePlaylistSong[];
}

const splitArtistName = (a: string) => a.split(/\s*(?:,|&)\s*/).map((x) => x.trim()).filter(Boolean);

/** The track list in a music.apple.com playlist page (its `serialized-server-data` JSON); null when the page has none. */
export function parseApplePlaylistPage(html: string): ApplePlaylistPage | null {
  const m = html.match(/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  let j: any;
  try {
    j = JSON.parse(m[1]);
  } catch {
    return null;
  }
  const sections: any[] | undefined = j?.data?.[0]?.data?.sections;
  if (!Array.isArray(sections)) return null;
  const id = (s: any) => String(s?.id ?? '');
  const header = sections.find((s) => id(s).startsWith('playlist-detail-header'))?.items?.[0];
  const list = sections.find((s) => /^track-list -/.test(id(s)))?.items;
  if (!Array.isArray(list)) return null;
  const footer = sections.find((s) => id(s).startsWith('track-list-footer'))?.items?.[0];
  const declared = Number(String(footer?.description ?? '').match(/^([\d,.]+)\s+songs?\b/i)?.[1]?.replace(/[,.]/g, '')) || null;
  const songs: ApplePlaylistSong[] = [];
  for (const it of list) {
    const title = typeof it?.title === 'string' ? it.title.trim() : '';
    const links = Array.isArray(it?.subtitleLinks) ? it.subtitleLinks.map((l: any) => String(l?.title ?? '').trim()).filter(Boolean) : [];
    const artists = links.length ? links : splitArtistName(String(it?.artistName ?? ''));
    if (!title || !artists.length) continue;
    const songId = it?.contentDescriptor?.identifiers?.storeAdamID;
    songs.push({
      id: /^\d+$/.test(String(songId ?? '')) ? String(songId) : undefined,
      title,
      artists,
      album: typeof it?.tertiaryLinks?.[0]?.title === 'string' ? it.tertiaryLinks[0].title : undefined,
      durationMs: typeof it?.duration === 'number' && it.duration > 1000 ? it.duration : undefined,
      explicit: typeof it?.showExplicitBadge === 'boolean' ? it.showExplicitBadge : undefined,
    });
  }
  return { name: typeof header?.title === 'string' && header.title.trim() ? header.title.trim() : 'Apple Music playlist', declared, songs };
}

/** Read one Apple Music playlist link: its songs (exact Apple Music matches where the store has them), as a group of its own. */
export async function fetchApplePlaylist(f: Fetcher, link: ApplePlaylistLink, owner: string): Promise<{ tracks: Track[]; notes: string[] }> {
  const res = await f(link.url);
  if (!res.ok) throw new Error(`could not open the playlist page (HTTP ${res.status}) — is it shared publicly?`);
  const page = parseApplePlaylistPage(await res.text());
  if (!page) throw new Error('no song list on that page — open it in a browser while signed out to check it is shared publicly');
  // exact songs: one public lookup per 50 ids
  const ids = [...new Set(page.songs.map((s) => s.id).filter((x): x is string => !!x))];
  const byId = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 50) {
    const j = await fetchJson<any>(f, `https://itunes.apple.com/lookup?${new URLSearchParams({ id: ids.slice(i, i + 50).join(','), country: link.country })}`);
    for (const r of j.results ?? []) if (r?.trackId && r.previewUrl && r.wrapperType !== 'collection') byId.set(String(r.trackId), r);
  }
  const tracks: Track[] = [];
  const seen = new Set<string>();
  let exact = 0;
  for (const s of page.songs) {
    const key = normKey(s.artists[0], s.title);
    if (seen.has(key)) continue;
    seen.add(key);
    const r = s.id ? byId.get(s.id) : undefined;
    if (r) exact++;
    tracks.push({
      key,
      title: s.title,
      artists: s.artists, // the page lists each artist separately ("Earth, Wind & Fire" stays one)
      album: s.album ?? r?.collectionName,
      durationMs: s.durationMs ?? r?.trackTimeMillis,
      explicit: s.explicit,
      year: r ? Number(String(r.releaseDate ?? '').slice(0, 4)) || undefined : undefined,
      genre: r?.primaryGenreName,
      trackNumber: r?.trackNumber,
      sourceRank: tracks.length,
      sourceOwner: owner,
      source: 'apple',
      collection: page.name,
      group: page.name,
      preMatched: r ? toMatch(r, 1) : undefined,
    });
  }
  const notes = [`${page.name}: ${tracks.length} song${tracks.length === 1 ? '' : 's'} (${exact} matched exactly on Apple Music)`];
  if (page.declared && page.declared > page.songs.length) notes.push(`${page.name}: Apple's page lists ${page.songs.length} of its ${page.declared} songs; only those are used.`);
  return { tracks, notes };
}
