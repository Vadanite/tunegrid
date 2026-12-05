import type { Direction, LayoutKind } from '../../types';
import { Rng } from '../../rng';
import { GridBuilder, mirror, type PlacedWord } from '../builder';
import { Deadline, fitnessOf, poolMap, type LayoutInput, type LayoutResult, type PoolItem } from './common';
import { maskArea } from '../masks';

/**
 * How strongly a word's weight (the difficulty level's answer-kind mix, familiarity, length and target fit) counts against
 * crossings when the grid picks its next word. Weights are taken relative to the best in the pool. They used to be added raw
 * (about 0.04–0.5 against 1.76 per crossing at level 1), so crossings alone decided and every level filled up with short lyric
 * words: level 1 had 9–16 % titles and artists. At 4 it has about 30 %, and level 10 about 60 % lyric words (L1, user report).
 */
const WEIGHT_PULL = 4;

export interface FreeformOptions {
  compact?: boolean;
  symmetric?: boolean;
  /** layout name reported in the result */
  label: LayoutKind;
}

interface Option {
  item: PoolItem;
  r: number;
  c: number;
  dir: Direction;
  cross: number;
  score: number;
}

function limits(inp: LayoutInput) {
  const bySong = new Map<string, number>();
  const byOwner = new Map<string, number>();
  const used = new Set<string>();
  // artists already used as an ARTIST answer / artists that already have some other answer in the grid
  const artistAnswer = new Set<string>();
  const artistOther = new Set<string>();
  const category = new Map<string, number>();
  return { bySong, byOwner, used, artistAnswer, artistOther, category };
}

type Counters = ReturnType<typeof limits>;

function allowedBy(item: PoolItem, inp: LayoutInput, k: Counters): boolean {
  const c = item.cand;
  if (k.used.has(c.answer)) return false;
  if (item.categoryKey && (k.category.get(item.categoryKey) ?? 0) >= 2) return false;
  // Clues for an artist's songs name the artist, and an ARTIST clue names the artist's songs: together they give each other away
  if (item.artistKey) {
    if (c.kind === 'ARTIST' ? k.artistOther.has(item.artistKey) : k.artistAnswer.has(item.artistKey)) return false;
  }
  // a song may be used once (by default) either as the source of an answer OR as the audio of one
  if ((k.bySong.get(c.trackKey) ?? 0) >= inp.maxPerSong) return false;
  if (item.audioKey && item.audioKey !== c.trackKey && (k.bySong.get(item.audioKey) ?? 0) >= inp.maxPerSong) return false;
  if (inp.ownerCap !== undefined && (k.byOwner.get(c.owner) ?? 0) >= inp.ownerCap) return false;
  return true;
}

function bump(item: PoolItem, k: Counters) {
  const c = item.cand;
  k.used.add(c.answer);
  if (item.categoryKey) k.category.set(item.categoryKey, (k.category.get(item.categoryKey) ?? 0) + 1);
  if (item.artistKey) (c.kind === 'ARTIST' ? k.artistAnswer : k.artistOther).add(item.artistKey);
  k.bySong.set(c.trackKey, (k.bySong.get(c.trackKey) ?? 0) + 1);
  if (item.audioKey && item.audioKey !== c.trackKey) k.bySong.set(item.audioKey, (k.bySong.get(item.audioKey) ?? 0) + 1);
  k.byOwner.set(c.owner, (k.byOwner.get(c.owner) ?? 0) + 1);
}

/** One greedy randomised attempt. */
function attempt(inp: LayoutInput, o: FreeformOptions, rng: Rng, W: number, H: number): GridBuilder {
  const b = new GridBuilder(W, H, inp.mask);
  const k = limits(inp);
  const sorted = inp.pool.slice().sort((a, b2) => b2.weight - a.weight || (a.cand.id < b2.cand.id ? -1 : 1));
  const topWeight = sorted[0]?.weight || 1;

  // --- seed word -------------------------------------------------------------------------------------------------
  const maxDim = Math.max(W, H);
  const seedPool = sorted.filter((p) => p.cand.answer.length >= Math.min(5, maxDim - 1) && p.cand.answer.length <= Math.min(maxDim, o.symmetric ? W : 12)).slice(0, 25);
  const maskCenter = inp.mask ? centreOfMask(inp.mask, W, H) : { r: (H - 1) / 2, c: (W - 1) / 2 };
  let seeded = false;
  for (const _ of seedPool) {
    const item = rng.weighted(seedPool, (p) => p.weight);
    const word = item.cand.answer;
    const dir: Direction = !o.symmetric && rng.chance(0.5) ? 'DOWN' : 'ACROSS';
    let r = Math.round(maskCenter.r), c = Math.round(maskCenter.c - (dir === 'ACROSS' ? (word.length - 1) / 2 : 0));
    if (dir === 'DOWN') (r = Math.round(maskCenter.r - (word.length - 1) / 2), (c = Math.round(maskCenter.c)));
    if (o.symmetric) (dir === 'ACROSS' ? (c = Math.floor((W - word.length) / 2)) : (r = Math.floor((H - word.length) / 2)));
    // symmetric seeds must be centred on the middle row/col (odd dims are enforced by the caller)
    if (o.symmetric && word.length % 2 !== W % 2) continue;
    if (b.check(word, r, c, dir) >= 0 && allowedBy(item, inp, k)) {
      b.place(item.cand, r, c, dir);
      bump(item, k);
      seeded = true;
      break;
    }
  }
  if (!seeded) {
    // try every candidate / near-centre position until something fits (masks can be awkward)
    for (const item of sorted) {
      if (!allowedBy(item, inp, k)) continue;
      const word = item.cand.answer;
      for (const dir of ['ACROSS', 'DOWN'] as Direction[]) {
        for (let dr = 0; dr < H; dr++) {
          for (let dc = 0; dc < W; dc++) {
            const r = Math.round(maskCenter.r) + (dr % 2 ? -Math.ceil(dr / 2) : Math.ceil(dr / 2));
            const c = Math.round(maskCenter.c) + (dc % 2 ? -Math.ceil(dc / 2) : Math.ceil(dc / 2));
            if (b.check(word, r, c, dir) >= 0 && !(o.symmetric && (word.length % 2 !== W % 2 || dir !== 'ACROSS'))) {
              b.place(item.cand, r, c, dir);
              bump(item, k);
              seeded = true;
              break;
            }
          }
          if (seeded) break;
        }
        if (seeded) break;
      }
      if (seeded) break;
    }
  }
  if (!seeded) return b;

  // --- growth -------------------------------------------------------------------------------------------------------
  const stale = new Set<string>(); // candidates with no placement at the moment (retried after each placement round)
  let guard = 0;
  while (b.placed.length < inp.targetWords && guard++ < inp.targetWords * 4 + 50) {
    const options: Option[] = [];
    let considered = 0;
    for (const item of sorted) {
      if (considered >= 320) break; // bounds the per-round cost on large grids
      if (!allowedBy(item, inp, k)) continue;
      const word = item.cand.answer;
      if (word.length > maxDim) continue;
      if (stale.has(item.cand.id)) continue;
      considered++;
      const ps = b.crossingPlacements(word);
      if (!ps.length) {
        stale.add(item.cand.id);
        continue;
      }
      let best: Option | null = null;
      for (const p of ps) {
        // compactness: growth of the bounding box
        const growth = b.bboxAreaWith(word, p.r, p.c, p.dir) - b.bboxArea();
        let score = (item.weight / topWeight) * WEIGHT_PULL + p.cross * (inp.crossingWeight * (o.compact ? 2.2 : 1.1));
        score -= (o.compact ? 0.16 : 0.012) * growth;
        if (o.compact && p.cross < 2) score -= 1.2;
        score += rng.next() * 0.6;
        if (!best || score > best.score) best = { item, ...p, score };
      }
      if (best) options.push(best);
    }
    if (!options.length) break;
    options.sort((x, y) => y.score - x.score);
    const top = options.slice(0, 8);
    const pick = rng.weighted(top, (x) => Math.max(0.01, x.score));
    // symmetric: place the mirrored partner as well (equal length, fits the mirrored spot)
    if (o.symmetric) {
      const len = pick.item.cand.answer.length;
      const m = mirror(W, H, pick.r, pick.c, len, pick.dir);
      const trial = b.clone();
      trial.place(pick.item.cand, pick.r, pick.c, pick.dir);
      const selfMirror = m.r === pick.r && m.c === pick.c;
      if (selfMirror) {
        // placing the word on itself only works when it is its own image
        b.place(pick.item.cand, pick.r, pick.c, pick.dir);
        bump(pick.item, k);
        stale.clear();
        continue;
      }
      const k2: Counters = { bySong: new Map(k.bySong), byOwner: new Map(k.byOwner), used: new Set(k.used), artistAnswer: new Set(k.artistAnswer), artistOther: new Set(k.artistOther), category: new Map(k.category) };
      bump(pick.item, k2);
      let partner: { item: PoolItem } | null = null;
      const cands = sorted.filter((p) => p.cand.answer.length === len && allowedBy(p, inp, k2) && trial.check(p.cand.answer, m.r, m.c, pick.dir) >= 0);
      if (cands.length) partner = { item: rng.weighted(cands, (p) => p.weight) };
      if (!partner) {
        stale.add(pick.item.cand.id + '@' + pick.r + ',' + pick.c);
        // couldn't mirror: drop this option by marking the candidate stale for this round only
        stale.add(pick.item.cand.id);
        continue;
      }
      b.place(pick.item.cand, pick.r, pick.c, pick.dir);
      bump(pick.item, k);
      b.place(partner.item.cand, m.r, m.c, pick.dir);
      bump(partner.item, k);
      stale.clear();
      continue;
    }
    b.place(pick.item.cand, pick.r, pick.c, pick.dir);
    bump(pick.item, k);
    stale.clear();
  }
  return b;
}

function centreOfMask(mask: boolean[][], W: number, H: number) {
  let sr = 0, sc = 0, n = 0;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (mask[r][c]) (sr += r, (sc += c), n++);
  return n ? { r: sr / n, c: sc / n } : { r: (H - 1) / 2, c: (W - 1) / 2 };
}

/** Freeform / compact / symmetric / shaped: greedy randomised placement with restarts, best-fitness attempt wins. */
export function buildFreeform(inp: LayoutInput, o: FreeformOptions): LayoutResult {
  let W = inp.width, H = inp.height;
  const warnings: string[] = [];
  if (o.symmetric) {
    if (W % 2 === 0) (W--, warnings.push(`Symmetric layout needs odd dimensions; using width ${W}.`));
    if (H % 2 === 0) (H--, warnings.push(`Symmetric layout needs odd dimensions; using height ${H}.`));
  }
  const pm = poolMap(inp.pool);
  const dl = new Deadline(inp.maxMs ?? 20000);
  const area = inp.mask ? maskArea(inp.mask) : undefined;
  let best: { b: GridBuilder; f: number } | null = null;
  for (let a = 0; a < inp.attempts; a++) {
    if (a > 0 && dl.hit()) break;
    const b = attempt(inp, o, new Rng((inp.rng.int(0x7fffffff) + a * 7919) >>> 0), W, H);
    if (!b.placed.length) continue;
    const f = fitnessOf(b.placed, b.intersections, b.filled, b.bboxArea(), inp, pm, !!o.compact || o.symmetric === true, area);
    if (!best || f > best.f) best = { b, f };
  }
  if (!best) return { layout: o.label, width: W, height: H, words: [], cells: Array.from({ length: H }, () => Array(W).fill('')), bars: [], warnings: [...warnings, 'No words could be placed.'], fitness: 0 };
  if (best.b.placed.length < Math.min(inp.targetWords, 6)) warnings.push(`Only ${best.b.placed.length} words fit — add more tracks, loosen the theme, or enlarge the grid.`);
  return { layout: o.label, width: W, height: H, words: best.b.placed, cells: best.b.toRows(), bars: [], warnings, fitness: best.f };
}

export const buildCompact = (inp: LayoutInput) => buildFreeform(inp, { compact: true, label: 'compact' });
export const buildFree = (inp: LayoutInput) => buildFreeform(inp, { label: 'freeform' });
export const buildSymmetric = (inp: LayoutInput) => buildFreeform(inp, { symmetric: true, compact: true, label: 'symmetric' });
export const buildShaped = (inp: LayoutInput) => buildFreeform(inp, { label: 'shaped' });
