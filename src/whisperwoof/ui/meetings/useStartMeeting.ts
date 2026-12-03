import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "../../../components/ui/Toast";

/**
 * Starts a meeting now: New meeting, or Record on an event coming up (the
 * note gets its title). Says so when it didn't start, and ignores clicks
 * while one is starting.
 */
export function useStartMeeting() {
  const { toast } = useToast();
  const { t } = useTranslation();
  const [isStarting, setIsStarting] = useState(false);
  const startingRef = useRef(false);

  const startMeeting = useCallback(
    async (title?: string, calendarEventId?: string) => {
      if (startingRef.current) return;
      startingRef.current = true;
      setIsStarting(true);
      try {
        const result = await window.electronAPI?.startNewMeeting?.(
          title || calendarEventId ? { title, calendarEventId } : undefined
        );
        if (!result?.success) {
          toast({
            title: t("notes.recordingIssues.titleFailed"),
            description:
              result?.error ||
              t("notes.recordingIssues.startFailed", { detail: "The meeting didn't start." }),
            variant: "destructive",
          });
        }
      } catch (err) {
        toast({
          title: t("notes.recordingIssues.titleFailed"),
          description: err instanceof Error ? err.message : String(err),
          variant: "destructive",
        });
      } finally {
        startingRef.current = false;
        setIsStarting(false);
      }
    },
    [toast, t]
  );

  return { startMeeting, isStarting };
}
