import { fold } from '@tunegrid/core';

const norm = (s: string) => fold(s).toLowerCase().replace(/\s+/g, ' ').trim();
// what may stand next to one act's name inside Apple's artist field ("Earth, Wind & Fire & The Emotions", "X feat. Y")
const SEP = '(?:&|and|with|x|feat\\.?|ft\\.?|featuring)';
const BEFORE = new RegExp(`(?:^|\\s${SEP}\\s)$`);
const AFTER = new RegExp(`^(?:$|\\s${SEP}\\s|\\s?\\()`);

/** Apple's own way of listing several acts: "A & B", "A, B & C" */
const listing = (parts: readonly string[]) => (parts.length < 2 ? parts[0] : parts.slice(0, -1).join(', ') + ' & ' + parts[parts.length - 1]);

/** `run` is one whole name inside `apple` (not the start of a longer name, not part of a word) */
function isWholeName(apple: string, run: string): boolean {
  for (let at = apple.indexOf(run); at >= 0; at = apple.indexOf(run, at + 1)) {
    if (BEFORE.test(apple.slice(0, at)) && AFTER.test(apple.slice(at + run.length))) return true;
  }
  return false;
}

/**
 * Song sources split their artist field at every ", ", which cuts acts with a comma in their name in two ("Earth, Wind & Fire"
 * → "Earth" + "Wind & Fire", "Tyler, The Creator" → "Tyler" + "The Creator"). Apple Music lists such an act as one name, so after
 * a song is matched, neighbouring parts whose ", "-join is one whole name in Apple's artist field are joined back (R4).
 * Real collaborations stay apart: Apple lists them as "A & B" / "A, B & C", or names only the lead act ("Mark Ronson").
 */
export function joinBandNames(artists: readonly string[], appleArtist: string | undefined): string[] {
  if (artists.length < 2 || !appleArtist) return [...artists];
  const apple = norm(appleArtist);
  // Apple's listing of separate acts; ambiguous when an act's own name has an "&" ("Earth, Wind & Fire & The Emotions")
  if (!artists.some((a) => / & /.test(a)) && apple === norm(listing(artists))) return [...artists];
  const parts = artists.map(norm);
  const out: string[] = [];
  for (let i = 0; i < artists.length; ) {
    let end = i + 1;
    for (let j = artists.length; j >= i + 2; j--) {
      if (isWholeName(apple, parts.slice(i, j).join(', '))) {
        end = j;
        break;
      }
    }
    out.push(artists.slice(i, end).join(', '));
    i = end;
  }
  return out;
}
