import { STOPWORDS } from '../data/stopwords';

/**
 * Does this lyric line read as English? Deterministic and dictionary-free: English lines are full of everyday function words
 * (the, you, I, to, my, it, me, in…), romanised Korean / Spanish / Japanese lines are not. Used so that clue snippets and lyric
 * answers only ever come from lines an English speaker can read ("Ije eotteohge haeya hae" is not one).
 */
export function isEnglishLine(tokens: readonly string[]): boolean {
  if (tokens.length < 3) return false;
  const hits = tokens.filter((t) => STOPWORDS.has(t)).length;
  return hits / tokens.length >= 0.3;
}
