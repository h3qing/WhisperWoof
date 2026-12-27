import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { flushNoteDrafts } from "../../../helpers/noteDraftQuit";

function setup() {
  const ipc = new EventEmitter();
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: vi.fn(),
  });
  const panel = { webContents: contents, isDestroyed: () => false };
  const pending = flushNoteDrafts(panel, ipc, 3000);
  const [, id] = contents.send.mock.calls[0];
  return { ipc, contents, pending, id };
}

describe("quit confirmation for unsaved notes", () => {
  it("waits for the exact control panel request, then removes both listeners", async () => {
    const { ipc, contents, pending, id } = setup();
    ipc.emit("note-drafts-flushed", { sender: contents }, "older", false);
    ipc.emit("note-drafts-flushed", { sender: {} }, id, false);
    ipc.emit("note-drafts-flushed", { sender: contents }, id, true);
    expect(await pending).toBe(true);
    expect(ipc.listenerCount("note-drafts-flushed")).toBe(0);
    expect(contents.listenerCount("destroyed")).toBe(0);
  });

  it("does not treat a rejected save as confirmed", async () => {
    const { ipc, contents, pending, id } = setup();
    ipc.emit("note-drafts-flushed", { sender: contents }, id, false);
    expect(await pending).toBe(false);
  });

  it("asks for confirmation if the renderer stops responding", async () => {
    vi.useFakeTimers();
    try {
      const { pending, ipc } = setup();
      vi.advanceTimersByTime(3100);
      expect(await pending).toBe(false);
      expect(ipc.listenerCount("note-drafts-flushed")).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles no control panel and a panel closed while waiting", async () => {
    expect(await flushNoteDrafts(null, new EventEmitter())).toBe(true);
    const { pending, contents } = setup();
    contents.emit("destroyed");
    expect(await pending).toBe(false);
  });
});
