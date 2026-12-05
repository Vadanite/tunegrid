import type { Candidate, Direction } from '../types';

export interface PlacedWord {
  cand: Candidate;
  row: number;
  col: number;
  dir: Direction;
}

/**
 * Mutable grid honouring Crosstune's `Sa()` rules by construction:
 *  - a word's neighbours before/after are empty,
 *  - new letters have empty perpendicular neighbours (no accidental 2-letter runs),
 *  - overlaps are only perpendicular crossings with matching letters.
 * Everything is re-verified with detect() after generation.
 */
export class GridBuilder {
  readonly cells: string[];
  /** bit 1 = part of an across word, bit 2 = part of a down word */
  readonly dirs: Uint8Array;
  readonly mask?: Uint8Array;
  placed: PlacedWord[] = [];
  letters = new Map<string, number[]>();
  minR: number; maxR: number; minC: number; maxC: number;
  filled = 0;
  intersections = 0;

  constructor(readonly W: number, readonly H: number, mask?: boolean[][] | Uint8Array) {
    this.cells = new Array(W * H).fill('');
    this.dirs = new Uint8Array(W * H);
    if (mask) {
      this.mask = new Uint8Array(W * H);
      if (mask instanceof Uint8Array) this.mask.set(mask);
      else for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) this.mask[r * W + c] = mask[r][c] ? 1 : 0;
    }
    this.minR = H; this.maxR = -1; this.minC = W; this.maxC = -1;
  }

  clone(): GridBuilder {
    const g = new GridBuilder(this.W, this.H, this.mask);
    for (let i = 0; i < this.cells.length; i++) g.cells[i] = this.cells[i];
    g.dirs.set(this.dirs);
    g.placed = this.placed.slice();
    for (const [k, v] of this.letters) g.letters.set(k, v.slice());
    g.minR = this.minR; g.maxR = this.maxR; g.minC = this.minC; g.maxC = this.maxC;
    g.filled = this.filled; g.intersections = this.intersections;
    return g;
  }

  allowed(r: number, c: number): boolean {
    return r >= 0 && c >= 0 && r < this.H && c < this.W && (!this.mask || this.mask[r * this.W + c] === 1);
  }
  private empty(r: number, c: number): boolean {
    return r < 0 || c < 0 || r >= this.H || c >= this.W || this.cells[r * this.W + c] === '';
  }

  /** crossings (>= 0) if the word can be placed here, otherwise -1. Does not require a crossing. */
  check(word: string, r: number, c: number, dir: Direction): number {
    const dr = dir === 'DOWN' ? 1 : 0, dc = dir === 'ACROSS' ? 1 : 0;
    const n = word.length;
    const er = r + dr * (n - 1), ec = c + dc * (n - 1);
    if (!this.allowed(r, c) || !this.allowed(er, ec)) return -1;
    if (!this.empty(r - dr, c - dc) || !this.empty(er + dr, ec + dc)) return -1;
    const bit = dir === 'ACROSS' ? 1 : 2;
    let cross = 0;
    for (let i = 0; i < n; i++) {
      const rr = r + dr * i, cc = c + dc * i;
      if (!this.allowed(rr, cc)) return -1;
      const idx = rr * this.W + cc;
      const cur = this.cells[idx];
      if (cur !== '') {
        if (cur !== word[i]) return -1;
        if (this.dirs[idx] & bit) return -1; // collinear overlap
        cross++;
      } else {
        // perpendicular neighbours must be empty
        if (dir === 'ACROSS') {
          if (!this.empty(rr - 1, cc) || !this.empty(rr + 1, cc)) return -1;
        } else if (!this.empty(rr, cc - 1) || !this.empty(rr, cc + 1)) return -1;
      }
    }
    // a word lying entirely on existing letters would be a duplicate/overlap
    if (cross === n) return -1;
    return cross;
  }

  place(cand: Candidate, r: number, c: number, dir: Direction): void {
    const dr = dir === 'DOWN' ? 1 : 0, dc = dir === 'ACROSS' ? 1 : 0;
    const bit = dir === 'ACROSS' ? 1 : 2;
    const word = cand.answer;
    for (let i = 0; i < word.length; i++) {
      const rr = r + dr * i, cc = c + dc * i;
      const idx = rr * this.W + cc;
      if (this.cells[idx] === '') {
        this.cells[idx] = word[i];
        const a = this.letters.get(word[i]);
        if (a) a.push(idx);
        else this.letters.set(word[i], [idx]);
        this.filled++;
      } else this.intersections++;
      this.dirs[idx] |= bit;
      this.minR = Math.min(this.minR, rr); this.maxR = Math.max(this.maxR, rr);
      this.minC = Math.min(this.minC, cc); this.maxC = Math.max(this.maxC, cc);
    }
    this.placed.push({ cand, row: r, col: c, dir });
  }

  bboxArea(): number {
    return this.maxR < 0 ? 0 : (this.maxR - this.minR + 1) * (this.maxC - this.minC + 1);
  }
  bboxAreaWith(word: string, r: number, c: number, dir: Direction): number {
    const er = dir === 'DOWN' ? r + word.length - 1 : r, ec = dir === 'ACROSS' ? c + word.length - 1 : c;
    const a = Math.min(this.minR, r), b = Math.max(this.maxR, er), x = Math.min(this.minC, c), y = Math.max(this.maxC, ec);
    return (b - a + 1) * (y - x + 1);
  }

  /** all valid placements of `word` that cross at least one existing letter */
  crossingPlacements(word: string): { r: number; c: number; dir: Direction; cross: number }[] {
    const out: { r: number; c: number; dir: Direction; cross: number }[] = [];
    const seen = new Set<number>();
    for (let i = 0; i < word.length; i++) {
      const cells = this.letters.get(word[i]);
      if (!cells) continue;
      for (const idx of cells) {
        const r0 = Math.floor(idx / this.W), c0 = idx % this.W;
        // a cell that only belongs to an across word can be crossed by a down word and vice versa
        const d = this.dirs[idx];
        if (!(d & 1)) {
          const r = r0, c = c0 - i; // across word through this cell
          const key = (r * this.W + c) * 2;
          if (c >= 0 && !seen.has(key)) {
            seen.add(key);
            const x = this.check(word, r, c, 'ACROSS');
            if (x > 0) out.push({ r, c, dir: 'ACROSS', cross: x });
          }
        }
        if (!(d & 2)) {
          const r = r0 - i, c = c0;
          const key = (r * this.W + c) * 2 + 1;
          if (r >= 0 && !seen.has(key)) {
            seen.add(key);
            const x = this.check(word, r, c, 'DOWN');
            if (x > 0) out.push({ r, c, dir: 'DOWN', cross: x });
          }
        }
      }
    }
    return out;
  }

  toRows(): string[][] {
    const rows: string[][] = [];
    for (let r = 0; r < this.H; r++) rows.push(this.cells.slice(r * this.W, (r + 1) * this.W));
    return rows;
  }
}

export function mirror(W: number, H: number, r: number, c: number, len: number, dir: Direction): { r: number; c: number } {
  const er = dir === 'DOWN' ? r + len - 1 : r, ec = dir === 'ACROSS' ? c + len - 1 : c;
  return { r: H - 1 - er, c: W - 1 - ec };
}
