import type { AnswerKind, Candidate, EnrichedTrack, LrcLine } from './types';
import { cutOffWords } from './lyricFragments';
import { answerLetters, cleanTitle, enumeration, fold, mainArtist, stem, stripThe, tokenize } from './normalize';
import { parsePlain, detectRepeats } from './lrc';
import { hashString } from './rng';
import { hasProfanity } from './profanity';
import { allStems, giveawayTokensFor } from './giveaway';
import { STOPWORDS } from '../data/stopwords';
import { isEnglishLine } from './language';
import { CATEGORIES } from '../data/categories';
import type { ThemeEngine } from './theme/score';
import { estimateEntry } from './difficulty';

export interface RepertoireStats {
  /** stem → normalised IDF in 0..1 (1 = rarest) */
  rarity: Map<string, number>;
  maxRank: Map<string, number>;
  trackCount: number;
}

/** answers that are just a function word (the, and, you, with…) — never used, for any kind of answer */
export const isFunctionWord = (answer: string): boolean => STOPWORDS.has(answer.toLowerCase().replace(/[^a-z]/g, ''));

export const lyricLines = (t: EnrichedTrack): LrcLine[] =>
  t.lyrics?.synced?.length ? t.lyrics.synced : t.lyrics?.plain ? parsePlain(t.lyrics.plain) : [];

/** IDF of lyric stems across the repertoire's tracks (document = one track). */
export function buildStats(tracks: readonly EnrichedTrack[]): RepertoireStats {
  const df = new Map<string, number>();
  const maxRank = new Map<string, number>();
  for (const t of tracks) {
    maxRank.set(t.sourceOwner, Math.max(maxRank.get(t.sourceOwner) ?? 0, t.sourceRank));
    const seen = new Set<string>();
    for (const l of lyricLines(t)) for (const tk of l.tokens) if (/^[a-z]{3,}$/.test(tk)) seen.add(stem(tk));
    for (const s of seen) df.set(s, (df.get(s) ?? 0) + 1);
  }
  const N = Math.max(1, tracks.length);
  const maxIdf = Math.log((N + 1) / 1) + 1;
  const rarity = new Map<string, number>();
  for (const [s, d] of df) rarity.set(s, Math.min(1, (Math.log((N + 1) / (d + 1)) + 1) / maxIdf));
  return { rarity, maxRank, trackCount: N };
}

export const familiarityOf = (t: EnrichedTrack, st: RepertoireStats): number => {
  const mr = st.maxRank.get(t.sourceOwner) ?? 0;
  return mr <= 0 ? 0.6 : 1 - (t.sourceRank / (mr + 1)) * 0.9;
};

export interface CandidateOptions {
  kinds: readonly AnswerKind[];
  minLen?: number;
  maxLen: number;
  engine?: ThemeEngine;
  trackScores?: ReadonlyMap<string, number>;
  /** max lyric/category candidates per track */
  perTrackLyric?: number;
  /** puzzle seed: varies which words of a song are offered (same seed → same words) */
  seed?: number;
}

const albumClean = (a: string) =>
  a
    .replace(/\s*[-–]\s*(single|ep)\s*$/i, '')
    .replace(/\s*[([][^)\]]*(deluxe|edition|version|remaster|expanded|anniversary)[^)\]]*[)\]]/gi, '')
    .trim();

function mk(
  partial: Omit<Candidate, 'id' | 'enumeration' | 'estDifficulty'> & { rarity?: number },
  opts: { length: number },
): Candidate {
  const { rarity, ...c } = partial;
  const enumer = enumeration(c.display);
  const total = enumer.reduce((a, b) => a + b, 0);
  return {
    ...c,
    id: `${c.kind}:${c.answer}:${c.trackKey}`,
    enumeration: total === c.answer.length ? enumer : [c.answer.length],
    estDifficulty: estimateEntry({ kind: c.kind, familiarity: c.familiarity, length: opts.length, rarity: rarity ?? 0.5, tierPos: 1, clipDuration: 6, wordCount: enumer.length }),
  };
}

export function buildCandidates(tracks: readonly EnrichedTrack[], o: CandidateOptions): Candidate[] {
  const st = buildStats(tracks);
  const kinds = new Set(o.kinds);
  const minLen = o.minLen ?? 3;
  const out: Candidate[] = [];
  // articles, pronouns and other function words are too obvious to be answers ("THE", "AND", "YOU"…)
  const ok = (a: string) => a.length >= minLen && a.length <= o.maxLen && !hasProfanity(a) && !isFunctionWord(a);

  for (const t of tracks) {
    const fam = familiarityOf(t, st);
    const trackTheme = o.trackScores?.get(t.key) ?? 0;
    const title = cleanTitle(t.title);
    const titleStems = allStems(title);
    const artist = mainArtist(t.artists); // the whole act: MUMFORDSONS, not MUMFORD (H13)
    const artistStems = allStems(artist);
    const base = { trackKey: t.key, owner: t.sourceOwner, familiarity: fam };

    if (kinds.has('TITLE')) {
      const a = answerLetters(title);
      if (ok(a) && !hasProfanity(title)) {
        out.push(mk({ ...base, answer: a, display: title, kind: 'TITLE', themeScore: trackTheme, giveawayTokens: giveawayTokensFor(title) }, { length: a.length }));
      }
    }
    if (kinds.has('ARTIST')) {
      const a = answerLetters(stripThe(artist));
      if (ok(a)) {
        out.push(mk({ ...base, answer: a, display: artist, kind: 'ARTIST', themeScore: o.engine?.hasTerms ? scoreArtist(artist, o.engine) : 0, giveawayTokens: giveawayTokensFor(artist) }, { length: a.length }));
      }
    }
    if (kinds.has('ALBUM') && (t.itunes?.album || t.album)) {
      const al = albumClean(t.itunes?.album ?? t.album ?? '');
      const a = answerLetters(al);
      if (ok(a) && a !== answerLetters(title) && !hasProfanity(al)) {
        out.push(mk({ ...base, answer: a, display: al, kind: 'ALBUM', themeScore: 0, giveawayTokens: giveawayTokensFor(al) }, { length: a.length }));
      }
    }
    if (kinds.has('LYRIC') || kinds.has('CATEGORY')) {
      const lines = lyricLines(t);
      if (!lines.length) continue;
      const { chorus } = detectRepeats(lines);
      // cut-off and stuttered words ("immor-, immortals") are not words: never an answer (H10)
      const cut = cutOffWords(lines);
      type W = { word: string; score: number; ref: NonNullable<Candidate['lyricRef']>; cat?: string; theme: number; rarity: number };
      const best = new Map<string, W>();
      lines.forEach((l, li) => {
        if (!isEnglishLine(l.tokens)) return; // not an English line: no lyric / category answers from it
        l.tokens.forEach((tk, ti) => {
          if (!/^[a-z]+$/.test(tk) || tk.length < 3 || tk.length > 12 || cut.has(tk)) return;
          const cat = CATEGORIES.get(tk);
          if (STOPWORDS.has(tk) && !cat) return;
          const s = stem(tk);
          if (titleStems.has(s) || artistStems.has(s)) return;
          const w = tk.toUpperCase();
          if (!ok(w)) return;
          const rarity = st.rarity.get(s) ?? 0.7;
          const isChorus = chorus.has(li);
          const themeW = o.engine ? o.engine.weight(s) : 0;
          // seeded jitter: a different seed offers different words of the same song (±35 %)
          const jitter = o.seed === undefined ? 1 : 0.65 + 0.7 * (hashString(`${o.seed}|${t.key}|${tk}`) / 4294967296);
          const score = (0.35 + rarity) * (isChorus ? 1.3 : 1) * (ti === 0 ? 1.2 : 1) * (1 + themeW) * (cat ? 1.15 : 1) * jitter;
          const cur = best.get(tk);
          if (!cur || score > cur.score) best.set(tk, { word: tk, score, ref: { lineIndex: li, tokenIndex: ti, chorus: isChorus }, cat, theme: themeW, rarity });
        });
      });
      const top = [...best.values()].sort((a, b) => b.score - a.score || (a.word < b.word ? -1 : 1)).slice(0, (o.perTrackLyric ?? 5) * 3);
      let nl = 0, nc = 0;
      for (const w of top) {
        const asCat = !!w.cat && kinds.has('CATEGORY');
        if (asCat ? nc >= 3 : !kinds.has('LYRIC') || nl >= (o.perTrackLyric ?? 5)) continue;
        asCat ? nc++ : nl++;
        const answer = w.word.toUpperCase();
        out.push(
          mk(
            {
              ...base,
              answer,
              display: w.word,
              kind: asCat ? 'CATEGORY' : 'LYRIC',
              category: asCat ? w.cat : undefined,
              lyricRef: w.ref,
              themeScore: Math.max(w.theme, trackTheme * 0.25),
              giveawayTokens: giveawayTokensFor(w.word),
              rarity: w.rarity,
            },
            { length: answer.length },
          ),
        );
      }
    }
  }
  return out;
}

function scoreArtist(artist: string, eng: ThemeEngine): number {
  let best = 0;
  for (const tk of tokenize(fold(artist))) best = Math.max(best, eng.weight(stem(tk)));
  return best;
}
