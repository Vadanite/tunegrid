import type { AnswerKind } from '../types';
import { fold, stem, tokenize } from '../normalize';
import { STOPWORDS } from '../../data/stopwords';

export interface ThemeFilters {
  artist: string[];
  genre: string[];
  album: string[];
  yearFrom?: number;
  yearTo?: number;
  kinds?: AnswerKind[];
}

export interface ParsedTheme {
  raw: string;
  /** free-text terms (lower-case, folded). Quoted phrases stay as one term. */
  terms: string[];
  /** stems of the terms (single words only) */
  stems: string[];
  exclude: string[];
  excludeStems: string[];
  filters: ThemeFilters;
  errors: string[];
}

export const THEME_GRAMMAR_HELP = [
  'Free text: night drive, summer love, "road trip"',
  'artist:"Taylor Swift"   genre:rock   album:"25"',
  'year:1990-1999   decade:90s   year:2015',
  '-word excludes a term (e.g. night -sad)',
  'kind:lyrics|titles|artists|albums|categories',
];

const KIND_MAP: Record<string, AnswerKind> = {
  lyrics: 'LYRIC', lyric: 'LYRIC', words: 'LYRIC', titles: 'TITLE', title: 'TITLE', songs: 'TITLE',
  artists: 'ARTIST', artist: 'ARTIST', albums: 'ALBUM', album: 'ALBUM', categories: 'CATEGORY', category: 'CATEGORY',
};

const TOKEN_RE = /(-?)(?:([a-z]+):)?(?:"([^"]*)"|(\S+))/gi;

export function parseTheme(input: string): ParsedTheme {
  const out: ParsedTheme = { raw: input, terms: [], stems: [], exclude: [], excludeStems: [], filters: { artist: [], genre: [], album: [] }, errors: [] };
  const text = fold(input);
  for (const m of text.matchAll(TOKEN_RE)) {
    const neg = m[1] === '-';
    const key = m[2]?.toLowerCase();
    const val = (m[3] ?? m[4] ?? '').trim();
    if (!val) continue;
    if (key && ['artist', 'genre', 'album', 'year', 'decade', 'kind'].includes(key)) {
      if (key === 'artist') out.filters.artist.push(val.toLowerCase());
      else if (key === 'genre') out.filters.genre.push(val.toLowerCase());
      else if (key === 'album') out.filters.album.push(val.toLowerCase());
      else if (key === 'kind') {
        const ks = val.toLowerCase().split(/[|,]/).map((k) => KIND_MAP[k.trim()]).filter(Boolean);
        if (ks.length) out.filters.kinds = [...new Set([...(out.filters.kinds ?? []), ...ks])];
        else out.errors.push(`Unknown kind "${val}"`);
      } else if (key === 'year') {
        const r = val.match(/^(\d{4})(?:\s*[-–]\s*(\d{4}))?$/);
        if (r) (out.filters.yearFrom = Number(r[1]), (out.filters.yearTo = Number(r[2] ?? r[1])));
        else out.errors.push(`Bad year "${val}" (use 1999 or 1990-1999)`);
      } else {
        const d = val.match(/^(\d{2}|\d{4})s$/i);
        if (d) {
          let y = Number(d[1]);
          if (d[1].length === 2) y += y <= 30 ? 2000 : 1900;
          out.filters.yearFrom = y;
          out.filters.yearTo = y + 9;
        } else out.errors.push(`Bad decade "${val}" (use 90s or 1990s)`);
      }
      continue;
    }
    const word = (key ? `${key}:${val}` : val).toLowerCase();
    const toks = tokenize(word);
    if (!toks.length) continue;
    if (neg) {
      out.exclude.push(toks.join(' '));
      for (const t of toks) out.excludeStems.push(stem(t));
    } else {
      const content = toks.filter((t) => !STOPWORDS.has(t));
      if (!content.length) continue;
      out.terms.push(m[3] !== undefined ? toks.join(' ') : toks[0]);
      for (const t of content) out.stems.push(stem(t));
    }
  }
  out.stems = [...new Set(out.stems)];
  out.excludeStems = [...new Set(out.excludeStems)];
  return out;
}
