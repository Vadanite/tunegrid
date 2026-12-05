/**
 * Alternate versions of a song (H8, user request): remixes, live and acoustic takes, sped-up / slowed edits, karaoke and the like.
 * Matching prefers the plain original whenever Apple Music has it and uses an alternate only when nothing else matches — or when
 * the song itself is that version ("Toxic (Club Mix)").
 *
 * Only the version part of a name is looked at — text in brackets, or after " - " — so titles such as "Live Forever" or
 * "Mix Tape" are not mistaken for versions. Album names are also checked for whole-album versions ("Live at Wembley", "Remixes").
 * "Remastered" is the same recording and does not count.
 */
const MARKERS =
  /\b(?:re-?mix(?:es|ed)?|(?:club|radio|extended|dub|vocal|dance|house)\s+mix|mix|live|acoustic|unplugged|sped[\s-]?up|slowed|reverb|nightcore|instrumentals?|karaoke|cover|demo|a\s?cappella|acapella|stripped|orchestral|piano version|radio edit|edit|rework|bootleg|mash-?up|vip|8[\s-]?bit|lullaby|tribute)\b/i;
const ALBUM_MARKERS = /\b(?:live (?:at|from|in|on)|karaoke|remixes|remixed|sped[\s-]?up|slowed|instrumentals|tribute|lullaby|8[\s-]?bit|acoustic sessions|unplugged)\b/i;

/** the parts of a name that describe a version: bracketed text and anything after " - " */
function versionParts(name: string): string {
  const bracketed = [...name.matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1]);
  const dash = name.split(/\s[-–—]\s/).slice(1);
  // the original release named as such is not an alternate: "Song (Original Mix)", "Song - Album Version", "Song - Single Edit"
  return [...bracketed, ...dash].join(' | ').replace(/\b(?:original|album|single)\s+(?:mix|version|edit)\b/gi, '');
}

/** true when this title or album names an alternate version */
export function isAltVersion(title: string, album?: string): boolean {
  return MARKERS.test(versionParts(title)) || (!!album && (ALBUM_MARKERS.test(album) || MARKERS.test(versionParts(album).replace(/\b(?:deluxe|expanded|anniversary|edition|remaster(?:ed)?)\b/gi, ''))));
}

/** an Apple Music result is a different kind of version than the song asks for (an alternate for a plain song, or the reverse) */
export function versionMismatch(source: { title: string; album?: string }, result: { title: string; album?: string }): boolean {
  return isAltVersion(source.title) !== isAltVersion(result.title, result.album);
}

/** score taken off a result whose version doesn't match: enough for the original to win, not enough to lose an only match */
export const VERSION_PENALTY = 0.15;
