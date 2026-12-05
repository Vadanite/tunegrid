import { LEAKS_KEY, MADE_KEY, asFlags, findRef, isFlagged, normClue, toggleFlag, type ClueRef, type MadeSet } from '../src/made';

/**
 * On Crosstune's own puzzle page: a 🚩 next to every clue of a puzzle Tunegrid made. Pressing it records "this clip / this wording gives the
 * answer away" in the same list as the side panel's 🚩 (so the next puzzle avoids that moment of the song and that clue).
 * It only adds buttons and reads/writes Tunegrid's own storage; nothing is sent anywhere.
 */
export default defineContentScript({
  matches: ['https://crosstune.io/puzzles/*'],
  runAt: 'document_idle',
  async main() {
    const get = async <T>(k: string): Promise<T | undefined> => (await chrome.storage.local.get(k))[k] as T | undefined;
    let sets: MadeSet[] = (await get<MadeSet[]>(MADE_KEY)) ?? [];
    let flags = asFlags(await get<unknown>(LEAKS_KEY));
    if (!sets.length) return; // nothing made by Tunegrid yet: leave the page alone

    const buttons = new Map<HTMLElement, ClueRef>();
    const paint = (b: HTMLElement, r: ClueRef) => {
      const on = isFlagged(flags, r);
      // an outline grey flag until flagged, then a solid red one with a red pill: the state is readable at a glance
      b.innerHTML = on
        ? '<svg viewBox="0 0 16 16" width="16" height="16" fill="#e5484d" stroke="#e5484d" stroke-width="1.4" stroke-linejoin="round"><path d="M3 14V2.2h8.6l-1.8 3.2 1.8 3.2H3"/></svg>'
        : '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M3 14V2.2h8.6l-1.8 3.2 1.8 3.2H3"/></svg>';
      b.style.color = on ? '#e5484d' : '#8a8a8a';
      b.style.background = on ? 'rgba(229,72,77,0.18)' : 'transparent';
      b.style.borderRadius = '6px';
      b.style.padding = '1px 3px';
      b.title = on ? 'Flagged: this clip/clue will not be used again. Click to undo.' : 'This clip or clue gives the answer away — flag it';
      b.setAttribute('aria-label', b.title);
      b.setAttribute('aria-pressed', String(on));
      b.style.opacity = on ? '1' : '0.7';
    };
    const toggle = async (r: ClueRef) => {
      // read the current list again (the side panel may have changed it) before changing it
      flags = asFlags(await get<unknown>(LEAKS_KEY));
      flags = toggleFlag(flags, r);
      await chrome.storage.local.set({ [LEAKS_KEY]: flags });
      buttons.forEach((ref, b) => paint(b, ref));
    };
    const make = (r: ClueRef): HTMLElement => {
      const b = document.createElement('span');
      b.setAttribute('role', 'button');
      b.tabIndex = 0;
      b.dataset.tunegridFlag = '1';
      b.style.cssText = 'cursor:pointer;margin-left:6px;font-size:15px;line-height:1;user-select:none;flex:none;display:inline-block';
      const go = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        void toggle(r);
      };
      b.addEventListener('click', go);
      b.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && go(e));
      buttons.set(b, r);
      paint(b, r);
      return b;
    };

    let scheduled = false;
    const scan = () => {
      scheduled = false;
      for (const el of document.querySelectorAll<HTMLElement>('div, li, span, p, button, a')) {
        if (el.dataset.tunegridFlag) continue;
        const text = el.textContent ?? '';
        if (text.length < 4 || text.length > 400) continue;
        const r = findRef(sets, text);
        if (!r) continue;
        // the innermost element holding exactly the clue text (not a row that merely contains it)
        if ([...el.children].some((c) => normClue(c.textContent ?? '') === normClue(text))) continue;
        if ((el.nextElementSibling as HTMLElement | null)?.dataset.tunegridFlag) continue;
        el.insertAdjacentElement('afterend', make(r));
      }
      // forget buttons the page removed
      buttons.forEach((_r, b) => !b.isConnected && buttons.delete(b));
    };
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      window.setTimeout(scan, 400);
    };
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    scan();

    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch[MADE_KEY]) sets = (ch[MADE_KEY].newValue as MadeSet[]) ?? [];
      if (ch[LEAKS_KEY]) {
        flags = asFlags(ch[LEAKS_KEY].newValue);
        buttons.forEach((ref, b) => paint(b, ref));
      }
    });
  },
});
