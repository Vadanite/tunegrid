/**
 * Generate and "Read every playlist in full" run inside the side panel page, so closing the panel stops them (P9a; running them
 * with the panel closed needs an offscreen document, decision D9). A marker in storage while one runs lets the panel say, when it
 * is opened again, what was stopped and what was kept, instead of silently starting over.
 */
export type JobKind = 'generate' | 'read';
export interface JobMarker {
  kind: JobKind;
  startedAt: number;
}

export const JOB_KEY = 'tunegrid_job';

/** shown while a job runs */
export const KEEP_OPEN_HINT = 'Keep this panel open until it finishes: closing it stops the work (songs matched so far are kept).';

const ago = (ms: number) => {
  const min = Math.round(ms / 60_000);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
};

/** what to tell the user about a marker left behind by a panel that was closed mid-job; null when there is nothing to say */
export function interruptedNote(marker: unknown, now: number): string | null {
  if (!marker || typeof marker !== 'object') return null;
  const m = marker as Partial<JobMarker>;
  if ((m.kind !== 'generate' && m.kind !== 'read') || typeof m.startedAt !== 'number') return null;
  const when = ago(Math.max(0, now - m.startedAt));
  return m.kind === 'generate'
    ? `The last Generate (started ${when}) stopped when this panel was closed. The songs matched before that are saved, so pressing Generate carries on from there.`
    : `Reading the playlists in full (started ${when}) stopped when this panel was closed. Close any Spotify tab it left open, then press "Read every playlist" again.`;
}
