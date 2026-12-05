export type MaskPreset = 'circle' | 'vinyl' | 'heart' | 'diamond' | 'star' | 'note';
export const MASK_PRESETS: readonly MaskPreset[] = ['circle', 'vinyl', 'heart', 'diamond', 'star', 'note'];

/** Procedural masks for any W×H. true = cell may hold letters. */
export function presetMask(preset: MaskPreset, W: number, H: number): boolean[][] {
  const m: boolean[][] = [];
  for (let r = 0; r < H; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < W; c++) {
      // normalised coordinates in [-1, 1], y up
      const x = ((c + 0.5) / W) * 2 - 1;
      const y = 1 - ((r + 0.5) / H) * 2;
      row.push(inside(preset, x, y));
    }
    m.push(row);
  }
  return m;
}

function inside(p: MaskPreset, x: number, y: number): boolean {
  switch (p) {
    case 'circle':
      return x * x + y * y <= 1.0;
    case 'vinyl': {
      const d = x * x + y * y;
      return d <= 1.0 && d >= 0.04; // record with a centre hole
    }
    case 'diamond':
      return Math.abs(x) + Math.abs(y) <= 1.02;
    case 'heart': {
      const xx = x * 1.25, yy = y * 1.25 - 0.15;
      return Math.pow(xx * xx + yy * yy - 1, 3) - xx * xx * yy * yy * yy <= 0;
    }
    case 'star': {
      // 5-point star polygon test via radius function
      const ang = Math.atan2(y, x);
      const r = Math.hypot(x, y);
      const k = 5;
      const a = ((ang - Math.PI / 2) % ((2 * Math.PI) / k) + (2 * Math.PI) / k) % ((2 * Math.PI) / k);
      const t = Math.abs(a - Math.PI / k) / (Math.PI / k); // 0 at tip direction .. 1 in the valley
      const rMax = 1.0 - 0.62 * (1 - t) * 0 - 0.5 * t; // tips at 1.0, valleys at 0.5
      return r <= rMax + 0.05;
    }
    case 'note': {
      // beamed eighth-note pair: two heads, two stems, a beam
      const head = (cx: number, cy: number) => ((x - cx) / 0.38) ** 2 + ((y - cy) / 0.26) ** 2 <= 1;
      const stem = (cx: number) => Math.abs(x - cx) <= 0.07 && y >= -0.55 && y <= 0.75;
      const beam = y >= 0.55 && y <= 0.82 && x >= -0.43 && x <= 0.57;
      return head(-0.5, -0.62) || head(0.5, -0.52) || stem(-0.36) || stem(0.64 - 0.08) || beam;
    }
  }
}

/** Custom ASCII mask: '#', 'X', 'x', '*', 'O' or 'o' = allowed; anything else (space, '.', '_') = not. Resampled to W×H. */
export function asciiMask(text: string, W: number, H: number): boolean[][] | null {
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  if (!lines.length) return null;
  const sw = Math.max(...lines.map((l) => l.length));
  const sh = lines.length;
  const m: boolean[][] = [];
  let any = false;
  for (let r = 0; r < H; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < W; c++) {
      const sr = Math.min(sh - 1, Math.floor(((r + 0.5) / H) * sh));
      const sc = Math.min(sw - 1, Math.floor(((c + 0.5) / W) * sw));
      const ch = lines[sr][sc] ?? ' ';
      const on = /[#Xx*Oo]/.test(ch);
      any = any || on;
      row.push(on);
    }
    m.push(row);
  }
  return any ? m : null;
}

export function maskArea(m: boolean[][]): number {
  let n = 0;
  for (const r of m) for (const v of r) if (v) n++;
  return n;
}
