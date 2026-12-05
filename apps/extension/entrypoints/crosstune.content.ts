import { CROSSTUNE_STATE_KEYS, CROSSTUNE_STORAGE_KEY, stateKeysMatch, type CrosstuneState } from '@tunegrid/core';
import { BACKUP_KEY, LAST_INJECTED_KEY, PENDING_KEY, sendStatus, type ContentToBg } from '../src/messages';

/**
 * Runs on crosstune.io at document_start so the draft is in localStorage BEFORE the editor mounts.
 * It never calls Crosstune's API; the user reviews the draft in the official editor and publishes it themselves.
 */
export default defineContentScript({
  matches: ['https://crosstune.io/*'],
  runAt: 'document_start',
  async main() {
    const isCreate = location.pathname.startsWith('/create');
    const { [PENDING_KEY]: pending } = await chrome.storage.local.get(PENDING_KEY);
    if (pending?.state && isCreate && Date.now() - pending.ts < 10 * 60_000) {
      await inject(pending.state as CrosstuneState, pending.autoOpen === true, pending.autoCreate === true, typeof pending.notice === "string" ? pending.notice : undefined);
    }
    if (isCreate) {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButton);
      else addButton();
    }
  },
});

async function inject(state: CrosstuneState, autoOpen: boolean, autoCreate: boolean, notice?: string) {
  sendStatus(3, `Writing your draft (${state.detectedWords.length} words, ${state.gridWidth}×${state.gridHeight}) into Crosstune…`);
  let existingRaw: string | null = null;
  try {
    existingRaw = localStorage.getItem(CROSSTUNE_STORAGE_KEY);
  } catch {
    /* localStorage blocked */
  }
  // 1. format-drift guard: if the editor's draft no longer has the key set we know, do NOT write over it
  if (existingRaw) {
    try {
      const existing = JSON.parse(existingRaw);
      const k = stateKeysMatch(existing);
      if (!k.ok) {
        await chrome.storage.local.remove(PENDING_KEY);
        sendStatus(3, "Crosstune's draft format changed, so nothing was written. Use Download JSON instead.", 'error');
        toast(`Crosstune's draft format changed (${[...k.missing.map((x) => '-' + x), ...k.extra.map((x) => '+' + x)].join(' ')}). Nothing was written — use "Download JSON" in the Tunegrid panel instead.`, true);
        return;
      }
      // 2. back up the user's current draft (unless it is one we injected ourselves)
      const { [LAST_INJECTED_KEY]: last } = await chrome.storage.local.get(LAST_INJECTED_KEY);
      const hasContent = (existing.detectedWords?.length ?? 0) > 0 || (existing.gridData ?? []).some((r: string[]) => r.some(Boolean));
      if (hasContent && existing.draftId !== last) await chrome.storage.local.set({ [BACKUP_KEY]: existing });
    } catch {
      /* unparsable existing draft: leave it */
    }
  }
  // 3. write ours
  try {
    localStorage.setItem(CROSSTUNE_STORAGE_KEY, JSON.stringify(state));
    await chrome.storage.local.set({ [LAST_INJECTED_KEY]: state.draftId });
    // The pending copy stays until the editor has really shown the draft (see verifyAfterLoad); if Crosstune's app booted before
    // this write (first visit, no draft yet), we write again and reload once or twice.
    verifyAfterLoad(state, autoOpen, autoCreate, notice);
  } catch (e) {
    toast('Could not write the draft: ' + String(e), true);
  }
}

/** Crosstune's own "Continue editing" control (the landing page shows it once a draft exists). Navigation only: nothing is published. */
function findContinue(): HTMLElement | null {
  // on the live page it is a <button> reading "Continue editing <board title> <n> words" (title and size included), so match the start
  const els = [...document.querySelectorAll<HTMLElement>('button, a, [role="button"]')];
  return els.find((el) => /^\s*continue editing\b/i.test(el.textContent ?? '')) ?? null;
}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
async function waitFor<T>(fn: () => T | null | undefined, ms = 10_000): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  return null;
}
const buttonWith = (re: RegExp) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => re.test((b.textContent ?? '').trim())) ?? null;

/**
 * Opt-in: go to Crosstune's last step and press its own "Create Puzzle" under the automatic name. It never ticks "Submit this puzzle to
 * be featured" (the draft has that off) and stops if you are not logged in. Runs once per draft.
 */
async function autoCreatePuzzle(state: CrosstuneState) {
  const doneKey = 'tg_created_' + state.draftId;
  if (sessionStorage.getItem(doneKey)) return;
  const name = state.finalDetails.boardTitle;
  // every stop is shown ON the Crosstune page (the side panel may be closed) as well as in the panel's progress
  const fail = (m: string) => {
    sendStatus(5, m, 'error');
    toast('Tunegrid: ' + m, true);
  };
  const crosstuneLinks = () => new Set((((document.body?.innerText ?? '') + ' ' + [...document.querySelectorAll<HTMLInputElement>('input, textarea')].map((i) => i.value).join(' ') + ' ' + [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].map((x) => x.href).join(' ')).match(/https?:\/\/(?:www\.)?crosstune\.io\/(?!create\b)[^\s"'<>)]+/gi)) ?? []);
  try {
    toast('Tunegrid: opening “clues and songs”, then pressing Create as “' + name + '”…');
    const next = await waitFor(() => buttonWith(/^clues and songs$/i), 15_000);
    if (!next) return fail('could not find the “clues and songs” button, so nothing was created. Click “clues and songs”, then Create yourself.');
    next.click();
    const titleInput = await waitFor(() => [...document.querySelectorAll<HTMLInputElement>('input[type="text"]')].find((i) => i.value === name), 15_000);
    // The last step's button row holds "← Back to Grid", possibly "← Back to your puzzles" (logged in) and the create button. Pick the create
    // button by its label (never a "Back…" button); "Login to Create" means logged out. Wait for it: the page may swap the label once it
    // knows you are logged in.
    const rowButtons = () => {
      const back = buttonWith(/back to grid/i);
      const scope = back?.parentElement?.parentElement ?? back?.parentElement ?? document.body;
      return [...scope.querySelectorAll<HTMLButtonElement>('button')].filter((x) => !/^\s*←|\bback\b/i.test(x.textContent ?? ''));
    };
    const action = await waitFor(() => rowButtons().find((x) => /create|publish/i.test(x.textContent ?? '') && !/login/i.test(x.textContent ?? '')) ?? null, 15_000);
    const login = action ? null : rowButtons().find((x) => /login to create/i.test(x.textContent ?? '')) ?? null;
    if (login) return fail('Crosstune says “Login to Create”: log in to crosstune.io, then load again (or press Create yourself).');
    if (!action) return fail('could not find the Create button (buttons seen: ' + (rowButtons().map((x) => '“' + (x.textContent ?? '').trim() + '”').join(', ') || 'none') + '), so nothing was pressed. Press Create yourself.');
    const label = (action.textContent ?? '').trim();
    if (!titleInput) return fail('the board name on the page is not “' + name + '”, so nothing was created. Check it, then press Create.');
    const before = crosstuneLinks();
    // Only a VISIBLE "Play Now" counts, and only one that was not already visible before pressing Create: Crosstune keeps the result panel
    // ("Voilà, here is your creation" + Play Now) in the page, hidden, until the puzzle exists.
    const visible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const playNow = () => [...document.querySelectorAll<HTMLElement>('button, a, [role="button"]')].filter((el) => /^\s*play now\b/i.test(el.textContent ?? '') && visible(el));
    const playBefore = new Set(playNow());
    sessionStorage.setItem(doneKey, '1');
    action.click();
    sendStatus(5, 'Pressed “' + label + '” as “' + name + '”… waiting for the share link.', 'working');
    const puzzleLink = /^https:\/\/crosstune\.io\/puzzles\/[0-9a-f-]{36}/i;
    const link = await waitFor(() => {
      const fresh = [...crosstuneLinks()].filter((x) => !before.has(x));
      return fresh.find((x) => puzzleLink.test(x)) ?? fresh[0];
    }, 25_000);
    if (link) {
      try {
        await navigator.clipboard.writeText(link);
      } catch {
        /* clipboard needs focus; the link is shown anyway */
      }
      sendStatus(5, 'Created ✓ “' + name + '” — share link: ' + link, 'done');
      toast('Tunegrid created “' + name + '”. Share link (also copied if the browser allowed it): ' + link);
    } else {
      sendStatus(5, 'Pressed “' + label + '” as “' + name + '”. No share link appeared within 25 s — look at the bottom of the Crosstune page, it may have shown an error.', 'done');
      toast('Tunegrid pressed “' + label + '” as “' + name + '”, but no share link appeared yet. Check the bottom of this page for the link or an error.', true);
    }
    // Straight into the new crossword: "Play Now" opens the puzzle link in a NEW tab. A button clicked by a script cannot open a tab (Chrome
    // wants a real click), so the extension opens that link itself and then closes this creation tab. Only if there is no usable link does it
    // fall back to clicking Play Now (and then leaves this tab alone).
    if (link && puzzleLink.test(link)) {
      sendStatus(5, 'Created ✓ “' + name + '” — opening your crossword in a new tab and closing this one. Share link: ' + link, 'done');
      const r = await chrome.runtime.sendMessage({ type: 'OPEN_PUZZLE_TAB', url: link } satisfies ContentToBg).catch(() => null);
      if (r?.ok) return;
      toast('Tunegrid: created, but could not open the puzzle tab by itself (' + (r?.error ?? 'no answer') + '). Click Play Now.', true);
    }
    const play = await waitFor(() => playNow().find((el) => !playBefore.has(el)) ?? null, 15_000);
    if (play) {
      sendStatus(5, 'Created ✓ “' + name + '”' + (link ? ' — share link: ' + link : '') + ' — pressed “Play Now”.', 'done');
      play.click();
    } else {
      toast('Tunegrid: created, but no “Play Now” button appeared, so it stayed on this page.', true);
    }
  } catch (e) {
    fail('automatic create failed (' + String((e as Error)?.message ?? e) + '). Press Create yourself.');
  }
}

function verifyAfterLoad(state: CrosstuneState, autoOpen: boolean, autoCreate: boolean, notice?: string) {
  const attempt = Number(sessionStorage.getItem('tg_attempt') ?? 0);
  sendStatus(4, attempt ? `Crosstune did not show it yet — trying again (${attempt}/2)…` : 'Waiting for Crosstune to show your draft…');
  const check = () =>
    window.setTimeout(async () => {
      let ls: { draftId?: string } | null = null;
      try {
        ls = JSON.parse(localStorage.getItem(CROSSTUNE_STORAGE_KEY) ?? 'null');
      } catch {
        /* ignore */
      }
      const shown = (document.body?.innerText ?? '').includes('Continue editing');
      if (ls?.draftId === state.draftId && shown) {
        sessionStorage.removeItem('tg_attempt');
        await chrome.storage.local.remove(PENDING_KEY);
        const name = state.finalDetails.boardTitle;
        const btn = autoOpen ? findContinue() : null;
        if (btn) {
          sendStatus(5, `Loaded ✓ — opening the editor with the name “${name}”. Review it, then publish if you like.`, 'done');
          toast(`Tunegrid loaded your puzzle “${name}” (${state.detectedWords.length} words, ${state.gridWidth}×${state.gridHeight}) and opened the editor. Review it, then publish if you like.`);
          btn.click();
          if (autoCreate) void autoCreatePuzzle(state);
          else if (notice) window.setTimeout(() => toast('Tunegrid: ' + notice, true), 1200); // shown on this page too, not only in the side panel
        } else {
          sendStatus(5, 'Loaded ✓ — click “Continue editing” in the Crosstune tab, review it, then publish if you like.', 'done');
          toast(`Tunegrid loaded your puzzle “${name}” (${state.detectedWords.length} words, ${state.gridWidth}×${state.gridHeight}). Click "Continue editing" below, review it, then publish if you like.`);
        }
        return;
      }
      if (attempt < 2) {
        sessionStorage.setItem('tg_attempt', String(attempt + 1));
        try {
          localStorage.setItem(CROSSTUNE_STORAGE_KEY, JSON.stringify(state));
        } catch {
          /* ignore */
        }
        location.reload();
        return;
      }
      sessionStorage.removeItem('tg_attempt');
      await chrome.storage.local.remove(PENDING_KEY);
      sendStatus(4, 'The draft was written but Crosstune did not show it. Click “Start Creating” once, then press Load again.', 'error');
      toast('The draft was written but Crosstune did not show it. Click "Start Creating" once, then use the Tunegrid panel again.', true);
    }, 3500);
  if (document.readyState === 'complete') check();
  else window.addEventListener('load', check, { once: true });
}

function toast(text: string, warn = false) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;z-index:2147483647;left:50%;top:16px;transform:translateX(-50%);max-width:min(560px,92vw)';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>.t{font:14px/1.4 system-ui,sans-serif;background:${warn ? '#7a1f1f' : '#1f2a44'};color:#fff;padding:12px 16px;border-radius:10px;box-shadow:0 6px 24px #0006}</style><div class="t"></div>`;
  (root.querySelector('.t') as HTMLElement).textContent = text;
  (document.body ?? document.documentElement).appendChild(host);
  setTimeout(() => host.remove(), warn ? 20000 : 9000);
}

function addButton() {
  if (document.getElementById('tunegrid-fab')) return;
  const host = document.createElement('div');
  host.id = 'tunegrid-fab';
  host.style.cssText = 'position:fixed;z-index:2147483646;right:16px;bottom:16px';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>button{font:600 13px system-ui,sans-serif;background:#1f2a44;color:#fff;border:0;border-radius:999px;padding:10px 16px;cursor:pointer;box-shadow:0 4px 16px #0005}button:hover{background:#2c3b61}</style><button title="Open the Tunegrid side panel">♪ Tunegrid</button>`;
  root.querySelector('button')!.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_PANEL' } satisfies ContentToBg).catch(() => {});
  });
  document.body.appendChild(host);
}

void CROSSTUNE_STATE_KEYS;
