import type { AlignResult, LrcLine } from '../types';
import { analyzeAudio, type Features } from './features';

/**
 * Preview alignment: where in the full song does the 30 s iTunes preview sit?
 * Slide the preview's vocal-activity mask + onset train along the lyric-timing "expected vocal" mask of the whole song
 * (step 0.25 s) and keep EVERY offset within 90 % of the best score (repeated choruses produce several peaks).
 */
export const GRID = 0.05; // seconds per analysis cell
export const STEP = 0.25; // offset step
export const HYP_FRACTION = 0.9;
const PREVIEW_LEN = 30;

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** expected vocal mask + line-onset train over the whole song at GRID resolution */
export function expectedFromLrc(lines: readonly LrcLine[], songSec: number) {
  const n = Math.ceil(songSec / GRID) + 2;
  const mask = new Float32Array(n);
  const onset = new Float32Array(n);
  for (const l of lines) {
    if (l.t < 0) continue;
    const words = Math.max(1, l.tokens.length);
    let end = l.end;
    if (!(end > l.t) || end - l.t >= 4) end = l.t + Math.min(6, Math.max(1.5, 0.4 * words + 0.5)); // gaps ≥ 4 s are silence
    end -= 0.3;
    for (let i = Math.max(0, Math.floor(l.t / GRID)); i < Math.min(n, Math.ceil(end / GRID)); i++) mask[i] = 1;
    const c = Math.round(l.t / GRID);
    for (let d = -4; d <= 4; d++) {
      const i = c + d;
      if (i >= 0 && i < n) onset[i] = Math.max(onset[i], Math.exp(-(d * d) / (2 * 1.5 * 1.5)));
    }
  }
  return { mask, onset };
}

interface Prefix { s: Float64Array; s2: Float64Array }
const prefix = (a: Float32Array): Prefix => {
  const s = new Float64Array(a.length + 1), s2 = new Float64Array(a.length + 1);
  for (let i = 0; i < a.length; i++) (s[i + 1] = s[i] + a[i], (s2[i + 1] = s2[i] + a[i] * a[i]));
  return { s, s2 };
};

/** Pearson correlation of preview series `a` (length n) against expected[off .. off+n) */
function corr(a: Float32Array, aMean: number, aVar: number, e: Float32Array, p: Prefix, off: number): number {
  const n = a.length;
  const sumE = p.s[off + n] - p.s[off];
  const sumE2 = p.s2[off + n] - p.s2[off];
  const eMean = sumE / n;
  const eVar = sumE2 / n - eMean * eMean;
  if (eVar < 1e-6 || aVar < 1e-9) return 0;
  let dot = 0;
  for (let i = 0; i < n; i++) dot += a[i] * e[off + i];
  const cov = dot / n - aMean * eMean;
  return cov / Math.sqrt(aVar * eVar);
}

const stats = (a: Float32Array) => {
  let m = 0;
  for (const v of a) m += v;
  m /= Math.max(1, a.length);
  let v = 0;
  for (const x of a) v += (x - m) ** 2;
  return { mean: m, variance: v / Math.max(1, a.length) };
};

export interface AlignDebug { scores: Float32Array; features: Features }

export function alignFeatures(f: Features, lines: readonly LrcLine[], songDurationSec: number): AlignResult & { _scores?: Float32Array } {
  const empty: AlignResult = { offsets: [], confidence: 0, linesInPreview: [] };
  const timed = lines.filter((l) => l.t >= 0);
  if (timed.length < 4 || f.frames < 100) return empty;
  const previewSec = Math.min(PREVIEW_LEN, f.frames * f.hop);
  const songSec = Math.max(songDurationSec, timed[timed.length - 1].end, previewSec);
  const n = Math.round(previewSec / GRID);
  // preview series at GRID resolution (frames are 0.04998 s: nearest-frame resample)
  const A = new Float32Array(n), O = new Float32Array(n);
  const peakSet = new Set(f.vocalPeaks);
  for (let i = 0; i < n; i++) {
    const fi = Math.min(f.frames - 1, Math.round((i * GRID) / f.hop));
    A[i] = f.mask[fi];
  }
  for (const pk of peakSet) {
    const c = Math.round((pk * f.hop) / GRID);
    for (let d = -4; d <= 4; d++) if (c + d >= 0 && c + d < n) O[c + d] = Math.max(O[c + d], Math.exp(-(d * d) / (2 * 1.5 * 1.5)));
  }
  const exp = expectedFromLrc(timed, songSec);
  const pm = prefix(exp.mask), po = prefix(exp.onset);
  const sa = stats(A), so = stats(O);
  const maxOff = Math.max(0, songSec - previewSec);
  const steps = Math.floor(maxOff / STEP) + 1;
  const scores = new Float32Array(steps);
  const per = Math.round(STEP / GRID);
  for (let k = 0; k < steps; k++) {
    const off = k * per;
    if (off + n > exp.mask.length) break;
    scores[k] = 0.7 * corr(A, sa.mean, sa.variance, exp.mask, pm, off) + 0.3 * corr(O, so.mean, so.variance, exp.onset, po, off);
  }
  let best = 0;
  for (let k = 1; k < steps; k++) if (scores[k] > scores[best]) best = k;
  const peak = scores[best];
  if (!(peak > 0.05)) return { ...empty, _scores: scores };
  // local maxima (±2 s) within HYP_FRACTION of the peak = hypotheses; best first
  const w = Math.round(2 / STEP);
  const hyps: number[] = [];
  const isLocalMax = (k: number) => {
    for (let j = Math.max(0, k - w); j <= Math.min(steps - 1, k + w); j++) if (scores[j] > scores[k] || (scores[j] === scores[k] && j < k)) return false;
    return true;
  };
  for (let k = 0; k < steps; k++) if (scores[k] >= HYP_FRACTION * peak && isLocalMax(k)) hyps.push(k);
  hyps.sort((a, b) => scores[b] - scores[a]);
  // best score outside every hypothesis neighbourhood (±3 s)
  let nonHyp = 0;
  for (let k = 0; k < steps; k++) {
    if (hyps.some((h) => Math.abs(h - k) * STEP <= 3)) continue;
    nonHyp = Math.max(nonHyp, scores[k]);
  }
  let conf = 0.6 * clamp01(peak / 0.4) + 0.4 * clamp01((peak - nonHyp) / 0.1);
  conf *= 1 / (1 + 0.15 * (hyps.length - 1));
  const offsets = hyps.map((k) => +(k * STEP).toFixed(2));
  const o0 = offsets[0];
  const linesInPreview = timed
    .filter((l) => l.t - o0 < previewSec && l.end - o0 > 0)
    .map((l) => ({ text: l.text, start: +Math.max(0, l.t - o0).toFixed(2), end: +Math.min(previewSec, l.end - o0).toFixed(2) }));
  const vocalMask: number[] = [];
  for (let i = 0; i < n; i += per) vocalMask.push(A[i]);
  const onsetDensity: number[] = [];
  for (let s = 0; s < Math.ceil(previewSec); s++) {
    let c = 0;
    for (const pk of f.peaks) if (pk * f.hop >= s && pk * f.hop < s + 1) c++;
    onsetDensity.push(Math.min(1, c / 6));
  }
  return { offsets, confidence: +conf.toFixed(3), linesInPreview, vocalMask, onsetDensity, _scores: scores };
}

/** PCM (mono Float32 at `sampleRate`) + synced lines → AlignResult. Signature matches sources' AlignFn. */
export function alignPreview(pcm: Float32Array, sampleRate: number, lines: LrcLine[], songDurationSec: number): AlignResult {
  const { _scores, ...r } = alignFeatures(analyzeAudio(pcm, sampleRate), lines, songDurationSec);
  void _scores;
  return r;
}
