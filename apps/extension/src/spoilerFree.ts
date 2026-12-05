/**
 * Spoiler-free preview (E3): clues name songs, albums and artists (' — "Title" (Artist)', 'Track 2 on X's album "…"'), so the
 * spoiler-free mode masks them the same way it masks the audio line: a quoted song title becomes "song #n" (same numbering), any
 * other quoted name (an album) becomes "…", and artist names become "the artist". Quoted lyrics with a gap ("…___…") stay.
 */
import { cleanTitle, fold } from '@tunegrid/core';

export interface MaskSong {
  title: string;
  artist: string;
  no: number;
}

const norm = (s: string) => fold(cleanTitle(s)).toLowerCase().replace(/\s+/g, ' ').trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** every artist name the songs credit, longest first ("Mark Ronson & Bruno Mars" → also "Mark Ronson", "Bruno Mars") */
function artistNames(songs: readonly MaskSong[]): string[] {
  const names = new Set<string>();
  for (const s of songs) {
    const full = s.artist.trim();
    if (full) names.add(full);
    for (const part of full.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bfeaturing\b|\band\b|\bx\b)\s*/i)) if (part.trim().length >= 2) names.add(part.trim());
  }
  return [...names].sort((a, b) => b.length - a.length);
}

export function maskClue(text: string, songs: readonly MaskSong[]): string {
  const byTitle = new Map(songs.map((s) => [norm(s.title), s.no]));
  // quoted names first, so an artist inside a song title isn't masked twice
  let out = text.replace(/"([^"]*)"/g, (m, inner: string) => {
    if (inner.includes('___')) return m; // a lyric with its gap: no names in it
    const no = byTitle.get(norm(inner));
    return no ? `"song #${no}"` : '"…"';
  });
  for (const name of artistNames(songs)) out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${escape(name)}(?=$|[^\\p{L}\\p{N}])`, 'giu'), '$1the artist');
  return out;
}
