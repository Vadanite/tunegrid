import { answerLetters, stem, tokenize, tokensWithContractions } from './normalize';
import { STOPWORDS } from '../data/stopwords';

/** token → itself plus the "-in'" ↔ "-ing" variant ("believin'" == "believing"). */
function variants(t: string): string[] {
  const v = [t];
  if (t.length > 4 && t.endsWith('in')) v.push(t + 'g');
  if (t.length > 5 && t.endsWith('ing')) v.push(t.slice(0, -1));
  return v;
}

/** Stems of all word forms in a text (contractions expanded, -in'/-ing unified). Includes stopwords. */
export function allStems(text: string): Set<string> {
  const out = new Set<string>();
  for (const t of tokensWithContractions(tokenize(text))) for (const v of variants(t)) if (v.length > 1) out.add(stem(v));
  return out;
}

/**
 * Giveaway stems for an answer text: every significant (non-stopword) token of the answer, with contractions expanded.
 * If the answer consists only of stopwords ("It Is What It Is") all its tokens count.
 */
export function giveawayTokensFor(text: string): string[] {
  const expanded = tokensWithContractions(tokenize(text)).filter((t) => t.length > 1);
  let sig = expanded.filter((t) => !STOPWORDS.has(t));
  if (!sig.length) sig = expanded;
  const out = new Set<string>();
  for (const t of sig) for (const v of variants(t)) out.add(stem(v));
  return [...out];
}

/** Does this token list (a lyric line, a clue) contain any giveaway stem? */
export function tokensHaveGiveaway(tokens: readonly string[], g: ReadonlySet<string>): boolean {
  for (const t of tokensWithContractions(tokens as string[])) {
    for (const v of variants(t)) if (g.has(stem(v))) return true;
  }
  return false;
}

export const toSet = (g: readonly string[] | ReadonlySet<string>): ReadonlySet<string> => (g instanceof Set ? g : new Set(g));

/** Giveaway check for free text (a clue): token match, plus letters-only containment for answers of 4+ letters. */
export function textHasGiveaway(text: string, giveaway: readonly string[] | ReadonlySet<string>, answer?: string): boolean {
  // The one sanctioned reveal: the first word(s) of a MULTI-word song title, shown as  song starting "Word…"  (clues/templates.ts
  // only produces it for titles of 2+ words). The quoted head is exempt; everything else in the text is still checked.
  let g = toSet(giveaway);
  const head = text.match(/ song starting "([^"…]{2,40})…"/);
  if (head) {
    text = text.replace(head[0], ' song');
    const shown = allStems(head[1]); // the revealed word(s) may also appear elsewhere (e.g. in the artist name)
    g = new Set([...g].filter((x) => !shown.has(x)));
  }
  if (tokensHaveGiveaway(tokenize(text), g)) return true;
  if (answer && answer.length >= 4 && answerLetters(text).includes(answer.toUpperCase())) return true;
  return false;
}

/** Same, for one lyric line (token list already available). */
export const lineHasGiveaway = (tokens: readonly string[], g: ReadonlySet<string>): boolean => tokensHaveGiveaway(tokens, g);
