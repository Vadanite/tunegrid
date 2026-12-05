import { stemmer } from 'stemmer';

/** Fold diacritics: "ADÉLA" -> "ADELA", "Beyoncé" -> "Beyonce". */
export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/ø/gi, (m) => (m === 'ø' ? 'o' : 'O'))
    .replace(/æ/gi, (m) => (m === 'æ' ? 'ae' : 'AE'))
    .replace(/[’‘`´]/g, "'")
    .replace(/[“”]/g, '"');
}

const FEAT_RE = /\s*[([]\s*(?:feat\.?|ft\.?|featuring|with)\s+[^)\]]*[)\]]/gi;
const BRACKET_RE = /\s*[([][^)\]]*[)\]]/g;
const DASH_SUFFIX_RE =
  /\s+-\s+(?:\d{4}\s+)?(?:remaster(?:ed)?|remix|live|acoustic|radio edit|single version|album version|mono|stereo|deluxe|bonus track|from\b|version|edit|original mix|extended).*$/i;

/** Remove "feat.", bracketed text, "- Remastered 2011" style suffixes. */
export function cleanTitle(title: string): string {
  let t = title.replace(FEAT_RE, '');
  t = t.replace(DASH_SUFFIX_RE, '');
  // "Dreamglow, Pt. 2" / "Song - Part II": the part marker is not part of the name people say
  t = t.replace(/[\s,:–-]+(?:pt|part)\.?\s*(?:\d+|[ivx]+|one|two|three)\b.*$/i, '').replace(/[\s,]+pt\.?$/i, '');
  const stripped = t.replace(BRACKET_RE, '').trim();
  // keep bracketed text if stripping leaves nothing ("(What's the Story) Morning Glory?" keeps meaning)
  return (stripped.length >= 2 ? stripped : t).replace(/\s+/g, ' ').trim();
}

/**
 * The main credited act as people say it, for answers and clues (H13): the first listed artist, whole — "Mumford & Sons",
 * "Earth, Wind & Fire", "Florence + The Machine" — with only a "feat. …" part dropped ("Calvin Harris feat. Rihanna" → "Calvin
 * Harris"). Sources already list separate artists separately (Spotify, page reads, CSV), so nothing else is split here.
 */
export function mainArtist(artists: string[] | string): string {
  const a = Array.isArray(artists) ? (artists[0] ?? '') : artists;
  return a.split(/\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0].trim();
}

/**
 * Primary artist for MATCHING and song keys: first of the list, with "feat." / "&" / "," splits removed ("Mumford & Sons" →
 * "Mumford"). Never shown to players — use `mainArtist` for that. Kept as is: changing it would change every song key.
 */
export function primaryArtist(artists: string[] | string): string {
  const a = Array.isArray(artists) ? artists[0] ?? '' : artists;
  return a.split(/\s+(?:feat\.?|ft\.?|featuring|with|x|&)\s+|,\s*/i)[0].trim();
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
/** 0–99 in words ("22" → "twenty two"); larger numbers (years, 1999…) have no single obvious reading → null */
function numberWords(n: number): string | null {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
  return null;
}

/**
 * What a player would SAY: "&" → "and", "+" → "plus", digits → words ("8 Letters" → "eight Letters"). Crossword answers are letters
 * only, so the written form "Come & Go" must become COME AND GO, not COME GO. Numbers above 99 have no obvious reading and are
 * left out (so such titles end up with a different/shorter answer and are filtered by the answer-length rules).
 */
/**
 * Stylised spellings: a symbol or digit standing in for a letter INSIDE a word is read as that letter.
 * "Wi$hlist" → "Wishlist", "Ke$ha" → "Kesha", "P!nk" → "Pink", "Sp@ce" → "Space", "L0ve" → "Love", "Th3 ..." → "The ...".
 * (a "$" touching a letter on either side counts as S; the others need a letter on BOTH sides, so "Hello!" and "20 @ noon" are untouched)
 */
export function restyle(s: string): string {
  return s
    .replace(/(?<=\p{L})\$|\$(?=\p{L})/gu, 's')
    .replace(/(?<=\p{L})@(?=\p{L})/gu, 'a')
    .replace(/(?<=\p{L})0(?=\p{L})/gu, 'o')
    .replace(/(?<=\p{L})3(?=\p{L})/gu, 'e')
    .replace(/(?<=\p{L})!(?=\p{L})/gu, 'i');
}

export function spokenForm(s: string): string {
  return restyle(s)
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ')
    .replace(/\d+/g, (d) => (' ' + (numberWords(Number(d)) ?? '') + ' '));
}

/** Letters-only upper-case answer, A–Z, of what is spoken ("Come & Go" → COMEANDGO). */
export function answerLetters(s: string): string {
  return fold(spokenForm(s))
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
}

/** the letter each stylised symbol stands for */
export const SYMBOL_LETTER: Readonly<Record<string, string>> = { $: 'S', '@': 'A', '!': 'I', '0': 'O', '3': 'E' };
const MARK = ['', '', '', '', ''];
const UNMARK: Record<string, string> = { '': '$', '': '@', '': '!', '': '0', '': '3' };
const SL = '[\\p{L}\\uE001-\\uE005]';
const markRe = (sym: string, either: boolean) => new RegExp(either ? '(?<=' + SL + ')' + sym + '|' + sym + '(?=' + SL + ')' : '(?<=' + SL + ')' + sym + '(?=' + SL + ')', 'gu');

/**
 * Like answerLetters, but a symbol standing in for a letter INSIDE a word is KEPT as typed: "Wi$hlist" → "WI$HLIST" (same length as
 * answerLetters, WISHLIST). Crosstune cells accept these characters, so the grid shows the title's real spelling.
 */
export function answerChars(s: string): string {
  const marked = s
    .replace(markRe('\\$', true), MARK[0])
    .replace(markRe('@', false), MARK[1])
    .replace(markRe('!', false), MARK[2])
    .replace(markRe('0', false), MARK[3])
    .replace(markRe('3', false), MARK[4]);
  return fold(spokenForm(marked))
    .toUpperCase()
    .replace(/[^A-Z-]/g, '')
    .replace(/[-]/g, (m) => UNMARK[m]);
}

/** Word lengths of a multi-word answer, e.g. "Don't Stop Believin'" -> [4,4,8]. Apostrophes join. */
export function enumeration(s: string): number[] {
  return fold(spokenForm(s))
    .toUpperCase()
    .replace(/'/g, '')
    .split(/[^A-Z]+/)
    .filter(Boolean)
    .map((w) => w.length);
}

export function enumerationString(e: number[]): string {
  return `(${e.join(',')})`;
}

/** lower-case, folded word tokens. Contractions are kept joined ("don't") AND expanded by tokensWithContractions. */
export function tokenize(s: string): string[] {
  return fold(restyle(s))
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .replace(/-/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean);
}

const CONTRACTIONS: Record<string, string[]> = {
  "don't": ['do', 'not', 'dont'],
  "can't": ['can', 'cannot', 'cant'],
  "won't": ['will', 'wont'],
  "i'm": ['i', 'am', 'im'],
  "i'll": ['i', 'will', 'ill'],
  "i've": ['i', 'have', 'ive'],
  "i'd": ['i', 'would', 'id'],
  "it's": ['it', 'its', 'is'],
  "that's": ['that', 'thats'],
  "she's": ['she', 'shes'],
  "he's": ['he', 'hes'],
  "we're": ['we', 'are', 'were'],
  "you're": ['you', 'are', 'youre'],
  "they're": ['they', 'are', 'theyre'],
  "ain't": ['aint'],
  "gonna": ['going', 'to'],
  "wanna": ['want', 'to'],
  "gotta": ['got', 'to'],
};

/** Expand contractions and also drop the apostrophe: "don't" -> don't, do, not, dont. */
export function tokensWithContractions(tokens: string[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    out.push(t);
    const ex = CONTRACTIONS[t];
    if (ex) out.push(...ex);
    if (t.includes("'")) {
      out.push(t.replace(/'/g, ''));
      const base = t.split("'")[0];
      if (base.length > 1) out.push(base);
    }
  }
  return out;
}

export const stem = (w: string): string => stemmer(w.replace(/'/g, ''));

export function normKey(artist: string, title: string): string {
  const a = fold(primaryArtist(artist)).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const t = fold(cleanTitle(title)).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return `${a}|${t}`;
}

/** Remove a leading "The " (alt form of an artist name). */
export function stripThe(s: string): string {
  return s.replace(/^the\s+/i, '');
}

/** Token-set (Jaccard-like) similarity on folded tokens, 0..1. */
export function tokenSetSimilarity(a: string, b: string): number {
  const ta = new Set(tokenize(cleanTitle(a)).map(stem));
  const tb = new Set(tokenize(cleanTitle(b)).map(stem));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / Math.max(ta.size, tb.size);
}

/** Does the iTunes artist string contain the track's primary artist (token containment)? */
export function artistContains(haystack: string, primary: string): number {
  const h = new Set(tokenize(haystack));
  const p = tokenize(primary);
  if (!p.length) return 0;
  let hit = 0;
  for (const t of p) if (h.has(t)) hit++;
  return hit / p.length;
}
