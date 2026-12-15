import React, { Suspense, useState, useEffect, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "./ui/button";
import { Download, RefreshCw, Loader2, Zap, ChevronLeft } from "lucide-react";

import { ConfirmDialog, AlertDialog } from "./ui/dialog";
import { useDialogs } from "../hooks/useDialogs";
import { useHotkey } from "../hooks/useHotkey";
import { useToast } from "./ui/Toast";
import { useUpdater } from "../hooks/useUpdater";
import { useSettings } from "../hooks/useSettings";
import { useAuth } from "../hooks/useAuth";
import {
  useTranscriptions,
  initializeTranscriptions,
  removeTranscription as removeFromStore,
  updateTranscription as updateInStore,
  clearTranscriptions as clearStore,
} from "../stores/transcriptionStore";
import ControlPanelSidebar, { type ControlPanelView } from "./ControlPanelSidebar";
import WindowControls from "./WindowControls";

import { getCachedPlatform } from "../utils/platform";
import { setActiveNoteId, setActiveFolderId, initializeNotes } from "../stores/noteStore";
import type { Entry } from "../whisperwoof/core/storage/types";
import type { PaletteNavigation } from "../whisperwoof/ui/command-bar/CommandBar";
import { getSettings } from "../stores/settingsStore";
import { resolveChineseScript } from "../whisperwoof/core/language/normalize-chinese-script";
import HistoryView from "./HistoryView";

const platform = getCachedPlatform();

const SettingsModal = React.lazy(() => import("./SettingsModal"));
const ReferralModal = React.lazy(() => import("./ReferralModal"));
const PersonalNotesView = React.lazy(() => import("./notes/PersonalNotesView"));
const DictionaryView = React.lazy(() => import("./DictionaryView"));
const MemoryView = React.lazy(() => import("../whisperwoof/ui/memory/MemoryView"));
const UploadAudioView = React.lazy(() => import("./notes/UploadAudioView"));
const IntegrationsView = React.lazy(() => import("./IntegrationsView"));
const WhisperWoofHistory = React.lazy(() => import("../whisperwoof/ui/history/WhisperWoofHistory"));
const VoiceNotesView = React.lazy(() => import("../whisperwoof/ui/notes/VoiceNotesView"));
// WhisperWoofSettings moved into SettingsModal as "Voice & Polish" tab
const WhisperWoofPlugins = React.lazy(() => import("../whisperwoof/ui/plugins/WhisperWoofPlugins"));
const ClipboardTimeline = React.lazy(
  () => import("../whisperwoof/ui/smart-clipboard/ClipboardTimeline")
);
const StorageManager = React.lazy(() => import("../whisperwoof/ui/storage/StorageManager"));
const CommandBar = React.lazy(() => import("../whisperwoof/ui/command-bar/CommandBar"));

import {
  ActiveRecordingPill,
  MeetingTranscriptionProvider,
} from "./notes/MeetingTranscriptionProvider";
import { NewMeetingButton } from "../whisperwoof/ui/meetings/NewMeetingButton";
import { useVaultGate } from "../whisperwoof/ui/vault/useVaultStatus";
import VaultLockScreen from "../whisperwoof/ui/vault/VaultLockScreen";

// Recordings live above the views so switching views doesn't end them.
export default function ControlPanel() {
  return (
    <MeetingTranscriptionProvider>
      <ControlPanelViews />
    </MeetingTranscriptionProvider>
  );
}

function ControlPanelViews() {
  const { t } = useTranslation();
  const history = useTranscriptions();
  const [isLoading, setIsLoading] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState<string | undefined>();
  const [aiCTADismissed, setAiCTADismissed] = useState(
    () => localStorage.getItem("aiCTADismissed") === "true"
  );
  const [showReferrals, setShowReferrals] = useState(false);
  const [showCommandBar, setShowCommandBar] = useState(false);
  // Where a ⌘K result opens History or Clipboard (the key remounts the view).
  const [historyFocus, setHistoryFocus] = useState<{
    key: number;
    entry: Entry | null;
    query: string;
  } | null>(null);
  const [clipboardSearch, setClipboardSearch] = useState<{ key: number; query: string } | null>(
    null
  );
  const [activeView, setActiveView] = useState<ControlPanelView>("home");
  const [isMeetingMode, setIsMeetingMode] = useState(false);
  const [meetingRecordingRequest, setMeetingRecordingRequest] = useState<{
    noteId: number;
    folderId: number;
    event: any;
  } | null>(null);
  const [gpuAccelAvailable, setGpuAccelAvailable] = useState<{ cuda: boolean; vulkan: boolean }>({
    cuda: false,
    vulkan: false,
  });
  const [gpuBannerDismissed, setGpuBannerDismissed] = useState(
    () => localStorage.getItem("gpuBannerDismissedUnified") === "true"
  );
  const updateReadyToastShown = useRef(false);
  const updateErrorToastShown = useRef<Error | null>(null);
  const { hotkey } = useHotkey();
  const { toast } = useToast();
  const { useLocalWhisper, localTranscriptionProvider, useReasoningModel } = useSettings();
  const { isSignedIn, isLoaded: authLoaded, user } = useAuth();
  const vaultGate = useVaultGate();

  const {
    status: updateStatus,
    downloadProgress,
    isDownloading,
    isInstalling,
    downloadUpdate,
    installUpdate,
    error: updateError,
  } = useUpdater();

  const {
    confirmDialog,
    alertDialog,
    showConfirmDialog,
    showAlertDialog,
    hideConfirmDialog,
    hideAlertDialog,
  } = useDialogs();

  useEffect(() => {
    loadTranscriptions();
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = platform === "darwin" ? e.metaKey : e.ctrlKey;
      if (mod && e.key === "k") {
        e.preventDefault();
        // WhisperWoof: Cmd+K opens command bar instead of search
        setShowCommandBar((prev: boolean) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (updateStatus.updateDownloaded && !isDownloading) {
      if (!updateReadyToastShown.current) {
        updateReadyToastShown.current = true;
        toast({
          title: t("controlPanel.update.readyTitle"),
          description: t("controlPanel.update.readyDescription"),
          variant: "success",
        });
      }
    } else {
      updateReadyToastShown.current = false;
    }
  }, [updateStatus.updateDownloaded, isDownloading, toast, t]);

  useEffect(() => {
    if (updateError && updateError !== updateErrorToastShown.current) {
      updateErrorToastShown.current = updateError;
      toast({
        title: t("controlPanel.update.problemTitle"),
        description: t("controlPanel.update.problemDescription"),
        variant: "destructive",
      });
    }
    if (!updateError) {
      updateErrorToastShown.current = null;
    }
  }, [updateError, toast, t]);

  useEffect(() => {
    if (platform === "darwin" || gpuBannerDismissed) return;
    const detect = async () => {
      const results = { cuda: false, vulkan: false };
      if (useLocalWhisper && localTranscriptionProvider === "whisper") {
        try {
          const status = await window.electronAPI?.getCudaWhisperStatus?.();
          if (status?.gpuInfo.hasNvidiaGpu && !status.downloaded) results.cuda = true;
        } catch {}
      }
      if (useReasoningModel) {
        try {
          const [gpu, vulkan] = await Promise.all([
            window.electronAPI?.detectVulkanGpu?.(),
            window.electronAPI?.getLlamaVulkanStatus?.(),
          ]);
          if (gpu?.available && !vulkan?.downloaded) results.vulkan = true;
        } catch {}
      }
      setGpuAccelAvailable(results);
    };
    detect();
  }, [useLocalWhisper, localTranscriptionProvider, useReasoningModel, gpuBannerDismissed]);

  // "Saved as note → Open" from the dictation overlay.
  const [voiceNoteFocus, setVoiceNoteFocus] = useState<string | null>(null);

  // A meeting note opens in its own folder, whichever folder Meetings showed.
  const openMeetingNote = useCallback(async (noteId: number) => {
    const note = await window.electronAPI?.getNote?.(noteId);
    if (note?.folder_id) setActiveFolderId(note.folder_id);
    setActiveNoteId(noteId);
    setActiveView("personal-notes");
  }, []);

  /** A ⌘K result: open it where it lives. */
  const openSearchResult = useCallback(
    (to: PaletteNavigation) => {
      switch (to.kind) {
        case "open-history":
          setHistoryFocus({ key: Date.now(), entry: to.entry, query: "" });
          setActiveView("whisperwoof-history");
          break;
        case "open-note":
          setVoiceNoteFocus(to.name);
          setActiveView("voice-notes");
          break;
        case "open-meeting-note":
          void openMeetingNote(to.id);
          break;
        case "show-all":
          if (to.view === "history") {
            setHistoryFocus({ key: Date.now(), entry: null, query: to.query });
            setActiveView("whisperwoof-history");
          } else {
            setClipboardSearch({ key: Date.now(), query: to.query });
            setActiveView("smart-clipboard");
          }
          break;
      }
    },
    [openMeetingNote]
  );
  useEffect(() => {
    const cleanup = window.electronAPI?.onWhisperwoofNavigateVoiceNote?.((name) => {
      setVoiceNoteFocus(name);
      setActiveView("voice-notes");
    });
    return () => cleanup?.();
  }, []);

  // The meeting note to open and record into is taken from main, once, by a
  // page that can show it: one locked, or reloading as it unlocks, would lose it.
  const { pending: vaultPending, locked: vaultLocked, isReloading } = vaultGate;
  const meetingNavReadyRef = useRef(false);
  const takeMeetingNavigation = useCallback(async () => {
    const data = await window.electronAPI?.takePendingMeetingNavigation?.();
    if (!data) return;
    setActiveFolderId(data.folderId);
    setActiveNoteId(data.noteId);
    setActiveView("personal-notes");
    setIsMeetingMode(true);
    setMeetingRecordingRequest(data);
    initializeNotes(null, 50, data.folderId);
  }, []);

  useEffect(() => {
    meetingNavReadyRef.current = !vaultPending && !vaultLocked && !isReloading();
    if (meetingNavReadyRef.current) void takeMeetingNavigation();
  }, [vaultPending, vaultLocked, isReloading, takeMeetingNavigation]);

  useEffect(() => {
    const cleanup = window.electronAPI?.onNavigateToMeetingNote?.(() => {
      if (meetingNavReadyRef.current && !isReloading()) void takeMeetingNavigation();
    });
    return () => cleanup?.();
  }, [isReloading, takeMeetingNavigation]);

  // When accessibility is missing on macOS, open the permissions settings page
  useEffect(() => {
    const cleanup = window.electronAPI?.onAccessibilityMissing?.(() => {
      setSettingsSection("privacyData");
      setShowSettings(true);
      toast({
        title: t("controlPanel.accessibilityMissing.title"),
        description: t("controlPanel.accessibilityMissing.description"),
        duration: 10000,
      });
    });
    return () => cleanup?.();
  }, [toast, t]);

  useEffect(() => {
    const cleanup = window.electronAPI?.onMeetingStartFailed?.((data) => {
      toast({
        title: t("notes.recordingIssues.titleFailed"),
        description: t("notes.recordingIssues.startFailed", {
          detail: data?.detail || "The meeting didn't start.",
        }),
        variant: "destructive",
        duration: 12000,
      });
    });
    return () => cleanup?.();
  }, [toast, t]);

  const handleMeetingRecordingRequestHandled = useCallback(
    () => setMeetingRecordingRequest(null),
    []
  );

  const handleExitMeetingMode = useCallback(() => {
    setIsMeetingMode(false);
    window.electronAPI?.restoreFromMeetingMode?.();
  }, []);

  const loadTranscriptions = async () => {
    try {
      setIsLoading(true);
      await initializeTranscriptions();
    } catch (error) {
      showAlertDialog({
        title: t("controlPanel.history.couldNotLoadTitle"),
        description: t("controlPanel.history.couldNotLoadDescription"),
      });
    } finally {
      setIsLoading(false);
    }
  };

  const copyToClipboard = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast({
          title: t("controlPanel.history.copiedTitle"),
          description: t("controlPanel.history.copiedDescription"),
          variant: "success",
          duration: 2000,
        });
      } catch (err) {
        toast({
          title: t("controlPanel.history.couldNotCopyTitle"),
          description: t("controlPanel.history.couldNotCopyDescription"),
          variant: "destructive",
        });
      }
    },
    [toast, t]
  );

  const deleteTranscription = useCallback(
    async (id: number) => {
      showConfirmDialog({
        title: t("controlPanel.history.deleteTitle"),
        description: t("controlPanel.history.deleteDescription"),
        onConfirm: async () => {
          try {
            const result = await window.electronAPI.deleteTranscription(id);
            if (result.success) {
              removeFromStore(id);
            } else {
              showAlertDialog({
                title: t("controlPanel.history.couldNotDeleteTitle"),
                description: t("controlPanel.history.couldNotDeleteDescription"),
              });
            }
          } catch {
            showAlertDialog({
              title: t("controlPanel.history.couldNotDeleteTitle"),
              description: t("controlPanel.history.couldNotDeleteDescriptionGeneric"),
            });
          }
        },
        variant: "destructive",
      });
    },
    [showConfirmDialog, showAlertDialog, t]
  );

  const clearAllTranscriptions = useCallback(() => {
    showConfirmDialog({
      title: t("controlPanel.history.clearAllTitle"),
      description: t("controlPanel.history.clearAllDescription"),
      onConfirm: async () => {
        try {
          const result = await window.electronAPI.clearTranscriptions();
          if (result.success) {
            clearStore();
            toast({
              title: t("controlPanel.history.clearAllSuccess"),
              variant: "success",
              duration: 2000,
            });
          } else {
            showAlertDialog({
              title: t("controlPanel.history.clearAllErrorTitle"),
              description: t("controlPanel.history.clearAllErrorDescription"),
            });
          }
        } catch {
          showAlertDialog({
            title: t("controlPanel.history.clearAllErrorTitle"),
            description: t("controlPanel.history.clearAllErrorDescription"),
          });
        }
      },
      variant: "destructive",
    });
  }, [showConfirmDialog, showAlertDialog, toast, t]);

  const showAudioInFolder = useCallback(
    async (id: number) => {
      try {
        const result = await window.electronAPI.showAudioInFolder(id);
        if (!result?.success) {
          toast({
            title: t("controlPanel.history.audioNotFound"),
            variant: "destructive",
          });
        }
      } catch {
        toast({
          title: t("controlPanel.history.audioNotFound"),
          variant: "destructive",
        });
      }
    },
    [toast, t]
  );

  const retryTranscription = useCallback(
    async (id: number, overrides?: { model?: string; language?: string; provider?: string }) => {
      try {
        // Settings live in the renderer store, so the retry target has to be
        // passed explicitly — the main process cannot read them. `overrides`
        // lets a caller re-run stored audio on a different model without
        // changing the user's settings. The Chinese output script is resolved
        // here too (UI language and OS locale are renderer signals) so the
        // main process applies the same script live dictation would.
        const {
          whisperModel,
          parakeetModel,
          preferredLanguage,
          uiLanguage,
          localTranscriptionProvider,
        } = getSettings();
        const language = overrides?.language ?? preferredLanguage;
        const result = await window.electronAPI.retryTranscription(id, {
          model: overrides?.model ?? whisperModel,
          parakeetModel,
          language,
          provider: overrides?.provider ?? localTranscriptionProvider,
          script: resolveChineseScript(language, uiLanguage, navigator.language),
        });
        if (result.success && result.transcription) {
          const rawText = result.transcription.text;
          let finalTranscription = result.transcription;

          // Apply AI reasoning if enabled
          if (useReasoningModel) {
            try {
              const [
                { default: ReasoningService },
                { getEffectiveReasoningModel, isCloudReasoningMode },
              ] = await Promise.all([
                import("../services/ReasoningService"),
                import("../stores/settingsStore"),
              ]);
              const model = getEffectiveReasoningModel();
              const isCloud = isCloudReasoningMode();
              if (model || isCloud) {
                const agentName = localStorage.getItem("agentName") || null;
                const reasonedRaw = await ReasoningService.processText(rawText, model, agentName);
                // Same deliberation guard the live dictation path applies.
                const { guardPolishedOutput } =
                  await import("../whisperwoof/core/polish/polish-output-guard");
                const reasonedText = guardPolishedOutput(rawText, reasonedRaw ?? "").accepted
                  ? reasonedRaw
                  : rawText;
                if (reasonedText && reasonedText !== rawText) {
                  const updated = await window.electronAPI.updateTranscriptionText(
                    id,
                    reasonedText,
                    rawText
                  );
                  if (updated.success && updated.transcription) {
                    finalTranscription = updated.transcription;
                  }
                }
              }
            } catch {
              // Reasoning failed — keep the raw STT result
            }
          }

          updateInStore(finalTranscription);
          toast({ title: t("controlPanel.history.retrySuccess") });
        } else {
          toast({
            title: t("controlPanel.history.retryError"),
            description: result.error,
            variant: "destructive",
          });
        }
      } catch {
        toast({
          title: t("controlPanel.history.retryError"),
          variant: "destructive",
        });
      }
    },
    [toast, t, useReasoningModel]
  );

  const handleUpdateClick = async () => {
    if (updateStatus.updateDownloaded) {
      showConfirmDialog({
        title: t("controlPanel.update.installTitle"),
        description: t("controlPanel.update.installDescription"),
        onConfirm: async () => {
          try {
            await installUpdate();
          } catch (error) {
            toast({
              title: t("controlPanel.update.couldNotInstallTitle"),
              description: t("controlPanel.update.couldNotInstallDescription"),
              variant: "destructive",
            });
          }
        },
      });
    } else if (updateStatus.updateAvailable && !isDownloading) {
      try {
        await downloadUpdate();
      } catch (error) {
        toast({
          title: t("controlPanel.update.couldNotDownloadTitle"),
          description: t("controlPanel.update.couldNotDownloadDescription"),
          variant: "destructive",
        });
      }
    }
  };

  const getUpdateButtonContent = () => {
    if (isInstalling) {
      return (
        <>
          <Loader2 size={14} className="animate-spin" />
          <span>{t("controlPanel.update.installing")}</span>
        </>
      );
    }
    if (isDownloading) {
      return (
        <>
          <Loader2 size={14} className="animate-spin" />
          <span>{Math.round(downloadProgress)}%</span>
        </>
      );
    }
    if (updateStatus.updateDownloaded) {
      return (
        <>
          <RefreshCw size={14} />
          <span>{t("controlPanel.update.installButton")}</span>
        </>
      );
    }
    if (updateStatus.updateAvailable) {
      return (
        <>
          <Download size={14} />
          <span>{t("controlPanel.update.availableButton")}</span>
        </>
      );
    }
    return null;
  };

  // Page titles match the sidebar labels.
  const viewTitle = (view: ControlPanelView): string => {
    const titles: Record<ControlPanelView, string> = {
      home: t("sidebar.home"),
      "whisperwoof-history": "History",
      "voice-notes": "Notes",
      "personal-notes": "Meetings",
      "smart-clipboard": "Clipboard",
      memory: "Memory",
      "whisperwoof-plugins": "Plugins",
      storage: "Storage",
      dictionary: "Dictionary",
      upload: "Upload",
      integrations: t("integrations.title"),
    };
    return titles[view];
  };

  const handleMeetingPillJump = useCallback(
    (noteId: number) => {
      void openMeetingNote(noteId);
    },
    [openMeetingNote]
  );

  // The pill's Stop has already stopped the recording (ActiveRecordingPill);
  // this ends the meeting around it.
  const handleMeetingPillStop = useCallback(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = window.electronAPI as any;
    try {
      await api?.whisperwoofMeetingEnd?.();
    } catch {
      /* IPC failure surfaces via main-process logging */
    }
    if (isMeetingMode) handleExitMeetingMode();
  }, [isMeetingMode, handleExitMeetingMode]);

  // WhisperWoof: while encryption has WhisperWoof locked, the whole panel is
  // the lock screen. Wait for the first vault status so history never flashes
  // up before the lock does.
  if (vaultGate.pending) {
    return (
      <div className="relative h-screen">
        <div className="mando-field" aria-hidden />
      </div>
    );
  }
  if (vaultGate.locked && vaultGate.status) {
    return <VaultLockScreen status={vaultGate.status} onUnlocked={vaultGate.refresh} />;
  }

  return (
    <div className="relative h-screen flex flex-col">
      <div className="mando-field" aria-hidden />
      <ActiveRecordingPill
        onJumpToNote={handleMeetingPillJump}
        onStopMeeting={handleMeetingPillStop}
      />
      <ConfirmDialog
        open={confirmDialog.open}
        onOpenChange={hideConfirmDialog}
        title={confirmDialog.title}
        description={confirmDialog.description}
        onConfirm={confirmDialog.onConfirm}
        variant={confirmDialog.variant}
      />

      <AlertDialog
        open={alertDialog.open}
        onOpenChange={hideAlertDialog}
        title={alertDialog.title}
        description={alertDialog.description}
        onOk={() => {}}
      />

      {showSettings && (
        <Suspense fallback={null}>
          <SettingsModal
            open={showSettings}
            onOpenChange={(open) => {
              setShowSettings(open);
              if (!open) setSettingsSection(undefined);
            }}
            initialSection={settingsSection}
          />
        </Suspense>
      )}

      {showReferrals && (
        <Suspense fallback={null}>
          <ReferralModal open={showReferrals} onOpenChange={setShowReferrals} />
        </Suspense>
      )}

      {/* WhisperWoof: ⌘K — search everything (and the command bar after "/") */}
      <Suspense fallback={null}>
        <CommandBar
          isOpen={showCommandBar}
          onClose={() => setShowCommandBar(false)}
          onNavigate={openSearchResult}
          onCopied={(what) =>
            toast({
              title: what === "image" ? "Image copied" : what === "file" ? "File copied" : "Copied",
              description: "It\u2019s on your clipboard, ready to paste.",
              variant: "success",
            })
          }
        />
      </Suspense>

      <div className="relative z-10 flex flex-1 overflow-hidden">
        <div
          className="shrink-0 overflow-hidden transition-[width] duration-300 ease-out"
          style={{ width: isMeetingMode ? 0 : undefined }}
        >
          <ControlPanelSidebar
            activeView={activeView}
            onViewChange={setActiveView}
            onOpenSearch={() => setShowCommandBar(true)}
            onOpenSettings={() => {
              setSettingsSection(undefined);
              setShowSettings(true);
            }}
            onOpenReferrals={() => setShowReferrals(true)}
            // WhisperWoof: Auth removed — no user props needed
            updateAction={
              !updateStatus.isDevelopment &&
              (updateStatus.updateAvailable ||
                updateStatus.updateDownloaded ||
                isDownloading ||
                isInstalling) ? (
                <Button
                  variant={updateStatus.updateDownloaded ? "default" : "outline"}
                  size="sm"
                  onClick={handleUpdateClick}
                  disabled={isInstalling || isDownloading}
                  className="gap-1.5 text-xs w-full h-7"
                >
                  {getUpdateButtonContent()}
                </Button>
              ) : undefined
            }
          />
        </div>
        <main className="flex-1 flex flex-col overflow-hidden">
          {/* Toolbar without a bar: the page title, and the window drags from it */}
          <div
            className="flex items-center justify-between w-full h-[60px] shrink-0"
            style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
          >
            {!isMeetingMode && (
              <h1 className="pl-4 pt-2 text-[26px] leading-none font-extrabold tracking-[-0.02em] text-foreground select-none">
                {viewTitle(activeView)}
              </h1>
            )}
            {isMeetingMode && (
              <div
                className={platform === "darwin" ? "ml-[84px]" : "ml-2"}
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <Button
                  variant="outline-flat"
                  size="sm"
                  onClick={handleExitMeetingMode}
                  className="h-7 px-2.5 pl-1.5 gap-1"
                >
                  <ChevronLeft size={14} strokeWidth={1.8} />
                  {t("controlPanel.backToMeetings")}
                </Button>
              </div>
            )}
            <div className="flex-1" />
            {activeView === "personal-notes" && !isMeetingMode && (
              <div
                className="pr-4 pt-2"
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <NewMeetingButton />
              </div>
            )}
            {platform !== "darwin" && (
              <div className="pr-1" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
                <WindowControls />
              </div>
            )}
          </div>
          <div className="flex-1 overflow-y-auto pt-1">
            {(gpuAccelAvailable.cuda || gpuAccelAvailable.vulkan) &&
              activeView === "home" &&
              !gpuBannerDismissed && (
                <div className="max-w-3xl mx-auto w-full mb-3">
                  <div className="rounded-lg bg-card shadow-card p-3">
                    <div className="flex items-start gap-3">
                      <div className="shrink-0 w-8 h-8 rounded-md bg-primary/15 flex items-center justify-center">
                        <Zap size={16} className="text-primary" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-foreground mb-0.5">
                          {t("controlPanel.gpu.bannerTitle")}
                        </p>
                        <p className="text-xs text-muted-foreground mb-2">
                          {t("controlPanel.gpu.bannerDescription")}
                        </p>
                        <div className="flex items-center gap-3">
                          <Button
                            variant="default"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => {
                              setSettingsSection(
                                gpuAccelAvailable.cuda ? "transcription" : "intelligence"
                              );
                              setShowSettings(true);
                            }}
                          >
                            {t("controlPanel.gpu.enableButton")}
                          </Button>
                          <button
                            onClick={() => {
                              setGpuBannerDismissed(true);
                              localStorage.setItem("gpuBannerDismissedUnified", "true");
                            }}
                            className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                          >
                            {t("controlPanel.gpu.dismissButton")}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            {activeView === "home" && (
              <HistoryView
                history={history}
                isLoading={isLoading}
                hotkey={hotkey}
                showCloudMigrationBanner={false}
                setShowCloudMigrationBanner={() => {}}
                aiCTADismissed={aiCTADismissed}
                setAiCTADismissed={setAiCTADismissed}
                useReasoningModel={useReasoningModel}
                copyToClipboard={copyToClipboard}
                deleteTranscription={deleteTranscription}
                clearAllTranscriptions={clearAllTranscriptions}
                onShowAudioInFolder={showAudioInFolder}
                onRetryTranscription={retryTranscription}
                onOpenSettings={(section) => {
                  setSettingsSection(section);
                  setShowSettings(true);
                }}
                onNavigateToHistory={() => setActiveView("whisperwoof-history")}
              />
            )}
            {activeView === "personal-notes" && (
              <Suspense fallback={null}>
                <PersonalNotesView
                  onOpenSettings={(section) => {
                    setSettingsSection(section);
                    setShowSettings(true);
                  }}
                  meetingRecordingRequest={meetingRecordingRequest}
                  onMeetingRecordingRequestHandled={handleMeetingRecordingRequestHandled}
                  isMeetingMode={isMeetingMode}
                />
              </Suspense>
            )}
            {activeView === "dictionary" && (
              <Suspense fallback={null}>
                <DictionaryView />
              </Suspense>
            )}
            {activeView === "memory" && (
              <Suspense
                fallback={
                  <div className="flex items-center justify-center h-full">
                    <span className="text-muted-foreground">Loading...</span>
                  </div>
                }
              >
                <MemoryView />
              </Suspense>
            )}
            {activeView === "upload" && (
              <Suspense fallback={null}>
                <UploadAudioView
                  onNoteCreated={(noteId, folderId) => {
                    setActiveNoteId(noteId);
                    if (folderId) setActiveFolderId(folderId);
                    setActiveView("personal-notes");
                  }}
                  onOpenSettings={(section) => {
                    setSettingsSection(section);
                    setShowSettings(true);
                  }}
                />
              </Suspense>
            )}
            {activeView === "integrations" && (
              <Suspense fallback={null}>
                <IntegrationsView />
              </Suspense>
            )}
            {activeView === "whisperwoof-history" && (
              <Suspense
                fallback={
                  <div className="flex items-center justify-center h-full">
                    <span className="text-muted-foreground">Loading...</span>
                  </div>
                }
              >
                <WhisperWoofHistory
                  key={historyFocus?.key ?? 0}
                  focusEntry={historyFocus?.entry ?? null}
                  initialQuery={historyFocus?.query ?? ""}
                />
              </Suspense>
            )}
            {activeView === "voice-notes" && (
              <Suspense
                fallback={
                  <div className="flex items-center justify-center h-full">
                    <span className="text-muted-foreground">Loading...</span>
                  </div>
                }
              >
                <VoiceNotesView focusName={voiceNoteFocus} />
              </Suspense>
            )}
            {activeView === "whisperwoof-plugins" && (
              <Suspense
                fallback={
                  <div className="flex items-center justify-center h-full">
                    <span className="text-muted-foreground">Loading...</span>
                  </div>
                }
              >
                <WhisperWoofPlugins />
              </Suspense>
            )}
            {activeView === "smart-clipboard" && (
              <Suspense
                fallback={
                  <div className="flex items-center justify-center h-full">
                    <span className="text-muted-foreground">Loading...</span>
                  </div>
                }
              >
                <ClipboardTimeline
                  key={clipboardSearch?.key ?? 0}
                  initialQuery={clipboardSearch?.query ?? ""}
                />
              </Suspense>
            )}
            {activeView === "storage" && (
              <Suspense
                fallback={
                  <div className="flex items-center justify-center h-full">
                    <span className="text-muted-foreground">Loading...</span>
                  </div>
                }
              >
                <StorageManager />
              </Suspense>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
