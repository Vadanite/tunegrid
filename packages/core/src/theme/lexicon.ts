import { TOPICS } from '../../data/theme-lexicon';
import { stem, tokenize } from '../normalize';
import type { ParsedTheme } from './parse';

/** stem → topic names, built once */
const topicByName = new Map<string, number[]>();
TOPICS.forEach((t, i) => {
  for (const n of [t.name, ...t.aliases]) {
    for (const key of [n.toLowerCase(), n.toLowerCase().replace(/-/g, ' '), ...tokenize(n.replace(/-/g, ' ')).map(stem)]) {
      const a = topicByName.get(key) ?? [];
      if (!a.includes(i)) a.push(i);
      topicByName.set(key, a);
    }
  }
});

export interface ExpandedTheme {
  /** stems that matched literally (weight 1) */
  direct: Set<string>;
  /** stems added by lexicon expansion (weight 0.6) */
  expanded: Set<string>;
  topics: string[];
}

/** Expand a parsed theme through the bundled lexicon. Unknown terms match literally. */
export function expandTheme(theme: ParsedTheme): ExpandedTheme {
  const direct = new Set(theme.stems);
  const expanded = new Set<string>();
  const topics = new Set<string>();
  const hit = (key: string) => {
    for (const i of topicByName.get(key) ?? []) {
      topics.add(TOPICS[i].name);
      for (const w of TOPICS[i].words) for (const tk of tokenize(w.replace(/-/g, ' '))) expanded.add(stem(tk));
    }
  };
  for (const term of theme.terms) {
    hit(term);
    hit(term.replace(/\s+/g, '-'));
    for (const tk of tokenize(term)) {
      hit(tk);
      hit(stem(tk));
    }
  }
  for (const d of direct) expanded.delete(d);
  for (const ex of theme.excludeStems) {
    direct.delete(ex);
    expanded.delete(ex);
  }
  return { direct, expanded, topics: [...topics] };
}

export const topicNames = (): string[] => TOPICS.map((t) => t.name);

const topicByStem = new Map<string, string>();
for (const t of TOPICS) for (const w of t.words) for (const tk of tokenize(w.replace(/-/g, ' '))) if (!topicByStem.has(stem(tk))) topicByStem.set(stem(tk), t.name);

/** The first lexicon topic a word belongs to ("rain" → "weather"), or null. Used for informative "a word about …" clues. */
export function topicForWord(word: string): string | null {
  return topicByStem.get(stem(word)) ?? null;
}
