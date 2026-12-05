// Pure-DSP features for the 30 s preview: vocal-activity envelope + onsets. No ML, no I/O.

export const FRAME = 1024; // 93 ms window so voice harmonics are resolved (hop stays 50 ms)
export const HOP = 551; // ≈ 50 ms at 11025 Hz
export const hopSec = (sr: number) => HOP * (sr / 11025) / sr; // used only with sr = 11025 → 0.04998 s

export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const HANN = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)));

export function median(arr: ArrayLike<number>, w: number): Float32Array {
  const n = arr.length;
  const out = new Float32Array(n);
  const h = w >> 1;
  const buf: number[] = [];
  for (let i = 0; i < n; i++) {
    buf.length = 0;
    for (let j = Math.max(0, i - h); j <= Math.min(n - 1, i + h); j++) buf.push(arr[j]);
    buf.sort((a, b) => a - b);
    out[i] = buf[buf.length >> 1];
  }
  return out;
}

export function otsu(values: ArrayLike<number>): number {
  const n = values.length;
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < n; i++) (mn = Math.min(mn, values[i]), (mx = Math.max(mx, values[i])));
  if (!(mx > mn)) return mx;
  const B = 64;
  const hist = new Array(B).fill(0);
  for (let i = 0; i < n; i++) hist[Math.min(B - 1, Math.floor(((values[i] - mn) / (mx - mn)) * B))]++;
  let sum = 0;
  for (let i = 0; i < B; i++) sum += i * hist[i];
  let wB = 0, sumB = 0, best = 0, thr = 0;
  for (let i = 0; i < B; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) ** 2;
    if (v > best) (best = v, (thr = i));
  }
  return mn + ((thr + 1) / B) * (mx - mn);
}

export interface Features {
  frames: number;
  hop: number; // seconds per frame
  /** smoothed vocal-likeness per frame, 0..1 */
  vocal: Float32Array;
  /** binarised vocal activity */
  mask: Uint8Array;
  /** spectral-flux onset strength per frame (0..1) */
  onset: Float32Array;
  /** onset peaks of the full-band spectral flux (frame indexes), used for instrumental riff density */
  peaks: number[];
  /** peaks of the rising edge of the vocal envelope, drums-robust, used for alignment to line starts */
  vocalPeaks: number[];
  /** loudness per frame in dB (relative) */
  db: Float32Array;
}

export function analyzeAudio(pcm: Float32Array, sr = 11025): Features {
  const hop = HOP / sr;
  const frames = Math.max(0, Math.floor((pcm.length - FRAME) / HOP) + 1);
  const re = new Float64Array(FRAME), im = new Float64Array(FRAME);
  const binHz = sr / FRAME;
  const lo = Math.max(1, Math.round(200 / binHz));
  const hi = Math.min(FRAME / 2 - 1, Math.round(3800 / binHz));
  const raw = new Float32Array(frames);
  const flux = new Float32Array(frames);
  const db = new Float32Array(frames);
  let prev: Float64Array | null = null;
  let maxDb = -Infinity;
  for (let f = 0; f < frames; f++) {
    const off = f * HOP;
    for (let i = 0; i < FRAME; i++) (re[i] = pcm[off + i] * HANN[i], (im[i] = 0));
    fft(re, im);
    const mag = new Float64Array(FRAME / 2);
    let E = 0, Eb = 0, logSum = 0, arith = 0, nb = 0;
    for (let k = 1; k < FRAME / 2; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
      const p = mag[k] * mag[k];
      E += p;
      if (k >= lo && k <= hi) {
        Eb += p;
        logSum += Math.log(mag[k] + 1e-9);
        arith += mag[k] + 1e-9;
        nb++;
      }
    }
    const flat = nb ? Math.exp(logSum / nb) / (arith / nb) : 1;
    const ratio = Eb / (E + 1e-12);
    const harm = Math.max(0, Math.min(1, 1 - flat * 1.3));
    db[f] = 10 * Math.log10(E + 1e-12);
    maxDb = Math.max(maxDb, db[f]);
    raw[f] = ratio * harm;
    if (prev) {
      let s = 0;
      for (let k = 2; k < 240; k++) s += Math.max(0, Math.log(1 + 10 * mag[k]) - Math.log(1 + 10 * prev[k]));
      flux[f] = s;
    }
    prev = mag;
  }
  // loudness gate: silence is not vocal
  for (let f = 0; f < frames; f++) {
    const g = Math.max(0, Math.min(1, (db[f] - (maxDb - 40)) / 18));
    raw[f] *= g;
  }
  const vocal = median(raw, 9);
  const thr = otsu(vocal);
  const mask = new Uint8Array(frames);
  // require a meaningful gap between classes, otherwise call it all-or-nothing by mean
  for (let f = 0; f < frames; f++) mask[f] = vocal[f] > thr ? 1 : 0;
  // onsets
  let mx = 0;
  for (let f = 0; f < frames; f++) mx = Math.max(mx, flux[f]);
  const onset = new Float32Array(frames);
  if (mx > 0) for (let f = 0; f < frames; f++) onset[f] = flux[f] / mx;
  let mean = 0;
  for (let f = 0; f < frames; f++) mean += onset[f];
  mean /= Math.max(1, frames);
  let sd = 0;
  for (let f = 0; f < frames; f++) sd += (onset[f] - mean) ** 2;
  sd = Math.sqrt(sd / Math.max(1, frames));
  const peaks: number[] = [];
  for (let f = 2; f < frames - 2; f++) {
    if (onset[f] > mean + 0.8 * sd && onset[f] >= onset[f - 1] && onset[f] > onset[f + 1] && onset[f] >= onset[f - 2] && onset[f] > onset[f + 2]) peaks.push(f);
  }
  // vocal-onset peaks: rising edge of the smoothed vocal envelope (robust against drums)
  const vOn = new Float32Array(frames);
  for (let f = 0; f < frames; f++) vOn[f] = Math.max(0, vocal[Math.min(frames - 1, f + 4)] - vocal[Math.max(0, f - 4)]);
  let vmax = 0;
  for (let f = 0; f < frames; f++) vmax = Math.max(vmax, vOn[f]);
  const vocalPeaks: number[] = [];
  for (let f = 1; f < frames - 1; f++) {
    if (vmax > 0 && vOn[f] > 0.35 * vmax && vOn[f] >= vOn[f - 1] && vOn[f] > vOn[f + 1]) {
      if (!vocalPeaks.length || f - vocalPeaks[vocalPeaks.length - 1] > 10) vocalPeaks.push(f);
    }
  }
  return { frames, hop, vocal, mask, onset, peaks, vocalPeaks, db };
}
