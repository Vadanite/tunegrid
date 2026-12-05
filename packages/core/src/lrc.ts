import type { LrcLine } from './types';
import { tokenize } from './normalize';

const TS_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

/** Parse LRC text into time-ordered lines. Ignores metadata tags ([ar:], [ti:]...) and empty lines. */
export function parseLrc(lrc: string, songDurationSec?: number): LrcLine[] {
  const raw: { t: number; text: string }[] = [];
  for (const line of lrc.split(/\r?\n/)) {
    const stamps = [...line.matchAll(TS_RE)];
    if (!stamps.length) continue;
    const text = line.replace(TS_RE, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
    for (const m of stamps) {
      const frac = m[3] ? Number('0.' + m[3].padEnd(3, '0').slice(0, 3)) : 0;
      raw.push({ t: Number(m[1]) * 60 + Number(m[2]) + frac, text });
    }
  }
  raw.sort((a, b) => a.t - b.t);
  const lines: LrcLine[] = [];
  for (let i = 0; i < raw.length; i++) {
    const next = raw[i + 1];
    const end = next ? next.t : Math.min(songDurationSec ?? Infinity, raw[i].t + 4);
    lines.push({ t: raw[i].t, end: Math.max(end, raw[i].t), text: raw[i].text, tokens: tokenize(raw[i].text) });
  }
  return lines;
}

/** Parse plain lyrics (no timestamps) into pseudo-lines (t = -1). Used only for word statistics. */
export function parsePlain(plain: string): LrcLine[] {
  return plain
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((text) => ({ t: -1, end: -1, text, tokens: tokenize(text) }));
}

const lineKey = (l: LrcLine) => l.tokens.join(' ');

/**
 * Chorus / repeat detection: lines whose normalised text appears 2+ times are "hook" lines.
 * Returns the set of line indexes that are repeated and a repeat count per line.
 */
export function detectRepeats(lines: LrcLine[]): { chorus: Set<number>; counts: number[] } {
  const counts = new Map<string, number>();
  for (const l of lines) {
    const k = lineKey(l);
    if (k.length >= 6) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const chorus = new Set<number>();
  const perLine: number[] = [];
  lines.forEach((l, i) => {
    const c = counts.get(lineKey(l)) ?? 0;
    perLine.push(c);
    if (c >= 2) chorus.add(i);
  });
  return { chorus, counts: perLine };
}

/** Lines overlapping [a,b] seconds. */
export function linesIn(lines: LrcLine[], a: number, b: number): LrcLine[] {
  return lines.filter((l) => l.end > a && l.t < b);
}
