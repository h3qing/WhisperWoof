import { useState, useEffect, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import AudioManager from "../helpers/audioManager";
import logger from "../utils/logger";
import { playStartCue, playStopCue } from "../utils/dictationCues";
import { getSettings } from "../stores/settingsStore";
import { getRecordingErrorTitle } from "../utils/recordingErrors";
import { LatencyTracker, markRecognition } from "../whisperwoof/core/latency/latency-tracker";
import { stopTime } from "../whisperwoof/core/latency/stop-time";
import { PERCEIVED_LATENCY_BUDGET_MS } from "../whisperwoof/core/latency/types";
import { EMPTY_LIVE_SEGMENTS, toLiveSegments } from "../whisperwoof/core/live/live-dictation";
import { NOTICE_MS, noticeExcerpt } from "../whisperwoof/core/indicator/notices";
import { copyTextFromOverlay } from "../whisperwoof/core/router/copy-to-clipboard";
import { deliver, destinationFor, offerRecovery } from "../whisperwoof/core/router/dictation-delivery";
import { routeForHotkey } from "../whisperwoof/core/router/dictation-route";
import {
  MIXED_LANGUAGE_TIP_KEY,
  shouldShowMixedLanguageTip,
} from "../whisperwoof/core/language/auto-language-note";

// How long the live panel keeps showing the pasted text before it collapses.
const LIVE_DONE_HOLD_MS = 1600;
// How long Mando shows he didn't hear anything after a capture with no voice.
const HEARD_NOTHING_HOLD_MS = 2200;

// Anything the overlay says goes through `notify` (core/indicator/notices.ts):
// Mando says it in the live panel's capsule once the overlay is free.

export const useAudioRecording = (notify, options = {}) => {
  const { t } = useTranslation();
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [completedCount, setCompletedCount] = useState(0);
  // "idle" | "transcribing" | "polishing" — drives the indicator's phase label.
  const [processingPhase, setProcessingPhase] = useState("idle");
  const [isStreaming, setIsStreaming] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [partialTranscript, setPartialTranscript] = useState("");
  // Live dictation: committed/provisional split of the stream, whether this
  // capture runs in live mode, and the pasted text held briefly afterwards.
  const [liveSegments, setLiveSegments] = useState(EMPTY_LIVE_SEGMENTS);
  const [isLiveMode, setIsLiveMode] = useState(false);
  // Read from the completion callback, where the state value would be stale.
  const isLiveModeRef = useRef(false);
  // Where this dictation goes (Fn+T copy, Fn+N note, …), known the moment the
  // letter is pressed so the overlay can say so before release.
  const [dictationRoute, setDictationRoute] = useState("paste-at-cursor");
  const [liveFinalText, setLiveFinalText] = useState("");
  // Why this live capture shows no words (preview model missing, stream
  // failed), or null. The panel says so; the capture still pastes on release.
  const [liveNotice, setLiveNotice] = useState(null);
  // True from the hotkey press until recording actually starts (mic open takes
  // 100-500ms), so the live panel can show "Listening" instead of the idle icon.
  const [isStarting, setIsStarting] = useState(false);
  // True for a moment after a capture that had nobody talking in it: nothing
  // was typed, and the indicator says so (Mando tilts his head).
  const [heardNothing, setHeardNothing] = useState(false);
  const liveDoneTimerRef = useRef(null);
  const heardNothingTimerRef = useRef(null);
  const audioManagerRef = useRef(null);
  const startLockRef = useRef(false);
  const stopLockRef = useRef(false);
  const activeHotkeyRef = useRef(null); // Hotkey combo used during this dictation (e.g. "Fn+T")
  // WhisperWoof: per-capture latency tracker. Created on hotkey down,
  // marked through each pipeline stage, finalized + persisted to
  // bf_entries.metadata.timings when the capture completes.
  const latencyTrackerRef = useRef(null);
  const { onToggle, dismiss } = options;
  const [pendingDeliveries, setPendingDeliveries] = useState(0);

  const performStartRecording = useCallback(async () => {
    if (startLockRef.current) return false;
    const request = (startLockRef.current = {});
    setIsStarting(true);
    setLiveNotice(null);
    try {
      if (!audioManagerRef.current) return false;

      const currentState = audioManagerRef.current.getState();
      if (currentState.isRecording || currentState.isProcessing) return false;

      // WhisperWoof latency: start the tracker at the very first moment
      // we know the user is trying to record. `hotkey` is marked now,
      // `micOpen` lands a few ms later once startRecording returns true.
      const tracker = new LatencyTracker();
      activeHotkeyRef.current = null;
      setDictationRoute("paste-at-cursor");
      tracker.mark("hotkey");
      latencyTrackerRef.current = tracker;

      // Retry STT config fetch if it wasn't loaded on mount (e.g. auth wasn't ready)
      if (!audioManagerRef.current.sttConfig) {
        const config = await window.electronAPI.getSttConfig?.();
        if (startLockRef.current !== request) return false;
        if (config?.success) {
          audioManagerRef.current.setSttConfig(config);
        }
      }

      const result = audioManagerRef.current.shouldUseStreaming()
        ? await audioManagerRef.current.startStreamingRecording()
        : await audioManagerRef.current.startRecording();

      // Result is either `false` (didn't start) or `{ success: true, micAcquiredAt, micOpenAt? }`
      if (startLockRef.current !== request) return false;
      const didStart = result && result.success;

      if (didStart) {
        // Mark micAcquired with the precise timestamp from audioManager
        // (captured right after getUserMedia resolved, before pipeline setup).
        // In streaming mode, onMicReady may have already marked this.
        if (result.micAcquiredAt != null && !tracker.has("micAcquired")) {
          tracker.mark("micAcquired", result.micAcquiredAt);
        }

        // In streaming mode, micOpen was already marked by the onMicReady
        // callback (fires at pipeline-connect, before WS). For non-streaming,
        // mark it now — the MediaRecorder is already capturing.
        if (!tracker.has("micOpen")) {
          tracker.mark("micOpen", result.micOpenAt);
        }

        if (getSettings().pauseMediaOnDictation) {
          window.electronAPI?.pauseMediaPlayback?.();
        }

        // Start cue may have already been played by onMicReady (streaming).
        // Guard against double-play via the micOpen mark — if onMicReady
        // already fired, micOpen is set and the cue was already played.
        if (!result.micOpenAt) {
          void playStartCue();
        }
      } else {
        // Recording never actually started — discard the half-formed tracker.
        latencyTrackerRef.current = null;
      }

      return didStart;
    } finally {
      if (startLockRef.current === request) {
        startLockRef.current = false;
        setIsStarting(false);
      }
    }
  }, []);

  const performStopRecording = useCallback(async (sentAt) => {
    if (stopLockRef.current) return false;
    const request = (stopLockRef.current = {});
    try {
      if (!audioManagerRef.current) return false;

      const currentState = audioManagerRef.current.getState();
      if (!currentState.isRecording && !currentState.isStreamingStartInProgress) return false;

      // WhisperWoof latency: micStop + sttStart happen at the boundary
      // between "user is speaking" and "processing has begun". In
      // non-streaming mode the audio manager queues processAudio
      // immediately; in streaming mode the final chunk flush starts.
      const tracker = latencyTrackerRef.current;
      const stop = stopTime(sentAt, tracker?.get("hotkey"));
      tracker?.mark("micStop", stop);
      tracker?.mark("sttStart", stop);

      if (currentState.isStreaming || currentState.isStreamingStartInProgress) {
        void playStopCue();
        return await audioManagerRef.current.stopStreamingRecording();
      }

      const didStop = audioManagerRef.current.stopRecording();

      if (didStop) {
        void playStopCue();
      }

      return didStop;
    } finally {
      if (stopLockRef.current === request) stopLockRef.current = false;
    }
  }, []);

  // The cancel button and stray Fn taps have exactly the same discard semantics.
  const cancelRecording = useCallback(() => {
    startLockRef.current = false;
    stopLockRef.current = false;
    setIsStarting(false);
    activeHotkeyRef.current = null;
    latencyTrackerRef.current = null;
    if (getSettings().pauseMediaOnDictation) {
      window.electronAPI?.resumeMediaPlayback?.();
    }
    return audioManagerRef.current?.cancelRecording() ?? false;
  }, []);

  useEffect(() => {
    audioManagerRef.current = new AudioManager();

    audioManagerRef.current.setCallbacks({
      onStateChange: ({ isRecording, isProcessing, isStreaming }) => {
        setIsRecording(isRecording);
        setIsProcessing(isProcessing);
        setIsStreaming(isStreaming ?? false);
        // Processing starts with STT; audioManager emits onProcessingPhase('polishing')
        // when the reasoning step begins. Reset to idle when processing ends.
        setProcessingPhase(isProcessing ? "transcribing" : "idle");
        if (!isRecording) setIsSpeaking(false);
        if (!isStreaming) {
          setPartialTranscript("");
        }
        if (isRecording) {
          clearTimeout(liveDoneTimerRef.current);
          clearTimeout(heardNothingTimerRef.current);
          setHeardNothing(false);
          setLiveFinalText("");
          setLiveSegments(EMPTY_LIVE_SEGMENTS);
          const live = !!audioManagerRef.current?.getLiveDictationPlan?.().live;
          isLiveModeRef.current = live;
          setIsLiveMode(live);
        } else if (!isProcessing) {
          // Live mode keeps the draft on screen through the final pass; it's
          // only dropped once processing ends (the pasted text takes over).
          setLiveSegments(EMPTY_LIVE_SEGMENTS);
        }
      },
      onRmsUpdate: (rms) => {
        // Voice-activity detection with hysteresis. The old flat 0.005 threshold
        // sat below many mics' ambient noise floor, so the indicator "waved"
        // constantly even in silence. Require a clear voice level to start
        // (0.02) and hold until it drops below 0.012 to stop — ambient noise
        // can't reach 0.02, and real speech stays above 0.012.
        setIsSpeaking((prev) => (prev ? rms > 0.012 : rms > 0.02));
      },
      // The preferred mic is unplugged: the recording goes on with the system
      // default, and Mando says so once (after the capture, like every notice).
      onMicFallback: ({ label }) => {
        notify({
          sign: "Mic",
          tone: "info",
          title: t("microphoneSettings.fallbackNotice.title"),
          description: label
            ? t("microphoneSettings.fallbackNotice.description", { device: label })
            : t("microphoneSettings.fallbackNotice.descriptionUnnamed"),
        });
      },
      onError: (error) => {
        notify({
          sign: "Error",
          tone: "error",
          title: getRecordingErrorTitle(error, t),
          description: error.description,
        });
        if (getSettings().pauseMediaOnDictation) {
          window.electronAPI?.resumeMediaPlayback?.();
        }
      },
      // WhisperWoof: streaming mic-ready callback. Fires when the audio
      // pipeline is connected (after getUserMedia + AudioWorklet) but BEFORE
      // the WebSocket connects. This lets us mark micOpen + play the start
      // cue 50-200ms earlier than waiting for the full startStreamingRecording.
      onMicReady: ({ micAcquiredAt, micOpenAt }) => {
        const tracker = latencyTrackerRef.current;
        if (tracker) {
          if (micAcquiredAt != null) tracker.mark("micAcquired", micAcquiredAt);
          tracker.mark("micOpen", micOpenAt);
        }
        void playStartCue();
      },
      // Stream couldn't start or died (preview model missing, server error):
      // keep the panel, but say why no words appear instead of "Start talking…".
      onLiveStreamUnavailable: (notice) => setLiveNotice(notice ?? "unavailable"),
      onPartialTranscript: (payload) => {
        const segments = toLiveSegments(payload);
        setLiveSegments(segments);
        setPartialTranscript(segments.text);
      },
      onProcessingPhase: (phase) => {
        setProcessingPhase(phase);
      },
      onTranscriptionComplete: async (result) => {
        const manager = audioManagerRef.current;
        const tracker = latencyTrackerRef.current;
        markRecognition(tracker, result);
        const capturedAudio = manager.takeCapturedAudio();
        const retain = getSettings().dataRetentionEnabled;
        if (getSettings().pauseMediaOnDictation) {
          window.electronAPI?.resumeMediaPlayback?.();
        }

        if (result.success) {
          const transcribedText = result.text?.trim();

          if (!transcribedText) {
            if (result.noSpeech) {
              clearTimeout(heardNothingTimerRef.current);
              setHeardNothing(true);
              heardNothingTimerRef.current = setTimeout(
                () => setHeardNothing(false),
                HEARD_NOTHING_HOLD_MS
              );
            }
            return;
          }

          const textToPaste = result.text;
          const rawText = result.rawText ?? result.text;
          const hotkeyUsed = activeHotkeyRef.current ?? "Fn";
          const routedTo = routeForHotkey(hotkeyUsed);
          const { autoPasteEnabled, keepTranscriptionInClipboard } = getSettings();
          const destination = destinationFor(routedTo, autoPasteEnabled, keepTranscriptionInClipboard);
          const pasteOptions = {
            dictation: true,
            fromStreaming: !!result.source?.includes("streaming"),
            restoreClipboard: !keepTranscriptionInClipboard,
          };
          const copy = () => copyTextFromOverlay(textToPaste, window.electronAPI, (text) =>
            navigator.clipboard.writeText(text)
          );
          const complete = () => setCompletedCount((count) => count + 1);
          // Keep the overlay available until we can show a receipt or recovery.
          setPendingDeliveries((count) => count + 1);
          tracker?.mark("pasteStart");
          const receipt = await deliver(destination, {
            paste: () => manager.safePaste(textToPaste, pasteOptions),
            copy,
            save: (project) => project
              ? window.electronAPI?.whisperwoofSaveProjectNote?.(textToPaste)
              : window.electronAPI?.whisperwoofSaveMarkdown?.(textToPaste),
          });
          const delivery = receipt.status;
          const delivered = delivery !== "failed" && delivery !== "transcribed";
          if (delivered) tracker?.mark("pasteEnd");
          setPendingDeliveries((count) => count - 1);
          const current = latencyTrackerRef.current === tracker && manager === audioManagerRef.current;
          const live = current && isLiveModeRef.current;
          const savedNoteName = delivery === "saved" ? receipt.note.name : null;
          if (current) setTranscript(retain ? textToPaste : "");
          if (delivery === "failed") {
            offerRecovery({
              destination, text: textToPaste, notify, dismiss, t, copy,
              paste: () => manager.safePaste(textToPaste, { ...pasteOptions, retry: true }),
              onRecovered: complete,
            });
          } else if (delivery === "transcribed") {
            notify({
              sign: "Done",
              title: t("hooks.audioRecording.autoPasteDisabled"),
              description: noticeExcerpt(textToPaste),
              durationMs: NOTICE_MS.brief,
            });
          } else {
            complete();
            // A previous result must never replace a newer capture's live frame.
            if (live) {
              setDictationRoute(destination);
              clearTimeout(liveDoneTimerRef.current);
              setLiveFinalText(transcribedText);
              liveDoneTimerRef.current = setTimeout(() => setLiveFinalText(""), LIVE_DONE_HOLD_MS);
            } else if (delivery === "copied") {
              notify({
                sign: "Copied",
                tone: "success",
                title: t("hooks.audioRecording.copied"),
                description: noticeExcerpt(textToPaste),
                durationMs: NOTICE_MS.brief,
              });
            } else if (delivery === "saved") {
              const project = destination === "project";
              notify({
                sign: project ? "Filed" : "Saved",
                tone: "success",
                title: project ? `Saved to ${receipt.note.project?.name ?? "project"}` : "Saved as note",
                description: noticeExcerpt(textToPaste),
                durationMs: NOTICE_MS.withDetail,
                actions: [{
                  label: "Open",
                  onClick: () => window.electronAPI?.whisperwoofOpenVoiceNote?.(savedNoteName ?? null),
                }],
              });
            }
          }

          // The first attempt alone defines latency. Human retry time, notices
          // and history I/O must not inflate the measure or turn failure into PASS.
          const capturedTimings = tracker?.toTimings() ?? null;
          const speakingDurationMs = capturedTimings?.speakingMs ?? null;
          if (current) latencyTrackerRef.current = null;
          if (capturedTimings) {
            const budget = PERCEIVED_LATENCY_BUDGET_MS;
            const { perceivedMs, sttMs, polishMs, pasteMs } = capturedTimings;
            const measured = delivery === "pasted" && perceivedMs != null;
            const label = measured ? (perceivedMs <= budget ? "PASS" : "OVER") : delivery;
            logger.info(`WhisperWoof latency [${label}]`, {
              ...capturedTimings, budget, delivery,
            }, "whisperwoof");
            if (measured && localStorage.getItem("whisperwoof-debug") === "true") {
              const ms = (value) => value == null ? "—" : value + "ms";
              notify({
                sign: "Debug",
                title: `Release → paste: ${ms(perceivedMs)} / ${ms(budget)}`,
                description: `STT ${ms(sttMs)} · Polish ${ms(polishMs)} · Paste ${ms(pasteMs)}`,
                durationMs: NOTICE_MS.brief,
              });
            }
          }

          // Once, after the first dictation Whisper heard as Chinese, Japanese
          // or Korean: Auto mode hears one language per recording, so a long
          // switch into English can come out translated (auto-language-note.ts).
          let tipShown = true;
          try {
            tipShown = localStorage.getItem(MIXED_LANGUAGE_TIP_KEY) === "1";
          } catch {
            // No storage: skip the tip rather than repeat it on every dictation.
          }
          if (
            shouldShowMixedLanguageTip({
              detectedLanguage: result.detectedLanguage,
              alreadyShown: tipShown,
            })
          ) {
            try {
              localStorage.setItem(MIXED_LANGUAGE_TIP_KEY, "1");
              notify({
                sign: "Tip",
                title: t("app.toasts.mixedLanguageTip.title"),
                description: t("app.toasts.mixedLanguageTip.description"),
              });
            } catch {
              // Couldn't remember it was shown; better no tip than one every time.
            }
          }

          // Awaited (after the paste, so nothing the user sees waits on it):
          // the upstream row's id is the only link from this entry to the
          // audio file it was transcribed from, which History → Regenerate
          // needs. Without retention neither history store should receive the text.
          const saved = retain
            ? await manager.saveTranscription(textToPaste, rawText, capturedAudio)
            : null;

          // Explicit note/clipboard routes above remain available in privacy mode.
          let entrySaved;
          if (retain && getSettings().dataRetentionEnabled) {
            entrySaved = window.electronAPI?.whisperwoofSaveEntry?.({
              source: 'voice',
              rawText: rawText,
              polished: textToPaste !== rawText ? textToPaste : null,
              routedTo,
              hotkeyUsed,
              durationMs: speakingDurationMs,
              projectId: null,
              audioPath: null,
              metadata: {
                delivery,
                ...(capturedTimings ? { timings: capturedTimings } : {}),
                ...(saved?.id ? { transcriptionId: saved.id } : {}),
                // What produced this text, so History can show it and offer a
                // different model for regeneration.
                stt: {
                  source: result.source ?? null,
                  model: result.model ?? result.sttModel ?? null,
                },
              },
            });
          }
          if (savedNoteName) {
            const noteName = savedNoteName;
            Promise.resolve(entrySaved).then((saved) => {
              if (saved?.success && saved.id) {
                window.electronAPI?.whisperwoofNotesLinkEntry?.(noteName, saved.id);
              }
            });
          }

          if (result.source?.startsWith("openai") && !result.source.includes("streaming") && getSettings().useLocalWhisper) {
            notify({
              sign: "Cloud",
              title: t("hooks.audioRecording.fallback.title"),
              description: t("hooks.audioRecording.fallback.description"),
            });
          }

          // Cloud usage: limit reached after this transcription
          if (result.source === "openwhispr" && result.limitReached) {
            // Notify control panel to show UpgradePrompt dialog
            window.electronAPI?.notifyLimitReached?.({
              wordsUsed: result.wordsUsed,
              limit:
                result.wordsRemaining !== undefined
                  ? result.wordsUsed + result.wordsRemaining
                  : 2000,
            });
          }

          if (audioManagerRef.current === manager && manager.shouldUseStreaming()) {
            manager.warmupStreamingConnection();
          }
        }
      },
    });

    audioManagerRef.current.setContext("dictation");
    window.electronAPI.getSttConfig?.().then((config) => {
      if (config?.success && audioManagerRef.current) {
        audioManagerRef.current.setSttConfig(config);
        if (audioManagerRef.current.shouldUseStreaming()) {
          audioManagerRef.current.warmupStreamingConnection();
        }
      }
    });

    const handleToggle = async () => {
      if (!audioManagerRef.current) return;
      const currentState = audioManagerRef.current.getState();

      if (!currentState.isRecording && !currentState.isProcessing) {
        await performStartRecording();
      } else if (currentState.isRecording) {
        await performStopRecording();
      }
    };

    const handleStart = async () => {
      await performStartRecording();
    };

    const handleStop = async (sentAt) => {
      await performStopRecording(sentAt);
    };

    const disposeToggle = window.electronAPI.onToggleDictation(() => {
      handleToggle();
      onToggle?.();
    });

    const disposeStart = window.electronAPI.onStartDictation?.(() => {
      activeHotkeyRef.current = null;
      handleStart();
      onToggle?.();
    });

    const disposeRoute = window.electronAPI.onDictationRoute?.((hotkeyUsed) => {
      setDictationRoute(routeForHotkey(hotkeyUsed));
    });

    const disposeStop = window.electronAPI.onStopDictation?.((hotkeyUsed, sentAt) => {
      activeHotkeyRef.current = hotkeyUsed ?? null;
      setDictationRoute(routeForHotkey(hotkeyUsed));
      handleStop(sentAt);
      onToggle?.();
    });

    const disposeCancel = window.electronAPI.onCancelDictation?.(() => {
      cancelRecording();
      onToggle?.();
    });

    const handleNoAudioDetected = () => {
      // Mando says it himself in the live panel and the full indicator; only
      // the minimal indicators (dot, compact) still need a notice.
      const mandoShows =
        isLiveModeRef.current || (localStorage.getItem("indicatorStyle") || "full") === "full";
      if (mandoShows) return;
      notify({
        sign: "No voice",
        puzzled: true,
        title: t("hooks.audioRecording.noAudio.title"),
        description: t("hooks.audioRecording.noAudio.description"),
      });
    };

    const disposeNoAudio = window.electronAPI.onNoAudioDetected?.(handleNoAudioDetected);

    // Cleanup
    return () => {
      startLockRef.current = false;
      stopLockRef.current = false;
      disposeToggle?.();
      disposeStart?.();
      disposeStop?.();
      disposeRoute?.();
      disposeCancel?.();
      disposeNoAudio?.();
      clearTimeout(liveDoneTimerRef.current);
      clearTimeout(heardNothingTimerRef.current);
      if (audioManagerRef.current) {
        audioManagerRef.current.cleanup();
      }
    };
  }, [notify, dismiss, onToggle, performStartRecording, performStopRecording, cancelRecording, t]);

  const cancelProcessing = () => {
    if (!audioManagerRef.current?.getState().isProcessing) return false;
    return cancelRecording();
  };

  const toggleListening = async () => {
    if (!isRecording && !isProcessing) {
      await performStartRecording();
    } else if (isRecording) {
      await performStopRecording();
    }
  };

  return {
    isRecording,
    isProcessing,
    isDelivering: pendingDeliveries > 0,
    completedCount,
    processingPhase,
    isStreaming,
    isSpeaking,
    transcript,
    partialTranscript,
    liveSegments,
    isLiveMode,
    liveFinalText,
    liveNotice,
    dictationRoute,
    isStarting,
    heardNothing,
    startRecording: performStartRecording,
    stopRecording: performStopRecording,
    cancelRecording,
    cancelProcessing,
    toggleListening,
  };
};
