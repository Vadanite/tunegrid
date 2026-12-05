/**
 * The page reader's scrolling loop, kept apart from the DOM so it can be tested with a fake list and a fake clock.
 * It knows the list's length when the page says it (the "150 songs" header or the grid's aria-rowcount), finishes as soon as every
 * row was seen, advances as soon as new rows render instead of on a fixed timer, and reports a read that ended short.
 */
import { rowKey, type GrabbedTrack, type NumberedRow } from './spotifyRows';

export interface ListEnv {
  /** song rows the page renders right now */
  rows(): NumberedRow[];
  /** how many rows the list has, when the page says so */
  total(): number | null;
  /** scroll one step towards the end; false when already at the end */
  scroll(): boolean;
  /** resolves true as soon as the rendered rows change, false after `ms` */
  changed(ms: number): Promise<boolean>;
  now(): number;
  progress(count: number, total: number | null): void;
}

export interface ListRead {
  seen: Map<string, GrabbedTrack>;
  total: number | null;
  /** every row was read: the count reached the total, or (no total known) the end of the list was reached */
  complete: boolean;
  reason: 'all' | 'stalled' | 'timeout';
  ms: number;
}

/**
 * `stepMs`: longest wait for the list to re-render after one scroll step. The read gives up when no new row has appeared for
 * `quietMs` (`quietKnownMs` while the page says more rows exist), or after `maxMs` in all. Time, not a count of steps: Spotify
 * draws new rows in batches about once a second, while other changes (artwork, highlights) end a step's wait much sooner (M1c).
 */
export const READ_LIMITS = { stepMs: 1500, quietMs: 4500, quietKnownMs: 8000, maxMs: 6 * 60_000 };

export async function readList(env: ListEnv, lim = READ_LIMITS): Promise<ListRead> {
  const t0 = env.now();
  const seen = new Map<string, GrabbedTrack>();
  let total = env.total();
  let atEnd = false;
  let lastNew = t0;
  // scroll again only once the last step's rows have been drawn (or a whole step brought nothing): scrolling on every wake-up
  // would race past rows Spotify has not drawn yet, and they would never be seen
  let scrollNow = true;
  let lastScroll = t0;
  const collect = () => {
    const before = seen.size;
    for (const r of env.rows()) seen.set(rowKey(r), r.t);
    return seen.size > before;
  };
  const done = (reason: ListRead['reason']): ListRead => ({
    seen, total, reason, ms: env.now() - t0,
    complete: total !== null ? seen.size >= total : reason !== 'timeout' && atEnd,
  });
  collect();
  env.progress(seen.size, total);
  for (;;) {
    total = env.total() ?? total;
    if (total !== null && seen.size >= total) return done('all');
    if (env.now() - t0 >= lim.maxMs) return done('timeout');
    if (scrollNow || env.now() - lastScroll >= lim.stepMs) {
      if (!env.scroll()) atEnd = true;
      lastScroll = env.now();
      scrollNow = false;
    }
    await env.changed(lim.stepMs);
    if (collect()) {
      lastNew = env.now();
      scrollNow = true;
      env.progress(seen.size, total);
    } else if (env.now() - lastNew >= (total !== null && seen.size < total ? lim.quietKnownMs : lim.quietMs)) return done(total === null && atEnd ? 'all' : 'stalled');
  }
}

/** the side panel's line after a read */
export function readSummary(r: { name: string; songs: number; read: number; total: number | null; complete: boolean; reason: ListRead['reason'] }): string {
  const head = `Read ${r.songs} songs from "${r.name}"`;
  if (r.complete) return `${head}.`;
  const where = r.total !== null ? ` — the list stopped at ${r.read} of ${r.total}` : '';
  const why = r.reason === 'timeout' ? ' after 6 minutes' : '';
  return `${head}${where}${why}. Keep the Spotify tab in front while it reads (Spotify only draws the list in a visible tab), then press the button again; songs without an artist link (local files, podcasts) can't be read.`;
}
