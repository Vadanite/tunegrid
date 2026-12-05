/** said after a failed or cancelled Generate when the puzzle you had is shown again (E5) */
export const KEPT_NOTE = 'Your previous puzzle is still here.';

/** the message for a Generate that failed or was cancelled: says the earlier puzzle was kept, when there was one */
export function failedGenerateText(message: string, hadPuzzle: boolean): string {
  return hadPuzzle ? `${message} ${KEPT_NOTE}` : message;
}
