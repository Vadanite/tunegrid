import type { Cache } from './util';

/** how long "not found" answers are trusted before the song is looked up again (F3) */
export const MISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** a cached answer that says "nothing there": no Apple Music match, no lyrics, or no alignment for lack of synced lyrics */
export function isMiss(ns: string, v: unknown): boolean {
  if (ns === 'itunes') return v === null;
  if (ns === 'lyrics') return !!v && (v as { none?: boolean }).none === true;
  if (ns === 'align') {
    const a = v as { offsets?: unknown[]; confidence?: number } | null;
    return !!a && Array.isArray(a.offsets) && a.offsets.length === 0 && a.confidence === 0;
  }
  return false;
}

interface StoredMiss {
  __miss: true;
  at: number;
  value: unknown;
}
const isStoredMiss = (v: unknown): v is StoredMiss => !!v && typeof v === 'object' && (v as StoredMiss).__miss === true;

/**
 * Wraps a cache so that misses expire and real results do not (F3). A song that later gains an Apple Music match or synced
 * lyrics is looked up again after `ttlMs`. Misses written before this wrapper existed carry no date, so they count as expired:
 * every song stuck on an old miss gets one fresh try. Used for the extension's IndexedDB cache and the website's SQLite cache.
 */
export function withExpiringMisses(inner: Cache, o: { ttlMs?: number; now?: () => number } = {}): Cache {
  const ttl = o.ttlMs ?? MISS_TTL_MS;
  const now = o.now ?? Date.now;
  return {
    async get<T>(ns: string, key: string): Promise<T | undefined> {
      const v = await inner.get<unknown>(ns, key);
      if (isStoredMiss(v)) return now() - v.at < ttl ? (v.value as T) : undefined;
      if (isMiss(ns, v)) return undefined; // an undated miss from before: look again
      return v as T | undefined;
    },
    async set<T>(ns: string, key: string, value: T): Promise<void> {
      await inner.set(ns, key, isMiss(ns, value) ? ({ __miss: true, at: now(), value } satisfies StoredMiss) : value);
    },
  };
}
