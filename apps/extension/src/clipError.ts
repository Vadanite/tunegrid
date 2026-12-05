/**
 * Why a preview clip did not play, for the line under its entry in Preview (E4). `err` is what `audio.play()` rejected with, or
 * the audio element's `MediaError` when loading failed.
 */
export function clipErrorText(err: unknown): string {
  const e = err as { name?: string; code?: number; message?: string } | null;
  let why: string;
  if (e?.name === 'NotAllowedError') why = 'the browser blocked playback — press ▶ again';
  else if (e?.code === 2) why = 'a network error while loading the preview';
  else if (e?.code === 4 || e?.name === 'NotSupportedError') why = "Apple Music doesn't serve this preview any more";
  else if (e?.code === 3) why = 'the preview could not be decoded';
  else if (e?.code === 1 || e?.name === 'AbortError') why = 'loading was interrupted';
  else why = e?.message ? e.message : 'unknown error';
  return `This clip could not be played (${why}). Try again, or press 🎧 clip for another part of the song.`;
}
