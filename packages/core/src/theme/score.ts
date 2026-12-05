import type { EnrichedTrack, Track } from '../types';
import { cleanTitle, fold, stem, tokenize } from '../normalize';
import { parsePlain } from '../lrc';
import type { ParsedTheme } from './parse';
import { expandTheme, type ExpandedTheme } from './lexicon';

export type Strictness = 'strict' | 'loose';

export interface ThemeEngine {
  theme: ParsedTheme;
  expanded: ExpandedTheme;
  /** weight of a stem: 1 direct, 0.6 expanded, 0 otherwise */
  weight(stemmed: string): number;
  hasTerms: boolean;
}

export function makeEngine(theme: ParsedTheme): ThemeEngine {
  const expanded = expandTheme(theme);
  return {
    theme,
    expanded,
    hasTerms: expanded.direct.size + expanded.expanded.size > 0,
    weight: (s) => (expanded.direct.has(s) ? 1 : expanded.expanded.has(s) ? 0.6 : 0),
  };
}

const yearOf = (t: Track | EnrichedTrack) => t.year ?? (t as EnrichedTrack).itunes?.year;
const genreOf = (t: Track | EnrichedTrack) => t.genre ?? (t as EnrichedTrack).itunes?.genre ?? '';
const albumOf = (t: Track | EnrichedTrack) => t.album ?? (t as EnrichedTrack).itunes?.album ?? '';

/** Hard filters (artist / genre / album / year / exclusions). Unknown metadata fails an active filter. */
export function passesFilters(t: Track | EnrichedTrack, th: ParsedTheme): boolean {
  const f = th.filters;
  const artists = fold(t.artists.join(' ')).toLowerCase();
  if (f.artist.length && !f.artist.some((a) => artists.includes(fold(a)))) return false;
  if (f.genre.length) {
    const g = fold(genreOf(t)).toLowerCase();
    if (!g || !f.genre.some((x) => g.includes(fold(x)))) return false;
  }
  if (f.album.length) {
    const al = fold(albumOf(t)).toLowerCase();
    if (!al || !f.album.some((x) => al.includes(fold(x)))) return false;
  }
  if (f.yearFrom !== undefined) {
    const y = yearOf(t);
    if (!y || y < f.yearFrom || y > (f.yearTo ?? f.yearFrom)) return false;
  }
  if (th.excludeStems.length) {
    const meta = new Set([...tokenize(t.title), ...tokenize(artists), ...tokenize(albumOf(t))].map(stem));
    if (th.excludeStems.some((s) => meta.has(s))) return false;
  }
  return true;
}

/** weighted share of distinct theme stems hit by a token list, 0..1 (a single strong hit already counts) */
function hitScore(tokens: string[], eng: ThemeEngine): number {
  let best = 0;
  let sum = 0;
  const seen = new Set<string>();
  for (const tk of tokens) {
    const s = stem(tk);
    if (seen.has(s)) continue;
    seen.add(s);
    const w = eng.weight(s);
    if (w) (sum += w, (best = Math.max(best, w)));
  }
  return Math.min(1, Math.max(best * 0.7, sum / 3));
}

export interface TrackThemeScore {
  score: number; // 0..1
  parts: { title: number; album: number; genre: number; artist: number; lyrics: number };
}

/**
 * Track score = (3·title + 2·album + 3·genre + 2·artist + 4·lyrics) / 14 .. rescaled so one strong title hit ≈ 0.6+.
 * Lyric component is hits-per-100-words normalised (cap at 4 hits / 100 words).
 */
export function scoreTrack(t: Track | EnrichedTrack, eng: ThemeEngine): TrackThemeScore {
  if (!eng.hasTerms) return { score: 0, parts: { title: 0, album: 0, genre: 0, artist: 0, lyrics: 0 } };
  const title = hitScore(tokenize(cleanTitle(t.title)), eng);
  const album = hitScore(tokenize(albumOf(t)), eng);
  const genre = hitScore(tokenize(genreOf(t)), eng);
  const artist = hitScore(tokenize(t.artists.join(' ')), eng);
  let lyrics = 0;
  const ly = (t as EnrichedTrack).lyrics;
  const lines = ly?.synced?.length ? ly.synced : ly?.plain ? parsePlain(ly.plain) : [];
  if (lines.length) {
    let words = 0;
    let hits = 0;
    for (const l of lines) {
      for (const tk of l.tokens) {
        words++;
        const w = eng.weight(stem(tk));
        if (w) hits += w;
      }
    }
    if (words) lyrics = Math.min(1, hits / (words / 100) / 4);
  }
  const raw = 3 * title + 2 * album + 3 * genre + 2 * artist + 4 * lyrics;
  return { score: Math.min(1, raw / 6), parts: { title, album, genre, artist, lyrics } };
}

export interface ThemeFilterResult<T> {
  tracks: T[];
  scores: Map<string, number>;
  warning?: string;
}

/**
 * Hard filters always apply. With free-text terms: strict keeps score > 0; loose keeps all (score = ranking weight).
 * Warns if fewer than ~15 tracks qualify.
 */
export function applyTheme<T extends Track | EnrichedTrack>(tracks: readonly T[], eng: ThemeEngine, strictness: Strictness): ThemeFilterResult<T> {
  const scores = new Map<string, number>();
  const out: T[] = [];
  for (const t of tracks) {
    if (!passesFilters(t, eng.theme)) continue;
    const s = scoreTrack(t, eng).score;
    scores.set(t.key, s);
    if (strictness === 'strict' && eng.hasTerms && s <= 0) continue;
    out.push(t);
  }
  const warning = out.length < 15 ? `Only ${out.length} track${out.length === 1 ? '' : 's'} match this theme — expect a small or sparse puzzle. Try Loose mode or fewer filters.` : undefined;
  return { tracks: out, scores, warning };
}
