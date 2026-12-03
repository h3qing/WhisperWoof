import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "../ui/Toast";
import { meetingIssueMessageKey } from "../../whisperwoof/ui/notes/meeting-issue";
import { useMeetingTranscription } from "../../hooks/useMeetingTranscription";
import { MeetingRecordingPill } from "../../whisperwoof/ui/indicator/MeetingRecordingPill";
import {
  transcriptForNote,
  type ActiveRecording,
} from "../../whisperwoof/ui/notes/meeting-recording";
import { MeetingRecordingContext, useMeetingRecording } from "./useMeetingRecording";

// Meeting and note recordings belong to the control panel, not the Notes view:
// leaving Meetings keeps recording, the pill shows it and can stop it, and the
// transcript is saved to its note whichever view is open when it stops.

export function MeetingTranscriptionProvider({ children }: { children: React.ReactNode }) {
  const transcription = useMeetingTranscription();
  const { isRecording, transcript, segments, savesToNote, startTranscription, issue } =
    transcription;
  const { t } = useTranslation();
  const { toast } = useToast();
  const [recording, setRecording] = useState<ActiveRecording | null>(null);

  const startRecording = useCallback(
    async (target: ActiveRecording) => {
      // One recording at a time; a second start must not retarget the running one.
      if (isRecording) {
        toast({
          title: t("notes.recordingIssues.titleFailed"),
          description: t("notes.recordingIssues.alreadyRecording"),
          variant: "destructive",
        });
        return;
      }
      setRecording(target);
      await startTranscription({ noteId: target.noteId });
    },
    [isRecording, startTranscription, toast, t]
  );

  // A recording that can't start, or starts without the mic or without system
  // audio, says so. Before, the button flashed "recording" and went back with
  // no explanation.
  useEffect(() => {
    if (!issue) return;
    toast({
      title: t(
        issue.fatal ? "notes.recordingIssues.titleFailed" : "notes.recordingIssues.titlePartial"
      ),
      description: t(`notes.recordingIssues.${meetingIssueMessageKey(issue)}`, {
        detail: issue.detail,
      }),
      variant: issue.fatal ? "destructive" : "default",
      duration: 12000,
    });
  }, [issue, toast, t]);

  // Save the transcript to its note as the recording stops. `recording` stays
  // set afterwards; it only counts while isRecording, and the next start replaces it.
  // A recording transcribed on this Mac saves itself (the main process finishes
  // its last clip first), so it isn't written from here.
  const wasRecordingRef = useRef(false);
  useEffect(() => {
    if (wasRecordingRef.current && !isRecording && !savesToNote) {
      const text = transcriptForNote(segments, transcript);
      if (recording?.noteId && text) {
        window.electronAPI.updateNote(recording.noteId, { transcript: text });
      }
    }
    wasRecordingRef.current = isRecording;
  }, [isRecording, transcript, segments, recording, savesToNote]);

  const value = { ...transcription, recording, startRecording };
  return (
    <MeetingRecordingContext.Provider value={value}>{children}</MeetingRecordingContext.Provider>
  );
}

/** The recording pill, also for recordings meeting mode doesn't know about. Stop ends them. */
export function ActiveRecordingPill({
  onJumpToNote,
  onStopMeeting,
}: {
  onJumpToNote: (noteId: number) => void;
  onStopMeeting: () => void | Promise<void>;
}) {
  const { isRecording, recording, stopTranscription } = useMeetingRecording();

  const handleStop = useCallback(async () => {
    if (isRecording) await stopTranscription();
    await onStopMeeting();
  }, [isRecording, stopTranscription, onStopMeeting]);

  return (
    <MeetingRecordingPill
      recording={isRecording ? recording : null}
      onJumpToNote={onJumpToNote}
      onStopMeeting={handleStop}
    />
  );
}
