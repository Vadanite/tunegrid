import { RegExpMatcher, englishDataset, englishRecommendedTransformers } from 'obscenity';

const matcher = new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers });

/** Deterministic profanity check (mirrors Crosstune's "no profanity" rule; their hidden list may be stricter). */
export function hasProfanity(text: string): boolean {
  return matcher.hasMatch(text);
}
