import type { Track } from '@tunegrid/core';
import { normKey } from '@tunegrid/core';

/** Minimal RFC-4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') (cur += '"', i++);
        else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') (row.push(cur), (cur = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur);
      cur = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');

function fromCsv(text: string, owner: string, collection: string): Track[] {
  const rows = parseCsv(text.replace(/^﻿/, ''));
  if (rows.length < 2) return [];
  const head = rows[0].map(norm);
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const iTitle = col('trackname', 'name', 'title', 'track', 'song', 'songname');
  const iArtist = col('artistnames', 'artistname', 'artist', 'artists');
  if (iTitle < 0 || iArtist < 0) return [];
  const iAlbum = col('albumname', 'album');
  const iDur = col('durationms', 'duration');
  const iDate = col('albumreleasedate', 'releasedate', 'year');
  const iExp = col('explicit');
  const iGenre = col('genres', 'genre');
  const iIsrc = col('isrc');
  const iNum = col('tracknumber');
  const out: Track[] = [];
  const seen = new Set<string>();
  for (const r of rows.slice(1)) {
    const title = r[iTitle]?.trim();
    const artistRaw = r[iArtist]?.trim();
    if (!title || !artistRaw) continue;
    const artists = artistRaw.split(/[;]|,\s+(?=[A-Z])/).map((x) => x.trim()).filter(Boolean);
    const key = normKey(artists[0], title);
    if (seen.has(key)) continue;
    seen.add(key);
    const dur = iDur >= 0 ? Number(r[iDur]) : NaN;
    out.push({
      key, title, artists,
      album: iAlbum >= 0 ? r[iAlbum] || undefined : undefined,
      durationMs: dur > 1000 ? dur : undefined,
      explicit: iExp >= 0 ? /^(true|1|yes)$/i.test(r[iExp]) : undefined,
      year: iDate >= 0 ? Number(String(r[iDate]).slice(0, 4)) || undefined : undefined,
      genre: iGenre >= 0 ? r[iGenre]?.split(/[;,]/)[0]?.trim() || undefined : undefined,
      isrc: iIsrc >= 0 ? r[iIsrc] || undefined : undefined,
      trackNumber: iNum >= 0 ? Number(r[iNum]) || undefined : undefined,
      sourceRank: out.length, sourceOwner: owner, source: 'csv', collection,
    });
  }
  return out;
}

/**
 * Pasted text or CSV file → tracks. Accepts an Exportify-style CSV (header row with Track Name / Artist Name(s)),
 * or free lines: "Artist - Title", "Title by Artist", "Title - Artist" is NOT guessed (ambiguous).
 */
export function importText(text: string, owner: string, collection = 'Pasted list'): Track[] {
  return importTextReport(text, owner, collection).tracks;
}

/** Same, but also returns the lines that could not be read (e.g. "Problems iann dior" has no "by" or " - "). */
export function importTextReport(text: string, owner: string, collection = 'Pasted list'): { tracks: Track[]; skipped: string[] } {
  // Spotify's own "Download your data" export (Playlist1.json / YourLibrary.json / StreamingHistory*.json): any size, official, free
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const j = fromSpotifyExport(trimmed, owner);
    if (j) return { tracks: j, skipped: [] };
  }
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  if (first.includes(',') && /track|title|song/i.test(first) && /artist/i.test(first)) {
    const t = fromCsv(text, owner, collection);
    if (t.length) return { tracks: t, skipped: [] };
  }
  const out: Track[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^\d+[.)]\s+/, '');
    if (!line) continue;
    let artist: string | undefined, title: string | undefined;
    // "Artist - Title" first, then "Title by Artist" split at the LAST " by ": titles such as "Stand by Me" contain "by" (R3)
    let m = line.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (m) (artist = m[1], (title = m[2]));
    else if ((m = line.match(/^(.+)\s+by\s+(.+?)$/i))) (title = m[1], (artist = m[2]));
    if (!artist || !title) {
      skipped.push(line);
      continue;
    }
    const key = normKey(artist, title);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, title: title.trim(), artists: artist.split(/,\s+/).map((a) => a.trim()).filter(Boolean), sourceRank: out.length, sourceOwner: owner, source: 'text', collection });
  }
  return { tracks: out, skipped };
}

/**
 * Spotify "Download your data" JSON. Shapes handled:
 *   Playlist1.json     { playlists: [{ name, items: [{ track: { trackName, artistName, albumName } }] }] }   (each playlist = its own group)
 *   YourLibrary.json   { tracks: [{ artist, album, track }] }                                                 (group "Liked songs")
 *   StreamingHistory   [{ artistName, trackName, msPlayed }]                                                  (most-played first, group "Listening history")
 * Returns null when the text is not one of these.
 */
export function fromSpotifyExport(text: string, owner: string): Track[] | null {
  let j: any;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  const out: Track[] = [];
  const seen = new Set<string>();
  const add = (title: unknown, artist: unknown, album: unknown, group: string, subgroup?: string) => {
    if (typeof title !== 'string' || typeof artist !== 'string' || !title.trim() || !artist.trim()) return;
    const key = normKey(artist, title);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, title: title.trim(), artists: [artist.trim()], album: typeof album === 'string' && album ? album : undefined, sourceRank: out.length, sourceOwner: owner, source: 'csv', collection: group, group, subgroup });
  };
  const lists: any[] = Array.isArray(j) ? [j] : [];
  if (j && Array.isArray(j.playlists)) {
    for (const pl of j.playlists) for (const it of pl.items ?? []) add(it?.track?.trackName, it?.track?.artistName, it?.track?.albumName, String(pl.name ?? 'Playlist'));
  }
  if (j && Array.isArray(j.tracks)) for (const t of j.tracks) add(t?.track, t?.artist, t?.album, 'Liked songs');
  for (const arr of lists) {
    if (arr.length && arr[0] && typeof arr[0] === 'object' && 'trackName' in arr[0]) {
      // streaming history: total time per song, most played first
      const ms = new Map<string, { t: any; ms: number }>();
      for (const e of arr) {
        const k = normKey(String(e.artistName ?? ''), String(e.trackName ?? ''));
        const cur = ms.get(k) ?? { t: e, ms: 0 };
        cur.ms += Number(e.msPlayed ?? 0);
        ms.set(k, cur);
      }
      for (const { t } of [...ms.values()].sort((x, y) => y.ms - x.ms)) add(t.trackName, t.artistName, undefined, 'Listening history');
    }
  }
  return out.length ? out : null;
}
