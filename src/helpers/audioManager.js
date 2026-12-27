import { timePolish } from "../whisperwoof/core/latency/latency-tracker";
import ReasoningService from "../services/ReasoningService";
import { API_ENDPOINTS, buildApiUrl, normalizeBaseUrl } from "../config/constants";
import logger from "../utils/logger";
import { isBuiltInMicrophone, resolvePreferredMicrophone } from "../utils/audioDeviceUtils";
import { getUserMediaWithFallback } from "../whisperwoof/core/audio/preferred-mic";
import { isSecureEndpoint } from "../utils/urlUtils";
import { withSessionRefresh } from "../lib/neonAuth";
import { getBaseLanguageCode, validateLanguageForModel } from "../utils/languageSupport";
import { isOnlineParakeetModel } from "../models/ModelRegistry";
import { normalizeCjkPunctuation } from "../whisperwoof/core/language/normalize-cjk-punctuation";
import {
  normalizeChineseScript,
  resolveChineseScript,
} from "../whisperwoof/core/language/normalize-chinese-script";
import {
  isHintHijack,
  nextAutoHintsSuppressed,
  shouldSendHints,
} from "../whisperwoof/core/language/auto-hints";
import { guardPolishedOutput } from "../whisperwoof/core/polish/polish-output-guard";
import {
  formatSpokenEnumeration,
  punctuateShortCjk,
} from "../whisperwoof/core/polish/format-dictation";
import {
  liveNoticeForError,
  resolveLiveDictationPlan,
  toLiveSegments,
} from "../whisperwoof/core/live/live-dictation";
import { createDownsampler } from "../whisperwoof/core/audio/downsampler";
import {
  createSpeechGate,
  recordSpeechWindow,
  speechGateDecision,
} from "../whisperwoof/core/audio/speech-gate";
import { isNonSpeechTranscript } from "../whisperwoof/core/audio/non-speech-transcript";
import {
  getSettings,
  getEffectiveReasoningModel,
  isCloudReasoningMode,
} from "../stores/settingsStore";

const SHORT_CLIP_DURATION_SECONDS = 2.5;
// A capture with nobody talking in it: nothing is typed, and the indicator
// says it didn't hear anything (Mando tilts his head).
const NO_SPEECH_RESULT = Object.freeze({ success: true, text: "", noSpeech: true });
// Auto language mode: hints are held back after they hijacked a CJK decode.
// Module-level so it survives the AudioManager being recreated.
let autoHintsSuppressed = false;
const REASONING_CACHE_TTL = 30000; // 30 seconds
const REALTIME_MODELS = new Set(["gpt-4o-mini-transcribe", "gpt-4o-transcribe"]);

const PLACEHOLDER_KEYS = {
  openai: "your_openai_api_key_here",
  groq: "your_groq_api_key_here",
  mistral: "your_mistral_api_key_here",
};

const isValidApiKey = (key, provider = "openai") => {
  if (!key || key.trim() === "") return false;
  const placeholder = PLACEHOLDER_KEYS[provider] || PLACEHOLDER_KEYS.openai;
  return key !== placeholder;
};

const STREAMING_PROVIDERS = {
  deepgram: {
    warmup: (opts) => window.electronAPI.deepgramStreamingWarmup(opts),
    start: (opts) => window.electronAPI.deepgramStreamingStart(opts),
    send: (buf) => window.electronAPI.deepgramStreamingSend(buf),
    finalize: () => window.electronAPI.deepgramStreamingFinalize(),
    stop: () => window.electronAPI.deepgramStreamingStop(),
    status: () => window.electronAPI.deepgramStreamingStatus(),
    onPartial: (cb) => window.electronAPI.onDeepgramPartialTranscript(cb),
    onFinal: (cb) => window.electronAPI.onDeepgramFinalTranscript(cb),
    onError: (cb) => window.electronAPI.onDeepgramError(cb),
    onSessionEnd: (cb) => window.electronAPI.onDeepgramSessionEnd(cb),
  },
  assemblyai: {
    warmup: (opts) => window.electronAPI.assemblyAiStreamingWarmup(opts),
    start: (opts) => window.electronAPI.assemblyAiStreamingStart(opts),
    send: (buf) => window.electronAPI.assemblyAiStreamingSend(buf),
    finalize: () => window.electronAPI.assemblyAiStreamingForceEndpoint(),
    stop: () => window.electronAPI.assemblyAiStreamingStop(),
    status: () => window.electronAPI.assemblyAiStreamingStatus(),
    onPartial: (cb) => window.electronAPI.onAssemblyAiPartialTranscript(cb),
    onFinal: (cb) => window.electronAPI.onAssemblyAiFinalTranscript(cb),
    onError: (cb) => window.electronAPI.onAssemblyAiError(cb),
    onSessionEnd: (cb) => window.electronAPI.onAssemblyAiSessionEnd(cb),
  },
  "openai-realtime": {
    warmup: (opts) => window.electronAPI.dictationRealtimeWarmup(opts),
    start: (opts) => window.electronAPI.dictationRealtimeStart(opts),
    send: (buf) => window.electronAPI.dictationRealtimeSend(buf),
    stop: () => window.electronAPI.dictationRealtimeStop(),
    onPartial: (cb) => window.electronAPI.onDictationRealtimePartial(cb),
    onFinal: (cb) => window.electronAPI.onDictationRealtimeFinal(cb),
    onError: (cb) => window.electronAPI.onDictationRealtimeError(cb),
    onSessionEnd: (cb) => window.electronAPI.onDictationRealtimeSessionEnd(cb),
  },
};

class AudioManager {
  constructor() {
    // Load the live tap's worklet ahead of the first capture (see _ensureLocalTapContext).
    queueMicrotask(() => {
      if (this.getLiveDictationPlan().stream) this._ensureLocalTapContext().catch(() => {});
    });
    this.mediaRecorder = null;
    this.audioChunks = [];
    // Ownership, not a busy flag, determines whether async results may be delivered.
    this._capture = null;
    this._streamClosing = null;
    this.isRecording = false;
    this.isProcessing = false;
    this.onStateChange = null;
    this.onError = null;
    this.onTranscriptionComplete = null;
    this.onPartialTranscript = null;
    this.cachedApiKey = null;
    this.cachedApiKeyProvider = null;

    this._onApiKeyChanged = () => {
      this.cachedApiKey = null;
      this.cachedApiKeyProvider = null;
    };
    window.addEventListener("api-key-changed", this._onApiKeyChanged);
    this.cachedTranscriptionEndpoint = null;
    this.cachedEndpointProvider = null;
    this.cachedEndpointBaseUrl = null;
    this.recordingStartTime = null;
    this.reasoningAvailabilityCache = { value: false, expiresAt: 0 };
    this.cachedReasoningPreference = null;
    this.isStreaming = false;
    this.streamingAudioContext = null;
    this.streamingSource = null;
    this.streamingProcessor = null;
    this.streamingStream = null;
    this.streamingCleanupFns = [];
    this.streamingFinalText = "";
    this.streamingPartialText = "";
    this.streamingTextResolve = null;
    this.streamingTextDebounce = null;
    this.cachedMicDeviceId = null;
    // Audio inputs as last listed; a plugged or unplugged mic drops it (and the
    // cached built-in id), so the next recording picks its mic again.
    this._audioInputs = null;
    this._micFallbackNotified = null;
    this._onDeviceChange = () => {
      this.cachedMicDeviceId = null;
      this._audioInputs = null;
    };
    globalThis.navigator?.mediaDevices?.addEventListener?.("devicechange", this._onDeviceChange);
    this.persistentAudioContext = null;
    this.workletModuleLoaded = false;
    this.workletBlobUrl = null;
    this.streamingStartInProgress = false;
    this.stopRequestedDuringStreamingStart = false;
    this.streamingFallbackRecorder = null;
    this.streamingFallbackChunks = [];
    this.skipReasoning = false;
    this.context = "dictation";
    this.sttConfig = null;
    this.lastAudioBlob = null;
    this.lastAudioMetadata = null;
  }

  /**
   * Live local streaming: while the MediaRecorder captures the batch-quality
   * webm, a parallel 16k PCM worklet tap feeds the sherpa online WS server
   * through the main process. Partials drive the indicator. On stop, the plan
   * decides the final: either the stream's committed text (legacy Nemotron, or
   * live mode's "use the preview" option) or a full-capture decode with the
   * transcription model, which falls back to the streamed draft if it fails.
   * An unclean flush always falls back to batch, so the recording is never at risk.
   * See resolveLiveDictationPlan for the routing matrix.
   */
  getLiveDictationPlan() {
    const s = getSettings();
    return resolveLiveDictationPlan(s, {
      isOnlineModel: isOnlineParakeetModel,
      // A pinned language the model can't serve would stream the wrong text.
      supportsLanguage: (language, modelId) =>
        !language || validateLanguageForModel(language, modelId) !== undefined,
    });
  }

  async _startLocalStreamTap(micStream, model) {
    const capture = this._capture;
    this._localStreamBuffered = [];
    this._localStreamText = "";
    this._localStreamReady = false;
    this._localStreamActive = true;

    if (!this._localPartialUnsub && window.electronAPI?.onParakeetStreamPartial) {
      this._localPartialUnsub = window.electronAPI.onParakeetStreamPartial((payload) => {
        if (!this._localStreamActive) return;
        const segments = toLiveSegments(payload);
        this._localStreamText = segments.text;
        this.onPartialTranscript?.(segments);
      });
    }
    // The stream can die after it started (socket refused or closed): no more
    // partials will come, so tell the panel instead of leaving it on "Start talking…".
    if (!this._localErrorUnsub && window.electronAPI?.onParakeetStreamError) {
      this._localErrorUnsub = window.electronAPI.onParakeetStreamError((message) => {
        if (!this._localStreamActive) return;
        logger.warn("Live stream failed mid-capture", { error: message }, "audio");
        this.onLiveStreamUnavailable?.(liveNoticeForError(message));
      });
    }

    try {
      const context = await this._ensureLocalTapContext();
      if (capture !== this._capture || !this._localStreamActive) return;
      this._localTapCtx = context;
      await context.resume();
      if (capture !== this._capture || !this._localStreamActive) return;
      this._localTapSource = context.createMediaStreamSource(micStream);
      this._localTapNode = new AudioWorkletNode(this._localTapCtx, "pcm-streaming-processor", {
        processorOptions: { targetRate: 16000 },
      });
      this._localTapNode.port.onmessage = (event) => {
        if (capture !== this._capture || !this._localStreamActive) return;
        // Until the main-process stream exists, chunks sent over IPC are
        // dropped there — buffer renderer-side and flush once start resolves.
        if (this._localStreamReady) {
          window.electronAPI?.parakeetStreamAudio?.(event.data);
        } else {
          this._localStreamBuffered.push(event.data);
        }
      };
      this._localTapSource.connect(this._localTapNode);

      // The IPC endpoint owns one stream. Let a cancelled cold start finish
      // (and send its abort) before asking it for the next stream.
      if (this._localStarting) await this._localStarting.catch(() => {});
      if (capture !== this._capture || !this._localStreamActive) return;
      this._localStarting = window.electronAPI?.parakeetStreamStart?.({ model });
      const started = await this._localStarting;
      if (capture !== this._capture || !this._localStreamActive) {
        // Released during a cold start: the stream main just created has no owner.
        if (started?.success) window.electronAPI?.parakeetStreamAbort?.();
        return;
      }
      if (started?.success) {
        this._localStreamReady = true;
        for (const chunk of this._localStreamBuffered) {
          window.electronAPI?.parakeetStreamAudio?.(chunk);
        }
        this._localStreamBuffered = [];
      } else {
        logger.warn(
          "Local streaming unavailable, batch decode will handle this capture",
          { model, error: started?.error },
          "audio"
        );
        this._teardownLocalStreamTap();
        this.onLiveStreamUnavailable?.(liveNoticeForError(started?.error));
      }
    } catch (e) {
      if (capture !== this._capture || !this._localStreamActive) return;
      logger.warn("Local stream tap setup failed", { error: e.message }, "audio");
      this._teardownLocalStreamTap();
      this.onLiveStreamUnavailable?.(liveNoticeForError(e));
    }
  }

  /**
   * The tap's AudioContext + worklet module are created once and reused:
   * building them per capture cost ~2s before the first chunk (words spoken
   * in that window never reached the preview). Warmed at construction when
   * the live plan streams; suspended between captures.
   */
  _ensureLocalTapContext() {
    if (!this._localTapCtxPromise) {
      this._localTapCtxPromise = (async () => {
        // Device-rate context, downsampled inside the worklet: a second consumer
        // clocked at 16kHz on the same mic (e.g. AirPods at 24kHz) buried the
        // MediaRecorder capture it shares the device with in noise. No output
        // sink — the tap only reads.
        const ctx = new AudioContext({ sinkId: { type: "none" } });
        await ctx.audioWorklet.addModule(this.getWorkletBlobUrl());
        await ctx.suspend();
        return ctx;
      })().catch((error) => {
        this._localTapCtxPromise = null;
        throw error;
      });
    }
    return this._localTapCtxPromise;
  }

  _teardownLocalStreamTap() {
    this._localStreamActive = false;
    this._localStreamBuffered = [];
    this._localStreamReady = false;
    try {
      this._localTapNode?.port.postMessage("stop");
    } catch {}
    try {
      this._localTapSource?.disconnect();
    } catch {}
    this._localTapCtx?.suspend().catch(() => {});
    this._localTapNode = null;
    this._localTapSource = null;
    this._localTapCtx = null;
  }

  /**
   * `abort` skips the server's final flush — used when a full-capture pass will
   * produce the final anyway, so it can start without waiting on the stream.
   * @returns {Promise<{streamed: boolean, text: string}>}
   */
  async _stopLocalStreamTap({ abort = false } = {}) {
    if (!this._localStreamActive) return { streamed: false, text: "" };
    const capture = this._capture;
    const wasReady = this._localStreamReady;
    if (abort) {
      const draft = this._localStreamText || "";
      this._teardownLocalStreamTap();
      window.electronAPI?.parakeetStreamAbort?.();
      return { streamed: false, text: draft };
    }
    // Flush the worklet's partial buffer, give the flush a beat to cross the
    // IPC boundary, then ask the server to commit.
    try {
      this._localTapNode?.port.postMessage("stop");
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (capture !== this._capture) return { streamed: false, text: "" };
    this._teardownLocalStreamTap();
    if (!wasReady) {
      window.electronAPI?.parakeetStreamAbort?.();
      return { streamed: false, text: "" };
    }
    try {
      const result = await window.electronAPI?.parakeetStreamStop?.();
      return {
        streamed: !!(result?.success && result.streamed && result.text?.trim()),
        text: result?.text || "",
      };
    } catch {
      return { streamed: false, text: "" };
    }
  }

  getWorkletBlobUrl() {
    if (this.workletBlobUrl) return this.workletBlobUrl;
    const code = `
const BUFFER_SIZE = 800;
const createDownsampler = ${createDownsampler.toString()};
class PCMStreamingProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    // No targetRate: the context already runs at the rate the consumer wants.
    const targetRate = options?.processorOptions?.targetRate || sampleRate;
    this._resample = createDownsampler(sampleRate, targetRate);
    this._buffer = new Int16Array(BUFFER_SIZE);
    this._offset = 0;
    this._stopped = false;
    this.port.onmessage = (event) => {
      if (event.data === "stop") {
        if (this._offset > 0) {
          const partial = this._buffer.slice(0, this._offset);
          this.port.postMessage(partial.buffer, [partial.buffer]);
          this._buffer = new Int16Array(BUFFER_SIZE);
          this._offset = 0;
        }
        this._stopped = true;
      }
    };
  }
  process(inputs) {
    if (this._stopped) return false;
    const raw = inputs[0]?.[0];
    if (!raw) return true;
    const input = this._resample(raw);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      this._buffer[this._offset++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this._offset >= BUFFER_SIZE) {
        this.port.postMessage(this._buffer.buffer, [this._buffer.buffer]);
        this._buffer = new Int16Array(BUFFER_SIZE);
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("pcm-streaming-processor", PCMStreamingProcessor);
`;
    this.workletBlobUrl = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
    return this.workletBlobUrl;
  }

  getCustomDictionaryPrompt() {
    const words = getSettings().customDictionary;
    return words.length > 0 ? words.join(", ") : null;
  }

  /**
   * Get the pack-enhanced dictionary prompt (user vocab + enabled packs).
   * Falls back to the basic custom dictionary if the pack API is unavailable.
   */
  async getPackEnhancedDictionaryPrompt() {
    try {
      if (window.electronAPI?.whisperwoofGetPackEnhancedPrompt) {
        const prompt = await window.electronAPI.whisperwoofGetPackEnhancedPrompt();
        if (prompt) return prompt;
      }
    } catch {
      // Fall through to basic dictionary
    }
    return this.getCustomDictionaryPrompt();
  }

  setCallbacks({
    onStateChange,
    onError,
    onTranscriptionComplete,
    onPartialTranscript,
    onLiveStreamUnavailable = null,
    onStreamingCommit,
    onRmsUpdate,
    onMicReady,
    onProcessingPhase,
    onMicFallback = null,
  }) {
    this.onStateChange = onStateChange;
    this.onMicFallback = onMicFallback;
    this.onError = onError;
    this.onTranscriptionComplete = onTranscriptionComplete;
    this.onPartialTranscript = onPartialTranscript;
    this.onLiveStreamUnavailable = onLiveStreamUnavailable;
    this.onStreamingCommit = onStreamingCommit;
    this._onRmsUpdate = onRmsUpdate ?? null;
    this.onMicReady = onMicReady ?? null;
    this.onProcessingPhase = onProcessingPhase ?? null;
  }

  setSkipReasoning(skip) {
    this.skipReasoning = skip;
  }

  setContext(context) {
    this.context = context;
  }

  setSttConfig(config) {
    this.sttConfig = config;
  }

  getStreamingProvider() {
    const { cloudTranscriptionModel } = getSettings();
    if (REALTIME_MODELS.has(cloudTranscriptionModel)) {
      return STREAMING_PROVIDERS["openai-realtime"];
    }
    const defaultProvider = this.context === "notes" ? "deepgram" : "openai-realtime";
    const providerName = this.sttConfig?.streamingProvider || defaultProvider;
    return STREAMING_PROVIDERS[providerName] || STREAMING_PROVIDERS[defaultProvider];
  }

  getStreamingProviderName() {
    const defaultProvider = this.context === "notes" ? "deepgram" : "openai-realtime";
    return this.sttConfig?.streamingProvider || defaultProvider;
  }

  async getAudioConstraints({ reportFallback = true } = {}) {
    const settings = getSettings();
    const { preferBuiltInMic: preferBuiltIn, selectedMicDeviceId: selectedDeviceId } = settings;

    // All browser audio processing disabled to avoid OS-level side-effects.
    // AGC off: Chromium's AGC on Windows mutates the system mic volume via WASAPI (#476).
    // Echo cancellation and noise suppression off to avoid latency and speech distortion.
    // Stereo recording required — mono WebM breaks silence detection on Linux/PipeWire (#472).
    const noProcessing = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2,
    };

    if (preferBuiltIn) {
      if (this.cachedMicDeviceId) {
        logger.debug(
          "Using cached microphone device ID",
          { deviceId: this.cachedMicDeviceId },
          "audio"
        );
        return { audio: { deviceId: { exact: this.cachedMicDeviceId }, ...noProcessing } };
      }

      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioInputs = devices.filter((d) => d.kind === "audioinput");
        const builtInMic = audioInputs.find((d) => isBuiltInMicrophone(d.label));

        if (builtInMic) {
          this.cachedMicDeviceId = builtInMic.deviceId;
          logger.debug(
            "Using built-in microphone (cached for next time)",
            { deviceId: builtInMic.deviceId, label: builtInMic.label },
            "audio"
          );
          return { audio: { deviceId: { exact: builtInMic.deviceId }, ...noProcessing } };
        }
      } catch (error) {
        logger.debug(
          "Failed to enumerate devices for built-in mic detection",
          { error: error.message },
          "audio"
        );
      }
    }

    if (!preferBuiltIn && selectedDeviceId) {
      // The picked mic is a preference: unplugged, the system default records instead.
      const audioInputs = await this._listAudioInputs();
      const mic = await resolvePreferredMicrophone(settings, audioInputs ?? undefined);
      if (mic.deviceId) {
        this._micFallbackNotified = null;
        logger.debug(
          "Using preferred microphone",
          { deviceId: mic.deviceId, matchedBy: mic.matchedBy, reason: mic.reason },
          "audio"
        );
        return { audio: { deviceId: { exact: mic.deviceId }, ...noProcessing } };
      }
      if (reportFallback) this._reportMicFallback(mic.reason);
    }

    logger.debug("Using default microphone", {}, "audio");
    return { audio: noProcessing };
  }

  /** Audio inputs, listed once until a device is plugged or unplugged. Null if unreadable. */
  async _listAudioInputs() {
    if (this._audioInputs) return this._audioInputs;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === "audioinput");
      // Ids are hidden until mic permission is granted; don't keep that list.
      if (inputs.some((d) => d.deviceId)) this._audioInputs = inputs;
      return inputs;
    } catch (error) {
      logger.debug("Failed to list microphones", { error: error.message }, "audio");
      return null;
    }
  }

  /** The preferred mic is missing: say so once (until it's back), never block the recording. */
  _reportMicFallback(reason) {
    const { selectedMicDeviceId, selectedMicDeviceLabel } = getSettings();
    logger.warn(
      "Preferred microphone unavailable, recording with the system default",
      { reason, label: selectedMicDeviceLabel || undefined },
      "audio"
    );
    if (this._micFallbackNotified === selectedMicDeviceId) return;
    this._micFallbackNotified = selectedMicDeviceId;
    this.onMicFallback?.({ label: selectedMicDeviceLabel || "", reason });
  }

  /**
   * getUserMedia that never fails just because the asked-for mic is gone
   * (unplugged since the device check, or a stale cached id): it retries once
   * on the system default.
   */
  _openMicStream(constraints, { reportFallback = true } = {}) {
    return getUserMediaWithFallback(constraints, {
      onFallback: (error) => {
        this.cachedMicDeviceId = null;
        this._audioInputs = null;
        logger.warn(
          "Microphone unavailable, retrying with the system default",
          { error: error?.name },
          "audio"
        );
        if (reportFallback && !getSettings().preferBuiltInMic) {
          this._reportMicFallback("unavailable");
        }
      },
    });
  }

  async cacheMicrophoneDeviceId() {
    if (this.cachedMicDeviceId) return; // Already cached

    if (!getSettings().preferBuiltInMic) return; // Only needed for built-in mic detection

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter((d) => d.kind === "audioinput");
      const builtInMic = audioInputs.find((d) => isBuiltInMicrophone(d.label));
      if (builtInMic) {
        this.cachedMicDeviceId = builtInMic.deviceId;
        logger.debug("Microphone device ID pre-cached", { deviceId: builtInMic.deviceId }, "audio");
      }
    } catch (error) {
      logger.debug("Failed to pre-cache microphone device ID", { error: error.message }, "audio");
    }
  }

  async startRecording() {
    if (this.isRecording || this.isProcessing || this.mediaRecorder?.state === "recording") {
      return false;
    }
    const capture = (this._capture = {});
    let micStream;
    try {
      const tStart = performance.now();
      const constraints = await this.getAudioConstraints();
      if (capture !== this._capture) return false;
      micStream = await this._openMicStream(constraints);
      if (capture !== this._capture) {
        micStream.getTracks().forEach((track) => track.stop());
        return false;
      }
      const tMicAcquired = performance.now();

      const audioTrack = micStream.getAudioTracks()[0];
      if (audioTrack) {
        const settings = audioTrack.getSettings();
        logger.info(
          "Recording started with microphone",
          {
            label: audioTrack.label,
            deviceId: settings.deviceId?.slice(0, 20) + "...",
            sampleRate: settings.sampleRate,
            channelCount: settings.channelCount,
            getUserMediaMs: Math.round(tMicAcquired - tStart),
          },
          "audio"
        );
      }

      // Silence detection: observe audio energy via AnalyserNode
      try {
        this._silenceCtx = new AudioContext();
        this._silenceAnalyser = this._silenceCtx.createAnalyser();
        this._silenceAnalyser.fftSize = 2048;
        const sourceNode = this._silenceCtx.createMediaStreamSource(micStream);
        sourceNode.connect(this._silenceAnalyser);
        this._speechGate = createSpeechGate();
        // Float samples: the byte variant quantizes to 1/128, coarser than the
        // speech gate's 0.002-0.006 thresholds.
        const dataArray = new Float32Array(this._silenceAnalyser.fftSize);
        this._silenceInterval = setInterval(() => {
          this._silenceAnalyser.getFloatTimeDomainData(dataArray);
          let sum = 0;
          let peak = 0;
          for (let i = 0; i < dataArray.length; i++) {
            const v = dataArray[i];
            sum += v * v;
            if (Math.abs(v) > peak) peak = Math.abs(v);
          }
          const rms = Math.sqrt(sum / dataArray.length);
          this._speechGate = recordSpeechWindow(this._speechGate, rms, peak);
          // Emit real-time RMS for voice activity visualization
          if (this._onRmsUpdate) this._onRmsUpdate(rms);
        }, 100);
      } catch (e) {
        logger.warn("Silence detection setup failed, skipping", { error: e.message }, "audio");
        this._speechGate = null; // no measurements → the gate never skips
      }

      this.mediaRecorder = new MediaRecorder(micStream);
      this.audioChunks = [];
      this.recordingStartTime = Date.now();
      this.recordingMimeType = this.mediaRecorder.mimeType || "audio/webm";

      this.mediaRecorder.ondataavailable = (event) => {
        if (capture === this._capture) this.audioChunks.push(event.data);
      };

      this.mediaRecorder.onstop = async () => {
        micStream.getTracks().forEach((track) => track.stop());
        if (capture !== this._capture) return;
        this._stopSilenceDetection();

        this.isRecording = false;
        this.isProcessing = true;
        this.onStateChange?.({ isRecording: false, isProcessing: true });

        const audioBlob = new Blob(this.audioChunks, { type: this.recordingMimeType });
        this.audioChunks = []; // WhisperWoof: free audio chunks immediately (5-50MB)
        this.lastAudioBlob = audioBlob;

        logger.info(
          "Recording stopped",
          {
            blobSize: audioBlob.size,
            blobType: audioBlob.type,
            chunksCount: this.audioChunks.length,
          },
          "audio"
        );

        const durationSeconds = this.recordingStartTime
          ? (Date.now() - this.recordingStartTime) / 1000
          : null;
        this.recordingStartTime = null;

        const plan = this._livePlan;
        this._livePlan = null;
        let streamedText = null;
        let streamedDraft = null;
        if (this._localStreamActive) {
          const useStreamed = !!plan?.useStreamedAsFinal;
          const streamed = await this._stopLocalStreamTap({ abort: !useStreamed });
          if (capture !== this._capture) return;
          if (useStreamed && streamed.streamed) streamedText = streamed.text;
          if (!useStreamed && streamed.text?.trim()) streamedDraft = streamed.text;
        }

        await this.processAudio(audioBlob, {
          durationSeconds,
          streamedText,
          streamedDraft,
          streamModel: plan?.previewModel || null,
        });
      };

      this.mediaRecorder.start();
      this.isRecording = true;
      this.onStateChange?.({ isRecording: true, isProcessing: false });

      this._livePlan = this.getLiveDictationPlan();
      if (this._livePlan.stream) {
        // Fire-and-forget: batch capture is already running, streaming only
        // adds live partials + a faster commit when it succeeds.
        void this._startLocalStreamTap(micStream, this._livePlan.previewModel);
      }

      return { success: true, micAcquiredAt: tMicAcquired };
    } catch (error) {
      micStream?.getTracks().forEach((track) => track.stop());
      if (capture !== this._capture) return false;
      this._stopSilenceDetection();
      let errorTitle = "Recording Error";
      let errorDescription = `Failed to access microphone: ${error.message}`;

      if (error.name === "NotAllowedError" || error.name === "PermissionDeniedError") {
        errorTitle = "Microphone Access Denied";
        errorDescription =
          "Please grant microphone permission in your system settings and try again.";
      } else if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
        errorTitle = "No Microphone Found";
        errorDescription = "No microphone was detected. Please connect a microphone and try again.";
      } else if (error.name === "NotReadableError" || error.name === "TrackStartError") {
        errorTitle = "Microphone In Use";
        errorDescription =
          "The microphone is being used by another application. Please close other apps and try again.";
      }

      this.onError?.({
        title: errorTitle,
        description: errorDescription,
      });
      return false;
    }
  }

  stopRecording() {
    if (this.mediaRecorder?.state === "recording") {
      this.mediaRecorder.stop();
      return true;
    }
    return false;
  }

  _stopSilenceDetection() {
    clearInterval(this._silenceInterval);
    this._silenceInterval = null;
    this._silenceCtx?.close().catch(() => {});
    this._silenceCtx = null;
    this._silenceAnalyser = null;
  }

  // Closing the transport must never run the normal stop path: it finalizes,
  // polishes and delivers a transcript. A new cloud session waits for the close.
  _closeStreamingProvider(provider, connecting) {
    if (!this._streamClosing) {
      // A start still fetching its credential may not have created a socket yet.
      this._streamClosing = Promise.resolve(connecting)
        .catch(() => {})
        .then(() => provider.stop())
        .catch((error) => {
          logger.debug("Streaming disconnect error", { error: error.message }, "streaming");
          return { success: false };
        })
        .finally(() => {
          this._streamClosing = null;
        });
    }
    return this._streamClosing;
  }

  cancelRecording() {
    const capture = this._capture;
    const active = !!(
      capture || this.isRecording || this.isProcessing || this.streamingStartInProgress || this.isStreaming
    );
    this._capture = null;
    capture?.request?.abort();
    this._stopSilenceDetection();
    this._speechGate = null;
    if (this._localStreamActive) {
      this._teardownLocalStreamTap();
      window.electronAPI?.parakeetStreamAbort?.();
    }
    if (this.isStreaming || this.streamingStartInProgress || capture?.provider) {
      const provider = capture?.provider ?? (this.isStreaming ? this.getStreamingProvider() : null);
      this.cleanupStreamingAudio();
      this.cleanupStreamingListeners();
      if (provider) void this._closeStreamingProvider(provider, capture?.connecting);
    }
    this.streamingStartInProgress = false;
    this.stopRequestedDuringStreamingStart = false;
    if (this.mediaRecorder?.state === "recording") {
      this.mediaRecorder.stop();
      this.mediaRecorder.stream?.getTracks().forEach((track) => track.stop());
    }
    this.audioChunks = [];
    this._livePlan = null;
    this.lastAudioBlob = null;
    this.lastAudioMetadata = null;
    this.recordingStartTime = null;
    this.isRecording = false;
    this.isProcessing = false;
    if (active) this.onStateChange?.({ isRecording: false, isProcessing: false, isStreaming: false });
    return active;
  }

  cancelProcessing() {
    return this.isProcessing && this.cancelRecording();
  }

  async processAudio(audioBlob, metadata = {}) {
    const capture = (this._capture ??= {});
    const current = () => capture === this._capture && this.isProcessing;
    const pipelineStart = performance.now();

    // Skip transcription when the capture holds no speech: silence, or room
    // noise that engines turn into hallucinated text ("Thank you.").
    const gate = speechGateDecision(this._speechGate);
    this._speechGate = null;
    if (gate.skip) {
      logger.info(
        "No speech detected, skipping transcription",
        { reason: gate.reason, peakRms: gate.peakRms?.toFixed(4), speechWindows: gate.speechWindowCount },
        "audio"
      );
      this.isProcessing = false;
      this.onStateChange?.({ isRecording: false, isProcessing: false });
      this.onTranscriptionComplete?.(NO_SPEECH_RESULT);
      return;
    }
    // How much voice the capture held, for judging what the engine returns.
    const voicedWindows = gate.reason === "unavailable" ? null : gate.speechWindowCount;

    try {
      const s = getSettings();
      const useLocalWhisper = s.useLocalWhisper;
      const localProvider = s.localTranscriptionProvider;
      const whisperModel = s.whisperModel;
      const parakeetModel = s.parakeetModel || "parakeet-tdt-0.6b-v3";

      const cloudTranscriptionMode = s.cloudTranscriptionMode;
      const isSignedIn = s.isSignedIn;

      const isOpenWhisprCloudMode = !useLocalWhisper && cloudTranscriptionMode === "openwhispr";
      const useCloud = isOpenWhisprCloudMode && isSignedIn;
      logger.debug(
        "Transcription routing",
        { useLocalWhisper, useCloud, isSignedIn, cloudTranscriptionMode },
        "transcription"
      );

      // Parakeet only covers English + 24 European languages. If the user picked it
      // but set a language it can't do (e.g. Chinese), transcribe with Whisper instead
      // — otherwise Parakeet returns empty and surfaces a misleading "No audio detected".
      const baseLang = getBaseLanguageCode(s.preferredLanguage);
      const parakeetUnsupportedLang =
        localProvider === "nvidia" &&
        !!baseLang &&
        validateLanguageForModel(s.preferredLanguage, parakeetModel) === undefined;
      const effectiveProvider = parakeetUnsupportedLang ? "whisper" : localProvider;
      if (parakeetUnsupportedLang) {
        logger.info(
          "Routing to Whisper: Parakeet does not support the selected language",
          { language: baseLang, parakeetModel },
          "transcription"
        );
      }

      let result;
      let activeModel;
      if (useLocalWhisper && metadata.streamedText) {
        // The online server already decoded this capture as it was spoken and
        // committed cleanly on stop, and the live plan says that's the final —
        // the batch decode would only repeat the work. Same normalize + polish.
        activeModel = metadata.streamModel || parakeetModel;
        result = await this.processStreamedLocalResult(metadata.streamedText);
      } else if (useLocalWhisper) {
        try {
          if (effectiveProvider === "nvidia") {
            activeModel = parakeetModel;
            result = await this.processWithLocalParakeet(audioBlob, parakeetModel, metadata);
          } else {
            activeModel = whisperModel;
            result = await this.processWithLocalWhisper(audioBlob, whisperModel, metadata);
          }
        } catch (error) {
          // Live mode's full-capture pass failed, but the user already watched
          // the streamed draft appear — paste that rather than lose the dictation.
          // Silence and an empty polish result are verdicts, not failures.
          // (The engines wrap messages, e.g. "Parakeet failed: No text transcribed".)
          const verdict = /No audio detected|No text transcribed/.test(error.message || "");
          if (!metadata.streamedDraft || !current() || verdict) throw error;
          logger.warn(
            "Final pass failed, using the live streamed draft",
            { error: error.message, streamModel: metadata.streamModel },
            "transcription"
          );
          activeModel = metadata.streamModel;
          result = await this.processStreamedLocalResult(metadata.streamedDraft);
        }
      } else if (isOpenWhisprCloudMode) {
        if (!isSignedIn) {
          const err = new Error(
            "OpenWhispr Cloud requires sign-in. Please sign in again or switch to BYOK mode."
          );
          err.code = "AUTH_REQUIRED";
          throw err;
        }
        activeModel = "openwhispr-cloud";
        result = await this.processWithOpenWhisprCloud(audioBlob, metadata);
      } else {
        activeModel = this.getTranscriptionModel();
        result = await this.processWithOpenAIAPI(audioBlob, metadata);
      }

      if (!current()) return;

      // Whatever still got through with nobody talking ("…", "[BLANK_AUDIO]",
      // "字幕由Amara.org社区提供") is not what the user said: type nothing.
      if (result?.success && isNonSpeechTranscript(result.rawText ?? result.text, voicedWindows)) {
        logger.info(
          "Transcript is not speech, typing nothing",
          { speechWindows: voicedWindows, model: activeModel },
          "audio"
        );
        this.onTranscriptionComplete?.(NO_SPEECH_RESULT);
        return;
      }

      this.lastAudioMetadata = {
        durationMs: metadata?.durationSeconds
          ? Math.round(metadata.durationSeconds * 1000)
          : Math.round(performance.now() - pipelineStart),
        provider: result?.source || (useLocalWhisper ? localProvider : "cloud"),
        model: activeModel || null,
      };

      this.onTranscriptionComplete?.(result);

      if (result?.source === "openwhispr") {
        window.dispatchEvent(new Event("usage-changed"));
      }

      const roundTripDurationMs = Math.round(performance.now() - pipelineStart);

      const timingData = {
        mode: useLocalWhisper ? `local-${localProvider}` : "cloud",
        model: activeModel,
        audioDurationMs: metadata.durationSeconds
          ? Math.round(metadata.durationSeconds * 1000)
          : null,
        reasoningProcessingDurationMs: result?.timings?.reasoningProcessingDurationMs ?? null,
        roundTripDurationMs,
        audioSizeBytes: audioBlob.size,
        audioFormat: audioBlob.type,
        outputTextLength: result?.text?.length,
      };

      if (useLocalWhisper) {
        timingData.audioConversionDurationMs = result?.timings?.audioConversionDurationMs ?? null;
      }
      timingData.transcriptionProcessingDurationMs =
        result?.timings?.transcriptionProcessingDurationMs ?? null;

      logger.info("Pipeline timing", timingData, "performance");
    } catch (error) {
      if (!current()) return;
      const errorAtMs = Math.round(performance.now() - pipelineStart);

      logger.error(
        "Pipeline failed",
        {
          errorAtMs,
          error: error.message,
        },
        "performance"
      );

      if (error.message === "No audio detected") {
        // The engine heard silence ([BLANK_AUDIO]): same as the gate skipping it.
        if (this.isProcessing) this.onTranscriptionComplete?.(NO_SPEECH_RESULT);
      } else {
        this.onError?.({
          title: "Transcription Error",
          description: `Transcription failed: ${error.message}`,
          code: error.code,
        });

        // Save failed transcription with audio so the user can retry later
        if (this.lastAudioBlob) {
          this.saveFailedTranscription(error.message, metadata);
        }
      }
    } finally {
      if (current()) {
        this.isProcessing = false;
        this.onStateChange?.({ isRecording: false, isProcessing: false });
      }
    }
  }

  async processWithLocalWhisper(audioBlob, model = "base", metadata = {}) {
    const capture = this._capture;
    const timings = {};

    try {
      // Send original audio to main process - FFmpeg in main process handles conversion
      // (renderer-side AudioContext conversion was unreliable with WebM/Opus format)
      // Dictionary IPC and reading the captured audio are independent.
      const [arrayBuffer, dictionaryPrompt] = await Promise.all([
        audioBlob.arrayBuffer(),
        this.getPackEnhancedDictionaryPrompt(),
      ]);
      const language = getBaseLanguageCode(getSettings().preferredLanguage);
      const options = { model };
      if (language) {
        options.language = language;
      }

      // Memory, Dictionary and Word Pack words as Whisper's initial prompt. In
      // Auto mode an English prompt can hijack the decode of Chinese speech
      // into English; that is caught below and redone without the prompt,
      // and hints stay off until the next non-CJK dictation (auto-hints.ts).
      const sendHints = shouldSendHints({
        hasPrompt: Boolean(dictionaryPrompt),
        language,
        suppressed: autoHintsSuppressed,
      });
      if (sendHints) {
        options.initialPrompt = dictionaryPrompt;
      }

      logger.debug(
        "Local transcription starting",
        {
          audioFormat: audioBlob.type,
          audioSizeBytes: audioBlob.size,
        },
        "performance"
      );

      if (capture !== this._capture) return;
      const transcriptionStart = performance.now();
      let result = await window.electronAPI.transcribeLocalWhisper(arrayBuffer, options);
      if (capture !== this._capture) return;
      if (!language && result.success) {
        const hijacked = sendHints && isHintHijack(result);
        autoHintsSuppressed = nextAutoHintsSuppressed(autoHintsSuppressed, {
          language: result.language,
          hijacked,
          hintsSent: sendHints,
        });
        if (hijacked) {
          logger.info("Hint prompt hijacked a CJK decode; redoing without hints", {
            language: result.language,
          });
          const { initialPrompt: _dropped, ...withoutHints } = options;
          const retry = await window.electronAPI
            .transcribeLocalWhisper(arrayBuffer, withoutHints)
            .catch(() => null);
          // Keep the hinted text if the retry fails: a questionable result beats none.
          if (retry?.success) result = retry;
        }
      }
      timings.sttEnd = performance.now();
      timings.transcriptionProcessingDurationMs = Math.round(timings.sttEnd - transcriptionStart);

      logger.debug(
        "Local transcription complete",
        {
          transcriptionProcessingDurationMs: timings.transcriptionProcessingDurationMs,
          success: result.success,
        },
        "performance"
      );

      if (capture !== this._capture) return;
      if (result.success && result.text) {
        // Settle Simplified vs Traditional before anything else reads the
        // transcript: whisper picks a language, not a script, and leaks
        // Traditional on Simplified speech (see eval/dictation-bench).
        // Doing it here keeps rawText, the polish input and the pasted text
        // in agreement.
        const rawText = this.normalizeSttScript(result.text);
        const text = await this.processTranscription(rawText, "local", timings);

        if (text !== null && text !== undefined) {
          return {
            success: true,
            text: text || rawText,
            rawText,
            source: "local",
            timings,
            // Auto mode only: the language Whisper heard (e.g. "chinese").
            detectedLanguage: result.language,
          };
        } else {
          throw new Error("No text transcribed");
        }
      } else if (result.success === false && result.message === "No audio detected") {
        throw new Error("No audio detected");
      } else {
        throw new Error(result.message || result.error || "Local Whisper transcription failed");
      }
    } catch (error) {
      if (capture !== this._capture) return;
      if (error.message === "No audio detected") {
        throw error;
      }

      const { allowOpenAIFallback, useLocalWhisper: isLocalMode } = getSettings();

      // A live-mode draft is already on screen; local-first means it wins over the cloud.
      if (allowOpenAIFallback && isLocalMode && !metadata.streamedDraft) {
        try {
          const fallbackResult = await this.processWithOpenAIAPI(audioBlob, metadata);
          return { ...fallbackResult, source: "openai-fallback" };
        } catch (fallbackError) {
          throw new Error(
            `Local Whisper failed: ${error.message}. OpenAI fallback also failed: ${fallbackError.message}`
          );
        }
      } else {
        throw new Error(`Local Whisper failed: ${error.message}`);
      }
    }
  }

  async processWithLocalParakeet(audioBlob, model = "parakeet-tdt-0.6b-v3", metadata = {}) {
    const capture = this._capture;
    const timings = {};

    try {
      const arrayBuffer = await audioBlob.arrayBuffer();
      const language = validateLanguageForModel(getSettings().preferredLanguage, model);
      const options = { model };
      if (language) {
        options.language = language;
      }

      logger.debug(
        "Parakeet transcription starting",
        {
          audioFormat: audioBlob.type,
          audioSizeBytes: audioBlob.size,
          model,
        },
        "performance"
      );

      if (capture !== this._capture) return;
      const transcriptionStart = performance.now();
      const result = await window.electronAPI.transcribeLocalParakeet(arrayBuffer, options);
      timings.sttEnd = performance.now();
      timings.transcriptionProcessingDurationMs = Math.round(timings.sttEnd - transcriptionStart);

      logger.debug(
        "Parakeet transcription complete",
        {
          transcriptionProcessingDurationMs: timings.transcriptionProcessingDurationMs,
          success: result.success,
        },
        "performance"
      );

      if (capture !== this._capture) return;
      if (result.success && result.text) {
        const rawText = this.normalizeSttScript(result.text);
        const text = await this.processTranscription(rawText, "local-parakeet", timings);

        if (text !== null && text !== undefined) {
          return {
            success: true,
            text: text || rawText,
            rawText,
            source: "local-parakeet",
            timings,
          };
        } else {
          throw new Error("No text transcribed");
        }
      } else if (result.success === false && result.message === "No audio detected") {
        throw new Error("No audio detected");
      } else {
        throw new Error(result.message || result.error || "Parakeet transcription failed");
      }
    } catch (error) {
      if (capture !== this._capture) return;
      if (error.message === "No audio detected") {
        throw error;
      }

      const { allowOpenAIFallback, useLocalWhisper: isLocalMode } = getSettings();

      // A live-mode draft is already on screen; local-first means it wins over the cloud.
      if (allowOpenAIFallback && isLocalMode && !metadata.streamedDraft) {
        try {
          const fallbackResult = await this.processWithOpenAIAPI(audioBlob, metadata);
          return { ...fallbackResult, source: "openai-fallback" };
        } catch (fallbackError) {
          throw new Error(
            `Parakeet failed: ${error.message}. OpenAI fallback also failed: ${fallbackError.message}`
          );
        }
      } else {
        throw new Error(`Parakeet failed: ${error.message}`);
      }
    }
  }

  async getAPIKey() {
    const s = getSettings();
    const provider = s.cloudTranscriptionProvider || "openai";

    // Check cache (invalidate if provider changed)
    if (this.cachedApiKey !== null && this.cachedApiKeyProvider === provider) {
      return this.cachedApiKey;
    }

    let apiKey = null;

    if (provider === "custom") {
      // Prefer store value (user-entered via UI) over main process (.env)
      apiKey = s.customTranscriptionApiKey || "";
      if (!apiKey.trim()) {
        try {
          apiKey = await window.electronAPI.getCustomTranscriptionKey?.();
        } catch (err) {
          logger.debug(
            "Failed to get custom transcription key via IPC",
            { error: err?.message },
            "transcription"
          );
        }
      }
      apiKey = apiKey?.trim() || "";

      logger.debug(
        "Custom STT API key retrieval",
        {
          provider,
          hasKey: !!apiKey,
          keyLength: apiKey?.length || 0,
          keyPreview: apiKey ? `${apiKey.substring(0, 8)}...` : "(none)",
        },
        "transcription"
      );

      // For custom, we allow null/empty - the endpoint may not require auth
      if (!apiKey) {
        apiKey = null;
      }
    } else if (provider === "mistral") {
      // Prefer store value (user-entered via UI) over main process (.env)
      // to avoid stale keys in process.env after auth mode transitions
      apiKey = s.mistralApiKey;
      if (!isValidApiKey(apiKey, "mistral")) {
        apiKey = await window.electronAPI.getMistralKey?.();
      }
      if (!isValidApiKey(apiKey, "mistral")) {
        throw new Error("Mistral API key not found. Please set your API key in the Control Panel.");
      }
    } else if (provider === "groq") {
      // Prefer store value (user-entered via UI) over main process (.env)
      apiKey = s.groqApiKey;
      if (!isValidApiKey(apiKey, "groq")) {
        apiKey = await window.electronAPI.getGroqKey?.();
      }
      if (!isValidApiKey(apiKey, "groq")) {
        throw new Error("Groq API key not found. Please set your API key in the Control Panel.");
      }
    } else {
      // Default to OpenAI
      // Prefer store value (user-entered via UI) over main process (.env)
      // to avoid stale keys in process.env after auth mode transitions
      apiKey = s.openaiApiKey;
      if (!isValidApiKey(apiKey, "openai")) {
        apiKey = await window.electronAPI.getOpenAIKey();
      }
      if (!isValidApiKey(apiKey, "openai")) {
        throw new Error(
          "OpenAI API key not found. Please set your API key in the .env file or Control Panel."
        );
      }
    }

    this.cachedApiKey = apiKey;
    this.cachedApiKeyProvider = provider;
    return apiKey;
  }

  /**
   * The output guard rejected a polish result and the raw transcript pastes
   * instead. Logged at WARN so it is visible at the default log level: a
   * report of "it translated my Chinese" needs this line, and the
   * REASONING_* stages are debug-only.
   */
  _logRejectedPolish(raw, polished, guarded) {
    const preview = (s) => (s.length > 80 ? `${s.slice(0, 80)}…` : s);
    logger.warn(
      "REASONING_OUTPUT_REJECTED",
      {
        reason: guarded.reason,
        detail: guarded.detail,
        marker: guarded.marker,
        rawLength: raw.length,
        resultLength: polished.length,
        raw: preview(raw),
        polished: preview(polished),
      },
      "reasoning"
    );
  }

  async processWithReasoningModel(text, model, agentName) {
    // Signal the polish phase so the UI can switch "Transcribing…" → "Polishing…".
    this.onProcessingPhase?.("polishing");
    logger.logReasoning("CALLING_REASONING_SERVICE", {
      model,
      agentName,
      textLength: text.length,
    });

    const startTime = Date.now();

    // Cap polish at POLISH_TIMEOUT_MS (default 3s). On timeout the caller
    // catches and falls back to the raw transcript — better to ship raw fast
    // than block dictation on a cold-starting model or a stalled provider.
    const timeoutMs = parseInt(
      (typeof process !== "undefined" && process.env && process.env.POLISH_TIMEOUT_MS) || "3000",
      10
    );

    try {
      let timeoutHandle;
      const polishPromise = ReasoningService.processText(text, model, agentName);
      const timeoutPromise = new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => {
          const err = new Error(`Polish timed out after ${timeoutMs}ms`);
          err.code = "POLISH_TIMEOUT";
          reject(err);
        }, timeoutMs);
      });

      let result;
      try {
        result = await Promise.race([polishPromise, timeoutPromise]);
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }

      const processingTime = Date.now() - startTime;

      logger.logReasoning("REASONING_SERVICE_COMPLETE", {
        model,
        processingTimeMs: processingTime,
        resultLength: result.length,
        success: true,
      });

      return result;
    } catch (error) {
      const processingTime = Date.now() - startTime;

      logger.logReasoning("REASONING_SERVICE_ERROR", {
        model,
        processingTimeMs: processingTime,
        error: error.message,
        timedOut: error.code === "POLISH_TIMEOUT",
        stack: error.stack,
      });

      throw error;
    }
  }

  async isReasoningAvailable() {
    if (typeof window === "undefined") {
      return false;
    }

    const useReasoning = getSettings().useReasoningModel;
    const now = Date.now();
    const cacheValid =
      this.reasoningAvailabilityCache &&
      now < this.reasoningAvailabilityCache.expiresAt &&
      this.cachedReasoningPreference === useReasoning;

    if (cacheValid) {
      return this.reasoningAvailabilityCache.value;
    }

    logger.logReasoning("REASONING_STORAGE_CHECK", {
      useReasoning,
    });

    if (!useReasoning) {
      this.reasoningAvailabilityCache = {
        value: false,
        expiresAt: now + REASONING_CACHE_TTL,
      };
      this.cachedReasoningPreference = useReasoning;
      return false;
    }

    if (isCloudReasoningMode()) {
      this.reasoningAvailabilityCache = {
        value: true,
        expiresAt: now + REASONING_CACHE_TTL,
      };
      this.cachedReasoningPreference = useReasoning;
      return true;
    }

    try {
      const isAvailable = await ReasoningService.isAvailable();

      logger.logReasoning("REASONING_AVAILABILITY", {
        isAvailable,
        reasoningEnabled: useReasoning,
        finalDecision: useReasoning && isAvailable,
      });

      this.reasoningAvailabilityCache = {
        value: isAvailable,
        expiresAt: now + REASONING_CACHE_TTL,
      };
      this.cachedReasoningPreference = useReasoning;

      return isAvailable;
    } catch (error) {
      logger.logReasoning("REASONING_AVAILABILITY_ERROR", {
        error: error.message,
        stack: error.stack,
      });

      this.reasoningAvailabilityCache = {
        value: false,
        expiresAt: now + REASONING_CACHE_TTL,
      };
      this.cachedReasoningPreference = useReasoning;
      return false;
    }
  }

  /** Wrap a streamed-and-committed transcript in the shape batch decodes return. */
  async processStreamedLocalResult(text) {
    const timings = { transcriptionProcessingDurationMs: 0, sttEnd: performance.now() };
    const rawText = this.normalizeSttScript(text);
    const polished = await this.processTranscription(rawText, "local-parakeet-streaming", timings);
    return {
      success: true,
      text: polished || rawText,
      rawText,
      source: "local-parakeet-streaming",
      timings,
    };
  }

  /**
   * Settle the Chinese script of a raw STT transcript.
   *
   * Whisper selects a language (`zh`), never a script, and
   * `getBaseLanguageCode` drops the `-CN`/`-TW` suffix before the request is
   * built, so nothing downstream of whisper.cpp knows which one the user
   * writes. Resolve it here from the dictation-language preference.
   * No-op for transcripts without Han characters.
   */
  normalizeSttScript(text) {
    const { preferredLanguage, uiLanguage } = getSettings();
    const systemLocale = typeof navigator !== "undefined" ? navigator.language : null;
    return normalizeChineseScript(
      text,
      resolveChineseScript(preferredLanguage, uiLanguage, systemLocale)
    );
  }

  async processTranscription(text, source, timings = {}) {
    const capture = this._capture;
    const remembered = await this.applyMemoryReplacements(text);
    if (capture !== this._capture) return;
    const result = await this._cleanupTranscription(remembered, source, timings);
    // Deterministic punctuation pass: Chinese output gets real full-width
    // 。，？！：； with a trailing space. No-op for non-CJK text, so English is
    // untouched. Costs the model nothing (pure string transform on the output).
    // Then spoken enumerations (第一… 第二…) are laid out as a numbered list.
    return typeof result === "string"
      ? formatSpokenEnumeration(normalizeCjkPunctuation(result))
      : result;
  }

  /**
   * Swap mishearings Memory learned from your corrections ("super base" ->
   * Supabase) into the transcript before polish. Runs for every local engine
   * (including Parakeet, X-ASR and SenseVoice, which take no STT hints) and
   * the batch cloud providers; not yet for OpenWhispr Cloud or streaming.
   */
  async applyMemoryReplacements(text) {
    if (typeof text !== "string" || !text || !window.electronAPI?.whisperwoofApplyMemoryReplacements) {
      return text;
    }
    try {
      const { text: replaced, applied } =
        await window.electronAPI.whisperwoofApplyMemoryReplacements(text);
      if (applied.length > 0) logger.debug("Memory replacements applied", { applied }, "transcription");
      return replaced;
    } catch {
      return text;
    }
  }

  async _cleanupTranscription(text, source, timings) {
    const capture = this._capture;
    const normalizedText = typeof text === "string" ? text.trim() : "";

    if (!normalizedText) {
      logger.logReasoning("TRANSCRIPTION_EMPTY_SKIPPING_REASONING", {
        source,
        reason: "Empty text after normalization",
      });
      return normalizedText;
    }

    // Skip polish for very short transcripts: an LLM round-trip on text this
    // short typically costs more than the cleanup is worth (and often returns
    // the input unchanged). Threshold overridable via env for power users.
    const skipThreshold = parseInt(
      (typeof process !== "undefined" && process.env && process.env.POLISH_SKIP_CHARS) || "25",
      10
    );
    if (Number.isFinite(skipThreshold) && skipThreshold > 0 && normalizedText.length < skipThreshold) {
      logger.logReasoning("REASONING_SKIPPED_SHORT_TEXT", {
        source,
        textLength: normalizedText.length,
        threshold: skipThreshold,
      });
      // No LLM for short text, but it still deserves punctuation.
      return punctuateShortCjk(normalizedText);
    }

    logger.logReasoning("TRANSCRIPTION_RECEIVED", {
      source,
      textLength: normalizedText.length,
      textPreview: normalizedText.substring(0, 100) + (normalizedText.length > 100 ? "..." : ""),
      timestamp: new Date().toISOString(),
    });

    const reasoningModel = getEffectiveReasoningModel();
    const isCloud = isCloudReasoningMode();
    const reasoningProvider = getSettings().reasoningProvider || "auto";
    const agentName =
      typeof window !== "undefined" && window.localStorage
        ? localStorage.getItem("agentName") || null
        : null;
    if (!reasoningModel && !isCloud) {
      logger.logReasoning("REASONING_SKIPPED", {
        reason: "No reasoning model selected",
      });
      return normalizedText;
    }

    const useReasoning = await this.isReasoningAvailable();
    if (capture !== this._capture) return;

    logger.logReasoning("REASONING_CHECK", {
      useReasoning,
      reasoningModel,
      reasoningProvider,
      agentName,
    });

    if (useReasoning) {
      try {
        logger.logReasoning("SENDING_TO_REASONING", {
          preparedTextLength: normalizedText.length,
          model: reasoningModel,
          provider: reasoningProvider,
        });

        const result = await timePolish(timings, () =>
          this.processWithReasoningModel(normalizedText, reasoningModel, agentName)
        );

        // Last line of defense: a small model sometimes pastes its own
        // deliberation ("注：原文中…修正后：…") into the answer as plain text,
        // which no <think>-stripping can catch. When the output balloons or
        // carries meta-markers the raw text lacks, paste what the user said.
        const guarded = guardPolishedOutput(normalizedText, result);
        if (!guarded.accepted) {
          this._logRejectedPolish(normalizedText, result, guarded);
          return normalizedText;
        }

        logger.logReasoning("REASONING_SUCCESS", {
          resultLength: result.length,
          resultPreview: result.substring(0, 100) + (result.length > 100 ? "..." : ""),
          processingTime: new Date().toISOString(),
        });

        return result;
      } catch (error) {
        logger.logReasoning("REASONING_FAILED", {
          error: error.message,
          stack: error.stack,
          fallbackToCleanup: true,
        });
        logger.warn("Reasoning failed", { source, error: error.message }, "notes");
      }
    }

    logger.logReasoning("USING_STANDARD_CLEANUP", {
      reason: useReasoning ? "Reasoning failed" : "Reasoning not enabled",
    });

    return normalizedText;
  }

  shouldStreamTranscription(model, provider) {
    if (provider !== "openai") {
      return false;
    }
    const normalized = typeof model === "string" ? model.trim() : "";
    if (!normalized || normalized === "whisper-1") {
      return false;
    }
    if (normalized === "gpt-4o-transcribe" || normalized === "gpt-4o-transcribe-diarize") {
      return true;
    }
    return normalized.startsWith("gpt-4o-mini-transcribe");
  }

  async readTranscriptionStream(response) {
    const reader = response.body?.getReader();
    if (!reader) {
      logger.error("Streaming response body not available", {}, "transcription");
      throw new Error("Streaming response body not available");
    }

    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let collectedText = "";
    let finalText = null;
    let eventCount = 0;
    const eventTypes = {};

    const handleEvent = (payload) => {
      if (!payload || typeof payload !== "object") {
        return;
      }
      eventCount++;
      const eventType = payload.type || "unknown";
      eventTypes[eventType] = (eventTypes[eventType] || 0) + 1;

      logger.debug(
        "Stream event received",
        {
          type: eventType,
          eventNumber: eventCount,
          payloadKeys: Object.keys(payload),
        },
        "transcription"
      );

      if (payload.type === "transcript.text.delta" && typeof payload.delta === "string") {
        collectedText += payload.delta;
        return;
      }
      if (payload.type === "transcript.text.segment" && typeof payload.text === "string") {
        collectedText += payload.text;
        return;
      }
      if (payload.type === "transcript.text.done" && typeof payload.text === "string") {
        finalText = payload.text;
        logger.debug(
          "Final transcript received",
          {
            textLength: payload.text.length,
          },
          "transcription"
        );
      }
    };

    logger.debug("Starting to read transcription stream", {}, "transcription");

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        logger.debug(
          "Stream reading complete",
          {
            eventCount,
            eventTypes,
            collectedTextLength: collectedText.length,
            hasFinalText: finalText !== null,
          },
          "transcription"
        );
        break;
      }
      const chunk = decoder.decode(value, { stream: true });
      buffer += chunk;

      // Log first chunk to see format
      if (eventCount === 0 && chunk.length > 0) {
        logger.debug(
          "First stream chunk received",
          {
            chunkLength: chunk.length,
            chunkPreview: chunk.substring(0, 500),
          },
          "transcription"
        );
      }

      // Process complete lines from the buffer
      // Each SSE event is "data: <json>\n" followed by empty line
      const lines = buffer.split("\n");
      buffer = "";

      for (const line of lines) {
        const trimmedLine = line.trim();

        // Skip empty lines
        if (!trimmedLine) {
          continue;
        }

        // Extract data from "data: " prefix
        let data = "";
        if (trimmedLine.startsWith("data: ")) {
          data = trimmedLine.slice(6);
        } else if (trimmedLine.startsWith("data:")) {
          data = trimmedLine.slice(5).trim();
        } else {
          // Not a data line, could be leftover - keep in buffer
          buffer += line + "\n";
          continue;
        }

        // Handle [DONE] marker
        if (data === "[DONE]") {
          finalText = finalText ?? collectedText;
          continue;
        }

        // Try to parse JSON
        try {
          const parsed = JSON.parse(data);
          handleEvent(parsed);
        } catch (error) {
          // Incomplete JSON - put back in buffer for next iteration
          buffer += line + "\n";
        }
      }
    }

    const result = finalText ?? collectedText;
    logger.debug(
      "Stream processing complete",
      {
        resultLength: result.length,
        usedFinalText: finalText !== null,
        eventCount,
        eventTypes,
      },
      "transcription"
    );

    return result;
  }

  async processWithOpenWhisprCloud(audioBlob, metadata = {}) {
    const capture = this._capture;
    if (!navigator.onLine) {
      const err = new Error("You're offline. Cloud transcription requires an internet connection.");
      err.code = "OFFLINE";
      throw err;
    }

    const timings = {};
    const settings = getSettings();
    const language = getBaseLanguageCode(settings.preferredLanguage);

    const [arrayBuffer, dictionaryPrompt] = await Promise.all([
      audioBlob.arrayBuffer(),
      this.getPackEnhancedDictionaryPrompt(),
    ]);
    const audioSizeBytes = audioBlob.size;
    const audioFormat = audioBlob.type;
    const opts = {};
    if (language) opts.language = language;
    const reasoningMode = settings.cloudReasoningMode || "openwhispr";
    if (settings.useReasoningModel && !this.skipReasoning && reasoningMode === "openwhispr") {
      opts.sendLogs = "false";
    }

    if (dictionaryPrompt) opts.prompt = dictionaryPrompt;

    // Use withSessionRefresh to handle AUTH_EXPIRED automatically
    const transcriptionStart = performance.now();
    const result = await withSessionRefresh(async () => {
      if (capture !== this._capture) return;
      const res = await window.electronAPI.cloudTranscribe(arrayBuffer, opts);
      if (!res.success) {
        const err = new Error(res.error || "Cloud transcription failed");
        err.code = res.code;
        throw err;
      }
      return res;
    });
    timings.sttEnd = performance.now();
    timings.transcriptionProcessingDurationMs = Math.round(timings.sttEnd - transcriptionStart);

    // Process with reasoning if enabled
    if (capture !== this._capture) return;
    const rawText = this.normalizeSttScript(result.text);
    let processedText = rawText;
    if (settings.useReasoningModel && processedText && !this.skipReasoning) {
      const agentName = localStorage.getItem("agentName") || null;
      const cloudReasoningMode = settings.cloudReasoningMode || "openwhispr";

      if (cloudReasoningMode === "openwhispr") {
        const reasonResult = await timePolish(timings, () =>
          withSessionRefresh(async () => {
            if (capture !== this._capture) return;
            const res = await window.electronAPI.cloudReason(processedText, {
              agentName,
              customDictionary: settings.customDictionary,
              customPrompt: this.getCustomPrompt(),
              language: settings.preferredLanguage || "auto",
              locale: settings.uiLanguage || "en",
              sttProvider: result.sttProvider,
              sttModel: result.sttModel,
              sttProcessingMs: result.sttProcessingMs,
              sttWordCount: result.sttWordCount,
              sttLanguage: result.sttLanguage,
              audioDurationMs: result.audioDurationMs,
              audioSizeBytes,
              audioFormat,
            });
            if (!res.success) {
              const err = new Error(res.error || "Cloud reasoning failed");
              err.code = res.code;
              throw err;
            }
            return res;
          })
        );

        if (reasonResult.success) {
          processedText = reasonResult.text;
        }
      } else {
        const effectiveModel = getEffectiveReasoningModel();
        if (effectiveModel) {
          const result = await timePolish(timings, () =>
            this.processWithReasoningModel(processedText, effectiveModel, agentName)
          );
          // Same guard as the local-STT path: this branch used to paste
          // whatever the model returned.
          if (result) {
            const guarded = guardPolishedOutput(processedText, result);
            if (guarded.accepted) {
              processedText = result;
            } else {
              this._logRejectedPolish(processedText, result, guarded);
            }
          }
        }
      }
    }

    return {
      success: true,
      text: processedText,
      rawText,
      source: "openwhispr",
      timings,
      limitReached: result.limitReached,
      wordsUsed: result.wordsUsed,
      wordsRemaining: result.wordsRemaining,
    };
  }

  getCustomDictionaryArray() {
    return getSettings().customDictionary;
  }

  getCustomPrompt() {
    try {
      const raw = localStorage.getItem("customUnifiedPrompt");
      if (!raw) return undefined;
      const parsed = JSON.parse(raw);
      return typeof parsed === "string" ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  getKeyterms() {
    return this.getCustomDictionaryArray();
  }

  async processWithOpenAIAPI(audioBlob, metadata = {}) {
    const capture = this._capture;
    const timings = {};
    const apiSettings = getSettings();
    const language = getBaseLanguageCode(apiSettings.preferredLanguage);
    const allowLocalFallback = apiSettings.allowLocalFallback;
    const fallbackModel = apiSettings.fallbackWhisperModel || "base";

    try {
      const durationSeconds = metadata.durationSeconds ?? null;
      const shouldSkipOptimizationForDuration =
        typeof durationSeconds === "number" &&
        durationSeconds > 0 &&
        durationSeconds < SHORT_CLIP_DURATION_SECONDS;

      const model = this.getTranscriptionModel();
      const provider = apiSettings.cloudTranscriptionProvider || "openai";

      logger.debug(
        "Transcription request starting",
        {
          provider,
          model,
          blobSize: audioBlob.size,
          blobType: audioBlob.type,
          durationSeconds,
          language,
        },
        "transcription"
      );

      // gpt-4o-transcribe models don't support WAV format - they need webm, mp3, mp4, etc.
      // Only use WAV optimization for whisper-1 and groq models
      const is4oModel = model.includes("gpt-4o");
      const shouldOptimize =
        !is4oModel && !shouldSkipOptimizationForDuration && audioBlob.size > 1024 * 1024;

      logger.debug(
        "Audio optimization decision",
        {
          is4oModel,
          shouldOptimize,
          shouldSkipOptimizationForDuration,
        },
        "transcription"
      );

      const [apiKey, optimizedAudio, prompt] = await Promise.all([
        this.getAPIKey(),
        shouldOptimize ? this.optimizeAudio(audioBlob) : Promise.resolve(audioBlob),
        this.getPackEnhancedDictionaryPrompt(),
      ]);

      const formData = new FormData();
      // Determine the correct file extension based on the blob type
      const mimeType = optimizedAudio.type || "audio/webm";
      const extension = mimeType.includes("webm")
        ? "webm"
        : mimeType.includes("ogg")
          ? "ogg"
          : mimeType.includes("mp4")
            ? "mp4"
            : mimeType.includes("mpeg")
              ? "mp3"
              : mimeType.includes("wav")
                ? "wav"
                : "webm";

      logger.debug(
        "FormData preparation",
        {
          mimeType,
          extension,
          optimizedSize: optimizedAudio.size,
          hasApiKey: !!apiKey,
        },
        "transcription"
      );

      formData.append("file", optimizedAudio, `audio.${extension}`);
      formData.append("model", model);

      if (language) {
        formData.append("language", language);
      }

      // Add custom dictionary + vocabulary packs as prompt hint for cloud transcription
      // Groq Whisper API limits prompt to 896 chars; OpenAI ~900 chars.
      // Truncate at last comma boundary so we never send a partial word.
      const MAX_PROMPT_CHARS = provider === "groq" ? 896 : 900;
      let dictionaryPrompt = prompt;
      if (dictionaryPrompt) {
        if (dictionaryPrompt.length > MAX_PROMPT_CHARS) {
          const originalLength = dictionaryPrompt.length;
          const truncated = dictionaryPrompt.slice(0, MAX_PROMPT_CHARS);
          const lastComma = truncated.lastIndexOf(",");
          dictionaryPrompt = lastComma > 0 ? truncated.slice(0, lastComma) : truncated;
          logger.debug(
            "Custom dictionary prompt truncated",
            {
              originalLength,
              truncatedLength: dictionaryPrompt.length,
              maxChars: MAX_PROMPT_CHARS,
            },
            "transcription"
          );
        }
        formData.append("prompt", dictionaryPrompt);
      }

      const shouldStream = this.shouldStreamTranscription(model, provider);
      if (shouldStream) {
        formData.append("stream", "true");
      }

      const endpoint = this.getTranscriptionEndpoint();
      const isCustomEndpoint =
        provider === "custom" ||
        (!endpoint.includes("api.openai.com") &&
          !endpoint.includes("api.groq.com") &&
          !endpoint.includes("api.mistral.ai"));

      const apiCallStart = performance.now();

      // Mistral uses x-api-key auth (not Bearer) and doesn't allow browser CORS — proxy through main process
      if (provider === "mistral" && window.electronAPI?.proxyMistralTranscription) {
        const audioBuffer = await optimizedAudio.arrayBuffer();
        const proxyData = { audioBuffer, model, language };

        if (dictionaryPrompt) {
          const tokens = dictionaryPrompt
            .split(",")
            .flatMap((entry) => entry.trim().split(/\s+/))
            .filter(Boolean)
            // The prompt ends with the highest-priority words (Memory, Dictionary).
            .slice(-100);
          if (tokens.length > 0) {
            proxyData.contextBias = tokens;
          }
        }

        if (capture !== this._capture) return;
        const result = await window.electronAPI.proxyMistralTranscription(proxyData);
        const proxyText = result?.text;

        if (proxyText && proxyText.trim().length > 0) {
          timings.sttEnd = performance.now();
          timings.transcriptionProcessingDurationMs = Math.round(timings.sttEnd - apiCallStart);
          const rawText = this.normalizeSttScript(proxyText);
          if (capture !== this._capture) return;
          const text = await this.processTranscription(rawText, "mistral", timings);

          const source = timings.polishEnd != null ? "mistral-reasoned" : "mistral";
          return { success: true, text, rawText, source, timings };
        }

        throw new Error("No text transcribed - Mistral response was empty");
      }

      logger.debug(
        "Making transcription API request",
        {
          endpoint,
          shouldStream,
          model,
          provider,
          isCustomEndpoint,
          hasApiKey: !!apiKey,
          apiKeyPreview: apiKey ? `${apiKey.substring(0, 8)}...` : "(none)",
        },
        "transcription"
      );

      // Build headers - only include Authorization if we have an API key
      const headers = {};
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      logger.debug(
        "STT request details",
        {
          endpoint,
          method: "POST",
          hasAuthHeader: !!apiKey,
          formDataFields: [
            "file",
            "model",
            language && language !== "auto" ? "language" : null,
            shouldStream ? "stream" : null,
          ].filter(Boolean),
        },
        "transcription"
      );

      if (capture !== this._capture) return;
      const request = new AbortController();
      if (capture) capture.request = request;
      const response = await fetch(endpoint, {
        signal: request.signal,
        method: "POST",
        headers,
        body: formData,
      });

      const responseContentType = response.headers.get("content-type") || "";

      logger.debug(
        "Transcription API response received",
        {
          status: response.status,
          statusText: response.statusText,
          contentType: responseContentType,
          ok: response.ok,
        },
        "transcription"
      );

      if (!response.ok) {
        const errorText = await response.text();
        logger.error(
          "Transcription API error response",
          {
            status: response.status,
            errorText,
          },
          "transcription"
        );
        throw new Error(`API Error: ${response.status} ${errorText}`);
      }

      let result;
      const contentType = responseContentType;

      if (shouldStream && contentType.includes("text/event-stream")) {
        logger.debug("Processing streaming response", { contentType }, "transcription");
        const streamedText = await this.readTranscriptionStream(response);
        result = { text: streamedText };
        logger.debug(
          "Streaming response parsed",
          {
            hasText: !!streamedText,
            textLength: streamedText?.length,
          },
          "transcription"
        );
      } else {
        const rawText = await response.text();
        logger.debug(
          "Raw API response body",
          {
            rawText: rawText.substring(0, 1000),
            fullLength: rawText.length,
          },
          "transcription"
        );

        try {
          result = JSON.parse(rawText);
        } catch (parseError) {
          logger.error(
            "Failed to parse JSON response",
            {
              parseError: parseError.message,
              rawText: rawText.substring(0, 500),
            },
            "transcription"
          );
          throw new Error(`Failed to parse API response: ${parseError.message}`);
        }

        logger.debug(
          "Parsed transcription result",
          {
            hasText: !!result.text,
            textLength: result.text?.length,
            resultKeys: Object.keys(result),
            fullResult: result,
          },
          "transcription"
        );
      }

      // Check for text - handle both empty string and missing field
      if (result.text && result.text.trim().length > 0) {
        timings.sttEnd = performance.now();
        timings.transcriptionProcessingDurationMs = Math.round(timings.sttEnd - apiCallStart);
        const rawText = this.normalizeSttScript(result.text);

        if (capture !== this._capture) return;
        const text = await this.processTranscription(rawText, "openai", timings);

        const source = timings.polishEnd != null ? "openai-reasoned" : "openai";
        logger.debug(
          "Transcription successful",
          {
            originalLength: result.text.length,
            processedLength: text.length,
            source,
            transcriptionProcessingDurationMs: timings.transcriptionProcessingDurationMs,
            reasoningProcessingDurationMs: timings.reasoningProcessingDurationMs,
          },
          "transcription"
        );
        return { success: true, text, rawText, source, timings };
      } else {
        // Log at info level so it shows without debug mode
        logger.info(
          "Transcription returned empty - check audio input",
          {
            model,
            provider,
            endpoint,
            blobSize: audioBlob.size,
            blobType: audioBlob.type,
            mimeType,
            extension,
            resultText: result.text,
            resultKeys: Object.keys(result),
          },
          "transcription"
        );
        logger.error(
          "No text in transcription result",
          {
            result,
            resultKeys: Object.keys(result),
          },
          "transcription"
        );
        throw new Error(
          "No text transcribed - audio may be too short, silent, or in an unsupported format"
        );
      }
    } catch (error) {
      if (capture !== this._capture) return;
      const isOpenAIMode = !getSettings().useLocalWhisper;

      if (allowLocalFallback && isOpenAIMode) {
        try {
          const arrayBuffer = await audioBlob.arrayBuffer();
          const options = { model: fallbackModel };
          if (language && language !== "auto") {
            options.language = language;
          }

          const result = await window.electronAPI.transcribeLocalWhisper(arrayBuffer, options);

          if (result.success && result.text) {
            if (capture !== this._capture) return;
            const fallbackTimings = { sttEnd: performance.now() };
            const rawText = this.normalizeSttScript(result.text);
            const text = await this.processTranscription(rawText, "local-fallback", fallbackTimings);
            if (text) {
              return { success: true, text, rawText, source: "local-fallback", timings: fallbackTimings };
            }
          }
          throw error;
        } catch (fallbackError) {
          throw new Error(
            `OpenAI API failed: ${error.message}. Local fallback also failed: ${fallbackError.message}`
          );
        }
      }

      throw error;
    }
  }

  getTranscriptionModel() {
    try {
      const s = getSettings();
      const provider = s.cloudTranscriptionProvider || "openai";
      const trimmedModel = (s.cloudTranscriptionModel || "").trim();

      // For custom provider, use whatever model is set (or fallback to whisper-1)
      if (provider === "custom") {
        return trimmedModel || "whisper-1";
      }

      // Validate model matches provider to handle settings migration
      if (trimmedModel) {
        const isGroqModel = trimmedModel.startsWith("whisper-large-v3");
        const isOpenAIModel = trimmedModel.startsWith("gpt-4o") || trimmedModel === "whisper-1";
        const isMistralModel = trimmedModel.startsWith("voxtral-");

        if (provider === "groq" && isGroqModel) {
          return trimmedModel;
        }
        if (provider === "openai" && isOpenAIModel) {
          return trimmedModel;
        }
        if (provider === "mistral" && isMistralModel) {
          return trimmedModel;
        }
        // Model doesn't match provider - fall through to default
      }

      // Return provider-appropriate default
      if (provider === "groq") return "whisper-large-v3-turbo";
      if (provider === "mistral") return "voxtral-mini-latest";
      return "gpt-4o-mini-transcribe";
    } catch (error) {
      return "gpt-4o-mini-transcribe";
    }
  }

  getTranscriptionEndpoint() {
    const s = getSettings();
    const currentProvider = s.cloudTranscriptionProvider || "openai";
    const currentBaseUrl = s.cloudTranscriptionBaseUrl || "";

    // Only use custom URL when provider is explicitly "custom"
    const isCustomEndpoint = currentProvider === "custom";

    // Invalidate cache if provider or base URL changed
    if (
      this.cachedTranscriptionEndpoint &&
      (this.cachedEndpointProvider !== currentProvider ||
        this.cachedEndpointBaseUrl !== currentBaseUrl)
    ) {
      logger.debug(
        "STT endpoint cache invalidated",
        {
          previousProvider: this.cachedEndpointProvider,
          newProvider: currentProvider,
          previousBaseUrl: this.cachedEndpointBaseUrl,
          newBaseUrl: currentBaseUrl,
        },
        "transcription"
      );
      this.cachedTranscriptionEndpoint = null;
    }

    if (this.cachedTranscriptionEndpoint) {
      return this.cachedTranscriptionEndpoint;
    }

    try {
      // Use custom URL only when provider is "custom", otherwise use provider-specific defaults
      let base;
      if (isCustomEndpoint) {
        base = currentBaseUrl.trim() || API_ENDPOINTS.TRANSCRIPTION_BASE;
      } else if (currentProvider === "groq") {
        base = API_ENDPOINTS.GROQ_BASE;
      } else if (currentProvider === "mistral") {
        base = API_ENDPOINTS.MISTRAL_BASE;
      } else {
        // OpenAI or other standard providers
        base = API_ENDPOINTS.TRANSCRIPTION_BASE;
      }

      const normalizedBase = normalizeBaseUrl(base);

      logger.debug(
        "STT endpoint resolution",
        {
          provider: currentProvider,
          isCustomEndpoint,
          rawBaseUrl: currentBaseUrl,
          normalizedBase,
          defaultBase: API_ENDPOINTS.TRANSCRIPTION_BASE,
        },
        "transcription"
      );

      const cacheResult = (endpoint) => {
        this.cachedTranscriptionEndpoint = endpoint;
        this.cachedEndpointProvider = currentProvider;
        this.cachedEndpointBaseUrl = currentBaseUrl;

        logger.debug(
          "STT endpoint resolved",
          {
            endpoint,
            provider: currentProvider,
            isCustomEndpoint,
            usingDefault: endpoint === API_ENDPOINTS.TRANSCRIPTION,
          },
          "transcription"
        );

        return endpoint;
      };

      if (!normalizedBase) {
        logger.debug(
          "STT endpoint: using default (normalization failed)",
          { rawBase: base },
          "transcription"
        );
        return cacheResult(API_ENDPOINTS.TRANSCRIPTION);
      }

      // Only validate HTTPS for custom endpoints (known providers are already HTTPS)
      if (isCustomEndpoint && !isSecureEndpoint(normalizedBase)) {
        logger.warn(
          "STT endpoint: HTTPS required, falling back to default",
          { attemptedUrl: normalizedBase },
          "transcription"
        );
        return cacheResult(API_ENDPOINTS.TRANSCRIPTION);
      }

      let endpoint;
      if (/\/audio\/(transcriptions|translations)$/i.test(normalizedBase)) {
        endpoint = normalizedBase;
        logger.debug("STT endpoint: using full path from config", { endpoint }, "transcription");
      } else {
        endpoint = buildApiUrl(normalizedBase, "/audio/transcriptions");
        logger.debug(
          "STT endpoint: appending /audio/transcriptions to base",
          { base: normalizedBase, endpoint },
          "transcription"
        );
      }

      return cacheResult(endpoint);
    } catch (error) {
      logger.error(
        "STT endpoint resolution failed",
        { error: error.message, stack: error.stack },
        "transcription"
      );
      this.cachedTranscriptionEndpoint = API_ENDPOINTS.TRANSCRIPTION;
      this.cachedEndpointProvider = currentProvider;
      this.cachedEndpointBaseUrl = currentBaseUrl;
      return API_ENDPOINTS.TRANSCRIPTION;
    }
  }

  async safePaste(text, options = {}) {
    try {
      // Older bridges return void on success. Never promote a negative acknowledgement.
      const result = await window.electronAPI.pasteText(text, options);
      return result !== false && result?.success !== false;
    } catch {
      // The caller owns a single actionable notice with the original text.
      return false;
    }
  }

  // Transfer ownership before any paste or IPC await: another recording may
  // start while a previous, already delivered dictation is saving to history.
  takeCapturedAudio() {
    const audio = { blob: this.lastAudioBlob, metadata: this.lastAudioMetadata };
    this.lastAudioBlob = null;
    this.lastAudioMetadata = null;
    return audio;
  }

  /**
   * Persist the transcription (and its audio) to the upstream store.
   * @returns {Promise<{success: boolean, id: number|null}>} the upstream row id
   *   when one was written — History entries keep it as the link to the audio.
   */
  async saveTranscription(text, rawText = null, audio = this.takeCapturedAudio()) {
    if (!getSettings().dataRetentionEnabled) {
      logger.debug("Skipping transcription save — data retention disabled", {}, "audio");
      return { success: true, id: null };
    }

    try {
      const result = await window.electronAPI.saveTranscription(text, rawText);

      // Save audio if we have a captured blob and the transcription was saved successfully
      if (result?.id && audio.blob && getSettings().dataRetentionEnabled) {
        try {
          const arrayBuffer = await audio.blob.arrayBuffer();
          await window.electronAPI.saveTranscriptionAudio(
            result.id,
            arrayBuffer,
            audio.metadata
          );
        } catch (audioErr) {
          // Non-blocking: transcription is saved even if audio save fails
          logger.warn("Failed to save transcription audio", { error: audioErr.message }, "audio");
        }
      }

      return { success: true, id: Number.isInteger(result?.id) ? result.id : null };
    } catch (error) {
      return { success: false, id: null };
    }
  }

  async saveFailedTranscription(errorMessage, metadata = {}) {
    const audio = this.takeCapturedAudio();
    if (!getSettings().dataRetentionEnabled) {
      logger.debug("Skipping failed transcription save — data retention disabled", {}, "audio");
      return;
    }

    try {
      const result = await window.electronAPI.saveTranscription("", null, {
        status: "failed",
        errorMessage,
      });

      if (result?.id && audio.blob && getSettings().dataRetentionEnabled) {
        try {
          const durationMs = metadata?.durationSeconds
            ? Math.round(metadata.durationSeconds * 1000)
            : null;
          const arrayBuffer = await audio.blob.arrayBuffer();
          await window.electronAPI.saveTranscriptionAudio(result.id, arrayBuffer, {
            durationMs,
            provider: null,
            model: null,
          });
        } catch (audioErr) {
          logger.warn(
            "Failed to save audio for failed transcription",
            {
              error: audioErr.message,
            },
            "audio"
          );
        }
      }
    } catch (error) {
      logger.error(
        "Failed to save failed transcription record",
        {
          error: error.message,
        },
        "audio"
      );
    }
  }

  getState() {
    return {
      isRecording: this.isRecording,
      isProcessing: this.isProcessing,
      isStreaming: this.isStreaming,
      isStreamingStartInProgress: this.streamingStartInProgress,
    };
  }

  shouldUseStreaming(isSignedInOverride) {
    const s = getSettings();
    if (s.useLocalWhisper) return false;

    // For dictation/agent: respect sttConfig mode from the API — this allows
    // batch mode even for realtime-capable models (e.g. gpt-4o-mini-transcribe).
    if (this.context !== "notes" && this.sttConfig?.dictation?.mode === "batch") {
      return false;
    }

    if (REALTIME_MODELS.has(s.cloudTranscriptionModel)) {
      if (s.cloudTranscriptionMode === "byok") return !!s.openaiApiKey;
      if (s.cloudTranscriptionMode === "openwhispr") return !!(isSignedInOverride ?? s.isSignedIn);
      return false;
    }

    if (s.cloudTranscriptionMode !== "openwhispr" || !(isSignedInOverride ?? s.isSignedIn)) {
      return false;
    }
    if (this.context === "notes") {
      return localStorage.getItem("notesStreamingPreference") === "streaming";
    }
    if (this.sttConfig) {
      return this.sttConfig.dictation?.mode === "streaming";
    }
    return localStorage.getItem("deepgramStreaming") !== "false";
  }

  async warmupStreamingConnection({ isSignedIn: isSignedInOverride } = {}) {
    if (!this.shouldUseStreaming(isSignedInOverride)) {
      logger.debug("Streaming warmup skipped - not in streaming mode", {}, "streaming");
      return false;
    }

    try {
      const provider = this.getStreamingProvider();
      const [, wsResult] = await Promise.all([
        this.cacheMicrophoneDeviceId(),
        withSessionRefresh(async () => {
          const {
            preferredLanguage: warmupLang,
            cloudTranscriptionModel,
            cloudTranscriptionMode,
          } = getSettings();
          const res = await provider.warmup({
            sampleRate: 16000,
            language: warmupLang && warmupLang !== "auto" ? warmupLang : undefined,
            keyterms: this.getKeyterms(),
            model: cloudTranscriptionModel,
            mode: cloudTranscriptionMode === "byok" ? "byok" : "openwhispr",
          });
          // Throw error to trigger retry if AUTH_EXPIRED
          if (!res.success && res.code) {
            const err = new Error(res.error || "Warmup failed");
            err.code = res.code;
            throw err;
          }
          return res;
        }),
      ]);

      if (wsResult.success) {
        // Pre-load AudioWorklet module so first recording is faster
        try {
          const audioContext = await this.getOrCreateAudioContext();
          if (!this.workletModuleLoaded) {
            await audioContext.audioWorklet.addModule(this.getWorkletBlobUrl());
            this.workletModuleLoaded = true;
            logger.debug("AudioWorklet module pre-loaded during warmup", {}, "streaming");
          }
        } catch (e) {
          logger.debug(
            "AudioWorklet pre-load failed (will retry on recording)",
            { error: e.message },
            "streaming"
          );
        }

        // Warm up the OS audio driver by briefly acquiring the mic, then releasing.
        // This forces macOS to initialize the audio subsystem so subsequent
        // getUserMedia calls resolve in ~100-200ms instead of ~500-1000ms.
        if (!this.micDriverWarmedUp) {
          try {
            const constraints = await this.getAudioConstraints({ reportFallback: false });
            const tempStream = await this._openMicStream(constraints, { reportFallback: false });
            tempStream.getTracks().forEach((track) => track.stop());
            this.micDriverWarmedUp = true;
            logger.debug("Microphone driver pre-warmed", {}, "streaming");
          } catch (e) {
            logger.debug(
              "Mic driver warmup failed (non-critical)",
              { error: e.message },
              "streaming"
            );
          }
        }

        logger.info(
          "Streaming connection warmed up",
          { alreadyWarm: wsResult.alreadyWarm, micCached: !!this.cachedMicDeviceId },
          "streaming"
        );
        return true;
      } else if (wsResult.code === "NO_API") {
        logger.debug("Streaming warmup skipped - API not configured", {}, "streaming");
        return false;
      } else {
        logger.warn("Streaming warmup failed", { error: wsResult.error }, "streaming");
        return false;
      }
    } catch (error) {
      logger.error("Streaming warmup error", { error: error.message }, "streaming");
      return false;
    }
  }

  async getOrCreateAudioContext() {
    if (this.persistentAudioContext && this.persistentAudioContext.state !== "closed") {
      if (this.persistentAudioContext.state === "suspended") {
        await this.persistentAudioContext.resume();
      }
      return this.persistentAudioContext;
    }
    this.persistentAudioContext = new AudioContext({ sampleRate: 16000 });
    this.workletModuleLoaded = false;
    return this.persistentAudioContext;
  }

  async startStreamingRecording() {
    if (this.streamingStartInProgress || this.isRecording || this.isStreaming || this.isProcessing) {
      return false;
    }
    const capture = (this._capture = {});
    this.streamingStartInProgress = true;
    try {
      if (this._streamClosing) await this._streamClosing;
      if (capture !== this._capture) return false;
      this.stopRequestedDuringStreamingStart = false;

      const t0 = performance.now();
      const constraints = await this.getAudioConstraints();
      if (capture !== this._capture) return false;
      const tConstraints = performance.now();

      // 1. Get mic stream (can take 10-15s on cold macOS mic driver)
      const stream = await this._openMicStream(constraints);
      if (capture !== this._capture) {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }
      this.streamingStream = stream;
      const tMedia = performance.now();

      const audioTrack = stream.getAudioTracks()[0];
      if (audioTrack) {
        const settings = audioTrack.getSettings();
        logger.info(
          "Streaming recording started with microphone",
          {
            label: audioTrack.label,
            deviceId: settings.deviceId?.slice(0, 20) + "...",
            sampleRate: settings.sampleRate,
            usedCachedId: !!this.cachedMicDeviceId,
          },
          "audio"
        );
      }

      // Start fallback recorder in case streaming produces no results
      try {
        this.streamingFallbackChunks = [];
        this.streamingFallbackRecorder = new MediaRecorder(stream);
        this.streamingFallbackRecorder.ondataavailable = (e) => {
          if (capture === this._capture && e.data.size > 0) this.streamingFallbackChunks.push(e.data);
        };
        this.streamingFallbackRecorder.start();
      } catch (e) {
        logger.debug("Fallback recorder failed to start", { error: e.message }, "streaming");
        this.streamingFallbackRecorder = null;
      }

      // 2. Set up audio pipeline so frames flow the instant WebSocket is ready.
      //    Frames sent before WebSocket connects are silently dropped by sendAudio().
      const audioContext = await this.getOrCreateAudioContext();
      if (capture !== this._capture) return false;
      this.streamingAudioContext = audioContext;
      this.streamingSource = audioContext.createMediaStreamSource(stream);

      if (!this.workletModuleLoaded) {
        await audioContext.audioWorklet.addModule(this.getWorkletBlobUrl());
        if (capture !== this._capture) return false;
        this.workletModuleLoaded = true;
      }

      this.streamingProcessor = new AudioWorkletNode(audioContext, "pcm-streaming-processor");
      const provider = (capture.provider = this.getStreamingProvider());

      this.streamingProcessor.port.onmessage = (event) => {
        if (capture !== this._capture || !this.isStreaming) return;
        provider.send(event.data);
      };

      this.isStreaming = true;
      this.streamingSource.connect(this.streamingProcessor);

      const tPipeline = performance.now();

      // WhisperWoof: mic is NOW ready to receive speech — audio frames are
      // flowing through the AudioWorklet pipeline. The WebSocket connection
      // below is for transcription delivery, not audio capture. Signal the
      // caller so it can mark micOpen + play the start cue immediately.
      this.onMicReady?.({ micAcquiredAt: tMedia, micOpenAt: tPipeline });

      // 3. Register IPC event listeners BEFORE connecting, so no transcript
      //    events are lost during the connect handshake.
      this.streamingFinalText = "";
      this.streamingPartialText = "";
      this.streamingTextResolve = null;
      this.streamingTextDebounce = null;

      const partialCleanup = provider.onPartial((text) => {
        if (capture !== this._capture) return;
        this.streamingPartialText = text;
        this.onPartialTranscript?.(text);
      });

      const finalCleanup = provider.onFinal((text) => {
        if (capture !== this._capture) return;
        // text = accumulated final text from streaming provider.
        // Extract just the new segment (delta from previous accumulated final).
        const prevLen = this.streamingFinalText.length;
        this.streamingFinalText = text;
        this.streamingPartialText = "";
        const newSegment = text.slice(prevLen);
        if (newSegment) {
          this.onStreamingCommit?.(newSegment);
        }
      });

      const errorCleanup = provider.onError((error) => {
        if (capture !== this._capture) return;
        logger.error("Streaming provider error", { error }, "streaming");
        this.onError?.({
          title: "Streaming Error",
          description: error,
        });
        if (this.isStreaming) {
          logger.warn("Connection lost during streaming, auto-stopping", {}, "streaming");
          this.stopStreamingRecording().catch((e) => {
            logger.error(
              "Auto-stop after connection loss failed",
              { error: e.message },
              "streaming"
            );
          });
        }
      });

      const sessionEndCleanup = provider.onSessionEnd((data) => {
        if (capture !== this._capture) return;
        logger.debug("Streaming session ended", data, "streaming");
        if (data.text) {
          this.streamingFinalText = data.text;
        }
      });

      this.streamingCleanupFns = [partialCleanup, finalCleanup, errorCleanup, sessionEndCleanup];
      this.isRecording = true;
      this.recordingStartTime = Date.now();
      this.onStateChange?.({ isRecording: true, isProcessing: false, isStreaming: true });

      // 4. Connect WebSocket — audio is already flowing from the pipeline above,
      //    so Deepgram receives data immediately (no idle timeout).
      const result = await withSessionRefresh(async () => {
        if (capture !== this._capture) return;
        const {
          preferredLanguage: preferredLang,
          cloudTranscriptionModel,
          cloudTranscriptionMode,
        } = getSettings();
        capture.connecting = provider.start({
          sampleRate: 16000,
          language: preferredLang && preferredLang !== "auto" ? preferredLang : undefined,
          keyterms: this.getKeyterms(),
          model: cloudTranscriptionModel,
          mode: cloudTranscriptionMode === "byok" ? "byok" : "openwhispr",
        });
        const res = await capture.connecting;
        if (capture !== this._capture) return;

        if (!res.success) {
          if (res.code === "NO_API") {
            return { needsFallback: true };
          }
          const err = new Error(res.error || "Failed to start streaming session");
          err.code = res.code;
          throw err;
        }
        return res;
      });
      if (capture !== this._capture) return false;
      const tWs = performance.now();

      if (result.needsFallback) {
        this.isRecording = false;
        this.recordingStartTime = null;
        this.stopRequestedDuringStreamingStart = false;
        await this.cleanupStreaming();
        if (capture !== this._capture) return false;
        this.onStateChange?.({ isRecording: false, isProcessing: false, isStreaming: false });
        this.streamingStartInProgress = false;
        logger.debug(
          "Streaming API not configured, falling back to regular recording",
          {},
          "streaming"
        );
        return this.startRecording();
      }

      logger.info(
        "Streaming start timing",
        {
          constraintsMs: Math.round(tConstraints - t0),
          getUserMediaMs: Math.round(tMedia - tConstraints),
          pipelineMs: Math.round(tPipeline - tMedia),
          wsConnectMs: Math.round(tWs - tPipeline),
          totalMs: Math.round(tWs - t0),
          usedWarmConnection: result.usedWarmConnection,
          micDriverWarmedUp: !!this.micDriverWarmedUp,
        },
        "streaming"
      );

      this.streamingStartInProgress = false;
      if (this.stopRequestedDuringStreamingStart) {
        this.stopRequestedDuringStreamingStart = false;
        logger.debug("Applying deferred streaming stop requested during startup", {}, "streaming");
        return this.stopStreamingRecording();
      }
      return { success: true, micAcquiredAt: tMedia, micOpenAt: tPipeline };
    } catch (error) {
      if (capture !== this._capture) return false;
      this.streamingStartInProgress = false;
      this.stopRequestedDuringStreamingStart = false;
      logger.error("Failed to start streaming recording", { error: error.message }, "streaming");

      let errorTitle = "Streaming Error";
      let errorDescription = `Failed to start streaming: ${error.message}`;

      if (error.name === "NotAllowedError" || error.name === "PermissionDeniedError") {
        errorTitle = "Microphone Access Denied";
        errorDescription =
          "Please grant microphone permission in your system settings and try again.";
      } else if (error.code === "AUTH_EXPIRED" || error.code === "AUTH_REQUIRED") {
        errorTitle = "Sign-in Required";
        errorDescription =
          "Your OpenWhispr Cloud session is unavailable. Please sign in again from Settings.";
      }

      this.onError?.({
        title: errorTitle,
        description: errorDescription,
      });

      await this.cleanupStreaming();
      if (capture !== this._capture) return false;
      this.isRecording = false;
      this.recordingStartTime = null;
      this.onStateChange?.({ isRecording: false, isProcessing: false, isStreaming: false });
      return false;
    }
  }

  async stopStreamingRecording() {
    if (this.streamingStartInProgress) {
      this.stopRequestedDuringStreamingStart = true;
      logger.debug("Streaming stop requested while start is in progress", {}, "streaming");
      return true;
    }

    if (!this.isStreaming || this.isProcessing) return false;
    const capture = (this._capture ??= {});
    const provider = (capture.provider ??= this.getStreamingProvider());
    this.isProcessing = true;

    const durationSeconds = this.recordingStartTime
      ? (Date.now() - this.recordingStartTime) / 1000
      : null;

    const t0 = performance.now();
    let finalText = this.streamingFinalText || "";

    // 1. Update UI immediately
    this.isRecording = false;
    this.recordingStartTime = null;
    this.onStateChange?.({ isRecording: false, isProcessing: true, isStreaming: false });

    // 2. Stop the processor — it flushes its remaining buffer on "stop".
    //    Keep isStreaming TRUE so the port.onmessage handler forwards the flush to WebSocket.
    if (this.streamingProcessor) {
      try {
        this.streamingProcessor.port.postMessage("stop");
        this.streamingProcessor.disconnect();
      } catch (e) {
        // Ignore
      }
      this.streamingProcessor = null;
    }
    if (this.streamingSource) {
      try {
        this.streamingSource.disconnect();
      } catch (e) {
        // Ignore
      }
      this.streamingSource = null;
    }
    this.streamingAudioContext = null;

    // Stop fallback recorder before stopping media tracks
    let fallbackBlob = null;
    if (this.streamingFallbackRecorder?.state === "recording") {
      const recorder = this.streamingFallbackRecorder;
      fallbackBlob = await new Promise((resolve) => {
        recorder.onstop = () => {
          if (capture !== this._capture) return resolve(null);
          const mimeType = recorder.mimeType || "audio/webm";
          resolve(new Blob(this.streamingFallbackChunks, { type: mimeType }));
        };
        recorder.stop();
      });
      if (capture !== this._capture) return false;
    }
    if (fallbackBlob) {
      this.lastAudioBlob = fallbackBlob;
    }
    this.streamingFallbackRecorder = null;
    this.streamingFallbackChunks = [];

    if (this.streamingStream) {
      this.streamingStream.getTracks().forEach((track) => track.stop());
      this.streamingStream = null;
    }
    const tAudioCleanup = performance.now();

    // 3. Wait for flushed buffer to travel: port -> main thread -> IPC -> WebSocket -> server.
    //    Then mark streaming done so no further audio is forwarded.
    //    40ms is enough for the AudioWorklet flush → IPC → WebSocket send chain.
    //    (Previously 120ms — shaved 80ms.)
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (capture !== this._capture) return false;
    this.isStreaming = false;

    // OpenAI Realtime has no separate finalize message: disconnect itself
    // commits the last buffer and waits for pending turns. Don't delay sending
    // that commit. Deepgram/AssemblyAI still need their endpoint grace period.
    if (provider.finalize) {
      const waitMs = this.streamingFinalText ? 60 : 150;
      provider.finalize();
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    const tForceEndpoint = performance.now();

    if (capture !== this._capture) return false;
    const stopResult = await this._closeStreamingProvider(provider);
    if (capture !== this._capture) return false;
    capture.provider = null;
    const tTerminate = performance.now();

    let timings = { sttEnd: tTerminate };
    finalText = this.streamingFinalText || "";
    // The final IPC callback may still be queued behind the stop reply.
    if (!provider.finalize && stopResult?.text?.startsWith(finalText)) {
      finalText = stopResult.text;
    }

    if (!finalText && this.streamingPartialText) {
      finalText = this.streamingPartialText;
      logger.debug("Using partial text as fallback", { textLength: finalText.length }, "streaming");
    }

    if (!finalText && stopResult?.text) {
      finalText = stopResult.text;
      logger.debug(
        "Using disconnect result text as fallback",
        { textLength: finalText.length },
        "streaming"
      );
    }

    // Same script normalization the batch paths apply, placed after the
    // three-way finalText resolution and before polish.
    finalText = this.normalizeSttScript(finalText);

    this.cleanupStreamingListeners();

    logger.info(
      "Streaming stop timing",
      {
        durationSeconds,
        audioCleanupMs: Math.round(tAudioCleanup - t0),
        flushWaitMs: Math.round(tForceEndpoint - tAudioCleanup),
        terminateRoundTripMs: Math.round(tTerminate - tForceEndpoint),
        totalStopMs: Math.round(tTerminate - t0),
        textLength: finalText.length,
      },
      "streaming"
    );

    const stSettings = getSettings();
    const streamingSttModel = stopResult?.model || "nova-3";
    const streamingSttProcessingMs = Math.round(tTerminate - t0);
    const streamingAudioBytesSent = stopResult?.audioBytesSent || 0;
    const streamingSttLanguage = getBaseLanguageCode(stSettings.preferredLanguage) || undefined;
    const streamingSttWordCount = finalText ? finalText.split(/\s+/).filter(Boolean).length : 0;

    let rawText = finalText;
    let usedCloudReasoning = false;
    if (stSettings.useReasoningModel && finalText && !this.skipReasoning) {
      const agentName = localStorage.getItem("agentName") || null;
      const cloudReasoningMode = stSettings.cloudReasoningMode || "openwhispr";

      try {
        if (cloudReasoningMode === "openwhispr") {
          const reasonResult = await timePolish(timings, () =>
            withSessionRefresh(async () => {
              if (capture !== this._capture) return;
              const res = await window.electronAPI.cloudReason(finalText, {
                agentName,
                customDictionary: stSettings.customDictionary,
                customPrompt: this.getCustomPrompt(),
                language: stSettings.preferredLanguage || "auto",
                locale: stSettings.uiLanguage || "en",
                sttProvider: this.getStreamingProviderName(),
                sttModel: streamingSttModel,
                sttProcessingMs: streamingSttProcessingMs,
                sttWordCount: streamingSttWordCount,
                sttLanguage: streamingSttLanguage,
                audioDurationMs: durationSeconds ? Math.round(durationSeconds * 1000) : undefined,
                audioSizeBytes: streamingAudioBytesSent || undefined,
                audioFormat: "linear16",
              });
              if (!res.success) {
                const err = new Error(res.error || "Cloud reasoning failed");
                err.code = res.code;
                throw err;
              }
              return res;
            })
          );

          if (capture !== this._capture) return false;
          if (reasonResult.success && reasonResult.text) {
            finalText = reasonResult.text;
          }
          usedCloudReasoning = true;

          logger.info(
            "Streaming reasoning complete",
            {
              reasoningDurationMs: timings.reasoningProcessingDurationMs,
              model: reasonResult.model,
            },
            "streaming"
          );
        } else {
          const effectiveModel = getEffectiveReasoningModel();
          if (effectiveModel) {
            const result = await timePolish(timings, () =>
              this.processWithReasoningModel(finalText, effectiveModel, agentName)
            );
            // Same guard as the batch path: streamed dictation must not be
            // the one surface where a translation or emote slips through.
            if (result) {
              const guarded = guardPolishedOutput(finalText, result);
              if (guarded.accepted) {
                finalText = result;
              } else {
                this._logRejectedPolish(finalText, result, guarded);
              }
            }
            logger.info(
              "Streaming BYOK reasoning complete",
              { reasoningDurationMs: timings.reasoningProcessingDurationMs },
              "streaming"
            );
          }
        }
      } catch (reasonError) {
        logger.error(
          "Streaming reasoning failed, using raw text",
          { error: reasonError.message },
          "streaming"
        );
      }
    }

    // If streaming produced no text, fall back to batch transcription
    // (batch fallback records usage server-side via /api/transcribe)
    if (capture !== this._capture) return false;
    let usedBatchFallback = false;
    if (!finalText && durationSeconds > 2 && fallbackBlob?.size > 0) {
      logger.info(
        "Streaming produced no text, falling back to batch transcription",
        { durationSeconds, blobSize: fallbackBlob.size },
        "streaming"
      );
      try {
        const batchResult = await this.processWithOpenWhisprCloud(fallbackBlob, {
          durationSeconds,
        });
        if (batchResult?.text) {
          finalText = batchResult.text;
          rawText = batchResult.rawText ?? finalText;
          timings = batchResult.timings;
          usedBatchFallback = true;
          logger.info("Batch fallback succeeded", { textLength: finalText.length }, "streaming");
        }
      } catch (fallbackErr) {
        logger.error("Batch fallback failed", { error: fallbackErr.message }, "streaming");
      }
    }

    if (capture !== this._capture) return false;
    if (finalText) {
      const tBeforePaste = performance.now();
      const clientTotalMs = Math.round(tBeforePaste - t0);
      this.lastAudioMetadata = {
        durationMs: durationSeconds
          ? Math.round(durationSeconds * 1000)
          : Math.round(tBeforePaste - t0),
        provider: `${this.getStreamingProviderName()}-streaming`,
        model: streamingSttModel || null,
      };
      this.onTranscriptionComplete?.({
        success: true,
        text: finalText,
        rawText,
        timings,
        source: `${this.getStreamingProviderName()}-streaming`,
      });

      if (!usedBatchFallback) {
        (async () => {
          try {
            await withSessionRefresh(async () => {
              const res = await window.electronAPI.cloudStreamingUsage(
                finalText,
                durationSeconds ?? 0,
                {
                  sendLogs: !usedCloudReasoning,
                  sttProvider: this.getStreamingProviderName(),
                  sttModel: streamingSttModel,
                  sttProcessingMs: streamingSttProcessingMs,
                  sttLanguage: streamingSttLanguage,
                  audioSizeBytes: streamingAudioBytesSent || undefined,
                  audioFormat: "linear16",
                  clientTotalMs,
                }
              );
              if (!res.success) {
                const err = new Error(res.error || "Streaming usage recording failed");
                err.code = res.code;
                throw err;
              }
            });
          } catch (err) {
            logger.error("Failed to report streaming usage", { error: err.message }, "streaming");
          }
          window.dispatchEvent(new Event("usage-changed"));
        })();
      } else {
        window.dispatchEvent(new Event("usage-changed"));
      }

      logger.info(
        "Streaming total processing",
        {
          totalProcessingMs: Math.round(tBeforePaste - t0),
          hasReasoning: stSettings.useReasoningModel,
        },
        "streaming"
      );
    } else {
      // Silence: still fire callback so media playback resumes.
      this.onTranscriptionComplete?.({ success: true, text: "" });
    }

    this.isProcessing = false;
    this.onStateChange?.({ isRecording: false, isProcessing: false, isStreaming: false });

    if (this.shouldUseStreaming()) {
      this.warmupStreamingConnection().catch((e) => {
        logger.debug("Background re-warm failed", { error: e.message }, "streaming");
      });
    }

    return true;
  }

  cleanupStreamingAudio() {
    if (this.streamingFallbackRecorder?.state === "recording") {
      try {
        this.streamingFallbackRecorder.stop();
      } catch {}
    }
    this.streamingFallbackRecorder = null;
    this.streamingFallbackChunks = [];

    if (this.streamingProcessor) {
      try {
        this.streamingProcessor.port.postMessage("stop");
        this.streamingProcessor.disconnect();
      } catch (e) {
        // Ignore
      }
      this.streamingProcessor = null;
    }

    if (this.streamingSource) {
      try {
        this.streamingSource.disconnect();
      } catch (e) {
        // Ignore
      }
      this.streamingSource = null;
    }

    this.streamingAudioContext = null;

    if (this.streamingStream) {
      this.streamingStream.getTracks().forEach((track) => track.stop());
      this.streamingStream = null;
    }

    this.isStreaming = false;
  }

  cleanupStreamingListeners() {
    for (const cleanup of this.streamingCleanupFns ?? []) {
      try {
        cleanup?.();
      } catch (e) {
        // Ignore cleanup errors
      }
    }
    this.streamingCleanupFns = [];
    this.streamingFinalText = "";
    this.streamingPartialText = "";
    this.streamingTextResolve = null;
    clearTimeout(this.streamingTextDebounce);
    this.streamingTextDebounce = null;
  }

  async cleanupStreaming() {
    this.cleanupStreamingAudio();
    this.cleanupStreamingListeners();
  }

  cleanup() {
    this._localTapCtxPromise?.then((ctx) => ctx.close()).catch(() => {});
    this._localTapCtxPromise = null;
    this.cancelRecording();
    if (this.persistentAudioContext && this.persistentAudioContext.state !== "closed") {
      this.persistentAudioContext.close().catch(() => {});
      this.persistentAudioContext = null;
      this.workletModuleLoaded = false;
    }
    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
    if (!this._streamClosing) void this._closeStreamingProvider(this.getStreamingProvider());
    this.onStateChange = null;
    this.onError = null;
    this.onTranscriptionComplete = null;
    this.onPartialTranscript = null;
    this.onLiveStreamUnavailable = null;
    this.onStreamingCommit = null;
    this.onMicFallback = null;
    globalThis.navigator?.mediaDevices?.removeEventListener?.("devicechange", this._onDeviceChange);
    this._localPartialUnsub?.();
    this._localErrorUnsub?.();
    this._localPartialUnsub = null;
    this._localErrorUnsub = null;
    if (this._onApiKeyChanged) {
      window.removeEventListener("api-key-changed", this._onApiKeyChanged);
    }
  }
}

export default AudioManager;
