import type { NoteItem } from "../../../types/electron";

// Merge only fields the user edited. A transcript written by the meeting
// recorder (or a folder move) must never be replaced by an old note snapshot.
export type NotePatch = Partial<
  Pick<
    NoteItem,
    "title" | "content" | "enhanced_content" | "enhancement_prompt" | "enhanced_at_content_hash"
  >
>;

type Draft = {
  patch: NotePatch;
  failed: boolean;
};

type Entry = {
  draft: Draft;
  timer?: ReturnType<typeof setTimeout>;
  saving?: Promise<boolean>;
  onFailure?: () => void;
};

type WriteNote = (id: number, patch: NotePatch) => Promise<boolean>;

/** Shared by all mounts of the editor in this window. No plaintext on disk. */
export function createNoteDrafts(write: WriteNote) {
  const entries = new Map<number, Entry>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function edit(id: number, patch: NotePatch, onFailure?: () => void) {
    const previous = entries.get(id);
    const draft = { patch: { ...previous?.draft.patch, ...patch }, failed: false };
    const entry = previous ?? { draft };
    entry.draft = draft;
    entry.onFailure = onFailure;
    clearTimeout(entry.timer);
    if (!entry.saving) entry.timer = setTimeout(() => void flush(id), 1000);
    entries.set(id, entry);
    notify();
  }

  // One writer per note. If the user returns to A while its first save is in
  // flight, keep the newest A visible and write it after the older one settles.
  async function drain(id: number, entry: Entry): Promise<boolean> {
    while (entries.get(id) === entry) {
      const current = entry.draft;
      let saved = false;
      try {
        saved = await write(id, current.patch);
      } catch {
        // Also let flush assign its promise before handling a synchronous throw.
        await Promise.resolve();
      }
      if (entries.get(id) !== entry) return false;
      if (current !== entry.draft) continue;
      if (saved) {
        entries.delete(id);
      } else {
        entry.draft = { ...current, failed: true };
        entry.saving = undefined;
      }
      notify();
      if (!saved) entry.onFailure?.();
      return saved;
    }
    return false;
  }

  function flush(id: number): Promise<boolean> {
    const entry = entries.get(id);
    if (!entry) return Promise.resolve(true);
    if (entry.saving) return entry.saving;
    clearTimeout(entry.timer);
    if (entry.draft.failed) {
      entry.draft = { ...entry.draft, failed: false };
      notify();
    }
    entry.saving = drain(id, entry);
    return entry.saving;
  }

  async function flushAll(): Promise<boolean> {
    // Include new edits made while the quit request waits for other notes.
    // Do not loop on a failed save; let the user retry after fixing the cause.
    while (entries.size) {
      await Promise.all(Array.from(entries.keys(), flush));
      if (Array.from(entries.values()).some((entry) => entry.draft.failed)) return false;
    }
    return true;
  }

  function discard(id: number) {
    clearTimeout(entries.get(id)?.timer);
    if (entries.delete(id)) notify();
  }

  return {
    subscribe,
    edit,
    flush,
    flushAll,
    discard,
    get: (id: number | null) => (id == null ? undefined : entries.get(id)?.draft),
  };
}

// A hidden tray window may stay mounted. Dispatch IPC while it's still alive;
// never block a vault-triggered reload.
export function bindNoteFlush(
  target: EventTarget,
  id: number,
  drafts: Pick<ReturnType<typeof createNoteDrafts>, "flush">
) {
  const flush = () => void drafts.flush(id);
  target.addEventListener("blur", flush);
  target.addEventListener("beforeunload", flush);
  return () => {
    target.removeEventListener("blur", flush);
    target.removeEventListener("beforeunload", flush);
    flush();
  };
}
