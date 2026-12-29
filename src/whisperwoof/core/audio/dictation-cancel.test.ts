/** Real AudioManager + hook callbacks, with a synthetic mic and controlled IPC completions. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AudioManager from "../../../helpers/audioManager";
import { useAudioRecording } from "../../../hooks/useAudioRecording";

const { settings, effects, counts } = vi.hoisted(() => ({
  settings: { useLocalWhisper: true, dataRetentionEnabled: true, autoPasteEnabled: true },
  counts: [] as ReturnType<typeof vi.fn>[],
  effects: [] as Array<() => void>,
}));

vi.mock("react", () => ({
  useRef: (current: unknown) => ({ current }),
  useCallback: (fn: unknown) => fn,
  useState: (value: unknown) => {
    const setter = vi.fn();
    if (value === 0) counts.push(setter);
    return [value, setter];
  },
  useEffect: (fn: () => () => void) => effects.push(fn()),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../../../stores/settingsStore", () => ({ getSettings: () => settings }));
vi.mock("../../../services/ReasoningService", () => ({ default: {} }));
vi.mock("../../../lib/neonAuth", () => ({ withSessionRefresh: (fn: () => unknown) => fn() }));
vi.mock("../../../utils/logger", () => ({
  default: { debug: vi.fn(), info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock("../../../utils/dictationCues", () => ({ playStartCue: vi.fn(), playStopCue: vi.fn() }));
vi.mock("../../../models/ModelRegistry", () => ({ isOnlineParakeetModel: () => false }));
vi.mock("../../../utils/languageSupport", () => ({ getBaseLanguageCode: () => undefined }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function RecordingHarness() {
  let discard!: () => void;
  let stop!: (key: string, sentAt?: number) => void;
  const dismiss = vi.fn();
  const ipc = {
    onToggleDictation: vi.fn(),
    onStopDictation: (fn: typeof stop) => {
      stop = fn;
    },
    writeClipboard: vi.fn(async () => ({ success: true })),
    whisperwoofSaveMarkdown: vi.fn(async () => ({ success: false })),
    onCancelDictation: (fn: () => void) => {
      discard = fn;
    },
    pasteText: vi.fn(async () => {}),
    saveTranscription: vi.fn(async () => ({ id: 1 })),
    saveTranscriptionAudio: vi.fn(),
    whisperwoofSaveEntry: vi.fn(),
    dictationRealtimeStop: vi.fn(async () => ({ success: true, text: "final" })),
    cloudStreamingUsage: vi.fn(async () => ({ success: true })),
  };
  vi.stubGlobal("window", {
    electronAPI: ipc,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
  vi.stubGlobal("localStorage", { getItem: () => null });
  const callbacks = vi.spyOn(AudioManager.prototype, "setCallbacks");
  const notify = vi.fn();
  const controls = useAudioRecording(notify, { dismiss });
  const manager = callbacks.mock.instances[0] as AudioManager;
  return { manager, controls, ipc, discard, notify, dismiss, stop };
}

beforeEach(() => {
  counts.length = 0;
  vi.useFakeTimers();
  settings.dataRetentionEnabled = true;
  settings.autoPasteEnabled = true;
});

afterEach(() => {
  effects.splice(0).forEach((dispose) => dispose());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("only the current capture owns delivery", () => {
  it.each(["old first", "old last", "old fails"])(
    "discards a cancelled decode when %s",
    async (order) => {
      const { manager, controls, ipc, notify } = RecordingHarness();
      type Text = { success: boolean; text: string };
      const a = deferred<Text>(),
        b = deferred<Text>();
      vi.spyOn(manager, "processWithLocalWhisper")
        .mockImplementationOnce(() => a.promise as never)
        .mockImplementationOnce(() => b.promise as never);
      manager.isProcessing = true;
      const old = manager.processAudio(new Blob(["A"]));
      expect(controls.cancelProcessing()).toBe(true);
      manager.isProcessing = true;
      const fresh = manager.processAudio(new Blob(["B"]));
      if (order === "old last") {
        b.resolve({ success: true, text: "wanted" });
        await fresh;
      }
      if (order === "old fails") a.reject(new Error("stale inference error"));
      else a.resolve({ success: true, text: "cancelled" });
      await old;
      if (order !== "old last") {
        expect(manager.isProcessing).toBe(true);
        b.resolve({ success: true, text: "wanted" });
        await fresh;
      }
      await vi.advanceTimersByTimeAsync(0);
      expect(ipc.pasteText).toHaveBeenCalledTimes(1);
      expect(ipc.pasteText).toHaveBeenCalledWith("wanted", expect.anything());
      expect(ipc.whisperwoofSaveEntry).toHaveBeenCalledTimes(1);
      expect(ipc.saveTranscription).toHaveBeenCalledTimes(1);
      expect(notify).not.toHaveBeenCalled();
    }
  );

  it.each(["button", "stray Fn", "during flush"])(
    "discards streaming text on %s",
    async (reason) => {
      const { manager, controls, ipc, discard } = RecordingHarness();
      const stop = vi.fn();
      const unsubscribe = vi.fn();
      Object.assign(manager, {
        isRecording: true,
        isStreaming: true,
        streamingFinalText: "discard me",
        streamingPartialText: "partial",
        streamingCleanupFns: [unsubscribe],
        streamingStream: { getTracks: () => [{ stop }] },
      });
      if (reason === "during flush") {
        const pending = manager.stopStreamingRecording();
        expect(controls.cancelProcessing()).toBe(true);
        await vi.advanceTimersByTimeAsync(500);
        await pending;
      } else if (reason === "button") controls.cancelRecording();
      else discard();
      await vi.advanceTimersByTimeAsync(500);
      expect(stop).toHaveBeenCalledOnce();
      expect(unsubscribe).toHaveBeenCalledOnce();
      expect(ipc.dictationRealtimeStop).toHaveBeenCalledOnce();
      expect(manager.getState()).toMatchObject({
        isProcessing: false,
        isRecording: false,
        isStreaming: false,
      });
      expect(ipc.pasteText).not.toHaveBeenCalled();
      expect(ipc.saveTranscription).not.toHaveBeenCalled();
      expect(ipc.whisperwoofSaveEntry).not.toHaveBeenCalled();
      expect(ipc.cloudStreamingUsage).not.toHaveBeenCalled();
    }
  );

  it("still commits exactly once on a normal streaming stop", async () => {
    const { manager, ipc } = RecordingHarness();
    Object.assign(manager, { isRecording: true, isStreaming: true, streamingFinalText: "spoken" });
    const stopped = manager.stopStreamingRecording();
    await vi.advanceTimersByTimeAsync(500);
    expect(await stopped).toBe(true);
    expect(ipc.pasteText).toHaveBeenCalledWith("spoken", expect.anything());
    expect(ipc.pasteText).toHaveBeenCalledOnce();
    expect(ipc.whisperwoofSaveEntry).toHaveBeenCalledOnce();
    expect(manager.isProcessing).toBe(false);
  });

  it("cancelling during provider disconnect closes once and discards late text", async () => {
    const { manager, ipc, controls } = RecordingHarness();
    const closing = deferred<{ success: boolean; text: string }>();
    ipc.dictationRealtimeStop.mockImplementationOnce(() => closing.promise);
    Object.assign(manager, { isRecording: true, isStreaming: true });
    const pending = manager.stopStreamingRecording();
    await vi.advanceTimersByTimeAsync(400);
    expect(ipc.dictationRealtimeStop).toHaveBeenCalledOnce();
    controls.cancelProcessing();
    closing.resolve({ success: true, text: "late final" });
    await pending;
    await vi.advanceTimersByTimeAsync(0);
    expect(ipc.dictationRealtimeStop).toHaveBeenCalledOnce();
    expect(ipc.pasteText).not.toHaveBeenCalled();
    expect(ipc.whisperwoofSaveEntry).not.toHaveBeenCalled();
  });

  it("stops a mic that arrives after cancellation during cloud start", async () => {
    const { manager, discard } = RecordingHarness();
    const mic = deferred<MediaStream>();
    vi.spyOn(manager, "getAudioConstraints").mockResolvedValue({ audio: true } as never);
    vi.spyOn(manager, "_openMicStream").mockImplementation(() => mic.promise);
    const pending = manager.startStreamingRecording();
    await vi.advanceTimersByTimeAsync(0);
    discard();
    const stop = vi.fn();
    mic.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    expect(await pending).toBe(false);
    expect(stop).toHaveBeenCalledOnce();
    expect(manager.getState().isRecording).toBe(false);
  });

  it("pastes normally without writing either history when retention is disabled", async () => {
    const { manager, ipc } = RecordingHarness();
    settings.dataRetentionEnabled = false;
    manager.lastAudioBlob = new Blob(["audio"]);
    await manager.onTranscriptionComplete({ success: true, text: "dictated text" });
    expect(ipc.pasteText).toHaveBeenCalledOnce();
    expect(ipc.saveTranscription).not.toHaveBeenCalled();
    expect(ipc.whisperwoofSaveEntry).not.toHaveBeenCalled();
    expect(manager.lastAudioBlob).toBeNull();
  });

  it("keeps the first capture's audio together with its text across delayed paste", async () => {
    const { manager, ipc } = RecordingHarness();
    const paste = deferred<void>();
    ipc.pasteText.mockImplementationOnce(() => paste.promise);
    manager.lastAudioBlob = new Blob(["A"]);
    const first = manager.onTranscriptionComplete({ success: true, text: "first" });
    manager.lastAudioBlob = new Blob(["B"]);
    paste.resolve();
    await first;
    const audio = ipc.saveTranscriptionAudio.mock.calls[0][1];
    expect(new TextDecoder().decode(audio)).toBe("A");
    expect(await manager.lastAudioBlob.text()).toBe("B");
  });
});

describe("dictation receipts and recovery", () => {
  const result = { success: true, text: "final phrase", rawText: "raw phrase" };

  it("celebrates only a confirmed delivery, never a pending or failed one", async () => {
    const { manager, ipc } = RecordingHarness();
    const completed = counts[0];
    const pending = deferred<void>();
    ipc.pasteText.mockImplementationOnce(() => pending.promise);
    const first = manager.onTranscriptionComplete(result);
    expect(completed).not.toHaveBeenCalled();
    pending.reject(new Error("no access"));
    await first;
    expect(completed).not.toHaveBeenCalled();
    await manager.onTranscriptionComplete(result);
    expect(completed).toHaveBeenCalledOnce();
    expect(completed.mock.calls[0][0](0)).toBe(1);
  });

  it("offers the original polished text, suppresses duplicate clicks and never saves twice", async () => {
    const { manager, ipc, notify, dismiss } = RecordingHarness();
    notify.mockReturnValueOnce("n1");
    ipc.pasteText.mockRejectedValueOnce(new Error("permission denied"));
    const retry = deferred<void>();
    ipc.pasteText.mockImplementationOnce(() => retry.promise);
    await manager.onTranscriptionComplete(result);
    expect(notify).toHaveBeenCalledOnce();
    const notice = notify.mock.calls[0][0];
    expect(notice).toMatchObject({ tone: "error", description: result.text });
    expect(ipc.whisperwoofSaveEntry).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ delivery: "failed" }) })
    );
    const [copy, paste] = notice.actions;
    const attempt = paste.onClick();
    await paste.onClick();
    await copy.onClick();
    expect(ipc.pasteText).toHaveBeenCalledTimes(2);
    expect(ipc.pasteText).toHaveBeenLastCalledWith(
      result.text,
      expect.objectContaining({ retry: true })
    );
    expect(ipc.writeClipboard).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledOnce();
    retry.resolve();
    await attempt;
    expect(dismiss).toHaveBeenCalledWith("n1");
    expect(notify).toHaveBeenLastCalledWith(
      expect.objectContaining({ tone: "success", sign: "Pasted" })
    );
    expect(ipc.saveTranscription).toHaveBeenCalledOnce();
    expect(ipc.whisperwoofSaveEntry).toHaveBeenCalledOnce();
  });

  it("can still copy after another failed attempt and a later dictation, without retention", async () => {
    const { manager, ipc, notify } = RecordingHarness();
    settings.dataRetentionEnabled = false;
    ipc.pasteText.mockResolvedValueOnce({ success: false } as never);
    await manager.onTranscriptionComplete(result);
    const failed = notify.mock.calls[0][0];
    await manager.onTranscriptionComplete({ success: true, text: "newer" });
    ipc.pasteText.mockRejectedValueOnce(new Error("unavailable"));
    await failed.actions[1].onClick();
    const next = notify.mock.calls[1][0];
    expect(next.tone).toBe("error");
    await next.actions[0].onClick();
    expect(ipc.writeClipboard).toHaveBeenCalledWith(result.text);
    expect(ipc.pasteText).toHaveBeenCalledTimes(3);
    expect(ipc.saveTranscription).not.toHaveBeenCalled();
    expect(ipc.whisperwoofSaveEntry).not.toHaveBeenCalled();
  });

  it("does not emit a saved receipt after a note failure or silently create a second note", async () => {
    const { manager, stop, ipc, notify } = RecordingHarness();
    stop("Fn+N");
    await manager.onTranscriptionComplete(result);
    const notice = notify.mock.calls[0][0];
    expect(notice.tone).toBe("error");
    expect(notice.actions).toHaveLength(1);
    await notice.actions[0].onClick();
    expect(ipc.writeClipboard).toHaveBeenCalledWith(result.text);
    expect(ipc.whisperwoofSaveMarkdown).toHaveBeenCalledOnce();
    expect(ipc.pasteText).not.toHaveBeenCalled();
  });

  it("doesn't label a rejected clipboard write as copied", async () => {
    const { manager, stop, ipc, notify } = RecordingHarness();
    stop("Fn+T");
    ipc.writeClipboard.mockResolvedValueOnce({ success: false });
    await manager.onTranscriptionComplete(result);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0][0].tone).toBe("error");
    expect(ipc.pasteText).not.toHaveBeenCalled();
  });

  it.each(["failed", "pasted", "transcribed"])(
    "times the first %s attempt from stop through dispatch, excluding history",
    async (delivery) => {
      const { manager, controls, stop, ipc } = RecordingHarness();
      settings.autoPasteEnabled = delivery !== "transcribed";
      vi.spyOn(manager, "shouldUseStreaming").mockReturnValue(false);
      vi.spyOn(manager, "startRecording").mockResolvedValue({ success: true } as never);
      vi.spyOn(manager, "stopRecording").mockReturnValue(true);
      await controls.startRecording();
      manager.isRecording = true;
      vi.advanceTimersByTime(1000);
      stop("Fn");
      vi.advanceTimersByTime(170);
      ipc.pasteText.mockImplementationOnce(async () => {
        vi.advanceTimersByTime(30);
        if (delivery === "failed") throw new Error("blocked");
      });
      ipc.saveTranscription.mockImplementationOnce(async () => {
        vi.advanceTimersByTime(3000);
        return { id: 10 };
      });
      await manager.onTranscriptionComplete({
        ...result,
        timings: { sttEnd: 1100, polishStart: 1120, polishEnd: 1170 },
      });
      const { metadata } = ipc.whisperwoofSaveEntry.mock.calls[0][0];
      expect(metadata.delivery).toBe(delivery);
      expect(metadata.timings).toMatchObject({
        sttMs: 100,
        polishMs: 50,
        pasteMs: delivery === "pasted" ? 30 : null,
        perceivedMs: delivery === "pasted" ? 200 : null,
      });
    }
  );
});
