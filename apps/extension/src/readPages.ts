/**
 * Reading several Spotify playlists in full, one after another, without the user opening each page (backlog M1). For every
 * playlist the extension opens its page in a visible tab (Spotify only draws the list while the tab gets animation frames, see
 * docs/spikes.md S6), runs the page reader there, closes the tab and goes back to the tab the user was on. Pages that could not be
 * read are reported, so the caller can fall back to the 100-song embed for them with a note.
 * The browser is behind `TabsApi`, so this can be tested with a fake.
 */
import type { PageRead, ProfileResolver } from '@tunegrid/sources';
import type { ListRead } from './readList';

/** what the page reader (`GRAB_TRACKS` in entrypoints/spotify.content.ts) answers */
export interface GrabAnswer {
  ok: boolean;
  id?: string;
  name?: string;
  tracks?: PageRead['tracks'];
  error?: string;
  partial?: boolean;
  read?: number;
  total?: number | null;
  reason?: ListRead['reason'];
}

export interface TabsApi {
  /** the tab the user is on, to return to afterwards */
  current(): Promise<number | null>;
  /** open `url` in a new visible tab; resolves with its id */
  open(url: string): Promise<number>;
  /** resolves true once the tab has finished loading, false after `ms` */
  loaded(tabId: number, ms: number): Promise<boolean>;
  /** ask the page reader in that tab to read the list; null when it does not answer (content script not there yet) */
  read(tabId: number): Promise<GrabAnswer | null>;
  close(tabId: number): Promise<void>;
  focus(tabId: number): Promise<void>;
  wait(ms: number): Promise<void>;
}

/** a browser that can also ask a profile's playlists page for its playlist ids (`GRAB_PROFILE` in the content script) */
export interface ProfileTabs extends TabsApi {
  readProfile(tabId: number): Promise<{ ok: boolean; ids?: string[]; error?: string } | null>;
}

/**
 * Expand a profile link the way a visitor would: open its playlists page in a visible tab, read the playlist links it shows,
 * close the tab and return to the user's. No server needed (P2).
 */
export function pageProfileResolver(tabs: ProfileTabs, lim = PAGES_LIMITS): ProfileResolver {
  return async (userId) => {
    const back = await tabs.current();
    const tab = await tabs.open(`https://open.spotify.com/user/${encodeURIComponent(userId)}/playlists`);
    try {
      if (!(await tabs.loaded(tab, lim.loadMs))) throw new Error('The profile page did not finish loading.');
      let r: Awaited<ReturnType<ProfileTabs['readProfile']>> = null;
      for (let k = 0; k < lim.readTries && !r; k++) {
        r = await tabs.readProfile(tab);
        if (!r) await tabs.wait(lim.retryMs);
      }
      if (!r) throw new Error('The profile page did not answer.');
      if (!r.ok || !r.ids?.length) throw new Error(r.error ?? 'No public playlists are shown on this profile.');
      return { name: null, ids: r.ids };
    } finally {
      await tabs.close(tab).catch(() => {});
      if (back !== null) await tabs.focus(back).catch(() => {});
    }
  };
}

export interface PagesProgress {
  /** 1-based number of the playlist being read */
  index: number;
  of: number;
  /** songs read so far, over all playlists */
  songs: number;
}

export interface PagesResult {
  reads: PageRead[];
  /** playlists that could not be read in full; the caller uses the 100-song embed for these */
  failed: { id: string; reason: string }[];
  cancelled: boolean;
}

export const PAGES_LIMITS = { loadMs: 20_000, readTries: 5, retryMs: 600 };

/** "playlist 3 of 9 · 412 songs" */
export const pagesLine = (p: PagesProgress) => `playlist ${p.index} of ${p.of} · ${p.songs} songs`;

export async function readPages(playlistIds: readonly string[], tabs: TabsApi, o: { signal?: AbortSignal; onProgress?: (p: PagesProgress) => void } = {}, lim = PAGES_LIMITS): Promise<PagesResult> {
  const reads: PageRead[] = [];
  const failed: PagesResult['failed'] = [];
  const back = await tabs.current();
  let songs = 0;
  let done = 0;
  let cancelled = false;
  for (let i = 0; i < playlistIds.length; i++) {
    if (o.signal?.aborted) {
      cancelled = true;
      break;
    }
    const id = playlistIds[i];
    o.onProgress?.({ index: i + 1, of: playlistIds.length, songs });
    let tab: number | null = null;
    try {
      tab = await tabs.open(`https://open.spotify.com/playlist/${id}`);
      if (!(await tabs.loaded(tab, lim.loadMs))) {
        failed.push({ id, reason: 'the page did not finish loading' });
        continue;
      }
      // the content script is injected at document_idle: give it a moment to start listening
      let answer: GrabAnswer | null = null;
      for (let k = 0; k < lim.readTries && !answer && !o.signal?.aborted; k++) {
        answer = await tabs.read(tab);
        if (!answer) await tabs.wait(lim.retryMs);
      }
      if (o.signal?.aborted) {
        cancelled = true;
        break;
      }
      if (!answer) failed.push({ id, reason: 'the page reader did not answer' });
      else if (!answer.ok || !answer.tracks?.length || !answer.name) failed.push({ id, reason: answer.error ?? 'no songs were visible' });
      else {
        reads.push({ id: `/playlist/${id}`, name: answer.name, tracks: answer.tracks });
        songs += answer.tracks.length;
        if (answer.partial) failed.push({ id, reason: answer.total ? `stopped at ${answer.read ?? answer.tracks.length} of ${answer.total}` : 'ended before the end of the list' });
      }
    } catch (e) {
      failed.push({ id, reason: (e as Error).message });
    } finally {
      if (tab !== null) await tabs.close(tab).catch(() => {});
      if (!cancelled) done++;
    }
  }
  if (back !== null) await tabs.focus(back).catch(() => {});
  o.onProgress?.({ index: done, of: playlistIds.length, songs });
  return { reads, failed, cancelled };
}

/** The real browser: Chrome's tabs API (no extra permission: the content script and the open.spotify.com host access are enough). */
export const chromeTabs = (): ProfileTabs => ({
  current: async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id ?? null,
  open: async (url) => {
    const t = await chrome.tabs.create({ url, active: true });
    if (t.id === undefined) throw new Error('Could not open the Spotify page.');
    return t.id;
  },
  loaded: (tabId, ms) =>
    new Promise<boolean>((resolve) => {
      const finish = (v: boolean) => {
        chrome.tabs.onUpdated.removeListener(on);
        clearTimeout(timer);
        resolve(v);
      };
      const on = (id: number, info: { status?: string }) => {
        if (id === tabId && info.status === 'complete') finish(true);
      };
      const timer = setTimeout(() => finish(false), ms);
      chrome.tabs.onUpdated.addListener(on);
      chrome.tabs.get(tabId).then((t) => t.status === 'complete' && finish(true), () => finish(false));
    }),
  read: (tabId) => chrome.tabs.sendMessage(tabId, { type: 'GRAB_TRACKS' }).catch(() => null),
  readProfile: (tabId) => chrome.tabs.sendMessage(tabId, { type: 'GRAB_PROFILE' }).catch(() => null),
  close: (tabId) => chrome.tabs.remove(tabId),
  focus: async (tabId) => void (await chrome.tabs.update(tabId, { active: true })),
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
});
