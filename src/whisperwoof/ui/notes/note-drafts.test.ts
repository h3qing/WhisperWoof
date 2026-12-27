import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { bindNoteFlush, createNoteDrafts, type NotePatch } from "./note-drafts";

describe("note drafts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("unmount at 100 ms submits all fields immediately and never repeats the write", async () => {
    const write = vi.fn(async () => true);
    const drafts = createNoteDrafts(write);
    const leave = bindNoteFlush(new EventTarget(), 1, drafts);
    drafts.edit(1, { title: "new" });
    drafts.edit(1, { content: "draft" });
    drafts.edit(1, { enhanced_content: "edited summary" });
    await vi.advanceTimersByTimeAsync(100);
    expect(write).not.toHaveBeenCalled();
    leave();
    expect(write).toHaveBeenCalledWith(1, {
      title: "new",
      content: "draft",
      enhanced_content: "edited summary",
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(write).toHaveBeenCalledOnce();
    expect(drafts.get(1)).toBeUndefined();
  });

  it("typing in B never cancels A, and A → B → A drains writes in order", async () => {
    let finish!: (ok: boolean) => void;
    const first = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const write = vi.fn(async (_id: number, _patch: NotePatch) => true).mockReturnValueOnce(first);
    const drafts = createNoteDrafts(write);
    drafts.edit(1, { content: "A" });
    const saving = drafts.flush(1);
    drafts.edit(2, { content: "B" });
    drafts.edit(1, { content: "A2" });
    drafts.edit(1, { title: "new title" });
    expect(drafts.flush(1)).toBe(saving);
    expect(drafts.get(1)?.patch.content).toBe("A2");
    await vi.advanceTimersByTimeAsync(1000);
    expect(write.mock.calls).toEqual([
      [1, { content: "A" }],
      [2, { content: "B" }],
    ]);
    finish(true);
    expect(await saving).toBe(true);
    expect(write).toHaveBeenLastCalledWith(1, { content: "A2", title: "new title" });
    expect(drafts.get(1)).toBeUndefined();
    expect(drafts.get(2)).toBeUndefined();
  });

  it("retains changes on errors and rejected acknowledgements until retry succeeds", async () => {
    const write = vi
      .fn(async () => true)
      .mockRejectedValueOnce(new Error("locked"))
      .mockResolvedValueOnce(false);
    const failed = vi.fn();
    const drafts = createNoteDrafts(write);
    drafts.edit(7, { content: "keep" }, failed);
    expect(await drafts.flush(7)).toBe(false);
    expect(drafts.get(7)).toEqual({ failed: true, patch: { content: "keep" } });
    drafts.edit(7, { title: "also keep" }, failed);
    expect(await drafts.flush(7)).toBe(false);
    expect(failed).toHaveBeenCalledTimes(2);
    expect(await drafts.flush(7)).toBe(true);
    expect(write).toHaveBeenLastCalledWith(7, { content: "keep", title: "also keep" });
    expect(drafts.get(7)).toBeUndefined();
  });

  it.each(["blur", "beforeunload"])(
    "flushes immediately on %s and removes the listener",
    async (event) => {
      const write = vi.fn(async () => true);
      const drafts = createNoteDrafts(write);
      const target = new EventTarget();
      const leave = bindNoteFlush(target, 1, drafts);
      drafts.edit(1, { title: "hidden" });
      target.dispatchEvent(new Event(event));
      expect(write).toHaveBeenCalledOnce();
      await drafts.flush(1);
      leave();
      drafts.edit(1, { title: "later" });
      target.dispatchEvent(new Event(event));
      expect(write).toHaveBeenCalledOnce();
      drafts.discard(1);
    }
  );

  it("discards a deleted note without recreating its pending draft", async () => {
    const write = vi.fn(async () => true);
    const drafts = createNoteDrafts(write);
    drafts.edit(7, { content: "deleted" });
    drafts.discard(7);
    await drafts.flush(7);
    await vi.advanceTimersByTimeAsync(2000);
    expect(write).not.toHaveBeenCalled();
  });

  it("quit waits for pending writes, later edits, and notes opened while draining", async () => {
    let resolveFirst!: (ok: boolean) => void;
    const first = new Promise<boolean>((resolve) => {
      resolveFirst = resolve;
    });
    const write = vi.fn(async (_id: number, _patch: NotePatch) => true).mockReturnValueOnce(first);
    const drafts = createNoteDrafts(write);
    drafts.edit(1, { title: "first" });
    const saving = drafts.flush(1);
    drafts.edit(2, { content: "second" });
    const quit = drafts.flushAll();
    drafts.edit(1, { title: "first revised" });
    drafts.edit(3, { title: "third" });
    expect(write.mock.calls).toEqual([
      [1, { title: "first" }],
      [2, { content: "second" }],
    ]);
    resolveFirst(true);
    expect(await saving).toBe(true);
    expect(await quit).toBe(true);
    expect(write.mock.calls.slice(2)).toEqual([
      [1, { title: "first revised" }],
      [3, { title: "third" }],
    ]);
    expect(await drafts.flushAll()).toBe(true);
    expect(write).toHaveBeenCalledTimes(4);
  });

  it("quit reports an unsaved note and can retry it without rewriting successful notes", async () => {
    const write = vi.fn(async () => true).mockResolvedValueOnce(false);
    const drafts = createNoteDrafts(write);
    drafts.edit(5, { content: "draft" });
    drafts.edit(6, { title: "ok" });
    expect(await drafts.flushAll()).toBe(false);
    expect(drafts.get(5)?.failed).toBe(true);
    expect(drafts.get(6)).toBeUndefined();
    expect(write).toHaveBeenCalledTimes(2);
    expect(await drafts.flushAll()).toBe(true);
    expect(write).toHaveBeenLastCalledWith(5, { content: "draft" });
  });
});
