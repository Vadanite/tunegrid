/**
 * Reads the songs of the Spotify page YOU have open (playlist, album or Liked Songs) by scrolling the list the way you would and
 * collecting the rows the page itself renders. No Spotify login is touched, no API is called, nothing leaves the browser except the
 * list handed to the Tunegrid side panel when you press "Read this Spotify page".
 */
import { listTotal, orderAndDedupe, profilePlaylistIds, rowsNow, type GrabbedTrack } from '../src/spotifyRows';
import { readList } from '../src/readList';
import type { GrabAnswer } from '../src/readPages';

export type { GrabbedTrack };

export default defineContentScript({
  matches: ['https://open.spotify.com/*'],
  runAt: 'document_idle',
  main() {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === 'GRAB_PROFILE') {
        grabProfile().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message ?? e) }));
        return true;
      }
      if (msg?.type !== 'GRAB_TRACKS') return;
      grab().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message ?? e) }));
      return true; // async response
    });
  },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** a profile's public playlists, from its playlists page (open.spotify.com/user/<id>/playlists), as an ordinary visitor sees it */
async function grabProfile(): Promise<{ ok: boolean; ids?: string[]; error?: string }> {
  if (!/^\/user\/[^/]+\/playlists/.test(location.pathname)) return { ok: false, error: 'Not a profile\'s playlists page.' };
  let ids: string[] = [];
  for (let i = 0; i < 40 && !(ids = profilePlaylistIds(document)).length; i++) await sleep(250);
  return ids.length ? { ok: true, ids } : { ok: false, error: 'No public playlists are shown on this profile.' };
}

/** the reader's answer: partial = ended before every row was seen; read = rows read (before repeats collapse); total = list length when known */
export type GrabResult = GrabAnswer;

async function grab(): Promise<GrabResult> {
  const path = location.pathname;
  if (!/^\/(playlist|album|collection\/tracks)/.test(path)) return { ok: false, error: 'Open a Spotify playlist, album or your Liked Songs page first.' };
  // The page has several scroll areas (the "Your Library" sidebar is the FIRST one) — scroll the one that actually holds the song rows.
  let rowEl: HTMLElement | null = null;
  for (let i = 0; i < 40 && !(rowEl = document.querySelector<HTMLElement>('[data-testid="tracklist-row"]')); i++) await sleep(250);
  if (!rowEl) return { ok: false, error: 'No song list is visible on this page yet — wait for it to load, then try again.' };
  let viewport: HTMLElement | null = rowEl.closest<HTMLElement>('[data-overlayscrollbars-viewport]');
  for (let el: HTMLElement | null = rowEl.parentElement; !viewport && el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 20 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) viewport = el;
  }
  if (!viewport) return { ok: false, error: 'Could not find the scrolling song list (Spotify layout changed?).' };
  const grid = rowEl.closest('[role="grid"]');
  const vp = viewport;
  const startTop = vp.scrollTop;
  // resolves as soon as the list re-renders (rows added or recycled), or false after `ms`
  const changed = (ms: number) =>
    new Promise<boolean>((resolve) => {
      const obs = new MutationObserver(() => {
        obs.disconnect();
        clearTimeout(timer);
        setTimeout(() => resolve(true), 60); // let the batch of rows finish rendering
      });
      obs.observe(grid ?? vp, { childList: true, subtree: true, characterData: true });
      const timer = setTimeout(() => (obs.disconnect(), resolve(false)), ms);
    });
  if (vp.scrollTop !== 0) {
    vp.scrollTop = 0;
    await changed(600);
  }
  // scroll ~70 % of a screen at a time, moving on as soon as new rows render; stop when every row is in (or nothing new comes)
  const r = await readList({
    rows: () => rowsNow(document, grid),
    total: () => listTotal(document, grid),
    scroll: () => {
      const before = vp.scrollTop;
      vp.scrollTop += vp.clientHeight * 0.7;
      if (vp.scrollTop !== before) return true;
      // at the list's current bottom: step back a little, so the next scroll down makes Spotify load its next chunk (M1c)
      vp.scrollTop = Math.max(0, before - vp.clientHeight * 0.3);
      return false;
    },
    changed,
    now: () => Date.now(),
    progress: (count, total) => void chrome.runtime.sendMessage({ type: 'GRAB_PROGRESS', count, total }).catch(() => {}),
  });
  const seen = r.seen;
  vp.scrollTop = startTop;
  const fromTitle = document.title.replace(/\s*\|\s*Spotify.*$/i, '').replace(/^Spotify\s*[–-]\s*/i, '').replace(/\s*[-–]\s*(playlist|album) by .*$/i, '').trim();
  const mainH1 = document.querySelector('main h1')?.textContent?.trim();
  const gridName = grid?.getAttribute('aria-label')?.trim();
  const name = [mainH1, gridName, fromTitle].find((n) => n && !/^your library$/i.test(n)) || (path.startsWith('/collection') ? 'Liked Songs' : 'Spotify page');
  // order by the row number Spotify shows, then de-duplicate by song
  const unique = orderAndDedupe(seen);
  if (!unique.length) return { ok: false, error: 'No songs were visible on this page.' };
  // `id` is the page itself ("/playlist/<id>", "/album/<id>", "/collection/tracks"): the same page read again replaces its earlier read,
  // a different page is added next to it
  return { ok: true, id: location.pathname.replace(/\/+$/, ''), name, tracks: unique, partial: !r.complete, read: seen.size, total: r.total, reason: r.reason };
}
