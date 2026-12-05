import type { Candidate } from '../types';
import { checkClueText } from '../export/crosstune';
import { textHasGiveaway } from '../giveaway';

export interface ClueIssue {
  code: 'empty' | 'long' | 'url' | 'pii' | 'profanity' | 'giveaway' | 'fragment-long';
}

/** Quoted lyric fragments may be at most ~10 words (copyright + fun). */
const MAX_FRAGMENT_WORDS = 10;

/** Everything a clue must satisfy: Crosstune rules (≤150, no URL/PII/profanity) + never contains a giveaway token. */
export function validateClue(text: string, cand: Pick<Candidate, 'giveawayTokens' | 'answer'>): ClueIssue[] {
  const issues: ClueIssue[] = [];
  const base = checkClueText(text);
  if (base) issues.push({ code: base.replace('clue-', '') as ClueIssue['code'] });
  if (textHasGiveaway(text, cand.giveawayTokens, cand.answer)) issues.push({ code: 'giveaway' });
  for (const m of text.matchAll(/"([^"]*)"/g)) {
    if (m[1].split(/\s+/).length > MAX_FRAGMENT_WORDS) issues.push({ code: 'fragment-long' });
  }
  return issues;
}

export const clueIsValid = (text: string, cand: Pick<Candidate, 'giveawayTokens' | 'answer'>) => validateClue(text, cand).length === 0;
