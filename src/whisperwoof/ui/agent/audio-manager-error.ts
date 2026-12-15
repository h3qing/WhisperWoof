/** The shape audioManager.js hands to onError (title + description, no message). */
export interface AudioManagerError {
  title?: string;
  description?: string;
  message?: string;
}

/** Visible text for a dictation or agent error. Never just "Transcription failed" when a title exists. */
export function formatAudioManagerError(
  error: AudioManagerError | string | null | undefined
): string {
  if (typeof error === "string") return error || "Transcription failed";
  if (!error) return "Transcription failed";
  const fromTitle = [error.title, error.description].filter(Boolean).join(": ");
  return fromTitle || error.message || "Transcription failed";
}
