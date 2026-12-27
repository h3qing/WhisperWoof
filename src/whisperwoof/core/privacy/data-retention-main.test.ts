import { createRequire } from "module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const ipc = new Map<string, (...args: any[]) => any>();
const register = (channel: string, handler: (...args: any[]) => any) => ipc.set(channel, handler);

function inject(request: string, exports: unknown) {
  const filename = require.resolve(request);
  require.cache[filename] = { id: filename, filename, loaded: true, exports } as NodeJS.Module;
}

inject("electron", {
  ipcMain: { handle: register, on: register },
  app: { getPath: () => "/tmp", getVersion: () => "0.0.0" },
  BrowserWindow: { getAllWindows: () => [] },
});
inject("../../bridge/vault/vault-db.js", { openDatabase: (Db: any) => new Db(":memory:") });
inject("../../bridge/clipboard-store.js", { prune: vi.fn() });
inject("../../bridge/clipboard-image-text.js", { onDatabaseAttached: vi.fn() });
inject("../../bridge/vocabulary.js", { getVocabulary: () => [] });
inject("../../bridge/context-detector.js", { detectActiveApp: async () => null });
const IPCHandlers = require("../../../helpers/ipcHandlers");
const history = require("../../bridge/app-init");
const vault = require("../../bridge/vault/vault-service");
const inbox = require("../../bridge/vault/vault-inbox");
const send = (channel: string, ...args: unknown[]) => ipc.get(channel)!({}, ...args);
const entry = {
  source: "voice",
  rawText: "rawsynthetic",
  polished: "polishedsynthetic",
  hotkeyUsed: "Fn",
};
let handlers: any;

beforeEach(() => {
  ipc.clear();
  history.attachDatabase();
  handlers = Object.create(IPCHandlers.prototype);
  handlers.databaseManager = { db: {}, saveTranscription: vi.fn(() => ({ id: 9, success: true })) };
  handlers.audioStorageManager = { saveAudio: vi.fn() };
  handlers.broadcastToWindows = vi.fn();
  handlers._lastMemorySwaps = { at: 0, swaps: [] };
  handlers.setupHandlers();
});
afterEach(() => {
  vi.restoreAllMocks();
  history.detachDatabase();
});

describe("automatic dictation retention at the main process boundary", () => {
  it("fails closed before sync and ignores stale window bootstrap after opting out", async () => {
    expect(await send("whisperwoof-save-entry", entry)).toMatchObject({ skipped: true });
    send("data-retention-changed", true, true);
    send("data-retention-changed", false);
    send("data-retention-changed", true, true);
    send("data-retention-changed", "true");
    expect(await send("db-save-transcription", "text")).toMatchObject({ skipped: true });
    expect(await send("save-transcription-audio", 9, new Uint8Array(2))).toMatchObject({
      skipped: true,
    });
    expect(await send("whisperwoof-save-entry", entry)).toMatchObject({ skipped: true });
    expect(handlers.databaseManager.saveTranscription).not.toHaveBeenCalled();
    expect(handlers.audioStorageManager.saveAudio).not.toHaveBeenCalled();
    const db = history.getWhisperWoofDb();
    const hits = () =>
      db
        .prepare(
          "SELECT rowid FROM bf_entries_fts WHERE bf_entries_fts MATCH 'rawsynthetic OR polishedsynthetic'"
        )
        .all();
    expect(db.prepare("SELECT * FROM bf_entries").all()).toHaveLength(0);
    expect(hits()).toHaveLength(0);
    send("data-retention-changed", true);
    expect(await send("whisperwoof-save-entry", entry)).toMatchObject({
      success: true,
      id: expect.any(String),
    });
    send("data-retention-changed", false);
    expect(hits()).toHaveLength(1); // turning it off leaves prior history alone
  });

  it("does not enqueue text, failed recordings, audio or entries while locked", async () => {
    const record = vi.spyOn(inbox, "record").mockImplementation(() => {});
    vi.spyOn(vault, "isOn").mockReturnValue(true);
    handlers.databaseManager.db = null;
    send("data-retention-changed", false, true);
    await send("db-save-transcription", "private");
    await send("db-save-transcription", "", null, { status: "failed" });
    await send("save-transcription-audio", -1, new Uint8Array(2));
    await send("whisperwoof-save-entry", { ...entry, metadata: { transcriptionId: -1 } });
    expect(record).not.toHaveBeenCalled();
    expect(handlers.audioStorageManager.saveAudio).not.toHaveBeenCalled();
  });

  it("excludes both paste and copy before they reach the clipboard monitor", async () => {
    const skip = vi.spyOn(history, "skipClipboardCapture").mockImplementation(() => {});
    const write = vi.fn();
    handlers.clipboardManager = { writeClipboard: write, pasteText: write };
    send("data-retention-changed", false);
    await send("paste-text", "first");
    await send("write-clipboard", "second");
    expect(skip.mock.calls).toEqual([["first"], ["second"]]);
    expect(write).toHaveBeenCalledTimes(2);
    for (const i of [0, 1]) {
      expect(skip.mock.invocationCallOrder[i]).toBeLessThan(write.mock.invocationCallOrder[i]);
    }
  });
});
