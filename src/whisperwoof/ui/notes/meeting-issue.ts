/**
 * Why a recording could not start, started without one of its two sources
 * (the mic, macOS system audio), or ran into trouble after it started. The
 * recording hook reports these and the control panel shows them, so a failure
 * is never silent.
 */

export type MeetingIssueKind =
  /** System audio could not start; the mic records alone. */
  | "systemAudioFailed"
  /** The mic could not open; system audio records alone. */
  | "micUnavailable"
  /** The preferred mic was missing; the system default is recording. */
  | "micFallback"
  /** Neither source works: nothing is recording. */
  | "noAudioSource"
  /** The meeting could not start at all (sign-in, vault locked, model, ...). */
  | "startFailed"
  /** The transcription connection was lost; audio is saved locally. */
  | "connectionLost"
  /** A mid-recording stream error that is not one of the cases above. */
  | "streamError"
  /** Stopping the recording failed. */
  | "stopFailed";

export interface MeetingIssue {
  kind: MeetingIssueKind;
  /** The underlying message, shown last so the cause is never hidden. */
  detail: string;
  /** Recording is not running because of this. */
  fatal: boolean;
  /** The system audio helper's code, or the mic error name (NotAllowedError, ...). */
  code?: string | null;
}

export type MeetingIssueMessageKey =
  | "systemAudioPermission"
  | "systemAudioFailed"
  | "micBlocked"
  | "micUnavailable"
  | "micFallback"
  | "noAudioSourcePermission"
  | "noAudioSource"
  | "startFailed"
  | "connectionLost"
  | "streamError"
  | "stopFailed";

const PERMISSION_CODES = new Set(["permission_denied", "NotAllowedError", "SecurityError"]);
const PERMISSION_TEXT = /permission|not allowed|denied|timed out starting macos audio tap/i;

/** Whether a permission is the likely cause (macOS Privacy settings), by code first, then by text. */
export function isPermissionProblem(code: string | null | undefined, detail: string): boolean {
  if (code && PERMISSION_CODES.has(code)) return true;
  return PERMISSION_TEXT.test(detail);
}

/** Which message to show for an issue (the text lives in the locale files). */
export function meetingIssueMessageKey(issue: MeetingIssue): MeetingIssueMessageKey {
  const permission = isPermissionProblem(issue.code, issue.detail);
  switch (issue.kind) {
    case "systemAudioFailed":
      return permission ? "systemAudioPermission" : "systemAudioFailed";
    case "micUnavailable":
      return permission ? "micBlocked" : "micUnavailable";
    case "micFallback":
      return "micFallback";
    case "noAudioSource":
      return permission ? "noAudioSourcePermission" : "noAudioSource";
    case "connectionLost":
      return "connectionLost";
    case "streamError":
      return "streamError";
    case "stopFailed":
      return "stopFailed";
    default:
      return "startFailed";
  }
}

/**
 * Turn a mid-recording message from main into an issue, or null for
 * transient reconnect status that should not pop a toast.
 */
export function issueFromStreamError(message: string | null | undefined): MeetingIssue | null {
  const detail = (message ?? "").trim();
  if (!detail) return null;
  if (/\breconnecting\b/i.test(detail) || /\breconnected\b/i.test(detail)) return null;
  if (/audio is saved locally/i.test(detail)) {
    return { kind: "connectionLost", detail, fatal: false };
  }
  if (/audio tap|system audio/i.test(detail) || isPermissionProblem(null, detail)) {
    return {
      kind: "systemAudioFailed",
      detail,
      fatal: false,
      code: isPermissionProblem(null, detail) ? "permission_denied" : null,
    };
  }
  return { kind: "streamError", detail, fatal: false };
}
