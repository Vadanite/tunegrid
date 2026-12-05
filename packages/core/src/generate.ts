import type { AnswerKind, Candidate, Clip, EnrichedTrack, Entry, LayoutKind, Puzzle } from './types';
import { Rng, hashString } from './rng';
import { primaryArtist } from './normalize';
import { detect, isConnected, wordKey } from './grid/detect';
import { buildCandidates } from './candidates';
import { parseTheme } from './theme/parse';
import { applyTheme, makeEngine, type Strictness } from './theme/score';
import { estimatePuzzle, presentationDelta, profileFor, targetFit, type DifficultyProfile } from './difficulty';
import { avoidIntervals, planClip, sameArtistIndex, unsafeFallback, unverifiedClip, type ClipPlan, type LeakFlag } from './clips/select';
import { assignClues, clueOptions } from './clues/select';
import { symbolCells } from './symbols';
import type { ClueCtx } from './clues/templates';
import { CROSSTUNE_MAX } from './export/crosstune';
import { recencyWeight } from './recent';
import { asciiMask, presetMask, type MaskPreset } from './grid/masks';
import type { LayoutInput, LayoutResult, PoolItem } from './grid/layouts/common';
import { buildCompact, buildFree, buildShaped, buildSymmetric } from './grid/layouts/freeform';
import { BLOCKED_DEFAULT_CAP, BLOCKED_MAX_CAP, buildBarred, buildBlocked } from './grid/layouts/blocked';

export interface GenerateSettings {
  seed: number;
  theme?: string;
  strictness?: Strictness;
  width: number;
  height: number;
  layout?: LayoutKind;
  maskPreset?: MaskPreset;
  customMask?: string;
  /** 1..10 */
  difficulty: number;
  kinds?: AnswerKind[];
  /** allow album titles as answers (default false: they are filtered out) */
  includeAlbums?: boolean;
  /** allow clips that could not be verified (from the answer's own song, flagged "check by ear"); default false */
  allowUnverified?: boolean;
  /** "this clip / hint gives the answer away" reports: that window of that preview and that exact clue are not used again (the song still is) */
  leakFlags?: readonly LeakFlag[];
  /** songs used by recent puzzles (`rememberSongs()`): answers from other songs are preferred whenever there are enough */
  recentTracks?: readonly string[];
  maxWords?: number;
  maxPerSong?: number;
  /** 15 in the extension, 32 on the website */
  maxSize?: number;
  /** player names for mixed / co-op quotas (omit for solo) */
  owners?: string[];
  title?: string;
  /** deterministic restarts of the layout search (default from grid size) */
  attempts?: number;
  /** blocked layout size cap (default 11, up to 15) */
  blockedCap?: number;
  /** trim freeform/compact grids to the bounding box (default true) */
  trim?: boolean;
  /** never prefill (e.g. exporting a puzzle already set to expert) */
  noPrefill?: boolean;
}

export class GenerateError extends Error {}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const DEFAULT_KINDS: AnswerKind[] = ['TITLE', 'ARTIST', 'LYRIC', 'CATEGORY'];

export function defaultMaxWords(w: number, h: number): number {
  return clamp(Math.round((w * h) / 7), 6, 150);
}

function poolWeight(c: Candidate, p: DifficultyProfile, target: number, themeActive: boolean): number {
  const fam = p.familiarityBias * c.familiarity + (1 - p.familiarityBias) * (1 - c.familiarity);
  let w = (p.kindMix[c.kind] ?? 1) * (0.25 + 1.5 * fam);
  const dl = c.answer.length - p.lengthTarget;
  w *= 0.25 + 0.75 * Math.exp(-(dl * dl) / (2 * 3.2 * 3.2));
  // the length cap is for words to work out (lyrics, categories, albums); a long title or name you know is still easy to give
  if (c.answer.length > p.maxLength && c.kind !== 'TITLE' && c.kind !== 'ARTIST') w *= 0.15;
  w *= 0.35 + 0.65 * targetFit(c.estDifficulty, target) * 1.6;
  if (themeActive) w *= 1 + 2.5 * c.themeScore;
  return Math.max(1e-4, w);
}

function buildMask(s: GenerateSettings, W: number, H: number): boolean[][] | undefined {
  if (s.layout !== 'shaped') return undefined;
  if (s.customMask) {
    const m = asciiMask(s.customMask, W, H);
    if (m) return m;
  }
  return presetMask(s.maskPreset ?? 'circle', W, H);
}

export interface GenerateDebug {
  candidates: number;
  pool: number;
  unsafe: number;
}

/** Orchestrator: enriched tracks + settings → Puzzle. Pure and deterministic for a given input (seeded). */
export function generate(tracksIn: readonly EnrichedTrack[], s: GenerateSettings, debug?: GenerateDebug, _excl: ReadonlySet<string> = new Set(), _depth = 0): Puzzle {
  const warnings: string[] = [];
  const maxSize = clamp(s.maxSize ?? 32, 4, 32);
  const W0 = clamp(Math.round(s.width), 4, maxSize);
  const H0 = clamp(Math.round(s.height), 4, maxSize);
  const layout: LayoutKind = s.layout ?? 'freeform';
  if (Math.round(s.width) !== W0 || Math.round(s.height) !== H0) warnings.push(`Grid size limited to 4–${maxSize} per side.`);
  const level = clamp(Math.round(s.difficulty), 1, 10);
  const profile = profileFor(level);
  const rng = new Rng(s.seed >>> 0);

  // ---- theme ----------------------------------------------------------------------------------------------------------
  const theme = parseTheme(s.theme ?? '');
  for (const e of theme.errors) warnings.push(`Theme: ${e}`);
  const engine = makeEngine(theme);
  const avoid = avoidIntervals(s.leakFlags);
  const bannedClues = new Set((s.leakFlags ?? []).map((x) => `${x.answer}|${x.clue}`));
  const th = applyTheme(tracksIn, engine, s.strictness ?? 'loose');
  if (th.warning) warnings.push(th.warning);
  const tracks = th.tracks as EnrichedTrack[];
  if (!tracks.length) throw new GenerateError('No tracks left after applying the theme filters.');
  const kinds = (theme.filters.kinds ?? s.kinds ?? DEFAULT_KINDS).filter((k) => !s.kinds || s.kinds.includes(k)).filter((k) => k !== 'ALBUM' || s.includeAlbums === true);
  if (!kinds.length) throw new GenerateError('No answer kinds selected.');

  // ---- candidates + pool ------------------------------------------------------------------------------------------------
  const maxLen = Math.max(W0, H0);
  const cands = buildCandidates(tracks, { kinds, maxLen, engine, trackScores: th.scores, seed: s.seed >>> 0 });
  // pasted links / profiles each get an equal share of the finished puzzle (the same rule used when picking songs to match)
  const groupOf = new Map(tracks.map((t) => [t.key, t.group ?? '']));
  const groupNames = [...new Set(tracks.map((t) => t.group ?? ''))];
  const balanceByGroup = !(s.owners && s.owners.length > 1) && groupNames.length > 1;
  if (balanceByGroup) for (const c of cands) c.owner = groupOf.get(c.trackKey) ?? '';
  if (cands.length < 4) throw new GenerateError('Not enough usable answers (need tracks with lyrics or matching titles/artists).');
  const themeActive = engine.hasTerms;
  const recentAt = new Map<string, number>();
  (s.recentTracks ?? []).forEach((k, i) => recentAt.has(k) || recentAt.set(k, i));
  // A song offers up to 5 lyric words but one title and one artist, so lyric words used to fill almost every puzzle (87–100 % of
  // answers in the clue audit) and their clues all read alike (H14, user request). Each song's candidates of one kind now share
  // that kind's weight, so the level's kind mix (more titles on easy levels, more lyrics on hard ones) is what decides.
  const perKind = new Map<string, number>();
  for (const c of cands) perKind.set(`${c.trackKey}|${c.kind}`, (perKind.get(`${c.trackKey}|${c.kind}`) ?? 0) + 1);
  const prelim = cands
    // seeded jitter (×0.5…×1.5): different seeds favour different answers/songs, the same seed always gives the same puzzle;
    // songs from recent puzzles are picked last
    .map((c) => ({ c, w: (poolWeight(c, profile, level, themeActive) / (perKind.get(`${c.trackKey}|${c.kind}`) ?? 1)) * (0.5 + hashString(`${s.seed}|j|${c.id}`) / 4294967296) * recencyWeight(recentAt.get(c.trackKey) ?? -1) }))
    .sort((a, b) => b.w - a.w || (a.c.id < b.c.id ? -1 : 1))
    .slice(0, 900);
  const byKey = new Map(tracks.map((t) => [t.key, t]));
  const sa = sameArtistIndex(tracks);
  const plans = new Map<string, ClipPlan | null>();
  // A candidate is usable only if (1) its clip is provably safe and (2) at least one *informative* clue template applies.
  // Vague answers (a lyric with no usable context, a category word with no context…) are dropped rather than given a vague clue.
  const ctxFor = (c: Candidate, plan: ClipPlan | null): ClueCtx => {
    const t = byKey.get(c.trackKey)!;
    return { cand: c, track: t, swapped: !!plan?.clip.swapped, clip: plan?.clip ?? { startSec: 0, durationSec: 6, kind: 'CONTEXT', safeConfidence: 1 }, artistTracks: sa(t), rank: t.sourceRank + 1, multiplayer: false, rng: new Rng(hashString(`${s.seed}|probe|${c.id}`)) };
  };
  const safePool: PoolItem[] = [];
  const riskyPool: PoolItem[] = [];
  for (const { c, w } of prelim) {
    if (_excl.has(c.id)) continue; // dropped in an earlier pass: its clue ended up generic
    const t = byKey.get(c.trackKey)!;
    const plan = planClip(c, t, profile, new Rng(hashString(`${s.seed}|${c.id}`)), { sameArtist: sa, avoid });
    if (plan) {
      if (!clueOptions(ctxFor(c, plan)).length) continue; // no informative clue → not used
      plans.set(c.id, plan);
      // lyric answers work best when the clip is the lead-in to the word (needs an aligned preview that contains it)
      const leadIn = c.kind === 'LYRIC' ? (plan.clip.kind === 'FINISH_THE_LYRIC' ? 2.2 : 0.5) : 1;
      safePool.push({ cand: c, weight: w * leadIn * (plan.clip.swapped ? 0.85 : 1), safe: true, audioKey: plan.audioTrackKey, artistKey: primaryArtist(t.artists).toLowerCase(), categoryKey: c.category });
    } else {
      const rr = new Rng(hashString(`${s.seed}|u|${c.id}`));
      const risky = unsafeFallback(c, t, rr, avoid(t.key)) ?? (s.allowUnverified ? unverifiedClip(c, t, profile, rr, avoid(t.key)) : null);
      if (risky && clueOptions(ctxFor(c, risky)).length) {
        plans.set(c.id, risky);
        riskyPool.push({ cand: c, weight: w * (s.allowUnverified ? 0.5 : 0.04), safe: false, audioKey: risky.audioTrackKey, artistKey: primaryArtist(t.artists).toLowerCase(), categoryKey: c.category });
      }
    }
  }
  // An answer without a provably safe clip is dropped (decided rule): best-effort clips, flagged "check by ear", are only used when the
  // user allowed them. They used to fill in whenever fewer than 12 safe answers existed, so small libraries got unverified clips.
  const pool: PoolItem[] = s.allowUnverified ? [...safePool, ...riskyPool] : safePool;
  const left = s.allowUnverified ? 0 : riskyPool.length;
  if (left) warnings.push(`${left} possible answer${left === 1 ? ' was' : 's were'} left out because no clip could be proven safe (the preview could not be matched to the lyrics closely enough).`);
  if (pool.length < 4)
    throw new GenerateError(
      `Only ${pool.length} answer${pool.length === 1 ? ' has' : 's have'} a provably safe clip — not enough for a puzzle${left ? ` (${left} more could not be proven safe)` : ''}. Add more songs: songs with synced lyrics work best.`,
    );
  if (pool.length < 12) warnings.push(`Only ${pool.length} answers have both a provably safe clip and an informative clue — the puzzle is small. Add more songs (songs with synced lyrics work best).`);
  if (debug) Object.assign(debug, { candidates: cands.length, pool: pool.length, unsafe: pool.filter((p) => !p.safe).length });

  // ---- layout --------------------------------------------------------------------------------------------------------------
  const owners = s.owners && s.owners.length > 1 ? s.owners : undefined;
  const target = Math.min(s.maxWords ?? defaultMaxWords(W0, H0), pool.length);
  const mask = buildMask({ ...s, layout }, W0, H0);
  const input: LayoutInput = {
    pool,
    width: W0,
    height: H0,
    rng: rng.fork(11),
    targetWords: target,
    targetDifficulty: level,
    crossingWeight: profile.crossingWeight,
    maxPerSong: s.maxPerSong ?? 1,
    ownerCap: owners ? Math.ceil((target / owners.length) * 1.2) : balanceByGroup ? Math.ceil((target / groupNames.length) * 1.15) : undefined,
    attempts: s.attempts ?? (W0 * H0 > 400 ? 5 : W0 * H0 > 150 ? 8 : 14),
    mask,
  };
  let res: LayoutResult;
  switch (layout) {
    case 'compact': res = buildCompact(input); break;
    case 'symmetric': res = buildSymmetric(input); break;
    case 'shaped': res = buildShaped(input); break;
    case 'blocked': res = buildBlocked(input, clamp(s.blockedCap ?? BLOCKED_DEFAULT_CAP, 7, BLOCKED_MAX_CAP)); break;
    case 'barred': res = buildBarred(input); break;
    default: res = buildFree(input);
  }
  warnings.push(...res.warnings);
  if (!res.words.length) throw new GenerateError('Could not place any words. ' + res.warnings.join(' '));

  // ---- trim (freeform / compact only) ---------------------------------------------------------------------------
  let cells = res.cells;
  let words = res.words.map((w) => ({ ...w }));
  let W = res.width, H = res.height;
  if ((res.layout === 'freeform' || res.layout === 'compact') && s.trim !== false) {
    let r0 = H, r1 = -1, c0 = W, c1 = -1;
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (cells[r][c]) (r0 = Math.min(r0, r), (r1 = Math.max(r1, r)), (c0 = Math.min(c0, c)), (c1 = Math.max(c1, c)));
    const nh = Math.max(4, r1 - r0 + 1), nw = Math.max(4, c1 - c0 + 1);
    const out = Array.from({ length: nh }, () => Array<string>(nw).fill(''));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out[r - r0][c - c0] = cells[r][c];
    cells = out;
    words = words.map((w) => ({ ...w, row: w.row - r0, col: w.col - c0 }));
    if (nw < W0 * 0.7 || nh < H0 * 0.7) warnings.push(`Only a ${nw}×${nh} grid was needed (asked ${W0}×${H0}); add more tracks or lower filters for a bigger puzzle.`);
    W = nw;
    H = nh;
  }

  // ---- invariants ---------------------------------------------------------------------------------------------------------
  const det = detect(cells, res.bars);
  const placedKeys = new Set(words.map((w) => wordKey({ word: w.cand.answer, direction: w.dir, row: w.row, col: w.col })));
  const detKeys = new Set(det.map(wordKey));
  if (placedKeys.size !== detKeys.size || [...placedKeys].some((k) => !detKeys.has(k))) {
    throw new GenerateError('Internal error: detected words differ from placed words.');
  }
  if (!isConnected(det)) warnings.push('Grid is not fully connected.');

  // ---- entries in Sa() order -------------------------------------------------------------------------------------------------
  const wordAt = new Map(words.map((w) => [wordKey({ word: w.cand.answer, direction: w.dir, row: w.row, col: w.col }), w]));
  const ordered = det.map((d) => wordAt.get(wordKey(d))!);
  const cellOwners = new Map<string, number[]>();
  ordered.forEach((w, i) => {
    for (let k = 0; k < w.cand.answer.length; k++) {
      const key = w.dir === 'ACROSS' ? `${w.row},${w.col + k}` : `${w.row + k},${w.col}`;
      (cellOwners.get(key) ?? cellOwners.set(key, []).get(key)!).push(i);
    }
  });
  const adjacency: number[][] = ordered.map(() => []);
  for (const o of cellOwners.values()) for (const a of o) for (const b of o) if (a !== b) adjacency[a].push(b);

  // soft cross-giveaway: re-plan clips knowing the other answers of the same song
  const tokensBySong = new Map<string, Map<string, Set<string>>>();
  for (const w of ordered) {
    const m = tokensBySong.get(w.cand.trackKey) ?? tokensBySong.set(w.cand.trackKey, new Map()).get(w.cand.trackKey)!;
    m.set(w.cand.id, new Set(w.cand.giveawayTokens));
  }
  const finalPlans: (ClipPlan | null)[] = ordered.map((w) => {
    const t = byKey.get(w.cand.trackKey)!;
    const others = new Set<string>();
    for (const [id, set] of tokensBySong.get(w.cand.trackKey) ?? []) if (id !== w.cand.id) for (const x of set) others.add(x);
    if (!others.size) return plans.get(w.cand.id) ?? null;
    return planClip(w.cand, t, profile, new Rng(hashString(`${s.seed}|${w.cand.id}`)), { sameArtist: sa, otherTokens: () => others, avoid }) ?? plans.get(w.cand.id) ?? null;
  });
  const clips: { plan: ClipPlan; unsafe: boolean }[] = ordered.map((w, i) => {
    const p = finalPlans[i];
    if (p) return { plan: p, unsafe: false };
    const t = byKey.get(w.cand.trackKey)!;
    warnings.push(`No provably safe clip for "${w.cand.display}" (${w.cand.kind}); using a 3 s instrumental-ish window — check by ear.`);
    const fb = unsafeFallback(w.cand, t, new Rng(hashString(`${s.seed}|u|${w.cand.id}`)), avoid(t.key));
    if (!fb) throw new GenerateError(`Internal error: no clip for ${w.cand.answer}`);
    return { plan: fb, unsafe: true };
  });

  const ctxs: ClueCtx[] = ordered.map((w, i) => {
    const t = byKey.get(w.cand.trackKey)!;
    const clip: Clip = clips[i].plan.clip;
    return {
      cand: w.cand,
      track: t,
      swapped: !!clip.swapped,
      clip,
      artistTracks: sa(t),
      rank: t.sourceRank + 1,
      multiplayer: !!owners,
      rng: new Rng(hashString(`${s.seed}|c|${w.cand.id}`)),
    };
  });
  const assigned = assignClues(ctxs, { profile, rng: rng.fork(23), adjacency, bannedClues });

  // numbering: row-major over entry start cells
  const starts = new Map<string, number>();
  const startKeys = [...new Set(ordered.map((w) => `${w.row},${w.col}`))].sort((a, b) => {
    const [ar, ac] = a.split(',').map(Number), [br, bc] = b.split(',').map(Number);
    return ar - br || ac - bc;
  });
  startKeys.forEach((k, i) => starts.set(k, i + 1));

  const entries: Entry[] = ordered.map((w, i) => {
    const t = byKey.get(w.cand.trackKey)!;
    const audioTrack = byKey.get(clips[i].plan.audioTrackKey) ?? t;
    const clip = clips[i].plan.clip;
    const tier = tierOf(assigned[i].clue.template);
    const est = clamp(w.cand.estDifficulty + presentationDelta(tier, clip.durationSec, clip.kind), 1, 10);
    return {
      id: `e${i}`,
      number: starts.get(`${w.row},${w.col}`)!,
      answer: w.cand.answer,
      display: w.cand.display,
      enumeration: w.cand.enumeration,
      kind: w.cand.kind,
      row: w.row,
      col: w.col,
      dir: w.dir,
      clue: assigned[i].clue,
      clip,
      audio: {
        trackKey: audioTrack.key,
        itunesId: audioTrack.itunes.id,
        previewUrl: audioTrack.itunes.previewUrl,
        artworkUrl: audioTrack.itunes.artworkUrl,
        title: audioTrack.itunes.title || audioTrack.title,
        artist: audioTrack.itunes.artist || audioTrack.artists[0],
      },
      sourceTrackKey: t.key,
      owner: w.cand.owner,
      estDifficulty: +est.toFixed(2),
      giveawayTokens: w.cand.giveawayTokens,
    };
  });

  // A lyric/category answer whose clue fell back to a generic label (e.g. its context line revealed another answer) is not acceptable:
  // generate again without those answers instead of showing a vague clue.
  const generic = entries.filter((e) => e.clue.template === 'fallback' && (e.kind === 'LYRIC' || e.kind === 'CATEGORY'));
  if (generic.length && _depth < 8) {
    return generate(tracksIn, s, debug, new Set([..._excl, ...generic.map((e) => `${e.kind}:${e.answer}:${e.sourceTrackKey}`)]), _depth + 1);
  }

  // ---- prefill (easier levels) -----------------------------------------------------------------------------------------
  const prefilled: string[] = [];
  if (!s.noPrefill && profile.prefillFraction > 0) {
    const letterCells: string[] = [];
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (cells[r][c]) letterCells.push(`${r},${c}`);
    const pr = rng.fork(31);
    const n = Math.round(profile.prefillFraction * letterCells.length);
    // prefer crossing cells: they help two entries at once
    const cross = letterCells.filter((k) => (cellOwners.get(k)?.length ?? 0) > 1);
    const pickFrom = pr.shuffle(cross.length >= n ? cross : letterCells);
    for (const k of pickFrom.slice(0, n)) prefilled.push(k);
    prefilled.sort((a, b) => {
      const [ar, ac] = a.split(',').map(Number), [br, bc] = b.split(',').map(Number);
      return ar - br || ac - bc;
    });
  }

  const p: Puzzle = {
    version: 1,
    seed: s.seed >>> 0,
    title: s.title ?? (s.theme?.trim() || ''),
    width: W,
    height: H,
    layout: res.layout,
    cells,
    bars: res.bars,
    prefilled,
    entries,
    difficulty: { target: level, estimated: +estimatePuzzle(entries).toFixed(2) },
    warnings: [...new Set(warnings)],
  };
  if (res.layout !== layout) p.layoutUsed = res.layout;
  const sym = symbolCells(cells, entries);
  if (Object.keys(sym).length) p.symbols = sym;
  if (W > CROSSTUNE_MAX || H > CROSSTUNE_MAX) p.warnings.push(`Larger than Crosstune's ${CROSSTUNE_MAX}×${CROSSTUNE_MAX} limit — cannot be exported there.`);
  return p;
}

const TIER_OF_TEMPLATE_CACHE = new Map<string, number>();
import { TEMPLATES } from './clues/templates';
function tierOf(id: string): number {
  if (!TIER_OF_TEMPLATE_CACHE.size) for (const t of TEMPLATES) TIER_OF_TEMPLATE_CACHE.set(t.id, t.tier);
  return TIER_OF_TEMPLATE_CACHE.get(id) ?? 2;
}
