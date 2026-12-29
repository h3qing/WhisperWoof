/** Real post-stop code with a deterministic monotonic clock and synthetic IPC. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AudioManager from "../../../helpers/audioManager";
import { LatencyTracker, markRecognition } from "./latency-tracker";

const { settings } = vi.hoisted(() => ({
  settings: { useLocalWhisper: true, useReasoningModel: true, customDictionary: [] },
}));
vi.mock("../../../stores/settingsStore", () => ({
  getSettings: () => settings,
  getEffectiveReasoningModel: () => "test-model",
  isCloudReasoningMode: () => false,
}));
vi.mock("../../../services/ReasoningService", () => ({ default: {} }));
vi.mock("../../../lib/neonAuth", () => ({ withSessionRefresh: (fn: () => unknown) => fn() }));
vi.mock("../../../utils/logger", () => ({
  default: { debug: vi.fn(), info: vi.fn(), error: vi.fn(), warn: vi.fn(), logReasoning: vi.fn() },
}));
vi.mock("../../../models/ModelRegistry", () => ({ isOnlineParakeetModel: () => false }));
vi.mock("../../../utils/languageSupport", () => ({
  getBaseLanguageCode: () => undefined,
  validateLanguageForModel: () => undefined,
}));

const words = "This sentence is long enough to reach the cleanup model.";
const audio = new Blob(["audio"]);
function session() {
  const tracker = new LatencyTracker();
  tracker.mark("micStop");
  const ipc = {
    transcribeLocalWhisper: vi.fn(async () => {
      vi.advanceTimersByTime(75);
      return { success: true, text: words };
    }),
    cloudTranscribe: vi.fn(async () => {
      vi.advanceTimersByTime(190);
      return { success: true, text: words };
    }),
    cloudReason: vi.fn(async () => {
      vi.advanceTimersByTime(210);
      return { success: true, text: "cleaned" };
    }),
    dictationRealtimeStop: vi.fn(async () => ({ success: true, text: words })),
    cloudStreamingUsage: vi.fn(async () => ({ success: true })),
  };
  vi.stubGlobal("window", { electronAPI: ipc, addEventListener: vi.fn(), dispatchEvent: vi.fn() });
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("navigator", { onLine: true });
  const manager = new AudioManager();
  vi.spyOn(manager, "isReasoningAvailable").mockResolvedValue(true);
  const polish = vi.spyOn(manager, "processWithReasoningModel").mockImplementation(async () => {
    vi.advanceTimersByTime(260);
    return words;
  });
  const complete = vi.fn((result) => markRecognition(tracker, result));
  Object.assign(manager, { onTranscriptionComplete: complete });
  return { manager, tracker, ipc, polish, complete };
}

beforeEach(() => {
  vi.useFakeTimers();
  settings.useReasoningModel = true;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("post-stop recognition timing", () => {
  it("overlaps the audio read and dictionary lookup, keeping memory preparation out of model time", async () => {
    const { manager, tracker } = session();
    let ready!: (value: ArrayBuffer) => void;
    const blob = new Blob(["test"]);
    vi.spyOn(blob, "arrayBuffer").mockImplementation(
      () => new Promise((resolve) => (ready = resolve))
    );
    const hints = vi.spyOn(manager, "getPackEnhancedDictionaryPrompt").mockResolvedValue(null);
    vi.spyOn(manager, "applyMemoryReplacements").mockImplementation(async (text) => {
      vi.advanceTimersByTime(15);
      return text;
    });
    const pending = manager.processWithLocalWhisper(blob);
    expect(hints).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(10);
    ready(new ArrayBuffer(4));
    const result = await pending;
    vi.advanceTimersByTime(20); // UI callback delay must not inflate model time.
    markRecognition(tracker, result);
    tracker.mark("pasteStart");
    vi.advanceTimersByTime(8);
    tracker.mark("pasteEnd");
    expect(tracker.toTimings()).toMatchObject({
      sttMs: 85,
      polishMs: 260,
      pasteMs: 8,
      perceivedMs: 388,
    });
  });

  it("leaves model time absent for short, locally streamed text", async () => {
    const { manager, tracker, polish } = session();
    vi.advanceTimersByTime(17);
    const result = await manager.processStreamedLocalResult("short");
    markRecognition(tracker, result);
    expect(polish).not.toHaveBeenCalled();
    expect(tracker.toTimings()).toMatchObject({ sttMs: 17, polishMs: null });
  });

  it("counts time spent waiting for a failed cleanup even when raw text is delivered", async () => {
    const { manager, tracker, polish } = session();
    polish.mockImplementationOnce(async () => {
      vi.advanceTimersByTime(95);
      throw new Error("cleanup unavailable");
    });
    const result = await manager.processWithLocalWhisper(audio);
    markRecognition(tracker, result);
    expect(result.text).toBe(words);
    expect(tracker.toTimings()).toMatchObject({ sttMs: 75, polishMs: 95 });
  });

  it("counts a failed final decode before the preview fallback, not as polish", async () => {
    const { manager, tracker, ipc } = session();
    ipc.transcribeLocalWhisper.mockImplementationOnce(async () => {
      vi.advanceTimersByTime(110);
      throw new Error("offline engine unavailable");
    });
    manager.isProcessing = true;
    await manager.processAudio(audio, { streamedDraft: words });
    expect(tracker.toTimings()).toMatchObject({ sttMs: 110, polishMs: 260 });
  });

  it("separates cloud recognition and cloud polish", async () => {
    const { manager, tracker } = session();
    const result = await manager.processWithOpenWhisprCloud(audio);
    markRecognition(tracker, result);
    expect(tracker.toTimings()).toMatchObject({ sttMs: 190, polishMs: 210 });
  });

  it.each(["", "This sentence"])(
    "commits OpenAI Realtime immediately after audio flush (%s)",
    async (prefix) => {
      const { manager, tracker, ipc, complete } = session();
      Object.assign(manager, { isStreaming: true, streamingFinalText: prefix });
      const stopped = manager.stopStreamingRecording();
      await vi.advanceTimersByTimeAsync(39);
      expect(ipc.dictationRealtimeStop).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(ipc.dictationRealtimeStop).toHaveBeenCalledOnce();
      expect(await stopped).toBe(true);
      expect(complete).toHaveBeenCalledWith(
        expect.objectContaining({ rawText: words, text: "cleaned" })
      );
      expect(tracker.toTimings()).toMatchObject({ sttMs: 40, polishMs: 210 });
    }
  );

  it("still allows separate endpoint providers to finish their final sentence", async () => {
    const { manager, tracker } = session();
    settings.useReasoningModel = false;
    const finalize = vi.fn();
    const stop = vi.fn(async () => ({ text: words }));
    Object.assign(manager, { isStreaming: true, _capture: { provider: { finalize, stop } } });
    const stopped = manager.stopStreamingRecording();
    await vi.advanceTimersByTimeAsync(189);
    expect(finalize).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await stopped).toBe(true);
    expect(tracker.toTimings()).toMatchObject({ sttMs: 190, polishMs: null });
  });

  it("rejects marks from an earlier capture and never invents missing timestamps", () => {
    const { tracker } = session();
    vi.advanceTimersByTime(100);
    tracker.mark("micStop");
    markRecognition(tracker, { timings: { sttEnd: 10, polishStart: 12, polishEnd: 170 } });
    markRecognition(tracker, {});
    expect(tracker.toTimings()).toMatchObject({ sttMs: null, polishMs: null });
  });
});
