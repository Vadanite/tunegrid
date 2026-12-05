import type { AlignResult, EnrichedTrack, ItunesMatch, LrcLine, Track } from '@tunegrid/core';
import { parseLrc } from '@tunegrid/core';
import type { Cache, Fetcher } from './util';
import { MemoryCache, Throttle } from './util';
import { itunesThrottle, searchItunes } from './itunes';
import { ArtistCatalogues, catalogueArtists } from './artistCatalogue';
import { versionMismatch } from './versions';
import { joinBandNames } from './bandNames';
import { fetchLyrics, lrclibThrottle } from './lrclib';
import type { Decoder } from './audio/decode';
import { ANALYSIS_RATE } from './audio/decode';

export type AlignFn = (pcm: Float32Array, sampleRate: number, lines: LrcLine[], songDurationSec: number) => AlignResult | Promise<AlignResult>;

export interface EnrichProgress {
  phase: 'itunes' | 'lyrics' | 'align';
  done: number;
  total: number;
  message?: string;
  /** songs tried that had no Apple Music match (they do not count towards done/total) */
  skipped?: number;
}

export interface EnrichOptions {
  fetch: Fetcher;
  cache?: Cache;
  itunesThrottle?: Throttle;
  lrclibThrottle?: Throttle;
  decode?: Decoder;
  align?: AlignFn;
  onProgress?: (p: EnrichProgress) => void;
  /** stop matching after this many successfully enriched tracks (the caller pre-ranks tracks) */
  limit?: number;
  signal?: AbortSignal;
}

export interface EnrichResult {
  tracks: EnrichedTrack[];
  dropped: { track: Track; reason: 'no-itunes-match' | 'error' }[];
}

type CachedLyrics = { plain?: string; synced?: LrcLine[]; instrumental?: boolean; none?: boolean };

/** at most `n` of these jobs run at once; the rest wait in order */
function slots(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    while (active >= n) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      return await job();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

const NO_ALIGNMENT: AlignResult = { offsets: [], confidence: 0, linesInPreview: [] };

/**
 * tracks → EnrichedTrack[]. Everything is cached by key (iTunes by track key, lyrics & alignment by iTunes id).
 * Tracks without an iTunes match are dropped (Crosstune needs an Apple Music track for every answer).
 * Tracks without lyrics stay in (confidence-0 alignment → safe fallbacks).
 *
 * Each song's lyrics and alignment start as soon as it is matched, while the rate-limited Apple Music lookups continue (F1);
 * before, every lookup had to finish first. Results, their order and the cache contents are the same as doing it phase by
 * phase. Progress is still reported phase by phase (Apple Music, then lyrics, then alignment); work that finished early during
 * the lookups shows up as a jump in the later phases.
 */
export async function enrich(tracks: readonly Track[], o: EnrichOptions): Promise<EnrichResult> {
  const cache = o.cache ?? new MemoryCache();
  const ith = o.itunesThrottle ?? itunesThrottle();
  const lth = o.lrclibThrottle ?? lrclibThrottle();
  const dropped: EnrichResult['dropped'] = [];
  const matched: { t: Track; m: ItunesMatch }[] = [];
  const total = Math.min(tracks.length, o.limit ?? tracks.length);
  const lyricsSlot = slots(3);
  const alignSlot = slots(2);
  const doAlign = !!(o.align && o.decode);

  // progress of the later phases is only reported once the lookups are over (so the phases stay in order)
  let lookupsOver = false;
  let lyricsDone = 0;
  let alignDone = 0;
  let lyricsOver = false;
  const reportLyrics = (title?: string) => lookupsOver && o.onProgress?.({ phase: 'lyrics', done: lyricsDone, total: matched.length, message: title });
  const reportAlign = (title?: string) => lyricsOver && o.onProgress?.({ phase: 'align', done: alignDone, total: matched.length, message: title });

  const cancelled = () => !!o.signal?.aborted;
  const lyricsOf = async (t: Track, m: ItunesMatch): Promise<EnrichedTrack> => {
    // "Earth" + "Wind & Fire" → "Earth, Wind & Fire" when Apple lists the act as one name (R4)
    const et: EnrichedTrack = { ...t, artists: joinBandNames(t.artists, m.artist), itunes: m };
    if (cancelled()) return et; // cancelled: start nothing new (what is already cached stays cached)
    try {
      let ly = await cache.get<CachedLyrics>('lyrics', m.id);
      if (!ly) {
        const raw = await fetchLyrics(o.fetch, lth, {
          title: t.title,
          artist: t.artists[0],
          album: m.album ?? t.album,
          durationSec: (m.durationMs ?? t.durationMs) ? (m.durationMs ?? t.durationMs)! / 1000 : undefined,
        });
        ly = raw
          ? {
              plain: raw.plain,
              synced: raw.syncedRaw ? parseLrc(raw.syncedRaw, raw.duration) : undefined,
              instrumental: raw.instrumental,
            }
          : { none: true };
        await cache.set('lyrics', m.id, ly);
      }
      if (!ly.none) et.lyrics = { plain: ly.plain, synced: ly.synced, instrumental: ly.instrumental };
    } catch {
      /* lyrics are optional */
    }
    lyricsDone++;
    reportLyrics(t.title);
    return et;
  };

  const alignOf = async (et: EnrichedTrack): Promise<void> => {
    if (cancelled()) return;
    try {
      let a = await cache.get<AlignResult>('align', et.itunes.id);
      if (!a) {
        const synced = et.lyrics?.synced;
        if (synced?.length) {
          const r = await o.fetch(et.itunes.previewUrl);
          const pcm = await o.decode!(await r.arrayBuffer());
          a = await o.align!(pcm, ANALYSIS_RATE, synced, (et.itunes.durationMs ?? et.durationMs ?? 0) / 1000 || synced[synced.length - 1].end);
        } else a = NO_ALIGNMENT;
        await cache.set('align', et.itunes.id, a);
      }
      et.clipAnalysis = a;
    } catch {
      et.clipAnalysis = { ...NO_ALIGNMENT };
    }
    alignDone++;
    reportAlign(et.title);
  };

  // one chain per matched song: lyrics, then alignment, each in its own limited pool
  const lyricsJobs: Promise<EnrichedTrack>[] = [];
  const alignJobs: Promise<void>[] = [];
  const start = (t: Track, m: ItunesMatch) => {
    const ly = lyricsSlot(() => lyricsOf(t, m));
    lyricsJobs.push(ly);
    if (doAlign) alignJobs.push(ly.then((et) => alignSlot(() => alignOf(et))));
  };

  // 1. iTunes (sequential through the throttle; stops once `limit` matched)
  try {
    // artist-heavy music: one catalogue lookup per artist with several songs still to search (F2); the window is the songs that
    // could be looked up this run (twice the limit, for misses), minus those already matched or cached
    const window = o.limit ? tracks.slice(0, o.limit * 2) : tracks;
    const pending: Track[] = [];
    for (const t of window) if (!t.preMatched && (await cache.get('itunes', t.key)) === undefined) pending.push(t);
    const catalogues = new ArtistCatalogues(o.fetch, ith, catalogueArtists(pending));
    for (const t of tracks) {
      if (o.signal?.aborted) throw new Error('aborted');
      if (o.limit && matched.length >= o.limit) break;
      try {
        let m: ItunesMatch | null | undefined = t.preMatched ?? (await cache.get<ItunesMatch | null>('itunes', t.key));
        // a match cached before H8 that is a remix / live / acoustic… version of a plain song: search once more for the original
        if (m && !t.preMatched && !m.versionChecked && versionMismatch(t, m)) m = undefined;
        if (m === undefined) {
          m = (await catalogues.match(t)) ?? (await searchItunes(o.fetch, ith, t));
          if (m && versionMismatch(t, m)) m = { ...m, versionChecked: true }; // the only version Apple has: keep it, don't retry
          await cache.set('itunes', t.key, m);
        }
        if (m) {
          matched.push({ t, m });
          start(t, m);
        } else dropped.push({ track: t, reason: 'no-itunes-match' });
      } catch {
        dropped.push({ track: t, reason: 'error' });
      }
      // done = songs successfully matched (never above total); songs Apple has no match for are reported separately
      o.onProgress?.({ phase: 'itunes', done: matched.length, total, message: t.title, skipped: dropped.length });
    }
  } catch (e) {
    // let the work already started settle (it may be writing to the cache) before giving up
    await Promise.allSettled([...lyricsJobs, ...alignJobs]);
    throw e;
  }

  // 2. lyrics (some may be done already)
  lookupsOver = true;
  if (lyricsDone) reportLyrics();
  const out = await Promise.all(lyricsJobs);
  lyricsOver = true;
  // 3. alignment (some may be done already)
  if (doAlign) {
    if (alignDone) reportAlign();
    await Promise.all(alignJobs);
  }
  // cancelled during lyrics or alignment: the work in flight has finished writing to the cache; report it like the lookups do
  if (cancelled()) throw new Error('aborted');
  return { tracks: out, dropped };
}
