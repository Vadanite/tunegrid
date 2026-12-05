import { answerChars, answerLetters } from './normalize';
import type { Entry, Puzzle } from './types';

/**
 * Which cells show a symbol instead of its letter. Every entry crossing a cell must agree: if one word spells it "$" and a crossing word
 * spells it "S", the plain letter is kept (each word then still reads correctly in the grid).
 */
export function symbolCells(cells: readonly (readonly string[])[], entries: readonly Entry[]): Record<string, string> {
  const proposals = new Map<string, Set<string>>();
  for (const e of entries) {
    const chars = answerChars(e.display);
    const aligned = chars.length === e.answer.length && answerLetters(e.display) === e.answer;
    for (let i = 0; i < e.answer.length; i++) {
      const [r, c] = e.dir === 'ACROSS' ? [e.row, e.col + i] : [e.row + i, e.col];
      const k = `${r},${c}`;
      (proposals.get(k) ?? proposals.set(k, new Set()).get(k)!).add(aligned ? chars[i] : e.answer[i]);
    }
  }
  const out: Record<string, string> = {};
  for (const [k, set] of proposals) {
    if (set.size !== 1) continue;
    const [r, c] = k.split(',').map(Number);
    const ch = [...set][0];
    if (ch !== cells[r]?.[c]) out[k] = ch;
  }
  return out;
}

/** The puzzle as it is really spelled: symbols in the cells and in each entry's answer. (Idempotent; the result has no `symbols`.) */
export function withSymbols(p: Puzzle): Puzzle {
  if (!p.symbols || !Object.keys(p.symbols).length) return p;
  const sy = p.symbols;
  const cells = p.cells.map((row, r) => row.map((ch, c) => sy[`${r},${c}`] ?? ch));
  const entries = p.entries.map((e) => {
    let a = '';
    for (let i = 0; i < e.answer.length; i++) {
      const [r, c] = e.dir === 'ACROSS' ? [e.row, e.col + i] : [e.row + i, e.col];
      a += cells[r][c];
    }
    return a === e.answer ? e : { ...e, answer: a };
  });
  const { symbols: _drop, ...rest } = p;
  return { ...rest, cells, entries };
}
