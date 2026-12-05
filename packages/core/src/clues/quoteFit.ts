import { fold } from '../normalize';

/**
 * Does a quoted lyric from a clue ("…lights ___ the ocean…") fit a line of a song? The quote's words must appear in order in one
 * line, and the gap (___) must be a word of `gapLen` letters (H6 round 3: a clue credited only to the artist fits a second song of
 * theirs when they sing that line there too). Case, accents and punctuation are ignored.
 */
export const lineWords = (s: string): string[] => fold(s).toLowerCase().replace(/[^a-z0-9'_\s]/g, ' ').split(/\s+/).filter(Boolean);

/** the same check on lines already split into words (`lineWords`), for callers that check many quotes against one song */
export function quoteFitsWords(quote: string, gapLen: number, lines: readonly (readonly string[])[]): boolean {
  const q = lineWords(quote.replace(/…/g, ' '));
  if (!q.length) return false;
  const first = q[0].includes('___') ? null : q[0];
  for (const w of lines) {
    for (let i = 0; i + q.length <= w.length; i++) {
      if (first !== null && w[i] !== first) continue;
      let ok = true;
      for (let k = 0; k < q.length && ok; k++) ok = q[k].includes('___') ? w[i + k].replace(/'/g, '').length === gapLen : w[i + k] === q[k];
      if (ok) return true;
    }
  }
  return false;
}

export function quoteFitsLines(quote: string, gapLen: number, lines: readonly string[]): boolean {
  return quoteFitsWords(quote, gapLen, lines.map(lineWords));
}
