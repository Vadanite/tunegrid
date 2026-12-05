import type { Track } from '@tunegrid/core';
import { normKey } from '@tunegrid/core';
import type { Fetcher } from '../util';
import { HttpError } from '../util';

/**
 * UNOFFICIAL: reads Spotify's public embed page (open.spotify.com/embed/...). It can break at any time and may not
 * comply with Spotify's terms of use; the UI labels it as such. Isolated here so it can be swapped/removed.
 */
export type SpotifyKind = 'playlist' | 'album' | 'artist' | 'track' | 'user';

export function parseSpotifyUrl(input: string): { kind: SpotifyKind; id: string } | null {
  const s = input.trim();
  let m = s.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(?:embed\/)?(playlist|album|artist|track|user)\/([A-Za-z0-9._~%-]{2,40})/);
  if (m) return { kind: m[1] as SpotifyKind, id: m[2] };
  m = s.match(/^spotify:(playlist|album|artist|track|user):([A-Za-z0-9._~%-]{2,40})$/);
  if (m) return { kind: m[1] as SpotifyKind, id: m[2] };
  return null;
}

export const EMBED_TRACK_CAP = 100;

export interface EmbedResult {
  name: string;
  kind: SpotifyKind;
  tracks: Track[];
  /** true if the embed returned exactly the cap, so the source probably has more tracks */
  capped: boolean;
}

export function parseEmbedHtml(html: string, kind: SpotifyKind, owner: string): EmbedResult {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('Spotify embed page format changed (no __NEXT_DATA__). Read the playlist from its Spotify page with the Tunegrid extension, or paste the songs as text / CSV instead.');
  let data: any;
  try {
    data = JSON.parse(m[1]);
  } catch {
    throw new Error('Spotify embed JSON could not be parsed.');
  }
  const ent = data?.props?.pageProps?.state?.data?.entity;
  if (!ent) throw new Error('Spotify embed has no entity (private or removed?).');
  const name: string = ent.name ?? ent.title ?? 'Spotify';
  const list: any[] = Array.isArray(ent.trackList) ? ent.trackList : ent.type === 'track' ? [ent] : [];
  const tracks: Track[] = [];
  const seen = new Set<string>();
  list.forEach((t, i) => {
    const title = String(t.title ?? '').trim();
    const subtitle = String(t.subtitle ?? ent.subtitle ?? '').replace(/ /g, ' ').trim();
    if (!title || !subtitle) return;
    const artists = subtitle.split(/,\s+/).map((x) => x.trim()).filter(Boolean);
    const key = normKey(artists[0], title);
    if (seen.has(key)) return;
    seen.add(key);
    tracks.push({
      key,
      title,
      artists,
      album: kind === 'album' ? name : undefined,
      durationMs: typeof t.duration === 'number' ? t.duration : undefined,
      explicit: !!t.isExplicit,
      sourceRank: i,
      sourceOwner: owner,
      source: 'spotify-embed',
      collection: name,
    });
  });
  return { name, kind, tracks, capped: list.length >= EMBED_TRACK_CAP };
}

export async function fetchEmbed(f: Fetcher, url: string, owner: string): Promise<EmbedResult> {
  const p = parseSpotifyUrl(url);
  if (!p) throw new Error(`Not a Spotify playlist/album/artist link: ${url}`);
  const r = await f(`https://open.spotify.com/embed/${p.kind}/${p.id}`);
  if (!r.ok) throw new HttpError(r.status, `Spotify embed returned ${r.status} (is the playlist public?)`);
  return parseEmbedHtml(await r.text(), p.kind, owner);
}

/**
 * Anything a person can paste: playlist / album / artist links, or a **public profile** link (open.spotify.com/user/…).
 * A profile is expanded into its public playlists (read from the profile page), each then read through the embed.
 * No account, no API key — all of it is Spotify's public pages (unofficial; may break).
 */
/** A profile's public playlists. Spotify only includes them in the page it sends to non-browser clients, so a browser extension
 *  asks the Tunegrid server (a plain server-side request) for this instead of fetching the page itself. */
export type ProfileResolver = (userId: string) => Promise<{ name: string | null; ids: string[] }>;

export function extractProfile(html: string): { name: string | null; ids: string[] } {
  return { name: profileName(html), ids: [...new Set([...html.matchAll(/\/playlist\/([A-Za-z0-9]{22})/g)].map((m) => m[1]))] };
}

/** Default resolver: read the profile page directly (works from Node / the Tunegrid server). */
export const directProfileResolver = (f: Fetcher): ProfileResolver => async (userId) => {
  const page = await f(`https://open.spotify.com/user/${userId}`);
  if (!page.ok) throw new HttpError(page.status, `Spotify profile not found (${page.status})`);
  return extractProfile(await page.text());
};

/**
 * Anything a person can paste: playlist / album / artist links, or a **public profile** link (open.spotify.com/user/…).
 * A profile is expanded into its public playlists, each then read through the embed (which works fine in a browser).
 * No account, no API key — all of it is Spotify's public pages (unofficial; may break).
 */
export async function fetchSpotifyLink(
  f: Fetcher,
  url: string,
  owner: string,
  maxPlaylists = 12,
  resolveProfile?: ProfileResolver,
  known?: ReadonlyMap<string, { name: string; tracks: Track[] }>,
): Promise<{ tracks: Track[]; notes: string[] }> {
  const p = parseSpotifyUrl(url);
  if (!p) throw new Error(`Not a Spotify link: ${url}`);
  if (p.kind !== 'user') {
    // a playlist you already read in full from the Spotify page: use that (not limited to 100)
    const k = p.kind === 'playlist' ? known?.get(p.id) : undefined;
    if (k) return { tracks: k.tracks.map((t) => ({ ...t, group: k.name })), notes: [`${k.name}: ${k.tracks.length} songs (from your full read of that playlist)`] };
    const r = await fetchEmbed(f, url, owner);
    return { tracks: r.tracks.map((t) => ({ ...t, group: r.name })), notes: [`${r.name}: ${r.tracks.length} tracks${r.capped ? ' (Spotify shows at most 100 per playlist — use an Exportify CSV for more)' : ''}`] };
  }
  const prof = await (resolveProfile ?? directProfileResolver(f))(p.id);
  const person = prof.name ?? p.id;
  const ids = prof.ids.slice(0, maxPlaylists);
  if (!ids.length) throw new Error('No public playlists found on that profile (it may be private or have none). You can also paste the playlist links themselves: open the playlist → ⋯ → Share → Copy link to playlist.');
  const notes: string[] = [`${person}: ${ids.length} public playlist${ids.length === 1 ? '' : 's'} (each playlist gets an equal share; first 100 tracks of each)`];
  const seen = new Set<string>();
  const tracks: Track[] = [];
  for (const id of ids) {
    const k = known?.get(id);
    if (k) {
      let added = 0;
      for (const t of k.tracks) if (!seen.has(t.key)) (seen.add(t.key), tracks.push({ ...t, sourceRank: tracks.length, group: person, subgroup: k.name }), added++);
      notes.push(`${k.name}: ${added} songs (from your full read)`);
      continue;
    }
    try {
      const r = await fetchEmbed(f, `https://open.spotify.com/playlist/${id}`, owner);
      let added = 0;
      for (const t of r.tracks) if (!seen.has(t.key)) (seen.add(t.key), tracks.push({ ...t, sourceRank: tracks.length, group: person, subgroup: r.name }), added++);
      notes.push(`${r.name}: ${added} new tracks`);
    } catch (e) {
      notes.push(`playlist ${id}: ${(e as Error).message}`);
    }
  }
  return { tracks, notes };
}

/** display name from the profile page's embedded state (falls back to null) */
export function profileName(html: string): string | null {
  try {
    const m = html.match(/<script id="initialState"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return null;
    const j = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
    const items = j?.entities?.items ?? {};
    for (const [k, v] of Object.entries<any>(items)) if (k.startsWith('spotify:user:') && v?.name) return String(v.name);
  } catch {
    /* ignore */
  }
  return null;
}
