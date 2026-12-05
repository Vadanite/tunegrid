import type { Direction } from '../../types';
import { Rng } from '../../rng';
import type { PlacedWord } from '../builder';
import { fitnessOf, poolMap, type LayoutInput, type LayoutResult } from './common';
import { solveCsp, type Slot } from './csp';
import { buildFreeform } from './freeform';

export const BLOCKED_DEFAULT_CAP = 11;
export const BLOCKED_MAX_CAP = 15;
export const BARRED_CAP = 9;

export interface CspStats {
  attempts: number;
  successes: number;
}
/** success-rate log for the benchmark (blocked 11×11 etc.) */
export const cspLog = { blocked: { attempts: 0, successes: 0 } as CspStats, barred: { attempts: 0, successes: 0 } as CspStats };

function runs(cells: boolean[][], W: number, H: number): { across: number[][]; down: number[][] } {
  const across: number[][] = [], down: number[][] = [];
  for (let r = 0; r < H; r++) {
    let cur: number[] = [];
    for (let c = 0; c <= W; c++) {
      if (c < W && cells[r][c]) cur.push(r * W + c);
      else (cur.length && across.push(cur), (cur = []));
    }
  }
  for (let c = 0; c < W; c++) {
    let cur: number[] = [];
    for (let r = 0; r <= H; r++) {
      if (r < H && cells[r][c]) cur.push(r * W + c);
      else (cur.length && down.push(cur), (cur = []));
    }
  }
  return { across, down };
}

/** white = true. Every white cell must be in an across and a down run of >= 3, and the whites must be connected. */
function validPattern(white: boolean[][], W: number, H: number): boolean {
  const { across, down } = runs(white, W, H);
  if (across.some((r) => r.length < 3) || down.some((r) => r.length < 3)) return false;
  let first = -1, total = 0;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (white[r][c]) (total++, first < 0 && (first = r * W + c));
  if (first < 0) return false;
  const seen = new Set<number>([first]);
  const stack = [first];
  while (stack.length) {
    const i = stack.pop()!;
    const r = Math.floor(i / W), c = i % W;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = r + dr, cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= H || cc >= W || !white[rr][cc]) continue;
      const j = rr * W + cc;
      if (!seen.has(j)) (seen.add(j), stack.push(j));
    }
  }
  return seen.size === total;
}

/** Random 180°-symmetric block pattern with `ratio` blocks. Returns null if no valid pattern was found. */
export function blockPattern(W: number, H: number, rng: Rng, ratio: number): boolean[][] | null {
  const white: boolean[][] = Array.from({ length: H }, () => Array(W).fill(true));
  const target = Math.round(ratio * W * H);
  let blocks = 0;
  for (let tries = 0; tries < 600 && blocks < target; tries++) {
    const r = rng.int(H), c = rng.int(W);
    const mr = H - 1 - r, mc = W - 1 - c;
    if (!white[r][c]) continue;
    white[r][c] = false;
    const self = r === mr && c === mc;
    if (!self) white[mr][mc] = false;
    if (validPattern(white, W, H)) blocks += self ? 1 : 2;
    else (white[r][c] = true, (white[mr][mc] = true));
  }
  // pattern must be valid even with few blocks (an open grid is valid when W,H >= 3)
  return validPattern(white, W, H) ? white : null;
}

function toResult(
  layout: 'blocked' | 'barred',
  W: number,
  H: number,
  slots: Slot[],
  assignment: { cand: import('../../types').Candidate }[],
  bars: string[],
  inp: LayoutInput,
): LayoutResult {
  const cells: string[][] = Array.from({ length: H }, () => Array(W).fill(''));
  const words: PlacedWord[] = slots.map((s, i) => {
    const word = assignment[i].cand.answer;
    s.cells.forEach((idx, p) => (cells[Math.floor(idx / W)][idx % W] = word[p]));
    return { cand: assignment[i].cand, row: s.row, col: s.col, dir: s.dir as Direction };
  });
  // intersections = cells covered by two entries
  const cover = new Map<number, number>();
  slots.forEach((s) => s.cells.forEach((c) => cover.set(c, (cover.get(c) ?? 0) + 1)));
  let inter = 0, filled = 0;
  for (const n of cover.values()) (filled++, n > 1 && inter++);
  const fitness = fitnessOf(words, inter, filled, W * H, inp, poolMap(inp.pool), true);
  return { layout, width: W, height: H, words, cells, bars, warnings: [], fitness };
}

function slotsFrom(white: boolean[][], W: number, H: number, bars: Set<string>): Slot[] {
  const slots: Slot[] = [];
  for (let r = 0; r < H; r++) {
    let cur: number[] = [];
    for (let c = 0; c <= W; c++) {
      if (c < W && white[r][c]) {
        cur.push(r * W + c);
        if (bars.has(`${c},${r},right`)) (cur.length >= 2 && slots.push({ cells: cur, dir: 'ACROSS', row: r, col: c - cur.length + 1 }), (cur = []));
      } else (cur.length >= 2 && slots.push({ cells: cur, dir: 'ACROSS', row: r, col: c - cur.length }), (cur = []));
    }
  }
  for (let c = 0; c < W; c++) {
    let cur: number[] = [];
    for (let r = 0; r <= H; r++) {
      if (r < H && white[r][c]) {
        cur.push(r * W + c);
        if (bars.has(`${c},${r},bottom`)) (cur.length >= 2 && slots.push({ cells: cur, dir: 'DOWN', row: r - cur.length + 1, col: c }), (cur = []));
      } else (cur.length >= 2 && slots.push({ cells: cur, dir: 'DOWN', row: r - cur.length, col: c }), (cur = []));
    }
  }
  return slots;
}

/**
 * American-style blocked grid: symmetric block pattern (16–24 % blocks) filled as a CSP from the repertoire vocabulary.
 * Retries with more blocks; on failure falls back to freeform with a warning.
 */
export function buildBlocked(inp: LayoutInput, cap = BLOCKED_DEFAULT_CAP): LayoutResult {
  const warnings: string[] = [];
  const W = Math.min(inp.width, cap), H = Math.min(inp.height, cap);
  if (W !== inp.width || H !== inp.height) warnings.push(`Blocked layout is capped at ${cap}×${cap}; using ${W}×${H}.`);
  const vocab = inp.pool.filter((p) => p.cand.answer.length <= Math.max(W, H));
  const rng = new Rng(inp.rng.int(0x7fffffff));
  const ratios = [0.18, 0.21, 0.24, 0.27, 0.3];
  for (let a = 0; a < Math.max(5, inp.attempts); a++) {
    const ratio = ratios[Math.min(ratios.length - 1, Math.floor(a / 2))];
    const pat = blockPattern(W, H, rng, ratio);
    if (!pat) continue;
    const slots = slotsFrom(pat, W, H, new Set());
    cspLog.blocked.attempts++;
    const res = solveCsp(slots, vocab, rng, 4000 + W * H * 40);
    if (!res.ok) continue;
    cspLog.blocked.successes++;
    const r = toResult('blocked', W, H, slots, res.words as any, [], inp);
    r.warnings = warnings;
    return r;
  }
  const ff = buildFreeform(inp, { label: 'freeform' });
  ff.warnings.unshift(`Blocked layout could not be filled from your music (${W}×${H}); fell back to freeform.`, ...warnings);
  ff.layout = 'freeform';
  return ff;
}

/** Experimental barred grid: every cell filled, entries separated by bars. Cap 9×9, falls back to freeform. */
export function buildBarred(inp: LayoutInput): LayoutResult {
  const warnings: string[] = ['Barred layout is experimental.'];
  const W = Math.min(inp.width, BARRED_CAP), H = Math.min(inp.height, BARRED_CAP);
  if (W !== inp.width || H !== inp.height) warnings.push(`Barred layout is capped at ${BARRED_CAP}×${BARRED_CAP}; using ${W}×${H}.`);
  const vocab = inp.pool.filter((p) => p.cand.answer.length <= Math.max(W, H));
  const rng = new Rng(inp.rng.int(0x7fffffff));
  const white: boolean[][] = Array.from({ length: H }, () => Array(W).fill(true));
  for (let a = 0; a < Math.max(6, inp.attempts); a++) {
    const bars = new Set<string>();
    const split = (n: number): number[] => {
      // composition of n into parts of 3..5 (or one part if n <= 5)
      const parts: number[] = [];
      let left = n;
      while (left > 0) {
        if (left <= 5) { parts.push(left); break; }
        const p = rng.range(3, Math.min(5, left - 3));
        parts.push(p);
        left -= p;
      }
      return parts;
    };
    for (let r = 0; r < H; r++) {
      let x = 0;
      for (const p of split(W).slice(0, -1)) (x += p, bars.add(`${x - 1},${r},right`));
    }
    for (let c = 0; c < W; c++) {
      let y = 0;
      for (const p of split(H).slice(0, -1)) (y += p, bars.add(`${c},${y - 1},bottom`));
    }
    const slots = slotsFrom(white, W, H, bars);
    cspLog.barred.attempts++;
    const res = solveCsp(slots, vocab, rng, 3000);
    if (!res.ok) continue;
    cspLog.barred.successes++;
    const r = toResult('barred', W, H, slots, res.words as any, [...bars], inp);
    r.warnings = warnings;
    return r;
  }
  const ff = buildFreeform(inp, { label: 'freeform' });
  ff.warnings.unshift('Barred layout could not be filled from your music; fell back to freeform.', ...warnings);
  ff.layout = 'freeform';
  return ff;
}
