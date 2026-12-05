import { fold } from './normalize';

/** what may follow a word to make another real word: running, lovely, kisses, dancer, broken… (a doubled consonant allowed) */
const WORD_ENDING = /^(?:([b-df-hj-np-tv-z]))?(?:s|es|ed|d|ing|in'?|er|ers|est|ly|y|ies|ness|n|en|ful|less|ment|ish|al)$/;

/**
 * Words a singer cuts off or stutters, which are not words at all: "We could be immor-, immortals" (Fall Out Boy) gave the
 * answer IMMOR (user report 2026-11-10, H10). Lyrics write them with a dash, or right before the full word:
 *  - a word ending in a dash that is not joined to another word: "immor-," / "immor- immortals" / "imm—"
 *  - the first half of a stutter written with a dash: "immor-immortals", "lo-lo-love"
 *  - a word followed at once by a longer word that starts with it: "immor, immortals"
 * Returns those words (lower case, as `tokenize` gives them), so no answer is ever made from them.
 */
export function cutOffWords(lines: readonly { text: string; tokens: readonly string[] }[]): Set<string> {
  const cut = new Set<string>();
  for (const l of lines) {
    const s = fold(l.text).toLowerCase();
    for (const m of s.matchAll(/([a-z']+)[-–—](?=$|[^a-z'])/g)) cut.add(m[1].replace(/^'+|'+$/g, ''));
    for (const m of s.matchAll(/([a-z']+)-(?=([a-z']+))/g)) if (m[2].startsWith(m[1]) && m[2].length > m[1].length) cut.add(m[1]);
    const tk = l.tokens;
    // "run, running" / "love, lovely" are two real words: the rest being an ordinary ending means it isn't a cut-off
    for (let i = 0; i + 1 < tk.length; i++) {
      if (tk[i].length < 2 || tk[i + 1].length < tk[i].length + 2 || !tk[i + 1].startsWith(tk[i])) continue;
      if (!WORD_ENDING.test(tk[i + 1].slice(tk[i].length))) cut.add(tk[i]);
    }
  }
  return cut;
}
