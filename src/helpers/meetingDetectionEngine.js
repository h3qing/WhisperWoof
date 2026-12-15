const { BrowserWindow } = require("electron");
const debugLogger = require("./debugLogger");

const IMMINENT_THRESHOLD_MS = 5 * 60 * 1000;
const PRE_MEETING_LEAD_MS = 90 * 1000; // show notification 90s before calendar event
// A Start that waited for the lock screen still starts if unlocked within this.
const START_AFTER_UNLOCK_MS = 5 * 60 * 1000;
// How long the control panel has to take the meeting note it should open.
const NAVIGATION_PICKUP_MS = 60 * 1000;

class MeetingDetectionEngine {
  constructor(
    googleCalendarManager,
    meetingProcessDetector,
    audioActivityDetector,
    windowManager,
    databaseManager
  ) {
    this.googleCalendarManager = googleCalendarManager;
    this.meetingProcessDetector = meetingProcessDetector;
    this.audioActivityDetector = audioActivityDetector;
    this.windowManager = windowManager;
    this.databaseManager = databaseManager;
    this.activeDetections = new Map();
    this.preferences = { processDetection: true, audioDetection: true, autoStart: false };
    this._userRecording = false;
    this._meetingModeActive = false;
    this._meetingState = {
      isRecording: false,
      noteId: null,
      noteTitle: null,
      trigger: null,
    };
    this._notificationQueue = [];
    this._postRecordingCooldown = null;
    this._runningMeetingProcesses = new Set();
    this._preMeetingTimer = null;
    this._preMeetingNotifiedIds = new Set();
    this._vaultGate = null;
    this._pendingPromptStart = null;
    this._pendingNavigation = null;
    this._bindListeners();
  }

  /** `{ ready, unlock }` from unlock-for-meeting.js: whether a meeting can be saved now, and asking to unlock. */
  setVaultGate(gate) {
    this._vaultGate = gate;
  }

  /** Locked, a meeting isn't started unasked: that would mean an unlock prompt nobody asked for. */
  _canAutoStart() {
    return this.preferences.autoStart && (this._vaultGate?.ready() ?? true);
  }

  _emitMeetingState(next) {
    this._meetingState = { ...this._meetingState, ...next };
    if (typeof this.windowManager?.sendToControlPanel === "function") {
      this.windowManager.sendToControlPanel("meeting-state", { ...this._meetingState });
    }
  }

  _setMeetingMode(active, payload = {}) {
    const prev = this._meetingModeActive;
    this._meetingModeActive = active;
    if (prev !== active) {
      debugLogger.info("Meeting mode active state changed", { active }, "meeting");
    }
    if (active) {
      this._emitMeetingState({
        isRecording: true,
        noteId: payload.noteId ?? null,
        noteTitle: payload.noteTitle ?? null,
        trigger: payload.trigger ?? null,
      });
    } else {
      this._emitMeetingState({
        isRecording: false,
        noteId: null,
        noteTitle: null,
        trigger: null,
      });
    }
  }

  _bindListeners() {
    // Track running meeting apps for confidence scoring
    this.meetingProcessDetector.on("meeting-process-detected", (data) => {
      this._runningMeetingProcesses.add(data.processKey);
      this.audioActivityDetector.setMeetingAppRunning(this._runningMeetingProcesses.size > 0);
      debugLogger.info(
        "Meeting app running",
        {
          processKey: data.processKey,
          appName: data.appName,
          total: this._runningMeetingProcesses.size,
        },
        "meeting"
      );
    });

    this.meetingProcessDetector.on("meeting-process-ended", (data) => {
      this._runningMeetingProcesses.delete(data.processKey);
      this.audioActivityDetector.setMeetingAppRunning(this._runningMeetingProcesses.size > 0);
      this.activeDetections.delete(`process:${data.processKey}`);
    });

    this.audioActivityDetector.on("sustained-audio-detected", (data) => {
      this._handleDetection("audio", "sustained-audio", data);
    });
  }

  _handleDetection(source, key, data) {
    const detectionId = `${source}:${key}`;

    if (!this.preferences.audioDetection) {
      debugLogger.debug("Audio detection disabled, ignoring", { detectionId }, "meeting");
      return;
    }

    if (this.activeDetections.has(detectionId)) {
      debugLogger.debug("Detection already active, skipping", { detectionId }, "meeting");
      return;
    }

    if (this._meetingModeActive) {
      debugLogger.info(
        "Suppressing detection — meeting mode already active",
        { detectionId },
        "meeting"
      );
      return;
    }

    const calendarState = this.googleCalendarManager?.getActiveMeetingState?.();
    if (calendarState) {
      if (calendarState.activeMeeting) {
        debugLogger.info(
          "Suppressing detection — active calendar meeting recording in progress",
          { detectionId, activeMeeting: calendarState.activeMeeting?.summary },
          "meeting"
        );
        return;
      }
    }

    if (this._userRecording || this._postRecordingCooldown) {
      debugLogger.info("Detection queued — user is recording", { detectionId, source }, "meeting");
      this._notificationQueue.push({ source, key, data });
      this.activeDetections.set(detectionId, { source, key, data, dismissed: false });
      return;
    }

    let imminentEvent = null;
    if (calendarState?.upcomingEvents?.length > 0) {
      const now = Date.now();
      imminentEvent = calendarState.upcomingEvents.find((evt) => {
        const start = new Date(evt.start_time).getTime();
        return start - now <= IMMINENT_THRESHOLD_MS && start > now;
      });

      // Calendar event overrides dismiss cooldown — if a calendar meeting is
      // imminent, show notification even if user recently dismissed one
      if (imminentEvent) {
        this.audioActivityDetector.lastDismissedAt = null;
      }
    }

    const hasMeetingApp = this._runningMeetingProcesses.size > 0;
    const confidence = imminentEvent ? "high" : hasMeetingApp ? "high" : "medium";

    debugLogger.info(
      "Meeting detection triggered",
      {
        detectionId,
        source,
        imminentEvent: imminentEvent?.summary ?? null,
        hasMeetingApp,
        meetingApps: [...this._runningMeetingProcesses],
        confidence,
      },
      "meeting"
    );
    this.activeDetections.set(detectionId, { source, key, data, dismissed: false });
    this._showPrompt(detectionId, source, key, data, imminentEvent);
  }

  _showPrompt(detectionId, source, key, data, imminentEvent) {
    let title, body;

    if (imminentEvent) {
      title = imminentEvent.summary || "Upcoming Meeting";
      body = "Your meeting is starting. Want to take notes?";
    } else {
      title = "Meeting Detected";
      body = "It sounds like you're in a meeting. Want to take notes?";
    }

    debugLogger.info(
      "Showing notification",
      { detectionId, title, autoStart: this.preferences.autoStart },
      "meeting"
    );

    let event;
    if (imminentEvent) {
      event = imminentEvent;
    } else {
      event = {
        id: `detected-${Date.now()}`,
        calendar_id: "__detected__",
        summary: "New note",
        start_time: new Date().toISOString(),
        end_time: new Date(Date.now() + 3600000).toISOString(),
        is_all_day: 0,
        status: "confirmed",
        hangout_link: null,
        conference_data: null,
        organizer_email: null,
        attendees_count: 0,
      };
    }

    const detection = this.activeDetections.get(detectionId);
    if (detection) {
      detection.event = event;
    }

    // Auto-start: skip notification and immediately begin recording
    if (this._canAutoStart()) {
      debugLogger.info("Auto-starting meeting recording", { detectionId }, "meeting");
      this.handleNotificationResponse(detectionId, "start");
      return;
    }

    this.windowManager.showMeetingNotification({
      detectionId,
      source,
      key,
      title,
      body,
      event,
    });

    this.broadcastToWindows("meeting-detected", {
      detectionId,
      source,
      data,
      imminentEvent,
    });
  }

  handleUserResponse(detectionId, action) {
    debugLogger.info("User response to detection", { detectionId, action }, "meeting");
    if (action === "dismiss") {
      const detection = this.activeDetections.get(detectionId);
      if (detection) {
        this._dismiss();
        detection.dismissed = true;
      }
    }
  }

  // Opens the control panel and shows why a prompt's Start (or a late pickup)
  // did not begin a recording. Previously these paths only logged.
  _notifyStartFailed(detail, { keepMeeting = false } = {}) {
    if (!keepMeeting) this._setMeetingMode(false);
    const payload = { detail: String(detail || "The meeting didn't start.") };
    const send = () => {
      if (typeof this.windowManager?.sendToControlPanel === "function") {
        this.windowManager.sendToControlPanel("meeting-start-failed", payload);
      }
    };
    if (typeof this.windowManager?.createControlPanelWindow === "function") {
      void Promise.resolve(this.windowManager.createControlPanelWindow()).then(send, send);
    } else {
      send();
    }
  }

  async handleNotificationResponse(detectionId, action) {
    debugLogger.info("Notification response", { detectionId, action }, "meeting");
    try {
      const detection = this.activeDetections.get(detectionId);

      if (action === "start" && detection && this._meetingModeActive) {
        debugLogger.info("Ignoring Start: a meeting is already open", { detectionId }, "meeting");
        this.activeDetections.delete(detectionId);
        this._notifyStartFailed("A meeting is already in progress.", { keepMeeting: true });
      } else if (action === "start" && detection) {
        // Flip the suppression flag synchronously so any concurrent
        // _handleDetection call sees we're already in a meeting and bails,
        // also while it waits for an unlock. A second click finds no detection.
        this._meetingModeActive = true;
        this.activeDetections.delete(detectionId);
        this.windowManager.dismissMeetingNotification();
        const clickedAt = Date.now();

        // The note goes into the encrypted database: a locked WhisperWoof is
        // unlocked first (unlock-for-meeting.js).
        const unlocked = this._vaultGate ? await this._vaultGate.unlock() : "ready";
        if (unlocked === "ready") {
          // A start that failed isn't asked again at once either.
          if (await this._startFromPrompt(detection.event))
            this.audioActivityDetector.resetPrompt();
          else {
            this._dismiss();
            this._notifyStartFailed("Couldn't create the meeting note.");
          }
        } else {
          this._meetingModeActive = false;
          // Not asked again for a while; at the lock screen, the meeting starts
          // once it's unlocked (startAfterUnlock).
          this._dismiss();
          if (unlocked === "waiting") {
            this._pendingPromptStart = { event: detection.event, at: clickedAt };
          }
          debugLogger.info("Start waits for an unlock", { detectionId, unlocked }, "meeting");
        }
      } else if (action === "dismiss") {
        if (detection) {
          this._dismiss();
          detection.dismissed = true;
        }
      }
    } catch (error) {
      this._setMeetingMode(false);
      if (action === "start") {
        this._notifyStartFailed(error?.message || "The meeting didn't start.");
      }
      debugLogger.error(
        "Error handling notification response",
        { error: error?.message, detectionId, action },
        "meeting"
      );
    } finally {
      this.windowManager.dismissMeetingNotification();
      this._schedulePreMeetingNotification();
    }
  }

  /** A prompt's Start: its note, meeting mode, and the control panel recording into it. False when the note couldn't be made. */
  async _startFromPrompt(event) {
    // The IPC emission with the full payload waits for the noteId from saveNote().
    this._meetingModeActive = true;

    const eventSummary = event?.summary || "New note";

    // The folder first: without it the note would be saved where nobody sees it.
    const meetingsFolder = this.databaseManager.getMeetingsFolder();
    const noteResult = meetingsFolder?.id
      ? this.databaseManager.saveNote(eventSummary, "", "meeting")
      : null;
    if (!noteResult?.note?.id) {
      debugLogger.error(
        "Meeting from prompt failed — missing note or folder",
        { noteId: noteResult?.note?.id, folderId: meetingsFolder?.id },
        "meeting"
      );
      this._setMeetingMode(false);
      return false;
    }

    this._setMeetingMode(true, {
      noteId: noteResult.note.id,
      noteTitle: eventSummary,
      trigger: "calendar-join",
    });

    await this.windowManager.createControlPanelWindow();
    this.windowManager.snapControlPanelToMeetingMode();
    this._sendMeetingNavigation({
      noteId: noteResult.note.id,
      folderId: meetingsFolder.id,
      event,
      trigger: "calendar-join",
    });
    return true;
  }

  /** A prompt's Start that waited for the lock screen: start it now, unless that was long ago. */
  async startAfterUnlock() {
    const pending = this._pendingPromptStart;
    this._pendingPromptStart = null;
    if (!pending) return;
    if (this._meetingModeActive) {
      debugLogger.info("Pending Start dropped: a meeting is already open", {}, "meeting");
      this._notifyStartFailed("A meeting is already in progress.", { keepMeeting: true });
      return;
    }
    if (Date.now() - pending.at > START_AFTER_UNLOCK_MS) {
      debugLogger.info("Pending Start expired", {}, "meeting");
      this._notifyStartFailed("The meeting prompt expired before WhisperWoof was unlocked.");
      return;
    }
    try {
      if (!(await this._startFromPrompt(pending.event))) {
        this._notifyStartFailed("Couldn't create the meeting note.");
      }
    } catch (error) {
      this._setMeetingMode(false);
      this._notifyStartFailed(error?.message || "The meeting didn't start.");
      debugLogger.error(
        "Starting meeting after unlock failed",
        { error: error?.message },
        "meeting"
      );
    }
  }

  // The control panel reloads as it unlocks, which loses a message sent just
  // before: it also takes the meeting to open from here once it's ready.
  _sendMeetingNavigation(payload) {
    this._pendingNavigation = { payload, at: Date.now() };
    this.windowManager.sendToControlPanel("navigate-to-meeting-note", payload);
  }

  /** The meeting note the control panel should open and record into, given once. */
  takePendingNavigation() {
    const pending = this._pendingNavigation;
    this._pendingNavigation = null;
    if (!pending) return null;
    if (Date.now() - pending.at > NAVIGATION_PICKUP_MS) {
      this._notifyStartFailed(
        "The window didn't start recording in time. Open the meeting note and click the mic."
      );
      return null;
    }
    return pending.payload;
  }

  /**
   * `title`: the note's title, e.g. the calendar event recorded from the
   * Meetings tab (`calendarEventId`, which then isn't prompted for again).
   * Resolves false when the meeting's note couldn't be made.
   */
  async startManualMeeting({ title, calendarEventId } = {}) {
    debugLogger.info("Starting manual meeting", {}, "meeting");

    // Suppression flag flips synchronously so any concurrent auto-detect
    // sees we're already in a meeting and bails. Full IPC payload emits
    // below once we have the noteId.
    this._meetingModeActive = true;

    const event = {
      id: `manual-${Date.now()}`,
      calendar_id: "__manual__",
      summary: title || "New note",
      start_time: new Date().toISOString(),
      end_time: new Date(Date.now() + 3600000).toISOString(),
      is_all_day: 0,
      status: "confirmed",
      hangout_link: null,
      conference_data: null,
      organizer_email: null,
      attendees_count: 0,
    };

    let noteResult = null;
    let meetingsFolder = null;
    try {
      // The folder first: without it the note would be saved where nobody sees it.
      meetingsFolder = this.databaseManager.getMeetingsFolder();
      if (meetingsFolder?.id) {
        noteResult = this.databaseManager.saveNote(event.summary, "", "meeting");
      }
    } catch (error) {
      debugLogger.error("Manual meeting failed", { error: error.message }, "meeting");
    }

    if (!noteResult?.note?.id || !meetingsFolder?.id) {
      debugLogger.error(
        "Manual meeting failed — missing note or folder",
        { noteId: noteResult?.note?.id, folderId: meetingsFolder?.id },
        "meeting"
      );
      this._setMeetingMode(false);
      return false;
    }

    this._setMeetingMode(true, {
      noteId: noteResult.note.id,
      noteTitle: event.summary,
      trigger: "manual",
    });

    this.broadcastToWindows("note-added", noteResult.note);
    this._settlePromptsForStartedMeeting(calendarEventId);

    await this.windowManager.createControlPanelWindow();
    await new Promise((resolve) => setTimeout(resolve, 50));
    this.windowManager.snapControlPanelToMeetingMode();
    this._sendMeetingNavigation({
      noteId: noteResult.note.id,
      folderId: meetingsFolder.id,
      event,
      trigger: "manual",
    });
    return true;
  }

  /** A meeting started from the Meetings tab answers any meeting prompt showing or queued. */
  _settlePromptsForStartedMeeting(calendarEventId) {
    if (calendarEventId) this._preMeetingNotifiedIds.add(calendarEventId);
    this.activeDetections.clear();
    this._notificationQueue = [];
    this.audioActivityDetector.resetPrompt();
    this.windowManager.dismissMeetingNotification();
  }

  handleNotificationTimeout() {
    for (const [detectionId, detection] of this.activeDetections) {
      if (!detection.dismissed) {
        this._dismiss();
        detection.dismissed = true;
      }
    }
    this.activeDetections.clear();
    debugLogger.info("Notification auto-dismissed, detections cleared", {}, "meeting");
  }

  _flushNotificationQueue() {
    if (this._notificationQueue.length === 0) return;

    if (this._meetingModeActive) {
      debugLogger.info("Dropping queued notifications — meeting mode active", {}, "meeting");
      this._notificationQueue = [];
      return;
    }

    debugLogger.info(
      "Flushing notification queue",
      { count: this._notificationQueue.length },
      "meeting"
    );

    const best = this._notificationQueue[0];
    const detectionId = `${best.source}:${best.key}`;

    const detection = this.activeDetections.get(detectionId);
    if (detection && !detection.dismissed) {
      const calendarState = this.googleCalendarManager?.getActiveMeetingState?.();
      let imminentEvent = null;
      if (calendarState?.upcomingEvents?.length > 0) {
        const now = Date.now();
        imminentEvent = calendarState.upcomingEvents.find((evt) => {
          const start = new Date(evt.start_time).getTime();
          return start - now <= IMMINENT_THRESHOLD_MS && start > now;
        });
      }

      this._showPrompt(detectionId, best.source, best.key, best.data, imminentEvent);
    }

    this._notificationQueue = [];
  }

  _dismiss() {
    this.audioActivityDetector.dismiss();
  }

  setMeetingModeActive(active, payload) {
    this._setMeetingMode(active, payload);
  }

  setUserRecording(active) {
    this._userRecording = active;
    this.audioActivityDetector.setUserRecording(active);

    if (active) {
      if (this._postRecordingCooldown) {
        clearTimeout(this._postRecordingCooldown);
        this._postRecordingCooldown = null;
      }
    } else {
      this._postRecordingCooldown = setTimeout(() => {
        this._postRecordingCooldown = null;
        this._flushNotificationQueue();
      }, 2500);
    }
  }

  setPreferences(prefs) {
    debugLogger.info("Updating detection preferences", prefs, "meeting");
    this.preferences = { ...this.preferences, ...prefs };

    if (this.preferences.processDetection) {
      this.meetingProcessDetector.start();
    } else {
      this.meetingProcessDetector.stop();
    }

    if (this.preferences.audioDetection) {
      this.audioActivityDetector.start();
    } else {
      this.audioActivityDetector.stop();
    }
  }

  getPreferences() {
    return { ...this.preferences };
  }

  start() {
    debugLogger.info("Meeting detection engine started", this.preferences, "meeting");
    if (this.preferences.processDetection) this.meetingProcessDetector.start();
    if (this.preferences.audioDetection) this.audioActivityDetector.start();
    this._schedulePreMeetingNotification();
  }

  /**
   * Schedule a notification ~90s before the next calendar event.
   * Called on start, after each calendar sync, and after showing/dismissing a notification.
   */
  _schedulePreMeetingNotification() {
    if (this._preMeetingTimer) {
      clearTimeout(this._preMeetingTimer);
      this._preMeetingTimer = null;
    }

    const calendarState = this.googleCalendarManager?.getActiveMeetingState?.();
    if (!calendarState?.upcomingEvents?.length) return;

    const now = Date.now();
    const next = calendarState.upcomingEvents.find((evt) => {
      if (this._preMeetingNotifiedIds.has(evt.id)) return false;
      const start = new Date(evt.start_time).getTime();
      return start > now;
    });
    if (!next) return;

    const startMs = new Date(next.start_time).getTime();
    const leadTimeMs = startMs - PRE_MEETING_LEAD_MS;
    const delay = Math.max(0, leadTimeMs - now);

    debugLogger.info(
      "Scheduling pre-meeting notification",
      {
        event: next.summary,
        startTime: next.start_time,
        delayMs: delay,
      },
      "meeting"
    );

    this._preMeetingTimer = setTimeout(() => {
      this._preMeetingTimer = null;
      this._showCalendarNotification(next);
    }, delay);
  }

  /**
   * Show a meeting notification triggered by a calendar event (pre-meeting or at start).
   * Uses the same custom overlay as audio-triggered notifications.
   */
  _showCalendarNotification(event) {
    if (this._meetingModeActive || this._userRecording) {
      debugLogger.info(
        "Suppressing calendar notification — busy",
        {
          meetingMode: this._meetingModeActive,
          recording: this._userRecording,
        },
        "meeting"
      );
      // Settled for this event: rescheduling it would fire again at once, in a loop.
      this._preMeetingNotifiedIds.add(event.id);
      this._schedulePreMeetingNotification();
      return;
    }

    this._preMeetingNotifiedIds.add(event.id);

    const now = Date.now();
    const startMs = new Date(event.start_time).getTime();
    const minutesUntil = Math.round((startMs - now) / 60_000);

    const title = event.summary || "Upcoming Meeting";
    const body =
      minutesUntil > 0
        ? `Starting in ${minutesUntil} minute${minutesUntil !== 1 ? "s" : ""}. Want to take notes?`
        : "Your meeting is starting. Want to take notes?";

    const detectionId = `calendar:${event.id}`;

    this.activeDetections.set(detectionId, {
      source: "calendar",
      key: event.id,
      data: { event },
      dismissed: false,
      event,
    });

    debugLogger.info(
      "Showing calendar notification",
      {
        detectionId,
        title,
        minutesUntil,
      },
      "meeting"
    );

    // Auto-start if preference is set
    if (this._canAutoStart()) {
      debugLogger.info("Auto-starting from calendar event", { detectionId }, "meeting");
      this.handleNotificationResponse(detectionId, "start");
      return;
    }

    this.windowManager.showMeetingNotification({
      detectionId,
      source: "calendar",
      key: event.id,
      title,
      body,
      event,
    });

    this.broadcastToWindows("meeting-detected", {
      detectionId,
      source: "calendar",
      data: { event },
      imminentEvent: event,
    });
  }

  stop() {
    debugLogger.info("Meeting detection engine stopped", {}, "meeting");
    this.meetingProcessDetector.stop();
    this.audioActivityDetector.stop();
    this.activeDetections.clear();
    this._setMeetingMode(false);
    this._runningMeetingProcesses.clear();
    if (this._postRecordingCooldown) {
      clearTimeout(this._postRecordingCooldown);
      this._postRecordingCooldown = null;
    }
    if (this._preMeetingTimer) {
      clearTimeout(this._preMeetingTimer);
      this._preMeetingTimer = null;
    }
    this._notificationQueue = [];
  }

  broadcastToWindows(channel, data) {
    const windows = BrowserWindow.getAllWindows();
    windows.forEach((win) => {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, data);
      }
    });
  }
}

module.exports = MeetingDetectionEngine;
