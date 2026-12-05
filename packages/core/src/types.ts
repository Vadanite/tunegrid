// Shared data model. Pure data, JSON-serialisable (everything crosses worker / socket / extension boundaries).

export type SourceKind = 'spotify-embed' | 'spotify' | 'lastfm' | 'csv' | 'text' | 'apple';
export type Direction = 'ACROSS' | 'DOWN';
export type AnswerKind = 'TITLE' | 'ARTIST' | 'ALBUM' | 'LYRIC' | 'CATEGORY';
export type ClipKind = 'NAME_THAT_TUNE' | 'FINISH_THE_LYRIC' | 'WHO_SINGS' | 'CONTEXT' | 'FALLBACK_ARTIST' | 'INSTRUMENTAL';
export type LayoutKind = 'freeform' | 'compact' | 'symmetric' | 'shaped' | 'blocked' | 'barred';

export interface Track {
  key: string; // normArtist|normTitle
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  explicit?: boolean;
  year?: number;
  genre?: string;
  trackNumber?: number;
  isrc?: string;
  /** play-rank or playlist position (0 = most familiar) */
  sourceRank: number;
  /** player / owner label, used for versus & co-op quotas */
  sourceOwner: string;
  source: SourceKind;
  /** source collection name, e.g. playlist title */
  collection?: string;
  /** exact Apple Music match already known (from an Apple Music link) — skips the search */
  preMatched?: ItunesMatch;
  /** which pasted link / profile / person this song came from — links get an equal share of the puzzle */
  group?: string;
  /** inside a profile: which of its playlists (each playlist gets an equal share of the profile's share) */
  subgroup?: string;
}

export interface LrcLine {
  /** start time in seconds from the beginning of the song */
  t: number;
  /** end time = next line start (or t + 4 for the last line) */
  end: number;
  text: string;
  /** lower-cased, diacritic-folded word tokens */
  tokens: string[];
}

export interface ItunesMatch {
  id: string;
  previewUrl: string;
  artworkUrl: string; // 60x60
  title: string;
  artist: string;
  album?: string;
  year?: number;
  genre?: string;
  trackNumber?: number;
  durationMs?: number;
  score?: number;
  /** an alternate version (remix, live…) kept after a fresh search found nothing better, so it is not searched again (H8) */
  versionChecked?: boolean;
}

export interface AlignResult {
  /** every plausible offset (seconds into the full song where the 30 s preview starts), best first */
  offsets: number[];
  confidence: number; // 0..1
  /** lines expected within the preview under the best hypothesis, preview-relative times */
  linesInPreview: { text: string; start: number; end: number }[];
  /** vocal-activity per 0.25 s of preview (0/1), for instrumental detection & debugging */
  vocalMask?: number[];
  /** onset density per second of the preview, 0..1 */
  onsetDensity?: number[];
}

export interface EnrichedTrack extends Track {
  itunes: ItunesMatch;
  lyrics?: { plain?: string; synced?: LrcLine[]; instrumental?: boolean };
  clipAnalysis?: AlignResult;
}

export interface Candidate {
  /** unique: kind:answer:trackKey */
  id: string;
  /** letters only, A–Z */
  answer: string;
  /** human-friendly text of the answer, e.g. "Don't Stop Believin'" */
  display: string;
  /** word lengths for multi-word answers, e.g. [4,3,7] */
  enumeration: number[];
  kind: AnswerKind;
  trackKey: string;
  /** for LYRIC / CATEGORY: where the word lives */
  lyricRef?: { lineIndex: number; tokenIndex: number; chorus: boolean };
  category?: string;
  themeScore: number; // 0..1
  familiarity: number; // 0..1, 1 = very familiar
  estDifficulty: number; // 1..10
  /** stems that would reveal the answer if present in a clue or clip */
  giveawayTokens: string[];
  owner: string;
}

export interface Placement {
  candidate: Candidate;
  row: number;
  col: number;
  dir: Direction;
}

export interface Clip {
  startSec: number;
  durationSec: number;
  kind: ClipKind;
  /** 0..1 how sure we are the window excludes every giveaway line */
  safeConfidence: number;
  /** true if the audio comes from a different track than the answer's (same-artist swap) */
  swapped?: boolean;
  note?: string;
}

export interface Clue {
  text: string;
  template: string;
  /** ladder rung texts (index 0 = rung 1 = category label) */
  hintLadder: string[];
  /** anchors used, for the "no two crossing clues share an anchor" rule */
  anchors: string[];
}

export interface AudioRef {
  trackKey: string;
  itunesId: string;
  previewUrl: string;
  artworkUrl: string;
  title: string;
  artist: string;
}

export interface Entry {
  id: string;
  number: number;
  answer: string;
  display: string;
  enumeration: number[];
  kind: AnswerKind;
  row: number;
  col: number;
  dir: Direction;
  clue: Clue;
  clip: Clip;
  audio: AudioRef;
  /** the track the answer was derived from (may differ from audio.trackKey on a swap) */
  sourceTrackKey: string;
  owner: string;
  estDifficulty: number;
  giveawayTokens: string[];
}

export interface Puzzle {
  version: 1;
  seed: number;
  title: string;
  width: number;
  height: number;
  layout: LayoutKind;
  /** solution letters; '' = void/block cell */
  cells: string[][];
  /** Crosstune-style bars: "x,y,right" | "x,y,bottom" */
  bars: string[];
  /** "row,col" strings of cells that are shown filled in */
  prefilled: string[];
  entries: Entry[];
  difficulty: { target: number; estimated: number };
  warnings: string[];
  /** layout actually produced when a fallback happened */
  layoutUsed?: LayoutKind;
  /** cells whose real character is a symbol standing in for the letter in `cells` ("3,4" → "$" for the S of Wi$hlist). See withSymbols(). */
  symbols?: Record<string, string>;
}
