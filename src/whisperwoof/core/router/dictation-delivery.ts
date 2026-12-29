import type { DictationRoute } from "./dictation-route";
import { noticeExcerpt, NOTICE_MS, type NoticeInput } from "../indicator/notices";

export type Destination = DictationRoute | "transcribe-only";
type NoteResult = { success: boolean; name?: string; project?: { name?: string } };
type Delivery =
  | { status: "pasted" | "copied" | "transcribed" | "failed" }
  | { status: "saved"; note: NoteResult };

export function destinationFor(
  route: DictationRoute,
  autoPaste: boolean,
  keepClipboard: boolean
): Destination {
  if (route !== "paste-at-cursor" || autoPaste) return route;
  return keepClipboard ? "copy-to-clipboard" : "transcribe-only";
}

interface Outputs {
  paste: () => Promise<boolean>;
  copy: () => Promise<void>;
  save: (project: boolean) => Promise<NoteResult | undefined>;
}

// Success means that the output operation completed, not that a third-party
// editor rendered the keystroke. No retry calls the recognizer or history.
export async function deliver(to: Destination, outputs: Outputs): Promise<Delivery> {
  try {
    switch (to) {
      case "transcribe-only":
        return { status: "transcribed" };
      case "paste-at-cursor":
        return { status: (await outputs.paste()) ? "pasted" : "failed" };
      case "copy-to-clipboard":
        await outputs.copy();
        return { status: "copied" };
      default: {
        const note = await outputs.save(to === "project");
        return note?.success ? { status: "saved", note } : { status: "failed" };
      }
    }
  } catch {
    return { status: "failed" };
  }
}

interface Recovery {
  text: string;
  destination: Destination;
  notify: (notice: NoticeInput) => string;
  dismiss: (id: string) => void;
  t: (key: string) => string;
  paste: () => Promise<boolean>;
  copy: () => Promise<void>;
  onRecovered: () => void;
}

// The action holds just this result in memory for the lifetime of the notice.
// A save with a lost acknowledgement might have succeeded: never create a
// second note automatically. Offer a copy instead.
export function offerRecovery(recovery: Recovery) {
  const { text, destination, notify, dismiss, t } = recovery;
  const paste = destination === "paste-at-cursor";
  const failure = paste
    ? "pasteFailed"
    : destination === "copy-to-clipboard"
      ? "copyFailed"
      : "saveFailed";
  const label = (key: string) => t("hooks.audioRecording." + key);
  let answered = false;
  async function retry(copy: boolean) {
    if (answered) return;
    answered = true;
    try {
      if (copy) await recovery.copy();
      else if (!(await recovery.paste())) throw new Error("Paste failed");
    } catch {
      dismiss(id);
      offerRecovery({
        ...recovery,
        destination: copy && !paste ? "copy-to-clipboard" : destination,
      });
      return;
    }
    dismiss(id);
    recovery.onRecovered();
    notify({
      sign: copy ? "Copied" : "Pasted",
      title: label(copy ? "copied" : "pasted"),
      tone: "success",
      durationMs: NOTICE_MS.brief,
    });
  }
  const id = notify({
    sign: "Error",
    tone: "error",
    title: label(failure),
    description: noticeExcerpt(text),
    durationMs: NOTICE_MS.held,
    actions: [
      { label: label("copy"), onClick: () => retry(true), primary: !paste },
      ...(paste ? [{ label: label("retry"), onClick: () => retry(false), primary: true }] : []),
    ],
  });
}
