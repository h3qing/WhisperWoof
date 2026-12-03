import { useState, useEffect, useRef, useCallback } from "react";
import { getSettings } from "../stores/settingsStore";
import { isBuiltInMicrophone, resolvePreferredMicrophone } from "../utils/audioDeviceUtils";
import { getUserMediaWithFallback } from "../whisperwoof/core/audio/preferred-mic";
import logger from "../utils/logger";
import { issueFromStreamError, type MeetingIssue } from "../whisperwoof/ui/notes/meeting-issue";

export interface TranscriptSegment {
  id: string;
  text: string;
  source: "mic" | "system";
  timestamp?: number;
}

/** The note a meeting transcribed on this Mac saves itself into. */
type RecordingTarget = { noteId?: number | null };

interface UseMeetingTranscriptionReturn {
  isRecording: boolean;
  transcript: string;
  partialTranscript: string;
  segments: TranscriptSegment[];
  micPartial: string;
  systemPartial: string;
  error: string | null;
  /** Why the last start failed, or started with only one audio source. Null when it went fine. */
  issue: MeetingIssue | null;
  /** The recording is transcribed on this Mac, and the main process saves it to its note. */
  savesToNote: boolean;
  prepareTranscription: () => Promise<void>;
  startTranscription: (target?: RecordingTarget) => Promise<void>;
  stopTranscription: () => Promise<void>;
}

const MEETING_AUDIO_BUFFER_SIZE = 800;
const MEETING_STOP_FLUSH_TIMEOUT_MS = 50;

const REALTIME_MODELS = new Set(["gpt-4o-mini-transcribe", "gpt-4o-transcribe"]);

const getMeetingTranscriptionOptions = () => {
  const { cloudTranscriptionMode, cloudTranscriptionModel, openaiApiKey } = getSettings();
  const model = REALTIME_MODELS.has(cloudTranscriptionModel)
    ? cloudTranscriptionModel
    : "gpt-4o-mini-transcribe";
  const mode = cloudTranscriptionMode === "byok" && !!openaiApiKey ? "byok" : "openwhispr";
  return { provider: "openai-realtime" as const, model, mode };
};

const getMeetingWorkletBlobUrl = (() => {
  let blobUrl: string | null = null;

  return () => {
    if (blobUrl) return blobUrl;

    const code = `
const BUFFER_SIZE = ${MEETING_AUDIO_BUFFER_SIZE};
class MeetingPCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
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
    const input = inputs[0]?.[0];
    if (!input) return true;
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
registerProcessor("meeting-pcm-processor", MeetingPCMProcessor);
`;

    blobUrl = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
    return blobUrl;
  };
})();

const getMeetingMicConstraints = async (): Promise<{
  constraints: MediaStreamConstraints;
  usedFallback: boolean;
  fallbackReason?: string;
}> => {
  const { preferBuiltInMic, selectedMicDeviceId } = getSettings();
  const micProcessing = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  };
  const result = (
    constraints: MediaStreamConstraints,
    usedFallback = false,
    fallbackReason?: string
  ) => ({ constraints, usedFallback, fallbackReason });

  if (preferBuiltInMic) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const builtInMic = devices.find(
        (device) => device.kind === "audioinput" && isBuiltInMicrophone(device.label)
      );

      if (builtInMic?.deviceId) {
        return result({
          audio: {
            deviceId: { exact: builtInMic.deviceId },
            ...micProcessing,
          },
        });
      }
    } catch (err) {
      logger.debug(
        "Failed to enumerate microphones for meeting transcription",
        { error: (err as Error).message },
        "meeting"
      );
    }
  }

  if (!preferBuiltInMic && selectedMicDeviceId) {
    // The picked mic is a preference: unplugged, the meeting records the system default.
    const mic = await resolvePreferredMicrophone(getSettings());
    if (mic.deviceId) {
      return result({
        audio: {
          deviceId: { exact: mic.deviceId },
          ...micProcessing,
        },
      });
    }
    if (mic.usedFallback) {
      logger.warn(
        "Preferred microphone unavailable, meeting records the system default",
        { reason: mic.reason },
        "meeting"
      );
      return result({ audio: micProcessing }, true, mic.reason);
    }
  }

  return result({ audio: micProcessing });
};

/** Mic stream for a meeting; a mic that vanished since the check retries on the system default. */
const openMeetingMic = (constraints: MediaStreamConstraints, onFallback?: () => void) =>
  getUserMediaWithFallback(constraints, {
    onFallback: (err) => {
      logger.warn(
        "Meeting microphone unavailable, retrying with the system default",
        { error: (err as Error)?.name },
        "meeting"
      );
      onFallback?.();
    },
  });

const createAudioPipeline = async ({
  stream,
  context,
  label,
  onChunk,
}: {
  stream: MediaStream;
  context: AudioContext;
  label: string;
  onChunk: (chunk: ArrayBuffer) => void;
}) => {
  if (context.state === "suspended") {
    await context.resume();
  }

  await context.audioWorklet.addModule(getMeetingWorkletBlobUrl());

  const source = context.createMediaStreamSource(stream);
  const processor = new AudioWorkletNode(context, "meeting-pcm-processor");
  let chunkCount = 0;

  processor.port.onmessage = (event) => {
    const chunk = event.data;
    if (!(chunk instanceof ArrayBuffer)) return;

    if (chunkCount < 10 || chunkCount % 50 === 0) {
      const samples = new Int16Array(chunk);
      let maxAmplitude = 0;
      for (let i = 0; i < samples.length; i++) {
        const normalized = Math.abs(samples[i]) / 0x7fff;
        if (normalized > maxAmplitude) maxAmplitude = normalized;
      }

      logger.debug(
        `${label} audio chunk`,
        { maxAmplitude: maxAmplitude.toFixed(6), samples: samples.length },
        "meeting"
      );
    }

    chunkCount++;
    onChunk(chunk);
  };

  source.connect(processor);
  processor.connect(context.destination);

  return { source, processor };
};

/**
 * Detach an AudioContext from hardware output to avoid Bluetooth routing issues.
 * When BT headphones become the default output, the AudioContext can stall due to
 * HFP sample-rate mismatches. Using a "none" sink keeps processing running without
 * coupling to any physical device.
 */
const detachFromOutputDevice = async (ctx: AudioContext) => {
  if ("setSinkId" in ctx) {
    try {
      await (ctx as any).setSinkId({ type: "none" });
    } catch {}
  }
};

const flushAndDisconnectProcessor = async (processor: AudioWorkletNode | null) => {
  if (!processor) return;

  try {
    processor.port.postMessage("stop");
    await new Promise((resolve) => {
      window.setTimeout(resolve, MEETING_STOP_FLUSH_TIMEOUT_MS);
    });
  } catch {}

  processor.port.onmessage = null;
  processor.disconnect();
};

let segmentCounter = 0;

export function useMeetingTranscription(): UseMeetingTranscriptionReturn {
  const [isRecording, setIsRecording] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [partialTranscript, setPartialTranscript] = useState("");
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [micPartial, setMicPartial] = useState("");
  const [systemPartial, setSystemPartial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [issue, setIssue] = useState<MeetingIssue | null>(null);
  const [savesToNote, setSavesToNote] = useState(false);

  const micContextRef = useRef<AudioContext | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micProcessorRef = useRef<AudioWorkletNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const isRecordingRef = useRef(false);
  const isStartingRef = useRef(false);
  // Counts recordings, so a stop that returns after the next one started leaves it alone.
  const recordingRunRef = useRef(0);
  const isPreparedRef = useRef(false);
  const preparePromiseRef = useRef<Promise<void> | null>(null);
  const ipcCleanupsRef = useRef<Array<() => void>>([]);
  const pendingCleanupRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cleanup = useCallback(async () => {
    await flushAndDisconnectProcessor(micProcessorRef.current);
    micProcessorRef.current = null;

    micSourceRef.current?.disconnect();
    micSourceRef.current = null;

    try {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    micStreamRef.current = null;

    try {
      await micContextRef.current?.close();
    } catch {}
    micContextRef.current = null;

    ipcCleanupsRef.current.forEach((fn) => fn());
    ipcCleanupsRef.current = [];
    isPreparedRef.current = false;
    isRecordingRef.current = false;
    isStartingRef.current = false;
  }, []);

  const stopTranscription = useCallback(async () => {
    if (!isRecordingRef.current) return;

    // Signal stop immediately so in-flight startTranscription can abort
    isRecordingRef.current = false;
    isStartingRef.current = false;
    setIsRecording(false);

    await cleanup();

    const run = recordingRunRef.current;
    try {
      const result = await window.electronAPI?.meetingTranscriptionStop?.();
      if (run !== recordingRunRef.current) return;
      // A local meeting transcribes its last clip as it stops: stop returns every line.
      if (result?.success && result.segments) {
        setSegments(
          result.segments.map((s) => ({
            id: `seg-${++segmentCounter}`,
            text: s.text,
            source: s.source,
            timestamp: s.timestamp,
          }))
        );
      }
      if (result?.success && result.transcript) {
        setTranscript(result.transcript);
      } else if (result?.error) {
        setError(result.error);
        setIssue({ kind: "stopFailed", detail: result.error, fatal: false });
      }

      // Log audio safety info
      if (result?.audioFiles?.length > 0) {
        logger.info(
          "Meeting audio saved locally",
          {
            files: result.audioFiles.length,
            dir: result.audioBufferDir,
            checkpointedSegments: result.checkpointedSegments,
          },
          "meeting"
        );
      }
    } catch (err) {
      setError((err as Error).message);
      setIssue({ kind: "stopFailed", detail: (err as Error).message, fatal: false });
      logger.error(
        "Meeting transcription stop failed",
        { error: (err as Error).message },
        "meeting"
      );
    }

    logger.info("Meeting transcription stopped", {}, "meeting");
  }, [cleanup]);

  const prepareTranscription = useCallback(async () => {
    if (isPreparedRef.current || isRecordingRef.current || isStartingRef.current) return;
    if (preparePromiseRef.current) return; // already preparing

    logger.info("Meeting transcription preparing (pre-warming WebSockets)...", {}, "meeting");

    const promise = (async () => {
      try {
        const result = await window.electronAPI?.meetingTranscriptionPrepare?.(
          getMeetingTranscriptionOptions()
        );

        if (result?.success) {
          isPreparedRef.current = true;
          logger.info(
            "Meeting transcription prepared",
            { alreadyPrepared: result.alreadyPrepared },
            "meeting"
          );
        } else {
          logger.error("Meeting transcription prepare failed", { error: result?.error }, "meeting");
        }
      } catch (err) {
        logger.error(
          "Meeting transcription prepare error",
          { error: (err as Error).message },
          "meeting"
        );
      } finally {
        preparePromiseRef.current = null;
      }
    })();

    preparePromiseRef.current = promise;
    await promise;
  }, []);

  const startTranscription = useCallback(
    async (target?: RecordingTarget) => {
      if (isRecordingRef.current || isStartingRef.current) return;
      isStartingRef.current = true;
      recordingRunRef.current += 1;
      const run = recordingRunRef.current;

      logger.info("Meeting transcription starting...", {}, "meeting");
      setTranscript("");
      setPartialTranscript("");
      setSegments([]);
      setMicPartial("");
      setSystemPartial("");
      setError(null);
      setIssue(null);
      setSavesToNote(false);

      // Set recording state immediately for instant UI feedback
      isRecordingRef.current = true;
      setIsRecording(true);

      // Wait for in-flight prepare to reuse the warm connection
      if (preparePromiseRef.current) {
        logger.debug("Waiting for in-flight prepare to finish...", {}, "meeting");
        await preparePromiseRef.current;
        // Stopped while waiting: main never heard of this start, so don't send it.
        if (!isRecordingRef.current) {
          isStartingRef.current = false;
          return;
        }
      }

      try {
        const startTime = performance.now();

        const startOpts = { ...getMeetingTranscriptionOptions(), noteId: target?.noteId };
        let micFailure: { name: string; message: string } | null = null;
        let micFallback: string | null = null;
        const [startResult, micResult] = await Promise.all([
          window.electronAPI?.meetingTranscriptionStart?.(startOpts),
          getMeetingMicConstraints().then(({ constraints, usedFallback, fallbackReason }) => {
            if (usedFallback) micFallback = fallbackReason || "preferred microphone unavailable";
            return openMeetingMic(constraints, () => {
              micFallback = micFallback || "preferred microphone unavailable";
            }).catch((err) => {
              micFailure = {
                name: (err as Error)?.name || "Error",
                message: (err as Error)?.message || String(err),
              };
              logger.error(
                "Mic capture failed, continuing with system audio only",
                { error: micFailure.message, name: micFailure.name },
                "meeting"
              );
              return null;
            });
          }),
        ]);

        const streamsMs = performance.now() - startTime;
        // Abort if stop was called during setup
        if (!isRecordingRef.current) {
          logger.info("Meeting transcription aborted during setup (stop called)", {}, "meeting");
          micResult?.getTracks().forEach((t) => t.stop());
          isStartingRef.current = false;
          return;
        }

        if (!startResult?.success) {
          logger.error(
            "Meeting transcription IPC start failed",
            { error: startResult?.error },
            "meeting"
          );
          const failure = startResult?.error || "Failed to start meeting transcription";
          setError(failure);
          setIssue({ kind: "startFailed", detail: failure, fatal: true });
          micResult?.getTracks().forEach((track) => track.stop());
          isRecordingRef.current = false;
          isStartingRef.current = false;
          setIsRecording(false);
          return;
        }

        const systemAudioMode = startResult.systemAudioMode || "unsupported";
        setSavesToNote(Boolean(startResult.local));

        const systemAudioError = startResult.systemAudioError;
        const mic = micFailure as { name: string; message: string } | null;
        if (!micResult && systemAudioMode !== "native") {
          logger.error(
            "Meeting transcription has no available audio source",
            { systemAudioMode, systemAudioError: systemAudioError?.message, mic: mic?.name },
            "meeting"
          );
          const detail = [
            mic ? `Microphone: ${mic.message}` : "No microphone found",
            systemAudioError
              ? `System audio: ${systemAudioError.message}`
              : "System audio capture is unsupported on this device",
          ].join(". ");
          setError(detail);
          setIssue({
            kind: "noAudioSource",
            detail,
            fatal: true,
            // A permission problem on either side is the thing to fix first.
            code: systemAudioError?.code ?? mic?.name ?? null,
          });
          await window.electronAPI?.meetingTranscriptionStop?.();
          isRecordingRef.current = false;
          isStartingRef.current = false;
          setIsRecording(false);
          return;
        }

        // Running with one source only: say so, so a missing side is never a surprise.
        if (systemAudioError) {
          setError(systemAudioError.message);
          setIssue({
            kind: "systemAudioFailed",
            detail: systemAudioError.message,
            fatal: false,
            code: systemAudioError.code,
          });
        } else if (!micResult && mic) {
          setError(mic.message);
          setIssue({ kind: "micUnavailable", detail: mic.message, fatal: false, code: mic.name });
        } else if (micFallback) {
          setError(micFallback);
          setIssue({ kind: "micFallback", detail: micFallback, fatal: false });
        }

        const partialSetters = { mic: setMicPartial, system: setSystemPartial };

        const segmentCleanup = window.electronAPI?.onMeetingTranscriptionSegment?.(
          (data: {
            text: string;
            source: "mic" | "system";
            type: "partial" | "final";
            timestamp?: number;
          }) => {
            logger.debug(
              "Meeting segment received in renderer",
              {
                source: data.source,
                type: data.type,
                chars: data.text?.length, // meeting text stays out of the debug log
              },
              "meeting"
            );
            const setPartialForSource = partialSetters[data.source];

            if (data.type === "partial") {
              setPartialForSource(data.text);
              setPartialTranscript(data.text);
            } else {
              const seg: TranscriptSegment = {
                id: `seg-${++segmentCounter}`,
                text: data.text,
                source: data.source,
                timestamp: data.timestamp,
              };
              setSegments((prev) => {
                // Insert in chronological order — scan from the end since most
                // segments arrive in order and this is O(1) in the common case.
                const ts = seg.timestamp ?? Infinity;
                let i = prev.length;
                while (i > 0 && (prev[i - 1].timestamp ?? 0) > ts) i--;
                if (i === prev.length) return [...prev, seg];
                return [...prev.slice(0, i), seg, ...prev.slice(i)];
              });
              setPartialForSource("");
              setTranscript((prev) => (prev ? prev + " " + data.text : data.text));
              setPartialTranscript("");
            }
          }
        );
        if (segmentCleanup) ipcCleanupsRef.current.push(segmentCleanup);

        const errorCleanup = window.electronAPI?.onMeetingTranscriptionError?.((err) => {
          setError(err);
          logger.error("Meeting transcription stream error", { error: err }, "meeting");
          const streamIssue = issueFromStreamError(err);
          if (streamIssue) setIssue(streamIssue);
        });
        if (errorCleanup) ipcCleanupsRef.current.push(errorCleanup);

        const pendingMicChunks: ArrayBuffer[] = [];
        let socketReady = false;

        let micPipelinePromise: Promise<void> | null = null;
        if (micResult) {
          micStreamRef.current = micResult;
          // 24 kHz for OpenAI Realtime; a local model asks for its own rate (16 kHz).
          const micContext = new AudioContext({ sampleRate: startResult.sampleRate ?? 24000 });
          await detachFromOutputDevice(micContext);
          micContextRef.current = micContext;

          micPipelinePromise = createAudioPipeline({
            stream: micResult,
            context: micContext,
            label: "Meeting mic",
            onChunk: (chunk) => {
              if (!isRecordingRef.current) return;
              if (socketReady) {
                window.electronAPI?.meetingTranscriptionSend?.(chunk, "mic");
                return;
              }
              pendingMicChunks.push(chunk.slice(0));
            },
          }).then(({ source, processor }) => {
            micSourceRef.current = source;
            micProcessorRef.current = processor;

            const micTrack = micResult.getAudioTracks()[0];
            logger.info(
              "Mic capture started for meeting transcription",
              {
                label: micTrack?.label,
                settings: micTrack?.getSettings(),
              },
              "meeting"
            );
          });
        }

        if (micPipelinePromise) {
          await micPipelinePromise;
        }

        // Abort if stop was called during pipeline setup
        if (!isRecordingRef.current) {
          logger.info(
            "Meeting transcription aborted during pipeline setup (stop called)",
            {},
            "meeting"
          );
          isStartingRef.current = false;
          await cleanup();
          return;
        }

        isStartingRef.current = false;
        socketReady = true;

        for (const chunk of pendingMicChunks) {
          window.electronAPI?.meetingTranscriptionSend?.(chunk, "mic");
        }

        const totalMs = performance.now() - startTime;
        logger.info(
          "Meeting transcription started successfully",
          {
            systemAudioMode,
            bufferedChunks: pendingMicChunks.length,
            streamsMs: Math.round(streamsMs),
            totalMs: Math.round(totalMs),
            wasPrepared: isPreparedRef.current,
          },
          "meeting"
        );
      } catch (err) {
        logger.error(
          "Meeting transcription setup failed",
          { error: (err as Error).message },
          "meeting"
        );
        setError((err as Error).message);
        setIssue({
          kind: "startFailed",
          detail: (err as Error).message,
          fatal: true,
          code: (err as Error).name,
        });
        isRecordingRef.current = false;
        isStartingRef.current = false;
        setIsRecording(false);
        await cleanup();
        // Main may have started the meeting before this window's setup failed
        // (unless a newer recording has started since, which that stop would end).
        if (run === recordingRunRef.current) {
          await window.electronAPI?.meetingTranscriptionStop?.();
        }
      }
    },
    [cleanup]
  );

  useEffect(() => {
    getMeetingWorkletBlobUrl();
  }, []);

  useEffect(() => {
    // Cancel any pending cleanup from a previous StrictMode unmount — the component remounted,
    // so the in-flight startTranscription from the prior mount should keep running.
    if (pendingCleanupRef.current) {
      clearTimeout(pendingCleanupRef.current);
      pendingCleanupRef.current = null;
    }

    return () => {
      // Defer cleanup to next tick so StrictMode remount can cancel it.
      // On real unmount, the timeout fires and tears everything down.
      pendingCleanupRef.current = setTimeout(() => {
        pendingCleanupRef.current = null;
        void cleanup();
      }, 0);
    };
  }, [cleanup]);

  return {
    isRecording,
    transcript,
    partialTranscript,
    segments,
    micPartial,
    systemPartial,
    error,
    issue,
    savesToNote,
    prepareTranscription,
    startTranscription,
    stopTranscription,
  };
}
