import { canExportToCrosstune, preflight, type CrosstuneState, type Puzzle } from '@tunegrid/core';
import { prepareState } from '../src/naming';
import { BACKUP_KEY, CREATE_URL, PENDING_KEY, sendStatus, type ContentToBg, type PanelToBg, type WebToExt } from '../src/messages';
import { answerReads } from '../src/webReads';
import type { PageRead } from '@tunegrid/sources';

/** Open (or reuse) a crosstune.io/create tab and queue the state: the content script writes it at document_start. */
async function queueAndOpen(state: CrosstuneState, autoOpen = false, autoCreate = false, notice?: string): Promise<void> {
  sendStatus(2, 'Opening crosstune.io/create…');
  await chrome.storage.local.set({ [PENDING_KEY]: { state, ts: Date.now(), autoOpen, autoCreate, notice } });
  const tabs = await chrome.tabs.query({ url: 'https://crosstune.io/create*' });
  if (tabs[0]?.id !== undefined) {
    await chrome.tabs.update(tabs[0].id, { url: CREATE_URL, active: true });
    if (tabs[0].windowId !== undefined) await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: CREATE_URL, active: true });
  }
}

export default defineBackground(() => {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

  chrome.runtime.onMessage.addListener((msg: PanelToBg | ContentToBg, sender, sendResponse) => {
    (async () => {
      switch (msg.type) {
        case 'LOAD_PUZZLE':
          await queueAndOpen(msg.state, msg.autoOpen, msg.autoCreate, msg.notice);
          return { ok: true };
        case 'RESTORE_DRAFT': {
          const { [BACKUP_KEY]: backup } = await chrome.storage.local.get(BACKUP_KEY);
          if (!backup) return { ok: false, error: 'No previous draft was saved.' };
          await queueAndOpen(backup as CrosstuneState);
          return { ok: true };
        }
        case 'GET_BACKUP': {
          const { [BACKUP_KEY]: backup } = await chrome.storage.local.get(BACKUP_KEY);
          return { ok: true, has: !!backup };
        }
        case 'OPEN_PUZZLE_TAB': {
          // "Play Now" opens a new tab with the puzzle link; a script-clicked button cannot do that (Chrome blocks tabs that did not come from a
          // real click), so the extension opens it. Only crosstune.io puzzle links, only from a crosstune.io tab; then the creation tab is closed.
          if (!/^https:\/\/crosstune\.io\/puzzles\/[0-9a-f-]{36}/i.test(msg.url) || sender.origin !== 'https://crosstune.io' || !sender.tab) return { ok: false, error: 'Not a Crosstune puzzle link.' };
          await chrome.tabs.create({ url: msg.url, active: true, windowId: sender.tab.windowId });
          if (sender.tab.id !== undefined) await chrome.tabs.remove(sender.tab.id).catch(() => {});
          return { ok: true };
        }
        case 'OPEN_PANEL':
          if (sender.tab?.id !== undefined) await chrome.sidePanel.open({ tabId: sender.tab.id });
          return { ok: true };
      }
    })().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message ?? e) }));
    return true;
  });

  // The Tunegrid website's "Export to Crosstune" → fills the draft; the user still reviews and publishes.
  chrome.runtime.onMessageExternal.addListener((msg: WebToExt, sender, sendResponse) => {
    (async () => {
      if (msg?.type === 'ping') return { ok: true, version: chrome.runtime.getManifest().version };
      // the website imports the full playlist reads (song lists only)
      if (msg?.type === 'reads') {
        const origin = sender.origin ?? (sender.url ? new URL(sender.url).origin : undefined);
        return answerReads(msg.max, origin, async () => ((await chrome.storage.local.get('tunegrid_sources')).tunegrid_sources as { grabs?: PageRead[] } | undefined)?.grabs ?? []);
      }
      if (msg?.type === 'puzzle') {
        const p = msg.puzzle as Puzzle;
        if (!p || !Array.isArray(p.entries)) return { ok: false, error: 'Not a puzzle.' };
        if (!canExportToCrosstune(p)) return { ok: false, error: 'Crosstune supports 4–15 per side.' };
        const issues = preflight(p);
        if (issues.length) return { ok: false, error: 'Pre-flight failed: ' + issues.slice(0, 3).map((i) => i.message).join('; ') };
        const prep = await prepareState(p);
        await queueAndOpen(prep.state, prep.autoOpen, prep.autoCreate, prep.autoCreateBlocked ?? undefined);
        return { ok: true };
      }
      return { ok: false, error: 'Unknown message.' };
    })().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message ?? e) }));
    return true;
  });
});
