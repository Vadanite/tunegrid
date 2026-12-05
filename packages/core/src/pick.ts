import type { Track } from './types';
import { Rng } from './rng';
import { parseTheme } from './theme/parse';
import { applyTheme, makeEngine } from './theme/score';

/**
 * Which songs get matched on Apple Music (the slow, rate-limited step) when the library is bigger than the number the user asked
 * for: a **seeded random** sample of the whole library. If the theme has free-text terms, songs that match it by title / artist /
 * album / genre come first (random order inside each score), so a themed puzzle still finds its material.
 * Deterministic for a given library + theme + seed.
 */
/** `recent`: songs used by recent puzzles, most recent first; inside every group they go after the others, oldest first (theme matches still come first) */
export function pickTracksForEnrichment(tracks: readonly Track[], theme: string, seed: number, recent: readonly string[] = []): Track[] {
  const eng = makeEngine(parseTheme(theme));
  const th = applyTheme(tracks, eng, 'loose'); // hard filters (artist:, genre:, year:, -word) still apply
  const rng = new Rng(seed >>> 0);
  const shuffled = rng.shuffle(th.tracks);
  const at = new Map<string, number>();
  recent.forEach((k, i) => at.has(k) || at.set(k, i));
  // stable sort keeps the random order among equal scores; recently used songs go last among equals
  const ordered = shuffled
    .map((t, i) => ({ t, i, s: eng.hasTerms ? (th.scores.get(t.key) ?? 0) : 0, r: at.has(t.key) ? recent.length - at.get(t.key)! : 0 }))
    .sort((a, b) => b.s - a.s || a.r - b.r || a.i - b.i)
    .map((x) => x.t);
  return balanceGroups(ordered, rng);
}

/** round-robin over lists: [a1,a2,a3],[b1] → a1,b1,a2,a3 */
export function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

/**
 * Even split: every pasted link / profile (`group`) gets an equal share, and inside a profile every playlist (`subgroup`) gets an
 * equal share of that profile's share. A group that runs out simply drops out; the rest continue evenly. The order inside each
 * group is preserved (theme matches first, then random). Songs without a group form one group.
 */
export function balanceGroups(ordered: Track[], rng: Rng): Track[] {
  const groups = new Map<string, Map<string, Track[]>>();
  for (const t of ordered) {
    const g = t.group ?? '';
    const sg = t.subgroup ?? '';
    const subs = groups.get(g) ?? groups.set(g, new Map()).get(g)!;
    (subs.get(sg) ?? subs.set(sg, []).get(sg)!).push(t);
  }
  const multi = groups.size > 1 || [...groups.values()].some((m) => m.size > 1);
  if (!multi) return ordered;
  const perGroup = [...groups.values()].map((subs) => interleave([...subs.values()]));
  // random group order (seeded) so no link always goes first when the limit is smaller than the number of links
  return interleave(rng.shuffle(perGroup));
}
