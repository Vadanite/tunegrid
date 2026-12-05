import type { EnrichProgress } from './enrich';

/** Apple Music matching is limited to ~18 lookups/min (3.4 s each) when a song is not cached yet. */
export const ITUNES_SEC_PER_TRACK = 3.4;
/** lyrics (3 in parallel) + preview download/decode/align, per track */
const REST_SEC_PER_TRACK = 0.9;
/** lyrics and alignment run while the lookups go on (F1): after the last lookup only about one song's worth is left */
const TAIL_SEC = 2 * REST_SEC_PER_TRACK;

export function formatEta(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !isFinite(sec)) return '…';
  const s = Math.max(0, Math.round(sec));
  if (s < 5) return 'a few seconds';
  if (s < 60) return `~${Math.round(s / 5) * 5} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m >= 60 ? `~${Math.floor(m / 60)} h ${m % 60} min` : `~${m} min${r >= 10 && m < 10 ? ` ${Math.round(r / 10) * 10} s` : ''}`;
}

/** Worst-case time to match `n` songs that are not cached yet (shown before starting, with the slow-down caution). Lyrics and
 *  alignment overlap the rate-limited lookups, so only a short tail is added. */
export const estimateColdSeconds = (n: number) => Math.round(n * ITUNES_SEC_PER_TRACK + (n > 0 ? TAIL_SEC : 0));

/**
 * Remaining-time estimate from enrich() progress events. The Apple Music phase uses the recent measured rate (cached songs are
 * instant, uncached ones take ~3.4 s); lyrics and alignment run during the lookups, so only a short tail is added for them, and
 * once reported, their remaining count is estimated per track.
 */
export class EtaTracker {
  private stamps: number[] = [];
  private lastPhase = '';
  private phaseStart = 0;

  update(p: EnrichProgress, now = Date.now()): number | null {
    if (p.phase !== this.lastPhase) {
      this.lastPhase = p.phase;
      this.stamps = [];
      this.phaseStart = now;
    }
    this.stamps.push(now);
    if (this.stamps.length > 10) this.stamps.shift();
    const remaining = Math.max(0, p.total - p.done);
    let perItem: number;
    if (this.stamps.length >= 3) perItem = (this.stamps[this.stamps.length - 1] - this.stamps[0]) / 1000 / (this.stamps.length - 1);
    else perItem = p.phase === 'itunes' ? ITUNES_SEC_PER_TRACK : REST_SEC_PER_TRACK;
    let eta = remaining * perItem;
    if (p.phase === 'itunes') eta += TAIL_SEC;
    else if (p.phase === 'lyrics') eta += TAIL_SEC; // alignment has mostly run alongside already
    return eta;
  }
}

/**
 * What "Tracks to match" will really do (P8): the setting is an upper limit; a list with fewer songs is matched once, all of it.
 * `library` is the number of songs in the list when known (null before it has been read).
 */
export function matchEstimate(limit: number, library: number | null | undefined): { songs: number; label: string; seconds: number } {
  const known = typeof library === 'number' && library >= 0;
  const songs = known ? Math.min(limit, library) : limit;
  const label = known && library < limit ? `all ${library} song${library === 1 ? '' : 's'} of the list (it has fewer than ${limit})` : `up to ${limit} songs`;
  return { songs, label, seconds: estimateColdSeconds(songs) };
}
