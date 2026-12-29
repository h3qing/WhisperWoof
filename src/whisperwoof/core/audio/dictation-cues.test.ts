import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../stores/settingsStore", () => ({
  getSettings: () => ({ audioCuesEnabled: true }),
}));
vi.mock("../../../utils/logger", () => ({ default: { debug: vi.fn() } }));

// Like Web Audio: suspend() and resume() are queued and applied in call order.
class FakeAudioContext {
  static last: FakeAudioContext;
  state = "suspended";
  currentTime = 0;
  destination = {};
  tones = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor() {
    FakeAudioContext.last = this;
  }
  private enqueue(state: string) {
    this.queue = this.queue.then(() => {
      this.state = state;
    });
    return this.queue;
  }
  resume = vi.fn(() => this.enqueue("running"));
  suspend = vi.fn(() => this.enqueue("suspended"));
  createOscillator() {
    this.tones += 1;
    return { type: "", frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() {} };
  }
  createGain() {
    const ramp = () => {};
    return {
      gain: { setValueAtTime: ramp, linearRampToValueAtTime: ramp, exponentialRampToValueAtTime: ramp },
      connect() {},
    };
  }
}

describe("dictation cues", () => {
  let cues: typeof import("../../../utils/dictationCues");

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubGlobal("window", { AudioContext: FakeAudioContext });
    cues = await import("../../../utils/dictationCues");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // A running context keeps the speaker open, and macOS never idle-sleeps then.
  it("lets go of the speaker once the cue has played", async () => {
    await cues.playStartCue();
    const context = FakeAudioContext.last;
    expect(context.state).toBe("running");

    await vi.advanceTimersByTimeAsync(200);
    expect(context.suspend).not.toHaveBeenCalled(); // the notes are still sounding

    await vi.advanceTimersByTimeAsync(1000);
    expect(context.state).toBe("suspended");
  });

  it("doesn't cut a second cue short", async () => {
    await cues.playStartCue();
    await vi.advanceTimersByTimeAsync(400);
    await cues.playStopCue();
    await vi.advanceTimersByTimeAsync(300);
    expect(FakeAudioContext.last.state).toBe("running");

    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeAudioContext.last.state).toBe("suspended");
  });

  it("plays a cue that arrives while the context is being suspended", async () => {
    await cues.playStartCue();
    const context = FakeAudioContext.last;
    vi.advanceTimersByTime(1000); // suspend() called, not applied yet
    expect(context.suspend).toHaveBeenCalledTimes(1);
    expect(context.state).toBe("running");

    await cues.playStopCue();
    expect(context.state).toBe("running");
    expect(context.tones).toBe(4);
  });
});
