import type { Candidate, Clue } from '../types';
import { answerLetters, cleanTitle, mainArtist, stem, tokenize } from '../normalize';
import type { Rng } from '../rng';
import type { DifficultyProfile } from '../difficulty';
import { KIND_LABEL, TEMPLATES, theNote, type ClueCtx, type Template } from './templates';
import { clueIsValid } from './validate';
import { allStems } from '../giveaway';
import { STOPWORDS } from '../../data/stopwords';

export interface ClueOption {
  template: Template;
  text: string;
  anchors: string[];
}

/** All valid clue options for one entry (template built, validated, giveaway-free). */
export function clueOptions(ctx: ClueCtx): ClueOption[] {
  const out: ClueOption[] = [];
  for (const t of TEMPLATES) {
    if (!t.kinds.includes(ctx.cand.kind)) continue;
    if (t.needsSameAudio && ctx.swapped) continue;
    let text: string | null = null;
    try {
      text = t.build(ctx);
    } catch {
      text = null;
    }
    if (!text) continue;
    text = text.replace(/\s{2,}/g, ' ').trim();
    const allowed = t.relax ? new Set(t.relax(ctx)) : null;
    const cand = allowed ? { ...ctx.cand, giveawayTokens: ctx.cand.giveawayTokens.filter((g) => !allowed.has(g)) } : ctx.cand;
    if (!clueIsValid(text, cand)) continue;
    out.push({ template: t, text, anchors: t.anchors(ctx).filter((a) => !/undefined/.test(a)) });
  }
  return out;
}

/**
 * Used only when no template produced a valid clue. Never vague: always names the song / artist and, for lyric words, the first letter.
 * Candidates are tried best first; the first one that passes validation wins.
 */
export function fallbackClue(ctx: ClueCtx, banned: (text: string) => boolean = () => false): ClueOption {
  const c = ctx.cand;
  const title = cleanTitle(ctx.track.title);
  const artist = mainArtist(ctx.track.artists);
  const first = c.answer[0];
  const titleOpts: string[] = [];
  const relaxed = c;
  const options: Record<string, string[]> = {
    LYRIC: [`By ${artist}: a word from "${title}"`],
    TITLE: [...titleOpts, `Song by ${artist}`, `${artist} song, starts with ${first}`],
    ARTIST: [`Artist of "${title}"`, `Artist, starts with ${first}`],
    ALBUM: [`${artist} album`, `Album with "${title}"`],
    CATEGORY: [`A ${c.category ?? 'thing'} in "${title}"`, `A ${c.category ?? "thing"} in a song by ${artist}`],
  };
  // a clue the player flagged as giving the answer away is skipped here too
  const text = (options[c.kind] ?? []).find((t) => !banned(t) && clueIsValid(t, t.includes('starting "') ? relaxed : c)) ?? `Starts with ${first}, ${c.answer.length} letters`;
  const template: Template = { id: 'fallback', kinds: [c.kind], tier: 1, anchors: () => ['t:' + title], weight: 1, build: () => text };
  return { template, text, anchors: ['t:' + title] };
}

/**
 * Every clue says what KIND of answer is wanted. Most templates already do ("Artist of …", "Album with …", "A colour: …", "Finish the
 * lyric: …"); the rest get a short label: "Song title: Tate McRae single, 2019", "Missing word: "…___…" (Artist)".
 * The label is skipped if it would itself give the answer away (e.g. an answer made of the word "title").
 */
export function tagKind(text: string, cand: Pick<Candidate, 'kind' | 'giveawayTokens' | 'answer' | 'display'>): string {
  // "The Faim" is the answer FAIM: say the "The" is left out (H9)
  const note = theNote(cand);
  if (note && !text.includes(note)) text = `${text} — ${note}`;
  let prefix = '';
  switch (cand.kind) {
    case 'TITLE':
      if (!/^(song|title)\b/i.test(text)) prefix = 'Song title: ';
      break;
    case 'LYRIC':
      // every lyric clue says it wants a word: "Missing word: In "Song", X sings …" (H14's new styles start with words too)
      if (!/^(Missing word:|Finish the lyric|What comes next)/.test(text)) prefix = 'Missing word: ';
      break;
    default:
      break; // ARTIST / ALBUM / CATEGORY templates already name their kind
  }
  if (!prefix) return text;
  const tagged = prefix + text;
  return tagged.length <= 150 && clueIsValid(tagged, cand) ? tagged : text;
}

/** hint ladder rung 1 (category label) and rung 2 (full clue); rungs 3–5 are computed live by the server. */
export function ladderFor(ctx: ClueCtx, text: string): string[] {
  return [KIND_LABEL[ctx.cand.kind](ctx.cand), text];
}

export interface AssignOptions {
  profile: DifficultyProfile;
  rng: Rng;
  /** per-entry list of crossing entry indexes */
  adjacency: number[][];
  /** max share of clues one template may take (default 0.2: was 0.3, too many repeats — H14, user request) */
  maxShare?: number;
  /** clues the user flagged as giving the answer away, as `${answer}|${clue text}` */
  bannedClues?: ReadonlySet<string>;
}

/**
 * Assign one clue per entry.
 *  - tier fit to the difficulty profile (neighbouring tiers allowed with a lower weight)
 *  - round-robin variety: usage is penalised and capped at maxShare of all clues
 *  - crossing entries never lean on the same anchor
 * Most constrained entries are assigned first.
 */
export function assignClues(ctxs: ClueCtx[], o: AssignOptions): { clue: Clue; templateId: string }[] {
  const n = ctxs.length;
  const cap = Math.max(2, Math.ceil((o.maxShare ?? 0.2) * n));
  // A clue must not reveal another entry of the same puzzle: "Artist behind 'Not Today' and 'Jamais Vu'" is a giveaway when
  // JAMAIS VU is an answer too. Compare against every OTHER entry's answer (letters, and for title/artist/album answers all tokens).
  const others = ctxs.map((c) => ({ answer: c.cand.answer, tokens: c.cand.giveawayTokens, kind: c.cand.kind }));
  const revealsOther = (text: string, self: number): boolean => {
    const letters = answerLetters(text);
    const toks = new Set(tokenize(text).map((x) => stem(x)));
    return others.some((o, j) => {
      if (j === self) return false;
      // only titles / artists / albums count: a common lyric word turning up inside another clue's lyric fragment is not a giveaway
      if (o.kind === 'LYRIC' || o.kind === 'CATEGORY') return false;
      // the answer's own letters must appear as a phrase in the clue; a loose "all its words occur somewhere" test blocked real
      // clues whenever a title was made of common words ("Because of You")
      return o.answer.length >= 4 && letters.includes(o.answer);
    });
  };
  // a flag stores the clue as shown, with its kind label ("Song title: …"), so both forms are checked (L1: the bare text alone
  // never matched a labelled clue, so flagging one did not stop it coming back)
  const banned = (c: ClueCtx, text: string) => !!o.bannedClues?.size && (o.bannedClues.has(`${c.cand.answer}|${text}`) || o.bannedClues.has(`${c.cand.answer}|${tagKind(text, c.cand)}`));
  const options = ctxs.map((c, i) => {
    const all = clueOptions(c);
    const safe = all.filter((x) => !revealsOther(x.text, i) && !banned(c, x.text));
    return safe;
  });
  const order = ctxs.map((_, i) => i).sort((a, b) => options[a].length - options[b].length || a - b);
  const usage = new Map<string, number>();
  const chosen: (ClueOption | null)[] = new Array(n).fill(null);
  for (const i of order) {
    const ctx = ctxs[i];
    const neighbourAnchors = new Set<string>();
    for (const j of o.adjacency[i] ?? []) for (const a of chosen[j]?.anchors ?? []) neighbourAnchors.add(a);
    let pool = options[i].filter((x) => (usage.get(x.template.id) ?? 0) < cap);
    const noClash = pool.filter((x) => !x.anchors.some((a) => neighbourAnchors.has(a)));
    if (noClash.length) pool = noClash;
    let pick: ClueOption;
    // every option is at the cap: take the least used one, not simply the first (H14)
    if (!pool.length) pick = options[i].length ? options[i].reduce((a, b) => ((usage.get(b.template.id) ?? 0) < (usage.get(a.template.id) ?? 0) ? b : a)) : fallbackClue(ctx, (t) => banned(ctx, t));
    else {
      pick = o.rng.weighted(pool, (x) => {
        const tierFit = Math.exp(-Math.abs(x.template.tier - o.profile.tierPos) * 1.3);
        const used = usage.get(x.template.id) ?? 0;
        const len = x.text.length > 60 ? 0.6 : x.text.length > 45 ? 0.85 : 1;
        // easier levels like many anchors, harder ones prefer bare labels
        const anchorBonus = o.profile.tierPos < 1 ? 1 + 0.15 * x.anchors.length : 1;
        return x.template.weight * tierFit * Math.pow(0.45, used) * len * anchorBonus;
      });
    }
    chosen[i] = pick;
    usage.set(pick.template.id, (usage.get(pick.template.id) ?? 0) + 1);
  }
  return chosen.map((c, i) => ({
    clue: { text: tagKind(c!.text, ctxs[i].cand), template: c!.template.id, hintLadder: ladderFor(ctxs[i], tagKind(c!.text, ctxs[i].cand)), anchors: c!.anchors },
    templateId: c!.template.id,
  }));
}
