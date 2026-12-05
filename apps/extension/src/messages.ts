import type { CrosstuneState } from '@tunegrid/core';

/** Messages between side panel, background and the crosstune.io content script. */
export type PanelToBg =
  | { type: 'LOAD_PUZZLE'; state: CrosstuneState; autoOpen?: boolean; autoCreate?: boolean; notice?: string }
  | { type: 'RESTORE_DRAFT' }
  | { type: 'GET_BACKUP' };

export type ContentToBg = { type: 'OPEN_PANEL' } | { type: 'OPEN_PUZZLE_TAB'; url: string };

/** From the Tunegrid website (externally_connectable). */
export type WebToExt = { type: 'ping' } | { type: 'puzzle'; puzzle: unknown } | { type: 'reads'; max: { reads: number; songs: number } };

export const PENDING_KEY = 'tunegrid_pending';
export const BACKUP_KEY = 'tunegrid_backup';
export const LAST_INJECTED_KEY = 'tunegrid_last_injected';
export const CREATE_URL = 'https://crosstune.io/create';

/** progress of "Load into Crosstune editor", sent by the background / content script to the side panel */
export interface LoadStatus {
  type: 'LOAD_STATUS';
  /** 1..5 */
  step: number;
  of: 5;
  state: 'working' | 'done' | 'error';
  text: string;
}
export const LOAD_STEPS = ['Preparing the draft', 'Opening Crosstune', 'Writing the draft', 'Checking Crosstune shows it', 'Done'] as const;
export const sendStatus = (step: number, text: string, state: LoadStatus['state'] = 'working') => {
  try {
    chrome.runtime.sendMessage({ type: 'LOAD_STATUS', step, of: 5, state, text } satisfies LoadStatus).catch(() => {});
  } catch {
    /* panel closed */
  }
};
