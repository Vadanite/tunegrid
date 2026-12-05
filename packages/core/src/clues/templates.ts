import type { AnswerKind, Candidate, Clip, EnrichedTrack, LrcLine } from '../types';
import type { Rng } from '../rng';
import { detectRepeats, parsePlain } from '../lrc';
import { cleanTitle, enumeration, fold, mainArtist, tokenize } from '../normalize';
import { allStems, lineHasGiveaway, textHasGiveaway, toSet } from '../giveaway';
import { isEnglishLine } from '../language';
import { lineWords, quoteFitsWords } from './quoteFit';
import { STOPWORDS } from '../../data/stopwords';
import { topicForWord } from '../theme/lexicon';
import { CATEGORY_LABELS } from '../../data/categories';

export interface ClueCtx {
  cand: Candidate;
  /** the track the answer comes from */
  track: EnrichedTrack;
  /** true when the played audio is a different song than the answer's (same-artist swap) */
  swapped: boolean;
  clip: Clip;
  /** other repertoire tracks by the same artist (excluding `track`) */
  artistTracks: EnrichedTrack[];
  /** 1-based rank of the track in its source list */
  rank: number;
  multiplayer: boolean;
  rng: Rng;
}

export interface Template {
  id: string;
  kinds: AnswerKind[];
  /** 0 easy, 1 medium, 2 hard */
  tier: 0 | 1 | 2;
  /** concrete anchors this template leans on (no two crossing clues share one) */
  anchors: (c: ClueCtx) => string[];
  weight: number;
  /** only valid when the played clip is the answer's own song */
  needsSameAudio?: boolean;
  /** giveaway stems this template is allowed to show (e.g. the first word of a multi-word title) */
  relax?: (c: ClueCtx) => string[];
  build(c: ClueCtx): string | null;
}

// ---------- helpers -------------------------------------------------------------------------------------------------

const q = (s: string) => `"${s}"`;
/** the act as people say it: "Mumford & Sons", never "Mumford" (H13) */
export const artistOf = (c: ClueCtx) => mainArtist(c.track.artists);
const yearOfT = (t: EnrichedTrack) => t.itunes?.year ?? t.year;
const yearOf = (c: ClueCtx) => yearOfT(c.track);
const albumOf = (c: ClueCtx) => albumOfT(c.track);
const albumOfT = (t: EnrichedTrack) => {
  const a = t.itunes?.album ?? t.album;
  return a ? a.replace(/\s*[-–]\s*(single|ep)\s*$/i, '').replace(/\s*[([][^)\]]*(deluxe|edition|version|remaster)[^)\]]*[)\]]/gi, '').trim() : undefined;
};
/** Apple lists a single as its own "album" ("Wake Up - Single") */
const isSingle = (c: ClueCtx) => /\s[-–]\s*single\s*$/i.test(c.track.itunes?.album ?? c.track.album ?? '');
/** "Adele's", "Black Veil Brides'" */
const poss = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);
const shapeOf = (t: EnrichedTrack) => enumeration(cleanTitle(t.title)).join(',');
/**
 * Another song by the artist whose title has the answer's letter pattern and that also matches what the clue says (`alsoSame`):
 * the clue would fit it as well, so the template is not used (H6 round 2: "Song by X" fitted every same-shape song of X).
 */
const fitsAnother = (c: ClueCtx, alsoSame: (o: EnrichedTrack) => boolean = () => true, except?: string) =>
  c.artistTracks.some((o) => o.key !== except && shapeOf(o) === shapeOf(c.track) && alsoSame(o));
const genreOf = (c: ClueCtx) => c.track.itunes?.genre ?? c.track.genre;
const titleOf = (c: ClueCtx) => cleanTitle(c.track.title);
const decadeOf = (y?: number) => (y ? `${Math.floor(y / 10) * 10}s` : undefined);
/**
 * The other artists on the song (H12, user report), only where they are clearly marked as such: the further names in Spotify's
 * artist list, "(feat. …)" in the title ("Uptown Funk (feat. Bruno Mars)"), "feat. …" in Apple's artist field. A band name
 * with "&" or "and" in it ("Mumford & Sons") is never split.
 */
const feats = (c: ClueCtx): string[] => {
  const prim = fold(artistOf(c)).toLowerCase();
  // within a "feat." part: "A, B & C"
  const names = (x: string) => x.split(/\s*(?:,|&)\s*/).map((n) => n.trim()).filter(Boolean);
  const fromTitle = [...c.track.title.matchAll(/[([]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)\]]*)[)\]]/gi)].flatMap((m) => names(m[1]));
  const fromApple = [...(c.track.itunes?.artist ?? '').matchAll(/\b(?:feat\.?|ft\.?|featuring)\s+(.+)$/gi)].flatMap((m) => names(m[1]));
  const out: string[] = [];
  for (const n of [...c.track.artists.slice(1), ...fromTitle, ...fromApple]) {
    const k = fold(n).toLowerCase();
    if (k && k !== prim && !out.some((o) => fold(o).toLowerCase() === k)) out.push(n);
  }
  return out;
};
/** who sings the song, featured artists included: "Mark Ronson feat. Bruno Mars" (H12) */
const byline = (c: ClueCtx) => (feats(c).length ? `${artistOf(c)} feat. ${feats(c).join(' & ')}` : artistOf(c));

const linesOf = (t: EnrichedTrack): LrcLine[] => (t.lyrics?.synced?.length ? t.lyrics.synced : t.lyrics?.plain ? parsePlain(t.lyrics.plain) : []);
/**
 * A quote credited only to the artist must not fit another of their songs (the artist sings that line there too): the clue would
 * fit both (H6 round 3). A credit that names the song is never ambiguous, so this only matters for artist-only credits.
 */
// each song's lines split into words once (clue options are built for hundreds of candidates per puzzle)
const wordsCache = new WeakMap<EnrichedTrack, string[][]>();
const wordsOf = (t: EnrichedTrack) => wordsCache.get(t) ?? (wordsCache.set(t, linesOf(t).map((l) => lineWords(l.text))), wordsCache.get(t)!);
const sungElsewhere = (c: ClueCtx, quote: string) => c.artistTracks.some((o) => quoteFitsWords(quote, c.cand.answer.length, wordsOf(o)));
const namesSong = (c: ClueCtx) => creditOf(c).anchor.startsWith('t:');
const rawWords = (text: string) => text.split(/\s+/).filter(Boolean);
const stripPunct = (w: string) => fold(w).toLowerCase().replace(/[^a-z']/g, '');

/** Short lyric fragment (<= maxWords) of a line without any giveaway token. Prefers chorus lines. */
function cleanFragment(c: ClueCtx, maxWords: number, minWords = 3): string | null {
  const lines = linesOf(c.track);
  if (!lines.length) return null;
  const g = toSet(c.cand.giveawayTokens);
  const { chorus } = detectRepeats(lines);
  const ok = lines
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => l.tokens.length >= minWords && isEnglishLine(l.tokens) && !lineHasGiveaway(l.tokens, g) && !/[()[\]]/.test(l.text));
  if (!ok.length) return null;
  const pool = ok.filter(({ i }) => chorus.has(i));
  const pick = (pool.length ? pool : ok)[c.rng.int((pool.length ? pool : ok).length)];
  const words = rawWords(pick.l.text);
  return words.length <= maxWords ? words.join(' ') : words.slice(0, maxWords).join(' ');
}

/** Fill-in-the-blank fragment around the answer word of a LYRIC candidate. */
function blankFragment(c: ClueCtx, before: number, after: number): { text: string; prefix: string } | null {
  const ref = c.cand.lyricRef;
  if (!ref) return null;
  const lines = linesOf(c.track);
  const l = lines[ref.lineIndex];
  if (!l || !isEnglishLine(l.tokens)) return null;
  const words = rawWords(l.text);
  const target = c.cand.answer.toLowerCase();
  let idx = words.findIndex((w) => stripPunct(w) === target);
  if (idx < 0) idx = Math.min(ref.tokenIndex, words.length - 1);
  if (idx < 0) return null;
  const g = toSet(c.cand.giveawayTokens);
  const from = Math.max(0, idx - before), to = Math.min(words.length, idx + 1 + after);
  const parts = words.slice(from, to).map((w) => (lineHasGiveaway(tokenize(w), g) ? '___' : w));
  // a quote must give something to go on (H14 reading pass: "___ to ___ on the"): at least one word that isn't a filler word,
  // and with two gaps at least four words to read
  const seen = parts.filter((w) => w !== '___');
  if (!seen.some((w) => !STOPWORDS.has(stripPunct(w))) || (parts.length - seen.length >= 2 && seen.length < 4)) return null;
  const prefix = words.slice(from, idx).map((w) => (lineHasGiveaway(tokenize(w), g) ? '___' : w)).join(' ');
  return { text: `${from > 0 ? '…' : ''}${parts.join(' ')}${to < words.length ? '…' : ''}`, prefix };
}

/** the words of the answer's own line that come BEFORE the answer word ("you're in my" for "you're in my ___"), masked where they would give an answer away */
function lineHead(c: ClueCtx): string | null {
  const ref = c.cand.lyricRef;
  if (!ref) return null;
  const l = linesOf(c.track)[ref.lineIndex];
  if (!l) return null;
  const words = rawWords(l.text);
  const target = c.cand.answer.toLowerCase();
  let idx = words.findIndex((w) => stripPunct(w) === target);
  if (idx < 0) idx = Math.min(ref.tokenIndex, words.length - 1);
  if (idx < 0) return null;
  const g = toSet(c.cand.giveawayTokens);
  return words.slice(Math.max(0, idx - 4), idx).map((w) => (lineHasGiveaway(tokenize(w), g) ? '___' : w)).join(' ');
}

function prevLineTail(c: ClueCtx, maxWords: number): string | null {
  const ref = c.cand.lyricRef;
  if (!ref || ref.tokenIndex > 1) return null;
  const lines = linesOf(c.track);
  const prev = lines[ref.lineIndex - 1];
  if (!prev) return null;
  const g = toSet(c.cand.giveawayTokens);
  if (lineHasGiveaway(prev.tokens, g) || prev.tokens.length < 3 || !isEnglishLine(prev.tokens)) return null;
  const w = rawWords(prev.text);
  return w.slice(-maxWords).join(' ');
}

const A = (...xs: (string | undefined | null)[]) => xs.filter((x): x is string => !!x);

/**
 * Where a quoted line comes from, so a word clue can be solved without knowing the line by heart: ' — "Title" (Artist)', or just
 * ' (Artist)' when the title would give the answer away or is too long to quote.
 */
function creditOf(c: ClueCtx): { text: string; anchor: string } {
  const title = cleanTitle(c.track.title);
  const ok = title.split(/\s+/).length <= 8 && !textHasGiveaway(title, c.cand.giveawayTokens, c.cand.answer);
  return ok ? { text: ` — ${q(title)} (${byline(c)})`, anchor: 't:' + title } : { text: ` (${byline(c)})`, anchor: artistOf(c) };
}

/** First word of a title of 2+ words (two words if it starts with an article/pronoun). null for one-word titles. */
export function titleHead(c: ClueCtx): string | null {
  const words = cleanTitle(c.track.title).split(/\s+/).filter(Boolean);
  if (c.cand.kind !== 'TITLE' || c.cand.enumeration.length < 2 || words.length < 2) return null;
  const clean = (w: string) => w.replace(/[^\p{L}\p{N}']/gu, '');
  let n = 1;
  if (STOPWORDS.has(clean(words[0]).toLowerCase()) && words.length > 2) n = 2;
  const head = words.slice(0, n).map(clean).join(' ');
  return head.length >= 2 && words.length > n ? head : null;
}

const catLabel = (c: ClueCtx): string | null => {
  const cat = c.cand.category;
  if (!cat) return null;
  const v = CATEGORY_LABELS[cat] ?? [cat];
  return v[c.rng.int(v.length)];
};
const art = (l: string) => (/^[aeiou]/i.test(l) ? 'an' : 'a');
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

// ---------- templates -------------------------------------------------------------------------------------------------

export const TEMPLATES: Template[] = [
  // ---- TITLE
  {
    id: 'title.hit_line', kinds: ['TITLE'], tier: 0, weight: 1.2,
    anchors: (c) => A(artistOf(c), 'frag'),
    build: (c) => {
      const f = cleanFragment(c, 7);
      return f ? `${byline(c)} hit with the line "…${f}…"` : null;
    },
  },
  {
    id: 'title.also_by', kinds: ['TITLE'], tier: 0, weight: 0.8,
    anchors: (c) => A(artistOf(c), c.artistTracks[0] && 'sib:' + c.artistTracks[0].key),
    build: (c) => (c.artistTracks.length && !fitsAnother(c, () => true, c.artistTracks[0].key) ? `${artistOf(c)} song, like ${q(cleanTitle(c.artistTracks[0].title))}` : null),
  },
  {
    id: 'title.artist_year', kinds: ['TITLE'], tier: 1, weight: 1.2,
    anchors: (c) => A(artistOf(c), 'y' + yearOf(c)),
    build: (c) => (yearOf(c) && !fitsAnother(c, (o) => yearOfT(o) === yearOf(c)) ? `${byline(c)} single, ${yearOf(c)}` : null),
  },
  {
    id: 'title.from_album', kinds: ['TITLE'], tier: 1, weight: 0.9,
    anchors: (c) => A(artistOf(c), 'alb:' + albumOf(c)),
    // says plainly that the quoted name is the ALBUM ("From X's "Vale"" read as if the song were "Vale", user report, H11); a song
    // released as a single has no album to name
    build: (c) => (albumOf(c) && !isSingle(c) && !fitsAnother(c, (o) => albumOfT(o) === albumOf(c)) ? `Track on ${poss(artistOf(c))} album ${q(albumOf(c)!)}${yearOf(c) ? ` (${yearOf(c)})` : ''}` : null),
  },
  {
    id: 'title.duet', kinds: ['TITLE'], tier: 1, weight: 1.3,
    anchors: (c) => A('feat:' + feats(c)[0]),
    build: (c) => (feats(c).length && !fitsAnother(c, (o) => fold([...o.artists, o.title, o.itunes?.artist ?? ''].join(' ')).toLowerCase().includes(fold(feats(c)[0]).toLowerCase())) ? `${artistOf(c)} song featuring ${feats(c)[0]}` : null),
  },
  {
    id: 'title.artist_plain', kinds: ['TITLE'], tier: 1, weight: 0.5,
    anchors: (c) => A(artistOf(c)),
    build: (c) => (fitsAnother(c) ? null : `Song by ${byline(c)}`),
  },
  // new style for variety (H14, user request): where the song sits on its album
  {
    id: 'title.track_no', kinds: ['TITLE'], tier: 1, weight: 1,
    anchors: (c) => A(artistOf(c), 'alb:' + albumOf(c), 'n' + c.track.itunes?.trackNumber),
    build: (c) => {
      const n = c.track.itunes?.trackNumber;
      return n && albumOf(c) && !isSingle(c) ? `Track ${n} on ${poss(artistOf(c))} album ${q(albumOf(c)!)}` : null;
    },
  },
  // ---- ARTIST
  {
    id: 'artist.act_behind', kinds: ['ARTIST'], tier: 0, weight: 1.3,
    anchors: (c) => A('t:' + cleanTitle(c.track.title), c.artistTracks[0] && 't:' + cleanTitle(c.artistTracks[0].title)),
    build: (c) => (c.artistTracks.length ? `Artist behind ${q(cleanTitle(c.track.title))} and ${q(cleanTitle(c.artistTracks[0].title))}` : null),
  },
  {
    id: 'artist.of_song', kinds: ['ARTIST'], tier: 1, weight: 1.2,
    anchors: (c) => A('t:' + cleanTitle(c.track.title)),
    build: (c) => `Artist of ${q(cleanTitle(c.track.title))}`,
  },
  {
    id: 'artist.released', kinds: ['ARTIST'], tier: 0, weight: 1,
    anchors: (c) => A('t:' + cleanTitle(c.track.title), 'y' + yearOf(c)),
    build: (c) => (yearOf(c) ? `Artist who released ${q(cleanTitle(c.track.title))} in ${yearOf(c)}` : null),
  },
  {
    id: 'artist.album_by', kinds: ['ARTIST'], tier: 1, weight: 0.9,
    anchors: (c) => A('alb:' + albumOf(c), 't:' + cleanTitle(c.track.title)),
    // names the song too: every clue says where it comes from (decided rule)
    build: (c) => (albumOf(c) && !isSingle(c) ? `Artist whose album ${q(albumOf(c)!)} has ${q(cleanTitle(c.track.title))} on it` : null),
  },
  // ---- LYRIC
  {
    id: 'lyric.fill', kinds: ['LYRIC'], tier: 0, weight: 1.4,
    anchors: (c) => A(artistOf(c), 'frag'),
    build: (c) => {
      const f = blankFragment(c, 4, 3);
      return f && f.text.split(' ').length >= 3 && !sungElsewhere(c, f.text) ? `"${f.text}" (${byline(c)})` : null;
    },
  },
  {
    id: 'lyric.finish', kinds: ['LYRIC'], tier: 1, weight: 1.2,
    anchors: (c) => A('frag', creditOf(c).anchor),
    build: (c) => {
      const f = blankFragment(c, 5, 0);
      return f && f.prefix.split(' ').filter((w) => w && w !== '___').length >= 3 && (namesSong(c) || !sungElsewhere(c, `${f.prefix} ___`)) ? `Finish the lyric: "…${f.prefix} ___"${creditOf(c).text}` : null;
    },
  },
  {
    id: 'lyric.next', kinds: ['LYRIC'], tier: 1, weight: 1.1, needsSameAudio: true,
    anchors: (c) => A('frag', creditOf(c).anchor),
    build: (c) => {
      // the line before, then the answer's own line up to the missing word, ending in a blank: "…tried to push these feelings down / you're in my ___"
      const tail = prevLineTail(c, 6);
      const head = lineHead(c);
      if (!tail || head === null) return null;
      const cue = (head ? head + ' ' : '') + '___';
      return namesSong(c) || !sungElsewhere(c, tail) ? `Missing word: "…${tail} / ${cue}"${creditOf(c).text}` : null;
    },
  },
  {
    id: 'lyric.chorus', kinds: ['LYRIC'], tier: 0, weight: 1.1,
    anchors: (c) => A('frag', 'chorus', creditOf(c).anchor),
    build: (c) => {
      const f = blankFragment(c, 4, 3);
      const cr = creditOf(c);
      // only when the song can be named and the word is in the chorus (the part most people know)
      return c.cand.lyricRef?.chorus && f && f.text.split(' ').length >= 3 && cr.anchor.startsWith('t:') ? `From the chorus of ${q(cleanTitle(c.track.title))}: "${f.text}"` : null;
    },
  },
  {
    id: 'lyric.sings', kinds: ['LYRIC'], tier: 1, weight: 1,
    anchors: (c) => A('frag', creditOf(c).anchor),
    build: (c) => {
      const f = blankFragment(c, 5, 2);
      const cr = creditOf(c);
      return f && f.text.split(' ').length >= 4 && cr.anchor.startsWith('t:') ? `In ${q(cleanTitle(c.track.title))}, ${byline(c)} sings "${f.text}"` : null;
    },
  },
  // ---- CATEGORY
  {
    id: 'cat.fill_a', kinds: ['CATEGORY'], tier: 0, weight: 1.2,
    anchors: (c) => A('cat:' + c.cand.category, 'frag', artistOf(c)),
    build: (c) => {
      const l = catLabel(c);
      const f = blankFragment(c, 5, 4);
      return l && f && f.text.split(' ').length >= 4 && !sungElsewhere(c, f.text) ? `${cap(art(l))} ${l}: "${f.text}" (${artistOf(c)})` : null;
    },
  },
  {
    id: 'cat.fill_b', kinds: ['CATEGORY'], tier: 0, weight: 1.2,
    anchors: (c) => A('cat:' + c.cand.category, 'frag', creditOf(c).anchor),
    build: (c) => {
      const l = catLabel(c);
      const f = blankFragment(c, 6, 5);
      return l && f && f.text.split(' ').length >= 5 && (namesSong(c) || !sungElsewhere(c, f.text)) ? `Fill in the blank (${art(l)} ${l}): "${f.text}"${creditOf(c).text}` : null;
    },
  },
  {
    id: 'cat.fill_c', kinds: ['CATEGORY'], tier: 1, weight: 1.1,
    anchors: (c) => A('cat:' + c.cand.category, 'frag', 't:' + cleanTitle(c.track.title)),
    build: (c) => {
      const l = catLabel(c);
      const f = blankFragment(c, 4, 4);
      return l && f && f.text.split(' ').length >= 4 ? `From ${q(cleanTitle(c.track.title))}: "${f.text}" — ${art(l)} ${l}` : null;
    },
  },
  {
    id: 'cat.fill_d', kinds: ['CATEGORY'], tier: 1, weight: 1,
    anchors: (c) => A('cat:' + c.cand.category, 'frag', artistOf(c)),
    build: (c) => {
      const l = catLabel(c);
      const f = blankFragment(c, 7, 3);
      return l && f && f.text.split(' ').length >= 5 && !sungElsewhere(c, f.text) ? `${artistOf(c)} sings "${f.text}" — what ${l} is missing?` : null;
    },
  },
  // ---- ALBUM
  {
    id: 'album.with', kinds: ['ALBUM'], tier: 0, weight: 1.2,
    anchors: (c) => A('t:' + cleanTitle(c.track.title)),
    build: (c) => `Album with ${q(cleanTitle(c.track.title))}`,
  },
  {
    id: 'album.artist_year', kinds: ['ALBUM'], tier: 1, weight: 1.2,
    anchors: (c) => A(artistOf(c), 'y' + yearOf(c)),
    build: (c) => (yearOf(c) ? `${artistOf(c)} album, ${yearOf(c)}` : `${artistOf(c)} album`),
  },
  // ---- PERSONAL FLAVOUR (feels like *your* music)
];


const LABELS: Record<AnswerKind, string[]> = {
  TITLE: ['Song title', 'Track name', 'Tune title', 'A song'],
  ARTIST: ['Artist name', 'Performer', 'Who sings?'],
  ALBUM: ['Album title', 'Record name', 'LP title', 'A release'],
  LYRIC: ['Lyric word', 'A sung word', 'Lyric'],
  CATEGORY: [],
};

/** Generic label for a kind that never contains one of the answer's own tokens ("Album title" for an album called "Album"). */
export function safeLabel(c: Candidate): string {
  const cands = c.kind === 'CATEGORY' ? [`A ${c.category ?? 'thing'}`, `Some kind of ${c.category ?? 'thing'}`, 'A word in a song'] : [...LABELS[c.kind], 'Guess it'];
  const g = new Set(c.giveawayTokens);
  for (const l of cands) if (!textHasGiveaway(l, g, c.answer)) return l;
  return 'Guess it from the clip';
}

/**
 * An artist answer is the name without a leading "The" (The Faim → FAIM); the clue says so with "(The) ___" so the answer
 * doesn't look like half a name (H9, user request). '' when there is nothing to say.
 */
export function theNote(c: Pick<Candidate, 'kind' | 'display' | 'answer'>): string {
  return c.kind === 'ARTIST' && /^the\s+/i.test(c.display ?? '') && !c.answer.startsWith('THE') ? '(The) ___' : '';
}

export const KIND_LABEL: Record<AnswerKind, (c: Candidate) => string> = {
  TITLE: safeLabel,
  ARTIST: (c) => (theNote(c) ? `${safeLabel(c)} — ${theNote(c)}` : safeLabel(c)),
  ALBUM: safeLabel,
  LYRIC: safeLabel,
  CATEGORY: safeLabel,
};
