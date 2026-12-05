import {
  alignPreview,
  pickTracksForEnrichment,
  type EnrichedTrack,
  type GenerateSettings,
  type Puzzle,
  type Track,
} from '@tunegrid/core';
import {
  IdbCache,
  decodeBrowser,
  enrich,
  fetchMusicLinks,
  type ProfileResolver,
  fetchLastfm,
  importTextReport,
  type EnrichProgress,
  type UnmatchedSong,
  unmatchedSongs,
  EMBED_TRACK_CAP,
  type PageRead,
  parseSpotifyUrl,
  splitLinks,
  tracksFromReads,
  withExpiringMisses,
} from '@tunegrid/sources';
import { effectiveLinks, type Preset } from './presets';
import { runGenerate, unwrap, type GenerateReply, type GenerateRequest } from './generateJob';
import { pageProfileResolver, readPages, type PagesProgress, type PagesResult, type ProfileTabs, type TabsApi } from './readPages';

export interface SourceConfig {
  owner: string;
  embedUrls: string;
  lastfm: { user: string; kind: 'top' | 'loved' | 'recent' };
  pasted: string;
  /** saved links (playlists, profiles…) under a name; the switched-on ones are used together with the pasted links */
  presets?: Preset[];
  activePresets?: string[];
  /** lists read from a Spotify page open in the browser (any length); each is its own group in the even split */
  grabs?: { id?: string; name: string; tracks: { title: string; artists: string[]; album?: string }[] }[];
}

export interface Settings {
  lastfmKey: string;
  /** address of the Tunegrid website server (used to read Spotify profile links) */
  serverUrl: string;
  /** spoiler-free preview: hide song names and answers ("song #1"…) */
  hideSongs: boolean;
  /** name for the Crosstune board; blank = automatic ("Tunegrid 7") */
  puzzleName?: string;
  /** click Crosstune's "Continue editing" after loading so you land in the editor (default on) */
  autoOpenEditor?: boolean;
  /** also press Crosstune's "Create Puzzle" under the automatic name (off by default) */
  autoCreate?: boolean;
  /** create automatically even when some clips are marked "check by ear" */
  autoCreateUnverified?: boolean;
  /** allow clips that could not be verified (flagged "check by ear") */
  allowUnverified: boolean;
  enrichLimit: number;
  /** how many playlists of a pasted profile link are used (the rest are left out, with a note) */
  maxPlaylists?: number;
}

export const DEFAULT_MAX_PLAYLISTS = 12;

const f = (url: string, init?: RequestInit) => fetch(url, init);
/** IndexedDB cache; "not found" answers expire after 7 days so a song that gains a match is tried again (F3) */
export const cache = withExpiringMisses(new IdbCache());

// ---------- ingest -------------------------------------------------------------------------------------------------------

export interface IngestResult {
  tracks: Track[];
  notes: string[];
}

/** profile links are expanded by the Tunegrid server (Spotify only lists a profile's playlists to non-browser clients) */
export function serverProfileResolver(serverUrl: string): ProfileResolver {
  const base = (serverUrl || 'http://localhost:8787').replace(/\/+$/, '');
  return async (userId) => {
    let res: Response;
    try {
      res = await fetch(`${base}/api/spotify-profile?id=${encodeURIComponent(userId)}`);
    } catch {
      throw new Error(`Profile links need the Tunegrid website running (could not reach ${base}). Start it with "pnpm dev", set its address under Music → Tunegrid server, or paste the playlist links instead.`);
    }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error ?? `Tunegrid server answered ${res.status}`);
    return { name: j.name ?? null, ids: j.playlistIds ?? [] };
  };
}

/**
 * Try each way of expanding a profile in turn and use the first that finds playlists; if none does, say why for each.
 * The extension uses [the profile page in a tab, the Tunegrid server] (P2): no server needed, the server is the fallback.
 */
export function firstResolver(...ways: { name: string; resolve: ProfileResolver }[]): ProfileResolver {
  return async (userId) => {
    const why: string[] = [];
    for (const w of ways) {
      try {
        const r = await w.resolve(userId);
        if (r.ids.length) return r;
        why.push(`${w.name}: no public playlists found`);
      } catch (e) {
        why.push(`${w.name}: ${(e as Error).message}`);
      }
    }
    throw new Error(`Could not list this profile's playlists (${why.join('; ')}). Paste the playlist links instead.`);
  };
}

/** how the extension expands profile links: the profile's own page first (no server), then the Tunegrid server */
export const profileResolverFor = (settings: Pick<Settings, 'serverUrl'>, tabs?: ProfileTabs): ProfileResolver =>
  tabs ? firstResolver({ name: 'profile page', resolve: pageProfileResolver(tabs) }, { name: 'Tunegrid server', resolve: serverProfileResolver(settings.serverUrl) }) : serverProfileResolver(settings.serverUrl);

// ---------- reading whole playlists (M1) ---------------------------------------------------------------------------------

/** The playlists to read in full for the Spotify links in `text`: playlist links as they are, profile links expanded to their
 *  public playlists (at most `maxPlaylists` each). Album and artist links stay on the embed. */
export async function fullReadPlan(text: string, resolveProfile: ProfileResolver, maxPlaylists = DEFAULT_MAX_PLAYLISTS): Promise<{ ids: string[]; notes: string[] }> {
  const ids: string[] = [];
  const notes: string[] = [];
  const add = (id: string) => ids.includes(id) || ids.push(id);
  for (const url of splitLinks(text).spotify) {
    const p = parseSpotifyUrl(url);
    if (p?.kind === 'playlist') add(p.id);
    else if (p?.kind === 'user') {
      try {
        const prof = await resolveProfile(p.id);
        const who = prof.name ?? p.id;
        if (!prof.ids.length) notes.push(`${who}: no public playlists found.`);
        else if (prof.ids.length > maxPlaylists) notes.push(`${who}: reading the first ${maxPlaylists} of ${prof.ids.length} public playlists (change "Playlists per profile" to read more).`);
        prof.ids.slice(0, maxPlaylists).forEach(add);
      } catch (e) {
        notes.push(`${url}: ${(e as Error).message}`);
      }
    }
  }
  return { ids, notes };
}

/** One button: read every playlist of the pasted links in full, page by page. */
export async function readLinksInFull(
  text: string,
  d: { resolveProfile: ProfileResolver; tabs: TabsApi; maxPlaylists?: number; signal?: AbortSignal; onProgress?: (p: PagesProgress) => void },
): Promise<FullReadResult> {
  const plan = await fullReadPlan(text, d.resolveProfile, d.maxPlaylists);
  const r: PagesResult = await readPages(plan.ids, d.tabs, { signal: d.signal, onProgress: d.onProgress });
  // a read that stopped short is only worth keeping when it has more than the embed's 100 songs
  const shortRead = (id: string) => r.failed.some((f) => `/playlist/${f.id}` === id);
  const reads = r.reads.filter((x) => !shortRead(x.id!) || x.tracks.length > EMBED_TRACK_CAP);
  const failed = r.failed.map((f) => ({ ...f, kept: reads.find((x) => x.id === `/playlist/${f.id}`)?.tracks.length ?? 0 }));
  return { reads, failed, cancelled: r.cancelled, notes: plan.notes, planned: plan.ids.length, plannedIds: plan.ids };
}

export interface FullReadResult {
  reads: PageRead[];
  /** `kept`: songs kept from a read that ended short (0: the playlist falls back to its first 100 songs) */
  failed: { id: string; reason: string; kept: number }[];
  cancelled: boolean;
  notes: string[];
  planned: number;
  /** every playlist that was to be read, so the summary can account for each one */
  plannedIds?: string[];
}

/** the side panel's message after "Read every playlist in full" */
export function fullReadSummary(r: FullReadResult): string[] {
  if (!r.planned) return ['No Spotify playlist or profile links in the box above (or no playlists found).', ...r.notes];
  const songs = r.reads.reduce((n, x) => n + x.tracks.length, 0);
  const done = r.reads.length - r.failed.filter((f) => f.kept).length;
  return [
    `Read ${done} of ${r.planned} playlist${r.planned === 1 ? '' : 's'} in full (${songs} songs)${r.cancelled ? ' — cancelled, the rest were not read' : ''}.`,
    ...r.notes,
    ...r.failed.map((f) => (f.kept ? `Playlist ${f.id}: ${f.reason}; kept the ${f.kept} songs that were read.` : `Playlist ${f.id}: ${f.reason}; using its first 100 songs instead.`)),
    // every planned playlist gets a line, even one that was neither read nor reported (M1c)
    ...(r.plannedIds ?? [])
      .filter((id) => !r.reads.some((x) => x.id === `/playlist/${id}`) && !r.failed.some((f) => f.id === id))
      .map((id) => `Playlist ${id}: ${r.cancelled ? 'not read (cancelled)' : 'not read'}; using its first 100 songs instead.`),
  ];
}

/** Add reads to the stored ones: a page read again replaces its earlier read, a different page is added (even with the same title). */
export function mergeGrabs(prev: readonly PageRead[], reads: readonly PageRead[]): PageRead[] {
  const out = [...prev];
  for (const r of reads) {
    const i = out.findIndex((g) => (r.id ? g.id === r.id : !g.id && g.name === r.name));
    if (i >= 0) out[i] = r;
    else out.push(r);
  }
  return out;
}

/** `tabs`: when given, profile links are expanded from the profile's own page first (no server needed) */
export async function ingest(srcIn: SourceConfig, settings: Settings, log: (m: string) => void, tabs?: ProfileTabs): Promise<IngestResult> {
  let src = srcIn;
  const notes: string[] = [];
  const all: Track[] = [];
  const owner = src.owner.trim() || 'me';
  const add = (ts: Track[]) => all.push(...ts);

  // songs read from Spotify pages the user had open (full lists, not limited to 100); every page is its own group
  const reads = tracksFromReads(src.grabs ?? [], owner);
  add(reads.tracks);
  const known = reads.known; // a pasted link to one of these playlists (or a profile listing it) reuses the full read
  // links first (exact, no searching): Apple Music song links, Spotify playlist/album/artist/profile links — in either box
  const linkText = effectiveLinks(src) + '\n' + src.pasted;
  if (/https?:\/\/|spotify:/.test(linkText)) {
    log('Reading links…');
    const r = await fetchMusicLinks(f, linkText, owner, profileResolverFor(settings, tabs), known, settings.maxPlaylists ?? DEFAULT_MAX_PLAYLISTS);
    add(r.tracks);
    notes.push(...r.notes);
    src = { ...src, embedUrls: '', pasted: r.rest };
  }
  if (src.lastfm.user.trim() && settings.lastfmKey) {
    try {
      log('Last.fm…');
      add(await fetchLastfm(f, { apiKey: settings.lastfmKey, user: src.lastfm.user.trim(), kind: src.lastfm.kind, owner }));
    } catch (e) {
      notes.push('Last.fm: ' + (e as Error).message);
    }
  }
  if (src.pasted.trim()) {
    const r = importTextReport(src.pasted, owner);
    add(r.tracks);
    if (r.skipped.length) notes.push(`Could not read ${r.skipped.length} line(s) — use \"Title by Artist\" or \"Artist - Title\": ${r.skipped.join(' | ')}`);
  }

  // dedupe by key, keep the best (lowest) rank
  const by = new Map<string, Track>();
  for (const t of all) {
    const cur = by.get(t.key);
    if (!cur || t.sourceRank < cur.sourceRank) by.set(t.key, t);
  }
  return { tracks: [...by.values()], notes };
}

/** Random (seeded) sample of the library for the rate-limited Apple Music step; theme matches first, songs from recent puzzles last. */
export const rankForEnrichment = (tracks: Track[], theme: string, seed: number, recent: readonly string[] = []): Track[] => pickTracksForEnrichment(tracks, theme, seed, recent);

export async function runEnrich(tracks: Track[], limit: number, onProgress: (p: EnrichProgress) => void, signal?: AbortSignal): Promise<{ tracks: EnrichedTrack[]; dropped: string[]; unmatched: UnmatchedSong[] }> {
  const r = await enrich(tracks, { fetch: f, cache, decode: decodeBrowser, align: alignPreview, limit, onProgress, signal });
  return { tracks: r.tracks, dropped: r.dropped.map((d) => `${d.track.title} — ${d.track.artists[0]}`), unmatched: unmatchedSongs(r.dropped) };
}

export async function makePuzzle(tracks: EnrichedTrack[], s: GenerateSettings): Promise<Puzzle> {
  const req: GenerateRequest = { tracks, settings: { ...s, maxSize: 15 } };
  // in a Web Worker, so the panel keeps painting and Cancel keeps working while words are placed (F5); inline where there is no
  // Worker (tests) or it can't start
  const workerUrl = typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL('/generate-worker.js') : null;
  if (typeof Worker !== 'undefined' && workerUrl) {
    try {
      const w = new Worker(workerUrl);
      const reply = await new Promise<GenerateReply>((resolve, reject) => {
        w.onmessage = (e: MessageEvent<GenerateReply>) => resolve(e.data);
        w.onerror = (e) => reject(e);
        w.postMessage(req);
      }).finally(() => w.terminate());
      return unwrap(reply);
    } catch (e) {
      if (!(e instanceof Event)) throw e; // a real generation error from the worker: report it as before
      // the worker itself failed to load: fall through to inline
    }
  }
  await new Promise((r) => setTimeout(r, 20)); // let the UI paint "generating"
  return unwrap(runGenerate(req));
}
