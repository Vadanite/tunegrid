export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/** Key/value cache keyed by namespace. Implementations: memory (default), IndexedDB (extension), SQLite (server). */
export interface Cache {
  get<T = unknown>(ns: string, key: string): Promise<T | undefined>;
  set<T = unknown>(ns: string, key: string, value: T): Promise<void>;
}

export class MemoryCache implements Cache {
  private m = new Map<string, unknown>();
  async get<T>(ns: string, key: string) {
    return this.m.get(ns + '\u0000' + key) as T | undefined;
  }
  async set<T>(ns: string, key: string, value: T) {
    this.m.set(ns + '\u0000' + key, value);
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Spaces calls by a minimum interval and caps concurrency. */
export class Throttle {
  private next = 0;
  private active = 0;
  private waiters: (() => void)[] = [];
  constructor(
    private minIntervalMs: number,
    private concurrency = 1,
  ) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    while (this.active >= this.concurrency) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    try {
      const now = Date.now();
      const wait = Math.max(0, this.next - now);
      this.next = Math.max(now, this.next) + this.minIntervalMs;
      if (wait) await sleep(wait);
      return await fn();
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAfterSec?: number,
  ) {
    super(message);
  }
}

/** fetch + JSON with retry on 429/5xx honouring Retry-After. */
export async function fetchJson<T>(f: Fetcher, url: string, init?: RequestInit, retries = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      const r = await f(url, init);
      if (r.status === 429 || r.status >= 500) {
        const ra = Number(r.headers.get('retry-after') ?? '');
        if (i === retries) throw new HttpError(r.status, `HTTP ${r.status} for ${url}`, ra || undefined);
        await sleep(Math.min(30000, (ra ? ra * 1000 : 800 * 2 ** i)));
        continue;
      }
      if (!r.ok) throw new HttpError(r.status, `HTTP ${r.status} for ${url}`);
      return (await r.json()) as T;
    } catch (e) {
      lastErr = e;
      if (e instanceof HttpError) throw e;
      if (i === retries) throw e;
      await sleep(500 * 2 ** i);
    }
  }
  throw lastErr;
}

export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
