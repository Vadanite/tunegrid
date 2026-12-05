import type { Direction } from '../types';

export interface DetectedWord {
  word: string;
  direction: Direction;
  row: number;
  col: number;
}

/** A cell counts as filled when it holds any non-empty string (Crosstune has no black squares; empty = void). */
export const isFilled = (c: string | undefined | null): boolean => !!c && c !== '' && c !== '#';

/**
 * Exact port of Crosstune's word detector `Sa()` (see PLAN.md):
 *  - ACROSS words first (rows top→bottom, left→right), then DOWN (columns left→right, top→bottom)
 *  - any run of >= 2 filled cells is a word
 *  - a bar "x,y,right" splits an across run after cell (x=col, y=row); "x,y,bottom" splits a down run after (x,y)
 */
export function detect(cells: readonly (readonly string[])[], bars: Iterable<string> = []): DetectedWord[] {
  const barSet = new Set(bars);
  const h = cells.length;
  const w = h ? cells[0].length : 0;
  const out: DetectedWord[] = [];

  for (let r = 0; r < h; r++) {
    let run = '';
    let startC = 0;
    const flush = () => {
      if (run.length >= 2) out.push({ word: run, direction: 'ACROSS', row: r, col: startC });
      run = '';
    };
    for (let c = 0; c < w; c++) {
      if (isFilled(cells[r][c])) {
        if (!run) startC = c;
        run += cells[r][c];
        if (barSet.has(`${c},${r},right`)) flush();
      } else flush();
    }
    flush();
  }
  for (let c = 0; c < w; c++) {
    let run = '';
    let startR = 0;
    const flush = () => {
      if (run.length >= 2) out.push({ word: run, direction: 'DOWN', row: startR, col: c });
      run = '';
    };
    for (let r = 0; r < h; r++) {
      if (isFilled(cells[r][c])) {
        if (!run) startR = r;
        run += cells[r][c];
        if (barSet.has(`${c},${r},bottom`)) flush();
      } else flush();
    }
    flush();
  }
  return out;
}

export const wordKey = (w: { direction: Direction; row: number; col: number; word: string }) =>
  `${w.direction}-${w.row}-${w.col}-${w.word}`;

export function wordCells(w: { direction: Direction; row: number; col: number; word: string }): [number, number][] {
  const res: [number, number][] = [];
  for (let i = 0; i < w.word.length; i++) res.push(w.direction === 'ACROSS' ? [w.row, w.col + i] : [w.row + i, w.col]);
  return res;
}

/** Words form one connected component when linked through shared cells. */
export function isConnected(words: readonly { direction: Direction; row: number; col: number; word: string }[]): boolean {
  if (words.length <= 1) return true;
  const cellOwners = new Map<string, number[]>();
  words.forEach((w, i) => {
    for (const [r, c] of wordCells(w)) {
      const k = `${r},${c}`;
      const a = cellOwners.get(k);
      if (a) a.push(i);
      else cellOwners.set(k, [i]);
    }
  });
  const adj: number[][] = words.map(() => []);
  for (const owners of cellOwners.values()) {
    for (const a of owners) for (const b of owners) if (a !== b) adj[a].push(b);
  }
  const seen = new Set<number>([0]);
  const stack = [0];
  while (stack.length) {
    const x = stack.pop()!;
    for (const y of adj[x]) if (!seen.has(y)) (seen.add(y), stack.push(y));
  }
  return seen.size === words.length;
}

export function makeGrid(w: number, h: number): string[][] {
  return Array.from({ length: h }, () => Array<string>(w).fill(''));
}

export function cloneGrid(g: readonly (readonly string[])[]): string[][] {
  return g.map((r) => r.slice());
}
