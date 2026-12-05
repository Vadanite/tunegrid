import type { AlignResult, Candidate, Clip, ClipKind, EnrichedTrack, LrcLine } from '../types';
import type { Rng } from '../rng';
import type { DifficultyProfile } from '../difficulty';
import { detectRepeats, parsePlain } from '../lrc';
import { primaryArtist } from '../normalize';
import { lineHasGiveaway, tokensHaveGiveaway, toSet } from '../giveaway';

/** Alignment confidence below this → treated as unaligned (safe fallbacks). Conservative until S1 is labelled. */
export const CONF_THRESHOLD = 0.75;
/** Previews are 30 s; keep every window inside the first 29 s so a slightly short preview never cuts a clip off. */
const PREVIEW = 29;

export interface ClipContext {
  /** other repertoire tracks by the same primary artist (excluding the given one) */
  sameArtist(t: EnrichedTrack): EnrichedTrack[];
  confThreshold?: number;
  /** giveaway stems of OTHER chosen answers from the same song (soft penalty) */
  otherTokens?(trackKey: string): ReadonlySet<string>;
  /** time ranges of a song's preview the user flagged as giving the answer away: no clip may overlap them */
  avoid?(trackKey: string): Interval[];
}

/** a user report "this clip / hint gives the answer away": only that window of the song and that exact clue are avoided */
export interface LeakFlag {
  /** track whose preview was playing */
  trackKey: string;
  start: number;
  end: number;
  answer: string;
  /** the clue text shown with it */
  clue: string;
}

/** flagged windows are widened a little: the sung line usually continues around the part that was heard */
export const FLAG_MARGIN = 2.5;
export function avoidIntervals(flags: readonly LeakFlag[] | undefined): (trackKey: string) => Interval[] {
  const by = new Map<string, Interval[]>();
  for (const f of flags ?? []) (by.get(f.trackKey) ?? by.set(f.trackKey, []).get(f.trackKey)!).push([f.start - FLAG_MARGIN, f.end + FLAG_MARGIN]);
  return (k) => by.get(k) ?? [];
}

export interface ClipPlan {
  clip: Clip;
  /** track whose preview is played (differs from the answer's track on a swap) */
  audioTrackKey: string;
}

export type Interval = [number, number];

const allLines = (t: EnrichedTrack): LrcLine[] => (t.lyrics?.synced?.length ? t.lyrics.synced : t.lyrics?.plain ? parsePlain(t.lyrics.plain) : []);

/** Do the track's lyrics (any line, timed or not) contain a giveaway token? `null` when lyrics are unknown. */
export function lyricsMention(t: EnrichedTrack, g: ReadonlySet<string>): boolean | null {
  if (t.lyrics?.instrumental) return false;
  const lines = allLines(t);
  if (!lines.length) return null;
  return lines.some((l) => lineHasGiveaway(l.tokens, g));
}

/**
 * The synced lyrics must not be missing lines that contain a giveaway token: if the plain lyrics have MORE such lines than the timed
 * ones (e.g. repeated choruses left out of the LRC), an untimed line could sit inside any window — so alignment cannot be trusted.
 */
export function syncedCoversToken(t: EnrichedTrack, g: ReadonlySet<string>): boolean {
  const plain = t.lyrics?.plain;
  const synced = t.lyrics?.synced;
  if (!plain || !synced?.length) return true;
  const count = (lines: readonly { tokens: readonly string[] }[]) => lines.filter((l) => lineHasGiveaway(l.tokens, g)).length;
  return count(parsePlain(plain)) <= count(synced);
}

export function mergeIntervals(iv: Interval[]): Interval[] {
  const s = iv.slice().sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const x of s) {
    const last = out[out.length - 1];
    if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
    else out.push([x[0], x[1]]);
  }
  return out;
}

/**
 * Forbidden preview-relative intervals: for EVERY alignment hypothesis, every lyric line containing a giveaway
 * token, padded by `pad` seconds (absorbs the 1 s timing resolution and line-timestamp error).
 */
export function forbiddenIntervals(lines: readonly LrcLine[], g: ReadonlySet<string>, offsets: readonly number[], pad: number): Interval[] {
  const iv: Interval[] = [];
  for (const h of offsets) {
    for (const l of lines) {
      if (l.t < 0) continue;
      if (lineHasGiveaway(l.tokens, g)) iv.push([l.t - h - pad, l.end - h + pad]);
    }
  }
  return mergeIntervals(iv);
}

export const overlaps = (iv: Interval[], a: number, b: number) => iv.some(([x, y]) => a < y && b > x);

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

function durationOrder(profile: DifficultyProfile, rng: Rng): number[] {
  const pref = profile.clipDurations.slice();
  // mostly the first preference, sometimes the second/third (variety)
  const first = rng.weighted(pref.map((d, i) => ({ d, w: [0.6, 0.3, 0.1][i] ?? 0.05 })), (x) => x.w).d;
  const rest = pref.filter((d) => d !== first);
  const shorter = [10, 6, 3, 2, 1].filter((d) => !pref.includes(d) && d < first);
  return [first, ...rest, ...shorter];
}

interface WindowCtx {
  vocal: number[]; // 0/1 per 0.25 s
  onset: number[]; // per second density
  lines: LrcLine[];
  best: number; // best offset hypothesis
  chorus: Set<number>;
  previewSec: number;
}

const vocalFrac = (w: WindowCtx, a: number, b: number): number => {
  if (!w.vocal.length) return 0.5;
  let s = 0, n = 0;
  for (let i = Math.floor(a / 0.25); i < Math.ceil(b / 0.25) && i < w.vocal.length; i++) (s += w.vocal[i], n++);
  return n ? s / n : 0;
};
const onsetMean = (w: WindowCtx, a: number, b: number): number => {
  if (!w.onset.length) return 0.3;
  let s = 0, n = 0;
  for (let i = Math.floor(a); i < Math.ceil(b) && i < w.onset.length; i++) (s += w.onset[i], n++);
  return n ? s / n : 0;
};

function chorusFrac(w: WindowCtx, a: number, b: number, g: ReadonlySet<string>): number {
  let tot = 0, ch = 0;
  w.lines.forEach((l, i) => {
    const s = Math.max(a, l.t - w.best), e = Math.min(b, l.end - w.best);
    if (e <= s) return;
    tot += e - s;
    if (w.chorus.has(i) && !lineHasGiveaway(l.tokens, g)) ch += e - s;
  });
  return tot > 0 ? ch / (b - a) : 0;
}

function crossPenalty(w: WindowCtx, a: number, b: number, other?: ReadonlySet<string>): number {
  if (!other || !other.size) return 0;
  let p = 0;
  for (const l of w.lines) {
    const s = Math.max(a, l.t - w.best), e = Math.min(b, l.end - w.best);
    if (e > s && lineHasGiveaway(l.tokens, other)) p += 0.3;
  }
  return p;
}

function windowCtx(t: EnrichedTrack): WindowCtx | null {
  const an = t.clipAnalysis;
  const lines = t.lyrics?.synced ?? [];
  if (!an || !an.offsets.length || !lines.length) return null;
  const { chorus } = detectRepeats(lines);
  return {
    vocal: an.vocalMask ?? [],
    onset: an.onsetDensity ?? [],
    lines,
    best: an.offsets[0],
    chorus,
    previewSec: an.vocalMask?.length ? Math.min(PREVIEW, an.vocalMask.length * 0.25) : PREVIEW,
  };
}

/** The line index (and preview-relative start) where a LYRIC candidate's word sits, under the best hypothesis. */
function answerLine(c: Candidate, w: WindowCtx): { start: number; end: number } | null {
  if (c.lyricRef) {
    const l = w.lines[c.lyricRef.lineIndex];
    if (l) return { start: l.t - w.best, end: l.end - w.best };
  }
  return null;
}

function kindFor(c: Candidate): ClipKind {
  switch (c.kind) {
    case 'TITLE':
    case 'ALBUM':
      return 'NAME_THAT_TUNE';
    case 'ARTIST':
      return 'WHO_SINGS';
    case 'LYRIC':
      return c.lyricRef && c.lyricRef.tokenIndex <= 1 ? 'FINISH_THE_LYRIC' : 'CONTEXT';
    default:
      return 'CONTEXT';
  }
}

/** Aligned planning: pick the best window avoiding the union of forbidden intervals. */
/** the part of a timed line that is really sung (long gaps after a line are silence/instrumental, not "line continues") */
const effEnd = (l: LrcLine): number => {
  const words = Math.max(1, l.tokens.length);
  const end = !(l.end > l.t) || l.end - l.t >= 4 ? l.t + Math.min(6, Math.max(1.5, 0.4 * words + 0.5)) : l.end;
  return end - 0.3;
};

/**
 * Local consistency check of the chosen window under the best hypothesis: where the timed lyrics say "someone sings" the audio's
 * vocal activity must say so too (and vice versa). A window where they disagree means the alignment is probably wrong around
 * there, so it is rejected — this is what catches a misplaced preview even when the global confidence looked fine.
 */
function windowAgrees(w: WindowCtx, a: number, b: number): boolean {
  if (!w.vocal.length) return true;
  let same = 0, n = 0;
  for (let i = Math.max(0, Math.floor((a - 1) / 0.25)); i < Math.min(w.vocal.length, Math.ceil((b + 1) / 0.25)); i++) {
    const t = i * 0.25 + w.best;
    const expected = w.lines.some((l) => t >= l.t && t < effEnd(l)) ? 1 : 0;
    if (expected === w.vocal[i]) same++;
    n++;
  }
  return n === 0 || same / n >= 0.8;
}

/** window fully inside timed sung lines under EVERY hypothesis (so no untimed intro / spoken tag / ad-lib region can be inside it) */
function windowCovered(w: WindowCtx, a: number, b: number, offsets: readonly number[]): boolean {
  for (const h of offsets) {
    const spans = w.lines.map((l) => [l.t - h, effEnd(l) - h] as [number, number]).filter(([x, y]) => y > x);
    let t = a;
    for (const [x, y] of spans.sort((p, q) => p[0] - q[0])) if (x <= t + 0.5 && y > t) t = y;
    if (t < b - 0.01) return false;
  }
  return true;
}

function planAligned(c: Candidate, t: EnrichedTrack, profile: DifficultyProfile, rng: Rng, ctx: ClipContext, forceContext = false, requireCoverage = false): ClipPlan | null {
  const w = windowCtx(t);
  const an = t.clipAnalysis as AlignResult;
  if (!w) return null;
  const g = toSet(c.giveawayTokens);
  const conf = an.confidence;
  const pad = 4.0 + 3.0 * Math.max(0, 0.9 - conf); // 4 s when sure, ~4.5 s at the confidence threshold
  const forb = forbiddenIntervals(w.lines, g, an.offsets, pad);
  forb.push(...(ctx.avoid?.(t.key) ?? []));
  const other = ctx.otherTokens?.(t.key);
  let kind = kindFor(c);
  const line = c.kind === 'LYRIC' ? answerLine(c, w) : null;
  if (forceContext || (kind === 'FINISH_THE_LYRIC' && !(line && line.start >= 5 && line.start <= w.previewSec))) kind = 'CONTEXT';
  const hookStyle = profile.clipStyle === 'hook' ? 1 : profile.clipStyle === 'mixed' ? 0.5 : -0.4;
  for (const D of durationOrder(profile, rng)) {
    if (D > w.previewSec) continue;
    let best: { s: number; score: number } | null = null;
    for (let s = 0; s + D <= w.previewSec; s++) {
      const a = s, b = s + D;
      if (overlaps(forb, a, b)) continue;
      if (!windowAgrees(w, a, b)) continue;
      if (requireCoverage && !windowCovered(w, a, b, an.offsets)) continue;
      if (kind === 'FINISH_THE_LYRIC' && line && b > line.start - 2.5) continue; // lead-in only: must end >= 1 s before the answer line
      const vf = vocalFrac(w, a, b);
      const cf = chorusFrac(w, a, b, g);
      let score: number;
      if (kind === 'WHO_SINGS') score = 2 * vf + 0.3 * cf;
      else if (kind === 'FINISH_THE_LYRIC' && line) score = 2 - Math.abs(line.start - 1.5 - b) * 0.4 + 0.3 * vf; // end ~1.5 s before the line
      else if (kind === 'NAME_THAT_TUNE') {
        const riff = vf < 0.3 ? (1 - vf) * onsetMean(w, a, b) : 0;
        score = hookStyle * 2 * cf + 0.5 * vf + 0.8 * riff + (hookStyle < 0 ? 0.6 * (vf < 0.4 ? 1 : 0) : 0);
      } else score = hookStyle * cf + 0.7 * vf;
      score -= crossPenalty(w, a, b, other);
      score += rng.next() * 0.05;
      if (!best || score > best.score) best = { s, score };
    }
    if (best) {
      const hyp = an.offsets.length;
      return {
        audioTrackKey: t.key,
        clip: { startSec: best.s, durationSec: D, kind, safeConfidence: +clamp01(conf * (hyp > 1 ? 0.95 : 1)).toFixed(2) },
      };
    }
  }
  if (kind === 'FINISH_THE_LYRIC') return planAligned(c, t, profile, rng, ctx, true, requireCoverage);
  return null;
}

/** Any window works (used where the answer provably does not occur in this track's lyrics). */
function planAnywhere(t: EnrichedTrack, kind: ClipKind, profile: DifficultyProfile, rng: Rng, conf: number, note: string, avoid: Interval[] = []): ClipPlan | null {
  const D = durationOrder(profile, rng)[0];
  const maxStart = PREVIEW - D;
  const w = windowCtx(t);
  let s = Math.round(maxStart * (0.15 + 0.5 * rng.next()));
  if (w && w.vocal.length && (kind === 'WHO_SINGS' || kind === 'NAME_THAT_TUNE')) {
    let best = -1;
    for (let x = 0; x <= maxStart; x++) {
      const v = vocalFrac(w, x, x + D) + rng.next() * 0.05;
      if (kind === 'WHO_SINGS' ? v > best : true) {
        if (v > best) (best = v, (s = x));
      }
    }
  }
  if (overlaps(avoid, s, s + D)) {
    // move to the nearest window that is clear of every flagged range
    let alt: number | null = null;
    for (let x = 0; x <= maxStart; x++) if (!overlaps(avoid, x, x + D) && (alt === null || Math.abs(x - s) < Math.abs(alt - s))) alt = x;
    if (alt === null) return null;
    s = alt;
  }
  return { audioTrackKey: t.key, clip: { startSec: s, durationSec: D, kind, safeConfidence: conf, note } };
}

/**
 * Safe clip planning (see PLAN.md "Clips that never give away the answer"):
 * 1. aligned & confident → multi-hypothesis forbidden windows
 * 2. else, answer provably absent from lyrics (or instrumental) → any window
 * 3. else, swap the audio to another same-artist track that is provably safe
 * 4. else null (caller demotes the candidate)
 */
export function planClip(c: Candidate, t: EnrichedTrack, profile: DifficultyProfile, rng: Rng, ctx: ClipContext): ClipPlan | null {
  const thr = ctx.confThreshold ?? CONF_THRESHOLD;
  const g = toSet(c.giveawayTokens);
  const an = t.clipAnalysis;
const isAligned = (x: EnrichedTrack) => {
    const a = x.clipAnalysis;
    return !!a && a.offsets.length > 0 && a.confidence >= thr && (x.lyrics?.synced?.length ?? 0) > 0 && syncedCoversToken(x, g);
  };
  const aligned = isAligned(t);
  if (c.kind === 'ARTIST') {
    // An artist's name is often spoken as a producer tag or ad-lib that the lyrics do not contain ("K/DA"), so text checks cannot
    // prove an artist clip safe. Only accept a confidently aligned window that lies entirely inside timed sung lines — from this
    // song or another song by the same artist — otherwise the artist is not used as an answer.
    for (const cand of [t, ...ctx.sameArtist(t).filter((o) => o.key !== t.key && o.itunes?.previewUrl)]) {
      if (!isAligned(cand)) continue;
      const p = planAligned(c, cand, profile, rng, ctx, false, true);
      if (p) {
        if (cand.key !== t.key) p.clip.swapped = true;
        return p;
      }
    }
    return null;
  }
  if (aligned) {
    const p = planAligned(c, t, profile, rng, ctx);
    if (p) return p;
  }
  const kind = kindFor(c);
  if (t.lyrics?.instrumental) return planAnywhere(t, 'INSTRUMENTAL', profile, rng, 0.95, 'instrumental track', ctx.avoid?.(t.key));
  const mention = lyricsMention(t, g);
  if (mention === false) return planAnywhere(t, kind, profile, rng, 0.85, 'answer not in lyrics', ctx.avoid?.(t.key));
  // No safe window in THIS song. Playing a different song by the same artist is not an option for title / lyric / category answers:
  // the clue points at this song, so a player would (reasonably) answer with the song they hear. Not used.
  return null;
}

/**
 * Opt-in ("allow clips I can't verify"): a window from the answer's OWN song when nothing could be proven. It may contain the
 * answer; it is always flagged so the UI shows "check by ear". Never used unless the user asked for it.
 */
export function unverifiedClip(c: Candidate, t: EnrichedTrack, profile: DifficultyProfile, rng: Rng, avoid: Interval[] = []): ClipPlan | null {
  return planAnywhere(t, kindFor(c), profile, rng, 0.2, 'UNSAFE (unverified): check by ear', avoid);
}

/**
 * Best-effort clip for a candidate with no *proven* safe clip, used only when the safe pool is too small. It needs an alignment
 * (even a low-confidence one) and returns null unless a 3 s window exists that stays well away from every giveaway line under
 * EVERY hypothesis (pad 3.5 s). Without any alignment there is nothing to go on, so the answer is simply not used.
 */
export function unsafeFallback(c: Candidate, t: EnrichedTrack, rng: Rng, avoid: Interval[] = []): ClipPlan | null {
  const w = windowCtx(t);
  const an = t.clipAnalysis;
  if (!w || !an || !an.offsets.length) return null;
  const forb = [...forbiddenIntervals(w.lines, toSet(c.giveawayTokens), an.offsets, 3.5), ...avoid];
  const D = 3;
  let best: { s: number; v: number } | null = null;
  for (let x = 0; x + D <= w.previewSec; x++) {
    if (overlaps(forb, x, x + D)) continue;
    const v = vocalFrac(w, x, x + D) + rng.next() * 0.02;
    if (!best || v < best.v) best = { s: x, v };
  }
  if (!best) return null;
  return { audioTrackKey: t.key, clip: { startSec: best.s, durationSec: D, kind: 'INSTRUMENTAL', safeConfidence: 0.3, note: 'UNSAFE fallback (low-confidence alignment): check by ear' } };
}

/**
 * Independent verification used by tests/bench: given the true offset, does the window contain any line with a
 * giveaway token? (Both the clip's own track lines and the answer's.)
 */
export function windowGivesAway(lines: readonly LrcLine[], g: ReadonlySet<string> | readonly string[], trueOffset: number, startSec: number, durationSec: number): boolean {
  const gs = toSet(g);
  const a = trueOffset + startSec, b = a + durationSec;
  return lines.some((l) => l.t >= 0 && l.end > a && l.t < b && tokensHaveGiveaway(l.tokens, gs));
}

export const sameArtistIndex = (tracks: readonly EnrichedTrack[]) => {
  const by = new Map<string, EnrichedTrack[]>();
  for (const t of tracks) {
    const k = primaryArtist(t.artists).toLowerCase();
    (by.get(k) ?? by.set(k, []).get(k)!).push(t);
  }
  return (t: EnrichedTrack) => by.get(primaryArtist(t.artists).toLowerCase())?.filter((o) => o.key !== t.key) ?? [];
};
