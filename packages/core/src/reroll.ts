import type { Clip, EnrichedTrack, Entry, Puzzle } from './types';
import { Rng, hashString } from './rng';
import { presentationDelta, profileFor } from './difficulty';
import { planClip, sameArtistIndex } from './clips/select';
import { clueOptions, ladderFor, tagKind } from './clues/select';
import { TEMPLATES, type ClueCtx } from './clues/templates';
import { estimatePuzzle } from './difficulty';

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

function ctxFor(p: Puzzle, e: Entry, byKey: Map<string, EnrichedTrack>, tracks: readonly EnrichedTrack[], rng: Rng, multiplayer: boolean): ClueCtx | null {
  const t = byKey.get(e.sourceTrackKey);
  if (!t) return null;
  const sa = sameArtistIndex(tracks);
  return {
    cand: {
      id: `${e.kind}:${e.answer}:${t.key}`, answer: e.answer, display: e.display, enumeration: e.enumeration, kind: e.kind,
      trackKey: t.key, themeScore: 0, familiarity: 0.5, estDifficulty: e.estDifficulty, giveawayTokens: e.giveawayTokens, owner: e.owner,
      category: e.kind === 'CATEGORY' ? e.clue.anchors.find((a) => a.startsWith('cat:'))?.slice(4) : undefined,
    },
    track: t,
    swapped: !!e.clip.swapped,
    clip: e.clip,
    artistTracks: sa(t),
    rank: t.sourceRank + 1,
    multiplayer,
    rng,
  };
}

/** Another valid clue for the same entry (different template if possible; avoids anchors used by crossing entries). */
export function rerollClue(p: Puzzle, entryId: string, tracks: readonly EnrichedTrack[], salt: number): Puzzle {
  const byKey = new Map(tracks.map((t) => [t.key, t]));
  const i = p.entries.findIndex((e) => e.id === entryId);
  if (i < 0) return p;
  const e = p.entries[i];
  const rng = new Rng(hashString(`${p.seed}|reroll-clue|${e.id}|${salt}`));
  const owners = new Set(p.entries.map((x) => x.owner));
  const ctx = ctxFor(p, e, byKey, tracks, rng, owners.size > 1);
  if (!ctx) return p;
  // anchors of crossing entries
  const cross = new Set<string>();
  for (const o of p.entries) {
    if (o.id === e.id) continue;
    const shares = [...Array(o.answer.length).keys()].some((k) => {
      const [r, c] = o.dir === 'ACROSS' ? [o.row, o.col + k] : [o.row + k, o.col];
      return e.dir === 'ACROSS' ? r === e.row && c >= e.col && c < e.col + e.answer.length : c === e.col && r >= e.row && r < e.row + e.answer.length;
    });
    if (shares) for (const a of o.clue.anchors) cross.add(a);
  }
  let opts = clueOptions(ctx).filter((o) => o.template.id !== e.clue.template && o.text !== e.clue.text);
  const noClash = opts.filter((o) => !o.anchors.some((a) => cross.has(a)));
  if (noClash.length) opts = noClash;
  if (!opts.length) return p;
  const tierPos = profileFor(p.difficulty.target).tierPos;
  const pick = rng.weighted(opts, (o) => o.template.weight * Math.exp(-Math.abs(o.template.tier - tierPos) * 1.3));
  const entries = p.entries.slice();
  const base = e.estDifficulty - presentationDelta(TEMPLATES.find((t) => t.id === e.clue.template)?.tier ?? 1, e.clip.durationSec, e.clip.kind);
  const est = clamp(base + presentationDelta(pick.template.tier, e.clip.durationSec, e.clip.kind), 1, 10);
  entries[i] = { ...e, estDifficulty: +est.toFixed(2), clue: { text: tagKind(pick.text, ctx.cand), template: pick.template.id, hintLadder: ladderFor(ctx, tagKind(pick.text, ctx.cand)), anchors: pick.anchors } };
  return { ...p, entries, difficulty: { ...p.difficulty, estimated: +estimatePuzzle(entries).toFixed(2) } };
}

/** Another safe clip window (or same-artist swap) for the same entry. */
export function rerollClip(p: Puzzle, entryId: string, tracks: readonly EnrichedTrack[], salt: number): Puzzle {
  const byKey = new Map(tracks.map((t) => [t.key, t]));
  const i = p.entries.findIndex((e) => e.id === entryId);
  if (i < 0) return p;
  const e = p.entries[i];
  const t = byKey.get(e.sourceTrackKey);
  if (!t) return p;
  const profile = profileFor(p.difficulty.target);
  const sa = sameArtistIndex(tracks);
  let best: { plan: NonNullable<ReturnType<typeof planClip>> } | null = null;
  for (let k = 0; k < 6; k++) {
    const rng = new Rng(hashString(`${p.seed}|reroll-clip|${e.id}|${salt}|${k}`));
    const cand = {
      id: e.id, answer: e.answer, display: e.display, enumeration: e.enumeration, kind: e.kind, trackKey: t.key, themeScore: 0, familiarity: 0.5,
      estDifficulty: e.estDifficulty, giveawayTokens: e.giveawayTokens, owner: e.owner,
      lyricRef: undefined as undefined,
    };
    const plan = planClip(cand, t, profile, rng, { sameArtist: sa });
    if (plan && (plan.clip.startSec !== e.clip.startSec || plan.clip.durationSec !== e.clip.durationSec || plan.audioTrackKey !== e.audio.trackKey)) {
      best = { plan };
      break;
    }
  }
  if (!best) return p;
  const audioTrack = byKey.get(best.plan.audioTrackKey) ?? t;
  const clip: Clip = best.plan.clip;
  const entries = p.entries.slice();
  entries[i] = {
    ...e,
    clip,
    audio: { trackKey: audioTrack.key, itunesId: audioTrack.itunes.id, previewUrl: audioTrack.itunes.previewUrl, artworkUrl: audioTrack.itunes.artworkUrl, title: audioTrack.itunes.title || audioTrack.title, artist: audioTrack.itunes.artist || audioTrack.artists[0] },
  };
  return { ...p, entries };
}
