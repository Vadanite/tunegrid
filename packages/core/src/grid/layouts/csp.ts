import type { Rng } from '../../rng';
import type { PoolItem } from './common';

export interface Slot {
  /** flat cell indexes in reading order */
  cells: number[];
  dir: 'ACROSS' | 'DOWN';
  row: number;
  col: number;
}

interface Cross {
  pos: number;
  other: number;
  otherPos: number;
}

const popcount = (x: number) => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};
const count = (d: Uint32Array) => {
  let n = 0;
  for (let i = 0; i < d.length; i++) n += popcount(d[i]);
  return n;
};

export interface CspResult {
  words: (PoolItem | null)[];
  nodes: number;
  ok: boolean;
}

/**
 * Fill slots from a vocabulary: per-length per-position letter bitsets, MRV slot ordering, forward checking on crossing
 * slots, uniqueness of words, and a node budget (returns ok=false when exhausted).
 */
export function solveCsp(slots: Slot[], vocab: PoolItem[], rng: Rng, nodeBudget: number): CspResult {
  const nSlots = slots.length;
  // vocabulary by length, unique answers (best weight wins)
  const bestBy = new Map<string, PoolItem>();
  for (const p of vocab) {
    const cur = bestBy.get(p.cand.answer);
    if (!cur || p.weight > cur.weight) bestBy.set(p.cand.answer, p);
  }
  const lens = new Set(slots.map((s) => s.cells.length));
  const words: Record<number, PoolItem[]> = {};
  for (const L of lens) words[L] = [...bestBy.values()].filter((p) => p.cand.answer.length === L).sort((a, b) => b.weight - a.weight || (a.cand.answer < b.cand.answer ? -1 : 1));
  const masks: Record<number, Uint32Array[][]> = {}; // [L][pos][letterCode]
  const full: Record<number, Uint32Array> = {};
  for (const L of lens) {
    const ws = words[L];
    const nw = Math.ceil(ws.length / 32) || 1;
    full[L] = new Uint32Array(nw);
    for (let i = 0; i < ws.length; i++) full[L][i >> 5] |= 1 << (i & 31);
    masks[L] = Array.from({ length: L }, () => Array.from({ length: 26 }, () => new Uint32Array(nw)));
    ws.forEach((p, i) => {
      for (let pos = 0; pos < L; pos++) masks[L][pos][p.cand.answer.charCodeAt(pos) - 65][i >> 5] |= 1 << (i & 31);
    });
  }
  // crossings
  const cellSlots = new Map<number, { slot: number; pos: number }[]>();
  slots.forEach((s, si) => s.cells.forEach((c, pos) => (cellSlots.get(c) ?? cellSlots.set(c, []).get(c)!).push({ slot: si, pos })));
  const crosses: Cross[][] = slots.map(() => []);
  for (const list of cellSlots.values()) {
    for (const a of list) for (const b of list) if (a.slot !== b.slot) crosses[a.slot].push({ pos: a.pos, other: b.slot, otherPos: b.pos });
  }
  const domains: Uint32Array[] = slots.map((s) => full[s.cells.length].slice());
  if (slots.some((s, i) => words[s.cells.length].length === 0 || count(domains[i]) === 0)) return { words: slots.map(() => null), nodes: 0, ok: false };
  const assigned: (PoolItem | null)[] = new Array(nSlots).fill(null);
  const used = new Set<string>();
  let nodes = 0;
  let aborted = false;

  const rec = (left: number): boolean => {
    if (left === 0) return true;
    if (++nodes > nodeBudget) return (aborted = true), false;
    // MRV
    let bi = -1, bc = Infinity;
    for (let i = 0; i < nSlots; i++) {
      if (assigned[i]) continue;
      const c = count(domains[i]);
      if (c < bc || (c === bc && crosses[i].length > crosses[bi]?.length)) (bc = c, (bi = i));
    }
    if (bc === 0) return false;
    const L = slots[bi].cells.length;
    const ws = words[L];
    // candidate words in the domain, best first with a little noise
    const cand: { i: number; k: number }[] = [];
    const d = domains[bi];
    for (let w = 0; w < d.length; w++) {
      let bits = d[w];
      while (bits) {
        const t = bits & -bits;
        const i = (w << 5) + (31 - Math.clz32(t));
        bits ^= t;
        if (!used.has(ws[i].cand.answer)) cand.push({ i, k: ws[i].weight * (0.75 + rng.next() * 0.5) });
      }
    }
    cand.sort((a, b) => b.k - a.k);
    for (const { i } of cand.slice(0, 14)) {
      const word = ws[i];
      const save: [number, Uint32Array][] = [];
      let ok = true;
      for (const x of crosses[bi]) {
        if (assigned[x.other]) continue;
        const L2 = slots[x.other].cells.length;
        const letter = word.cand.answer.charCodeAt(x.pos) - 65;
        const m = masks[L2][x.otherPos][letter];
        const nd = new Uint32Array(domains[x.other].length);
        let any = 0;
        for (let q = 0; q < nd.length; q++) (nd[q] = domains[x.other][q] & m[q], (any |= nd[q]));
        save.push([x.other, domains[x.other]]);
        domains[x.other] = nd;
        if (!any) { ok = false; break; }
      }
      if (ok) {
        assigned[bi] = word;
        used.add(word.cand.answer);
        if (rec(left - 1)) return true;
        assigned[bi] = null;
        used.delete(word.cand.answer);
      }
      for (const [o, od] of save.reverse()) domains[o] = od;
      if (aborted) return false;
    }
    return false;
  };
  const ok = rec(nSlots);
  return { words: assigned, nodes, ok };
}
