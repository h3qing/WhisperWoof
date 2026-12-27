const {
  app,
  globalShortcut,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  session,
  systemPreferences,
} = require("electron");
const path = require("path");
const http = require("http");
require("dotenv").config({ path: path.join(__dirname, ".env") });

// A packaged app is never in development mode: NODE_ENV=development would make
// it load its windows from a local port that any process could be serving.
if (app.isPackaged && process.env.NODE_ENV === "development") {
  process.env.NODE_ENV = "production";
}

// Only the app's own page may use IPC, navigate, open windows or get
// permissions. Installed before any module registers an IPC handler.
const appGuard = require("./src/whisperwoof/bridge/app-guard");
appGuard.installIpcGuard();
appGuard.installWindowGuards();

// WhisperWoof: Memory optimization
// Cap V8 heap for renderer processes (main process uses Node.js defaults)
app.commandLine.appendSwitch("js-flags", "--max-old-space-size=512");
// NOTE: DO NOT add disable-renderer-backgrounding or disable-background-timer-throttling
// Those flags prevent hidden windows from being throttled, wasting 200-400MB of RAM

// Force cleanup of child processes on unexpected exit (SIGTERM, SIGINT)
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => {
    app.quit();
    // Force kill after 3 seconds if graceful quit hangs
    setTimeout(() => process.exit(1), 3000);
  });
}

// WhisperWoof: Kill stale whisper-server/llama-server from previous crashed
// sessions: only the app's own binaries, never a same-named process of the user's.
try {
  const { execFileSync } = require("child_process");
  const { pickStaleServerPids } = require("./src/helpers/sidecarReaper");
  const appData = app.getPath("appData");
  const binDirs = [
    process.resourcesPath && path.join(process.resourcesPath, "bin"),
    path.join(__dirname, "resources", "bin"),
    ...["WhisperWoof", "WhisperWoof-development", "WhisperWoof-staging"].map((name) =>
      path.join(appData, name, "bin")
    ),
  ];
  const ps = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf-8" });
  for (const pid of pickStaleServerPids(ps, binDirs)) {
    try { process.kill(pid, "SIGTERM"); } catch { /* already dead */ }
  }
} catch { /* ps not available (Windows) or nothing to kill */ }

// WhisperWoof: Catch architecture mismatch early (Rosetta / wrong Node binary)
// This happens when Node.js runs as x86_64 on an Apple Silicon Mac,
// compiling better-sqlite3 for the wrong architecture.
try {
  require("better-sqlite3-multiple-ciphers");
} catch (archErr) {
  if (archErr.message && archErr.message.includes("incompatible architecture")) {
    const { dialog } = require("electron");
    app.whenReady().then(() => {
      dialog.showErrorBox(
        "Architecture Mismatch",
        "WhisperWoof was installed with the wrong version of Node.js for your Mac.\n\n" +
        "Fix: Open Terminal and run these commands:\n\n" +
        "  rm -rf node_modules\n" +
        "  npm install\n" +
        "  cd src && npx vite build && cd ..\n" +
        "  npm start\n\n" +
        "If that doesn't work, make sure you're using an Apple Silicon version of Node.js:\n" +
        "  node -e \"console.log(process.arch)\"  →  should print 'arm64'\n\n" +
        "If it prints 'x64', reinstall Node.js from nodejs.org (choose the ARM64/Apple Silicon version)."
      );
      app.quit();
    });
  }
}

const VALID_CHANNELS = new Set(["development", "staging", "production"]);
const DEFAULT_OAUTH_PROTOCOL_BY_CHANNEL = {
  development: "whisperwoof-dev",
  staging: "whisperwoof-staging",
  production: "whisperwoof",
};
const BASE_WINDOWS_APP_ID = "com.whisperwoof.app";
const DEFAULT_AUTH_BRIDGE_PORT = 5199;

function isElectronBinaryExec() {
  const execPath = (process.execPath || "").toLowerCase();
  return (
    execPath.includes("/electron.app/contents/macos/electron") ||
    execPath.endsWith("/electron") ||
    execPath.endsWith("\\electron.exe")
  );
}

function inferDefaultChannel() {
  if (process.env.NODE_ENV === "development" || process.defaultApp || isElectronBinaryExec()) {
    return "development";
  }
  return "production";
}

function resolveAppChannel() {
  const rawChannel = (process.env.OPENWHISPR_CHANNEL || process.env.VITE_OPENWHISPR_CHANNEL || "")
    .trim()
    .toLowerCase();

  if (VALID_CHANNELS.has(rawChannel)) {
    return rawChannel;
  }

  return inferDefaultChannel();
}

const APP_CHANNEL = resolveAppChannel();
process.env.OPENWHISPR_CHANNEL = APP_CHANNEL;

// A release build never starts with Chromium's remote debugging on: whoever
// relaunched it that way would drive the page (and its IPC) once you unlock.
// The staging/development channels use their own profile and keep it.
if (
  app.isPackaged &&
  APP_CHANNEL === "production" &&
  ["remote-debugging-port", "remote-debugging-pipe", "remote-debugging-address"].some((s) =>
    app.commandLine.hasSwitch(s)
  )
) {
  app.exit(1);
}

function configureChannelUserDataPath() {
  if (APP_CHANNEL === "production") {
    return;
  }

  const isolatedPath = path.join(app.getPath("appData"), `WhisperWoof-${APP_CHANNEL}`);
  app.setPath("userData", isolatedPath);
}

configureChannelUserDataPath();

// Fix transparent window flickering on Linux: --enable-transparent-visuals requires
// the compositor to set up an ARGB visual before any windows are created.
// --disable-gpu-compositing prevents GPU compositing conflicts with the compositor.
if (process.platform === "linux") {
  app.commandLine.appendSwitch("gtk-version", "3");
  app.commandLine.appendSwitch("enable-transparent-visuals");
  app.commandLine.appendSwitch("disable-gpu-compositing");
}

if (process.platform === "win32") {
  app.commandLine.appendSwitch("disable-gpu-compositing");
}

// Enable native Wayland support: Ozone platform for native rendering.
// KDE uses XWayland for reliable clipboard access, with KGlobalAccel D-Bus
// for global shortcuts. GNOME and Hyprland run native Wayland with their
// own D-Bus shortcut managers.
if (process.platform === "linux" && process.env.XDG_SESSION_TYPE === "wayland") {
  const desktop = (process.env.XDG_CURRENT_DESKTOP || "").toLowerCase();
  if (desktop.includes("kde")) {
    app.commandLine.appendSwitch("ozone-platform-hint", "x11");
  } else {
    app.commandLine.appendSwitch("ozone-platform-hint", "auto");
  }
  app.commandLine.appendSwitch("enable-features", "UseOzonePlatform,WaylandWindowDecorations");
}

// Set desktop filename so Wayland compositors can match windows to the .desktop entry.
// This allows XDG portals (e.g. PipeWire) to persist permissions across sessions.
if (process.platform === "linux") {
  app.setDesktopName("whisperwoof.desktop");
}

// Group all windows under single taskbar entry on Windows
if (process.platform === "win32") {
  const windowsAppId =
    APP_CHANNEL === "production" ? BASE_WINDOWS_APP_ID : `${BASE_WINDOWS_APP_ID}.${APP_CHANNEL}`;
  app.setAppUserModelId(windowsAppId);
}

function getOAuthProtocol() {
  const fromEnv = (process.env.VITE_OPENWHISPR_PROTOCOL || process.env.OPENWHISPR_PROTOCOL || "")
    .trim()
    .toLowerCase();

  if (/^[a-z][a-z0-9+.-]*$/.test(fromEnv)) {
    return fromEnv;
  }

  return (
    DEFAULT_OAUTH_PROTOCOL_BY_CHANNEL[APP_CHANNEL] || DEFAULT_OAUTH_PROTOCOL_BY_CHANNEL.production
  );
}

const OAUTH_PROTOCOL = getOAuthProtocol();

function shouldRegisterProtocolWithAppArg() {
  return Boolean(process.defaultApp) || isElectronBinaryExec();
}

// Register custom protocol for OAuth callbacks.
// In development, always include the app path argument so macOS/Windows/Linux
// can launch the project app instead of opening bare Electron.
function registerOpenWhisprProtocol() {
  const protocol = OAUTH_PROTOCOL;

  if (shouldRegisterProtocolWithAppArg()) {
    const appArg = process.argv[1] ? path.resolve(process.argv[1]) : path.resolve(".");
    return app.setAsDefaultProtocolClient(protocol, process.execPath, [appArg]);
  }

  return app.setAsDefaultProtocolClient(protocol);
}

const protocolRegistered = registerOpenWhisprProtocol();
if (!protocolRegistered) {
  console.warn(`[Auth] Failed to register ${OAUTH_PROTOCOL}:// protocol handler`);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.exit(0);
}

const isLiveWindow = (window) => window && !window.isDestroyed();

// Ensure macOS menus use the proper casing for the app name
if (process.platform === "darwin" && app.getName() !== "WhisperWoof") {
  app.setName("WhisperWoof");
}

// Add global error handling for uncaught exceptions
process.on("uncaughtException", (error) => {
  console.error("Uncaught Exception:", error);
  // Don't exit the process for EPIPE errors as they're harmless
  if (error.code === "EPIPE") {
    return;
  }
  // For other errors, log and continue
  console.error("Error stack:", error.stack);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("Unhandled Rejection at:", promise, "reason:", reason);
});

// Import helper module classes (but don't instantiate yet - wait for app.whenReady())
const EnvironmentManager = require("./src/helpers/environment");
const WindowManager = require("./src/helpers/windowManager");
const DatabaseManager = require("./src/helpers/database");
const ClipboardManager = require("./src/helpers/clipboard");
const WhisperManager = require("./src/helpers/whisper");
const ParakeetManager = require("./src/helpers/parakeet");
const TrayManager = require("./src/helpers/tray");
const IPCHandlers = require("./src/helpers/ipcHandlers");
const UpdateManager = require("./src/updater");
const GlobeKeyManager = require("./src/helpers/globeKeyManager");
const DevServerManager = require("./src/helpers/devServerManager");
const WindowsKeyManager = require("./src/helpers/windowsKeyManager");
const TextEditMonitor = require("./src/helpers/textEditMonitor");
const WhisperCudaManager = require("./src/helpers/whisperCudaManager");
const GoogleCalendarManager = require("./src/helpers/googleCalendarManager");
const MeetingProcessDetector = require("./src/helpers/meetingProcessDetector");
const AudioActivityDetector = require("./src/helpers/audioActivityDetector");
const AudioTapManager = require("./src/helpers/audioTapManager");
const MeetingDetectionEngine = require("./src/helpers/meetingDetectionEngine");
const { i18nMain, changeLanguage } = require("./src/helpers/i18nMain");
const { ensureYdotool } = require("./src/helpers/ensureYdotool");

// Manager instances - initialized after app.whenReady()
let debugLogger = null;
let environmentManager = null;
let windowManager = null;
let hotkeyManager = null;
let databaseManager = null;
let clipboardManager = null;
let whisperManager = null;
let parakeetManager = null;
let trayManager = null;
let updateManager = null;
let globeKeyManager = null;
let windowsKeyManager = null;
let textEditMonitor = null;
let whisperCudaManager = null;
let googleCalendarManager = null;
let meetingDetectionEngine = null;
let audioTapManager = null;
let ipcHandlers = null;
let globeKeyAlertShown = false;
let authBridgeServer = null;

function parseAuthBridgePort() {
  const raw = (process.env.OPENWHISPR_AUTH_BRIDGE_PORT || "").trim();
  if (!raw) return DEFAULT_AUTH_BRIDGE_PORT;

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    return DEFAULT_AUTH_BRIDGE_PORT;
  }

  return parsed;
}

const AUTH_BRIDGE_HOST = "127.0.0.1";
const AUTH_BRIDGE_PORT = parseAuthBridgePort();
const AUTH_BRIDGE_PATH = "/oauth/callback";

// Set up PATH for production builds to find system tools (whisper.cpp, ffmpeg)
function setupProductionPath() {
  if (process.platform === "darwin" && process.env.NODE_ENV !== "development") {
    const commonPaths = [
      "/usr/local/bin",
      "/opt/homebrew/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ];

    const currentPath = process.env.PATH || "";
    const pathsToAdd = commonPaths.filter((p) => !currentPath.includes(p));

    if (pathsToAdd.length > 0) {
      process.env.PATH = `${currentPath}:${pathsToAdd.join(":")}`;
    }
  }
}

// Phase 1: Initialize managers + IPC handlers before window content loads
function initializeCoreManagers() {
  setupProductionPath();

  // History, recordings, notes, logs and API keys live under userData: other
  // accounts on this computer get no access (Linux often makes ~/.config 0755).
  if (process.platform !== "win32") {
    try {
      require("fs").chmodSync(app.getPath("userData"), 0o700);
    } catch {
      /* not created yet: Electron creates it 0700 */
    }
  }

  debugLogger = require("./src/helpers/debugLogger");
  debugLogger.ensureFileLogging();

  // Kill sidecar servers (sherpa-onnx WS, ...) orphaned by a crashed previous
  // run before new ones spawn and contend for their ports. Fire-and-forget:
  // spawning is serialized behind the port scan anyway.
  const { reapStaleSidecars } = require("./src/helpers/sidecarReaper");
  reapStaleSidecars().catch((err) => {
    debugLogger.debug("Sidecar reap failed (non-fatal)", { error: err.message });
  });

  // Encryption: read vault.json before anything opens the database. When it's
  // on, the database stays closed until unlock.
  require("./src/whisperwoof/bridge/vault/vault-service").load();

  environmentManager = new EnvironmentManager();
  const uiLanguage = environmentManager.getUiLanguage();
  process.env.UI_LANGUAGE = uiLanguage;
  changeLanguage(uiLanguage);
  debugLogger.refreshLogLevel();

  windowManager = new WindowManager();
  hotkeyManager = windowManager.hotkeyManager;
  databaseManager = new DatabaseManager();
  clipboardManager = new ClipboardManager();
  whisperManager = new WhisperManager();
  if (process.platform !== "darwin") {
    whisperCudaManager = new WhisperCudaManager();
  }
  parakeetManager = new ParakeetManager();
  googleCalendarManager = new GoogleCalendarManager(databaseManager, windowManager);
  meetingDetectionEngine = new MeetingDetectionEngine(
    googleCalendarManager,
    new MeetingProcessDetector(),
    new AudioActivityDetector(),
    windowManager,
    databaseManager
  );
  windowManager.meetingDetectionEngine = meetingDetectionEngine;
  googleCalendarManager.setMeetingDetectionEngine(meetingDetectionEngine);
  updateManager = new UpdateManager();
  updateManager.setWindowManager(windowManager);
  updateManager.setPreferences({
    getSkippedVersion: () => environmentManager.getSkippedUpdateVersion(),
    saveSkippedVersion: (version) => environmentManager.saveSkippedUpdateVersion(version),
  });
  windowsKeyManager = new WindowsKeyManager();
  textEditMonitor = new TextEditMonitor();
  audioTapManager = new AudioTapManager();
  windowManager.textEditMonitor = textEditMonitor;

  // IPC handlers must be registered before window content loads
  ipcHandlers = new IPCHandlers({
    environmentManager,
    databaseManager,
    clipboardManager,
    whisperManager,
    parakeetManager,
    windowManager,
    updateManager,
    windowsKeyManager,
    textEditMonitor,
    whisperCudaManager,
    googleCalendarManager,
    meetingDetectionEngine,
    audioTapManager,
    getTrayManager: () => trayManager,
  });
}

// Encryption: how the vault opens/closes the app's databases, replays what was
// saved while locked, and which work holds a lock off (a recording meeting).
function setupVault() {
  const vault = require("./src/whisperwoof/bridge/vault/vault-service");
  const lifecycle = require("./src/whisperwoof/bridge/vault/vault-lifecycle");
  const controller = require("./src/whisperwoof/bridge/vault/vault-controller");
  const { createInboxHandlers } = require("./src/whisperwoof/bridge/vault/vault-inbox-handlers");
  const appInit = () => require("./src/whisperwoof/bridge/app-init");

  lifecycle.configure({
    Database: require("better-sqlite3-multiple-ciphers"),
    userData: () => app.getPath("userData"),
    notesDir: () => require("./src/whisperwoof/bridge/markdown-route").getNotesDirectory(),
    openDatabases: async () => {
      if (!databaseManager.db) databaseManager.initDatabase();
      appInit().attachDatabase();
    },
    closeDatabases: async () => {
      databaseManager.close();
      appInit().detachDatabase();
    },
    inbox: () =>
      createInboxHandlers({
        databaseManager,
        audioStorageManager: ipcHandlers.audioStorageManager,
        appInit: appInit(),
        projectNotes: require("./src/whisperwoof/bridge/project-notes"),
        learnCorrections: (data) => ipcHandlers.replayLearnCorrections(data),
        broadcast: (channel, payload) => ipcHandlers.broadcastToWindows(channel, payload),
      }),
    // Windows keep what they showed (the last dictation, the agent chat) in
    // memory: reload them so nothing decrypted outlives the lock. The control
    // panel reloads itself into the lock screen.
    afterLock: () => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (win.isDestroyed() || win === windowManager?.controlPanelWindow) continue;
        win.webContents.reloadIgnoringCache();
      }
    },
  });
  // A meeting prompt's Start while locked: Touch ID, else the lock screen.
  const { createUnlockForMeeting } = require("./src/whisperwoof/bridge/vault/unlock-for-meeting");
  meetingDetectionEngine?.setVaultGate?.(
    createUnlockForMeeting({
      vault,
      controller,
      databaseOpen: () => Boolean(databaseManager.db),
      showLockScreen: () => windowManager.createControlPanelWindow(),
    })
  );
  // Registered after lifecycle.configure, so these run once the databases are open.
  // Calendar accounts and events are in the database: pause while locked.
  vault.onUnlocked(async () => {
    googleCalendarManager?.start();
    meetingDetectionEngine?._schedulePreMeetingNotification?.();
    meetingDetectionEngine?.startAfterUnlock?.();
    try {
      ipcHandlers.runAudioSweep?.();
    } catch (err) {
      debugLogger.error("Audio cleanup after unlock failed", { error: err.message }, "audio-storage");
    }
  });
  vault.onLocking(async () => googleCalendarManager?.stop());
  vault.addLockBlocker(() => ipcHandlers.isMeetingRecording());
  controller.onStatus(() => trayManager?.updateTrayMenu?.());
  controller.refreshTouchIdAvailability().catch(() => {});
}

// Phase 2: Non-critical setup after windows are visible
function initializeDeferredManagers() {
  ensureYdotool().catch((err) => {
    require("./src/helpers/debugLogger").warn(
      "ydotool setup error",
      { error: err?.message },
      "clipboard"
    );
  });
  clipboardManager.preWarmAccessibility();
  trayManager = new TrayManager();
  globeKeyManager = new GlobeKeyManager();

  if (process.platform === "darwin") {
    globeKeyManager.on("error", (error) => {
      if (globeKeyAlertShown) {
        return;
      }
      globeKeyAlertShown = true;

      const detailLines = [
        error?.message || i18nMain.t("startup.globeHotkey.details.unknown"),
        i18nMain.t("startup.globeHotkey.details.fallback"),
      ];

      if (process.env.NODE_ENV === "development") {
        detailLines.push(i18nMain.t("startup.globeHotkey.details.devHint"));
      } else {
        detailLines.push(i18nMain.t("startup.globeHotkey.details.reinstallHint"));
      }

      dialog.showMessageBox({
        type: "warning",
        title: i18nMain.t("startup.globeHotkey.title"),
        message: i18nMain.t("startup.globeHotkey.message"),
        detail: detailLines.join("\n\n"),
      });
    });
  }

  googleCalendarManager.start();
  meetingDetectionEngine.start();
}

app.on("open-url", (event, url) => {
  event.preventDefault();
  if (!url.startsWith(`${OAUTH_PROTOCOL}://`)) return;

  if (url.includes("upgrade-success")) {
    handleUpgradeDeepLink();
    return;
  }

  handleOAuthDeepLink(url);

  if (windowManager && isLiveWindow(windowManager.controlPanelWindow)) {
    windowManager.controlPanelWindow.show();
    windowManager.controlPanelWindow.focus();
  }
});

// Extract the session verifier from the deep link and navigate the control
// panel to its app URL with the verifier param so the Neon Auth SDK can
// read it from window.location.search and complete authentication.
function navigateControlPanelWithVerifier(verifier) {
  if (!verifier) return;
  if (!isLiveWindow(windowManager?.controlPanelWindow)) return;

  const appUrl = DevServerManager.getAppUrl(true);

  if (appUrl) {
    const separator = appUrl.includes("?") ? "&" : "?";
    const urlWithVerifier = `${appUrl}${separator}neon_auth_session_verifier=${encodeURIComponent(verifier)}`;
    windowManager.controlPanelWindow.loadURL(urlWithVerifier);
  } else {
    const fileInfo = DevServerManager.getAppFilePath(true);
    if (!fileInfo) return;
    fileInfo.query.neon_auth_session_verifier = verifier;
    windowManager.controlPanelWindow.loadFile(fileInfo.path, { query: fileInfo.query });
  }

  if (debugLogger) {
    debugLogger.debug("Navigating control panel with OAuth verifier", {
      appChannel: APP_CHANNEL,
      oauthProtocol: OAUTH_PROTOCOL,
    });
  }
  windowManager.controlPanelWindow.show();
  windowManager.controlPanelWindow.focus();
}

function handleOAuthDeepLink(deepLinkUrl) {
  try {
    const parsed = new URL(deepLinkUrl);
    const verifier = parsed.searchParams.get("neon_auth_session_verifier");
    if (!verifier) return;
    navigateControlPanelWithVerifier(verifier);
  } catch (err) {
    if (debugLogger) debugLogger.error("Failed to handle OAuth deep link:", err);
  }
}

function handleUpgradeDeepLink() {
  if (isLiveWindow(windowManager?.controlPanelWindow)) {
    windowManager.controlPanelWindow.webContents.executeJavaScript(
      'window.dispatchEvent(new Event("upgrade-success"))'
    );
    windowManager.controlPanelWindow.show();
    windowManager.controlPanelWindow.focus();
  }
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 32 * 1024) {
        reject(new Error("Request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON payload"));
      }
    });
    req.on("error", reject);
  });
}

function writeCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function startAuthBridgeServer() {
  if (APP_CHANNEL !== "development" || authBridgeServer) {
    return;
  }

  authBridgeServer = http.createServer(async (req, res) => {
    writeCorsHeaders(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const requestUrl = new URL(req.url || "/", `http://${AUTH_BRIDGE_HOST}:${AUTH_BRIDGE_PORT}`);
    if (requestUrl.pathname !== AUTH_BRIDGE_PATH) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    let verifier = requestUrl.searchParams.get("neon_auth_session_verifier");
    if (!verifier && req.method === "POST") {
      try {
        const body = await parseJsonBody(req);
        verifier = body?.neon_auth_session_verifier || body?.verifier || null;
      } catch (error) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(error.message || "Invalid request");
        return;
      }
    }

    if (!verifier) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Missing neon_auth_session_verifier");
      return;
    }

    navigateControlPanelWithVerifier(verifier);

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      "<html><body><h3>WhisperWoof sign-in complete.</h3><p>You can close this tab.</p></body></html>"
    );
  });

  authBridgeServer.on("error", (error) => {
    if (debugLogger) {
      debugLogger.error("OAuth auth bridge server failed:", error);
    }
  });

  authBridgeServer.listen(AUTH_BRIDGE_PORT, AUTH_BRIDGE_HOST, () => {
    if (debugLogger) {
      debugLogger.debug("OAuth auth bridge server started", {
        url: `http://${AUTH_BRIDGE_HOST}:${AUTH_BRIDGE_PORT}${AUTH_BRIDGE_PATH}`,
      });
    }
  });
}

// Main application startup
async function startApp() {
  // Phase 1: Core managers + IPC handlers before windows
  initializeCoreManagers();
  setupVault();
  startAuthBridgeServer();

  // WhisperWoof: Auto-download whisper-server binary if missing
  const { isBinaryAvailable, autoDownloadWhisperServer } = require("./src/whisperwoof/bridge/binary-check");
  if (!isBinaryAvailable()) {
    debugLogger.log("[WhisperWoof] whisper-server binary not found, auto-downloading...");
    try {
      await autoDownloadWhisperServer((status) => {
        debugLogger.log(`[WhisperWoof] ${status}`);
        // Broadcast status to any open windows
        const { BrowserWindow } = require("electron");
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send("whisper-download-status", status);
          }
        }
      });
    } catch (err) {
      debugLogger.log(`[WhisperWoof] Auto-download failed: ${err.message}. User can manually run: npm run download:whisper-cpp`);
    }
  }

  // WhisperWoof: Initialize WhisperWoof subsystems
  const { initializeWhisperWoof } = require("./src/whisperwoof/bridge/app-init");
  await initializeWhisperWoof();
  // Reading the words in clipboard images waits while a meeting records.
  require("./src/whisperwoof/bridge/clipboard-image-text").setMeetingCheck(() =>
    ipcHandlers?.isMeetingRecording?.()
  );
  // Background reasoning (Cardputer recordings) waits while a meeting records or finishes.
  require("./src/services/localReasoningBridge").default.setBusyCheck(() =>
    Boolean(ipcHandlers?.isMeetingRecording?.() || ipcHandlers?.isLocalMeetingRecording?.())
  );

  // Electron's file:// sends no Origin header, which Neon Auth rejects.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ["https://*.neon.tech/*"] },
    (details, callback) => {
      try {
        details.requestHeaders["Origin"] = new URL(details.url).origin;
      } catch {
        /* malformed URL — leave Origin as-is */
      }
      callback({ requestHeaders: details.requestHeaders });
    }
  );

  appGuard.installPermissionGuard();

  // WhisperWoof security: Add Content Security Policy to all responses
  // In development, Vite dev server requires 'unsafe-inline' and 'unsafe-eval' for HMR
  const isDev = process.env.NODE_ENV === "development";
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [
          "default-src 'self'" + (isDev ? " http://127.0.0.1:*" : "") + ";" +
          // blob: — AudioWorklet modules are governed by script-src (not worker-src);
          // the mic PCM tap for streaming STT is built as a same-page blob URL.
          " script-src 'self' blob:" + (isDev ? " 'unsafe-inline' 'unsafe-eval' http://127.0.0.1:*" : "") + ";" +
          " style-src 'self' 'unsafe-inline';" +
          " img-src 'self' data: blob:;" +
          " font-src 'self' data:;" +
          " connect-src 'self' http://localhost:* http://127.0.0.1:* ws://127.0.0.1:* https://*.neon.tech https://api.openai.com https://api.groq.com https://api.deepgram.com https://api.assemblyai.com https://generativelanguage.googleapis.com https://api.anthropic.com https://api.mistral.ai http://localhost:11434;" +
          " media-src 'self' blob:;" +
          " worker-src 'self' blob:;"
        ],
      },
    });
  });

  windowManager.setActivationModeCache(environmentManager.getActivationMode());
  windowManager.setFloatingIconAutoHide(environmentManager.getFloatingIconAutoHide());
  windowManager.setPanelStartPosition(environmentManager.getPanelStartPosition());

  ipcMain.on("activation-mode-changed", (_event, mode) => {
    windowManager.setActivationModeCache(mode);
    environmentManager.saveActivationMode(mode);
  });

  ipcMain.on("floating-icon-auto-hide-changed", (_event, enabled) => {
    windowManager.setFloatingIconAutoHide(enabled);
    environmentManager.saveFloatingIconAutoHide(enabled);
    // Relay to the floating icon window so it can react immediately
    if (windowManager.mainWindow && !windowManager.mainWindow.isDestroyed()) {
      windowManager.mainWindow.webContents.send("floating-icon-auto-hide-changed", enabled);
    }
  });

  // Native materials (the live panel's vibrancy) follow the app's theme, not
  // just the system's, so the glass and the text on it always agree.
  ipcMain.on("app-theme-changed", (_event, theme) => {
    if (theme === "light" || theme === "dark" || theme === "system") {
      nativeTheme.themeSource = theme;
      windowManager.syncControlPanelBackground?.();
    }
  });

  ipcMain.on("start-minimized-changed", (_event, enabled) => {
    if (debugLogger) debugLogger.info("Start minimized changed", { enabled });
    environmentManager.saveStartMinimized(enabled);
  });

  ipcMain.on("panel-start-position-changed", (_event, position) => {
    windowManager.setPanelStartPosition(position);
    environmentManager.savePanelStartPosition(position);
  });

  if (process.platform === "darwin") {
    app.setActivationPolicy("regular");
  }

  // In development, wait for Vite dev server to be ready
  if (process.env.NODE_ENV === "development") {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  // Create windows FIRST so the user sees UI as soon as possible
  const startMinimized = environmentManager.getStartMinimized();
  if (debugLogger) debugLogger.info("Start minimized", { enabled: startMinimized });
  await windowManager.createMainWindow();
  if (!startMinimized) {
    await windowManager.createControlPanelWindow();
  }

  // Create agent window (hidden) and set up agent hotkey
  await windowManager.createAgentWindow();

  const agentHotkeyCallback = () => {
    if (hotkeyManager.isInListeningMode()) return;
    windowManager.toggleAgentOverlay();
  };
  windowManager._agentHotkeyCallback = agentHotkeyCallback;

  const savedAgentKey = environmentManager.getAgentKey?.() || "";
  if (savedAgentKey) {
    const result = await hotkeyManager.registerSlot("agent", savedAgentKey, agentHotkeyCallback);
    if (!result.success) {
      debugLogger.warn("Failed to restore agent hotkey", { hotkey: savedAgentKey }, "hotkey");
    }
  }

  // Meeting mode hotkey removed — meeting detection is automatic
  // (calendar events, process detection, mic activity).
  // Clear any previously saved meeting hotkey to avoid ghost registrations.
  const savedMeetingKey = environmentManager.getMeetingKey?.() || "";
  if (savedMeetingKey) {
    hotkeyManager.unregisterSlot("meeting");
    environmentManager.saveMeetingKey("");
    debugLogger.info("Cleared legacy meeting hotkey", { savedMeetingKey }, "meeting");
  }

  // Phase 2: Initialize remaining managers after windows are visible
  initializeDeferredManagers();

  app.on("browser-window-focus", () => {
    if (googleCalendarManager) googleCalendarManager.syncOnFocus();
  });

  const { powerMonitor } = require("electron");
  powerMonitor.on("resume", () => {
    if (googleCalendarManager) {
      googleCalendarManager.onWakeFromSleep();
    }
  });

  // Non-blocking server pre-warming
  const whisperSettings = {
    localTranscriptionProvider: process.env.LOCAL_TRANSCRIPTION_PROVIDER || "",
    whisperModel: process.env.LOCAL_WHISPER_MODEL,
    useCuda: process.env.WHISPER_CUDA_ENABLED === "true" && whisperCudaManager?.isDownloaded(),
  };
  whisperManager.initializeAtStartup(whisperSettings).catch((err) => {
    debugLogger.debug("Whisper startup init error (non-fatal)", { error: err.message });
  });

  const parakeetSettings = {
    localTranscriptionProvider: process.env.LOCAL_TRANSCRIPTION_PROVIDER || "",
    parakeetModel: process.env.PARAKEET_MODEL,
    livePreviewModel: process.env.LIVE_PREVIEW_MODEL,
  };
  parakeetManager.initializeAtStartup(parakeetSettings).catch((err) => {
    debugLogger.debug("Parakeet startup init error (non-fatal)", { error: err.message });
  });

  if (process.env.REASONING_PROVIDER === "local" && process.env.LOCAL_REASONING_MODEL) {
    const modelManager = require("./src/helpers/modelManagerBridge").default;
    modelManager.prewarmServer(process.env.LOCAL_REASONING_MODEL).catch((err) => {
      debugLogger.debug("llama-server pre-warm error (non-fatal)", { error: err.message });
    });
  }

  if (process.platform === "win32") {
    const nircmdStatus = clipboardManager.getNircmdStatus();
    debugLogger.debug("Windows paste tool status", nircmdStatus);
  }

  trayManager.setWindows(windowManager.mainWindow, windowManager.controlPanelWindow);
  trayManager.setWindowManager(windowManager);
  trayManager.setCreateControlPanelCallback(() => windowManager.createControlPanelWindow());
  await trayManager.createTray();

  updateManager.setWindows(windowManager.mainWindow, windowManager.controlPanelWindow);
  updateManager.checkForUpdatesOnStartup();

  if (process.platform === "darwin") {
    const { isGlobeLikeHotkey } = require("./src/helpers/hotkeyManager");
    const { createFnActivationMachine } = require("./src/helpers/fnActivationMachine");
    let activeFnComboKey = null; // Track letter key pressed with Fn (e.g. "T" for Fn+T routing)

    // Fn is driven by a press-and-hold / double-tap-latch machine in BOTH
    // activation modes (pure logic in fnActivationMachine.js, unit-tested):
    // hold to talk, release to paste; double-tap to latch hands-free; tap
    // again to stop. The mode only decides what a lone tap means — "tap"
    // mode latches (tap to start, tap to stop), "push" mode discards it.
    // Timers are owned here — the machine only requests them.
    const fnMachine = createFnActivationMachine();
    const loneTapFor = (activationMode) => ({
      loneTap: activationMode === "tap" ? "latch" : "cancel",
    });
    const runFnActions = (actions) => {
      for (const action of actions) {
        switch (action.type) {
          case "showPanel":
            windowManager.showDictationPanel();
            break;
          case "startRecording":
            debugLogger?.debug("[Globe] Starting dictation (machine)", { state: fnMachine.getState() });
            windowManager.sendStartDictation();
            break;
          case "stopAndProcess": {
            const hotkeyUsed = activeFnComboKey ? `Fn+${activeFnComboKey}` : "Fn";
            debugLogger?.debug("[Globe] Stopping dictation (machine)", { hotkeyUsed });
            windowManager.sendStopDictation(hotkeyUsed);
            break;
          }
          case "cancelRecording":
            debugLogger?.debug("[Globe] Cancelling dictation (stray tap)");
            windowManager.sendCancelDictation();
            break;
          case "hidePanel":
            windowManager.hideDictationPanel();
            break;
          case "armTimer":
            setTimeout(() => {
              runFnActions(fnMachine.fire(action.id, Date.now(), action.seq));
            }, action.delayMs);
            break;
        }
      }
    };

    globeKeyManager.on("globe-down", async () => {
      activeFnComboKey = null;
      // Reset the overlay's route chip; a letter pressed during this hold
      // re-sends it (same channel, so ordering is preserved).
      if (isLiveWindow(windowManager.mainWindow)) {
        windowManager.mainWindow.webContents.send("dictation-route", "Fn");
      }
      const currentHotkey = hotkeyManager.getCurrentHotkey && hotkeyManager.getCurrentHotkey();
      const mainWindowLive = isLiveWindow(windowManager.mainWindow);
      debugLogger?.debug("[Globe] globe-down received", {
        currentHotkey,
        mainWindowLive,
        machineState: fnMachine.getState(),
        activationMode: mainWindowLive ? windowManager.getActivationMode() : "n/a",
      });

      // Forward to control panel for hotkey capture
      if (isLiveWindow(windowManager.controlPanelWindow)) {
        windowManager.controlPanelWindow.webContents.send("globe-key-pressed");
      }

      // Handle dictation if Globe/Fn is the current hotkey
      if (isGlobeLikeHotkey(currentHotkey)) {
        if (hotkeyManager.isInListeningMode()) {
          // Hotkey capture: send* are no-ops, so keep the machine out of it
          // too or it would wake up latched with nothing recording.
          debugLogger?.debug("[Globe] Ignored — capturing a new hotkey");
        } else if (mainWindowLive) {
          // Capture target app PID BEFORE showing the overlay
          if (textEditMonitor) textEditMonitor.captureTargetPid();
          runFnActions(fnMachine.press(Date.now(), loneTapFor(windowManager.getActivationMode())));
        } else {
          debugLogger?.debug("[Globe] Ignored — mainWindow not live");
        }
      }

      // Check agent slot for Globe/Fn key
      const agentHotkey = hotkeyManager.getSlotHotkey("agent");
      if (agentHotkey && isGlobeLikeHotkey(agentHotkey)) {
        windowManager.toggleAgentOverlay();
      } else if (!isGlobeLikeHotkey(currentHotkey)) {
        debugLogger?.debug("[Globe] Ignored — hotkey is not GLOBE", { currentHotkey });
      }
    });

    globeKeyManager.on("globe-up", async () => {
      const hotkeyUsed = activeFnComboKey ? `Fn+${activeFnComboKey}` : "Fn";
      debugLogger?.debug("[Globe] globe-up received", { machineState: fnMachine.getState(), hotkeyUsed });

      // Forward to control panel for hotkey capture (Fn key released)
      if (isLiveWindow(windowManager.controlPanelWindow)) {
        windowManager.controlPanelWindow.webContents.send("globe-key-released");
      }

      if (hotkeyManager.getCurrentHotkey && isGlobeLikeHotkey(hotkeyManager.getCurrentHotkey())) {
        const hasComboKey = activeFnComboKey !== null;

        // Fn+letter combos always behave as push-to-talk (hold to record,
        // release to stop) regardless of mode or machine state. The user is
        // explicitly holding keys — stop now and resync the machine.
        if (hasComboKey) {
          debugLogger?.debug("[Globe] Stopping dictation (combo release)", { hotkeyUsed });
          windowManager.sendStopDictation(hotkeyUsed);
          fnMachine.forceReset(Date.now());
        } else if (!hotkeyManager.isInListeningMode()) {
          runFnActions(fnMachine.release(Date.now()));
        }
      }

      // Fn release also stops compound push-to-talk for Fn+F-key hotkeys
      windowManager.handleMacPushModifierUp("fn");
    });

    // Capture letter key pressed while Fn is held (e.g. T → Fn+T route)
    globeKeyManager.on("fn-combo-key", (key) => {
      activeFnComboKey = key;
      debugLogger?.debug("[Globe] Fn combo key detected", { key, hotkeyUsed: `Fn+${key}` });
      // Tell the overlay right away so it can show where this dictation will go.
      if (isLiveWindow(windowManager.mainWindow)) {
        windowManager.mainWindow.webContents.send("dictation-route", `Fn+${key}`);
      }
    });

    globeKeyManager.on("modifier-up", (modifier) => {
      if (windowManager?.handleMacPushModifierUp) {
        windowManager.handleMacPushModifierUp(modifier);
      }
    });

    // Right-side single modifier hotkeys (e.g., RightOption) get their own
    // activation machine — same hold / double-tap-latch behavior as Fn.
    const rightModMachine = createFnActivationMachine();
    const runRightModActions = (actions) => {
      for (const action of actions) {
        switch (action.type) {
          case "showPanel":
            windowManager.showDictationPanel();
            break;
          case "startRecording":
            windowManager.sendStartDictation();
            break;
          case "stopAndProcess":
            windowManager.sendStopDictation();
            break;
          case "cancelRecording":
            windowManager.sendCancelDictation();
            break;
          case "hidePanel":
            windowManager.hideDictationPanel();
            break;
          case "armTimer":
            setTimeout(() => {
              runRightModActions(rightModMachine.fire(action.id, Date.now(), action.seq));
            }, action.delayMs);
            break;
        }
      }
    };

    globeKeyManager.on("right-modifier-down", async (modifier) => {
      const currentHotkey = hotkeyManager.getCurrentHotkey && hotkeyManager.getCurrentHotkey();

      // Check agent slot for right-modifier
      const agentHotkey = hotkeyManager.getSlotHotkey("agent");
      if (agentHotkey === modifier) {
        windowManager.toggleAgentOverlay();
      }

      if (currentHotkey !== modifier) return;
      if (!isLiveWindow(windowManager.mainWindow)) return;
      if (hotkeyManager.isInListeningMode()) return;

      if (textEditMonitor) textEditMonitor.captureTargetPid();
      runRightModActions(
        rightModMachine.press(Date.now(), loneTapFor(windowManager.getActivationMode()))
      );
    });

    globeKeyManager.on("right-modifier-up", async (modifier) => {
      const currentHotkey = hotkeyManager.getCurrentHotkey && hotkeyManager.getCurrentHotkey();

      if (currentHotkey === modifier) {
        if (!isLiveWindow(windowManager.mainWindow)) return;
        if (!hotkeyManager.isInListeningMode()) {
          runRightModActions(rightModMachine.release(Date.now()));
        }
      }

      const rightModToBase = {
        RightCommand: "command",
        RightOption: "option",
        RightControl: "control",
        RightShift: "shift",
      };
      const baseMod = rightModToBase[modifier];
      if (baseMod && windowManager?.handleMacPushModifierUp) {
        windowManager.handleMacPushModifierUp(baseMod);
      }
    });

    globeKeyManager.start();

    // After starting globe-listener, check if accessibility is granted.
    // If not, notify both windows so they can prompt the user.
    const checkAndNotifyAccessibility = () => {
      if (!systemPreferences.isTrustedAccessibilityClient(false)) {
        debugLogger.info("[Accessibility] macOS accessibility not trusted — notifying renderers");
        if (isLiveWindow(windowManager.controlPanelWindow)) {
          windowManager.controlPanelWindow.webContents.send("accessibility-missing");
        }
        if (isLiveWindow(windowManager.mainWindow)) {
          // The overlay's notice waits while it's hidden (auto-hide).
          windowManager.showDictationPanel();
          windowManager.mainWindow.webContents.send("accessibility-missing");
        }
      }
    };

    // Check shortly after startup (give windows time to load)
    setTimeout(checkAndNotifyAccessibility, 3000);

    // Allow renderer to request an accessibility check (e.g. on sign-in).
    // Also sends accessibility-missing events if untrusted.
    ipcMain.handle("check-accessibility-trusted", () => {
      const trusted = systemPreferences.isTrustedAccessibilityClient(false);
      if (!trusted) {
        checkAndNotifyAccessibility();
      }
      return trusted;
    });

    // Reset native key state when hotkey changes
    ipcMain.on("hotkey-changed", (_event, _newHotkey) => {
      fnMachine.forceReset(Date.now());
      rightModMachine.forceReset(Date.now());
    });

    // Switching Tap/Hold mid-latch: finish the recording the user has going
    // (their words paste, nothing is silently lost), then resync both
    // machines so the new lone-tap meaning applies from the next press.
    ipcMain.on("activation-mode-changed", () => {
      if (fnMachine.isRecording() || rightModMachine.isRecording()) {
        windowManager.sendStopDictation();
      }
      fnMachine.forceReset(Date.now());
      rightModMachine.forceReset(Date.now());
    });
  }

  // Set up Windows Push-to-Talk handling
  if (process.platform === "win32") {
    debugLogger.debug("[Push-to-Talk] Windows Push-to-Talk setup starting");

    const {
      isGlobeLikeHotkey: isGlobeLike,
      isModifierOnlyHotkey,
    } = require("./src/helpers/hotkeyManager");
    const isValidHotkey = (hotkey) => hotkey && !isGlobeLike(hotkey);

    const isRightSideMod = (hotkey) =>
      /^Right(Control|Ctrl|Alt|Option|Shift|Super|Win|Meta|Command|Cmd)$/i.test(hotkey);

    const needsNativeListener = (hotkey, mode) => {
      if (!isValidHotkey(hotkey)) return false;
      if (mode === "push") return true;
      return isRightSideMod(hotkey) || isModifierOnlyHotkey(hotkey);
    };

    windowsKeyManager.on("key-down", (_key) => {
      if (!isLiveWindow(windowManager.mainWindow)) return;

      const activationMode = windowManager.getActivationMode();
      if (activationMode === "push") {
        windowManager.startWindowsPushToTalk();
      } else if (activationMode === "tap") {
        windowManager.sendToggleDictation();
      }
    });

    windowsKeyManager.on("key-up", () => {
      if (!isLiveWindow(windowManager.mainWindow)) return;

      const activationMode = windowManager.getActivationMode();
      if (activationMode === "push") {
        windowManager.handleWindowsPushKeyUp();
      }
    });

    windowsKeyManager.on("error", (error) => {
      debugLogger.warn("[Push-to-Talk] Windows key listener error", { error: error.message });
      if (isLiveWindow(windowManager.mainWindow)) {
        windowManager.mainWindow.webContents.send("windows-ptt-unavailable", {
          reason: "error",
          message: error.message,
        });
      }
    });

    windowsKeyManager.on("unavailable", () => {
      debugLogger.debug(
        "[Push-to-Talk] Windows key listener not available - falling back to toggle mode"
      );
      if (isLiveWindow(windowManager.mainWindow)) {
        windowManager.mainWindow.webContents.send("windows-ptt-unavailable", {
          reason: "binary_not_found",
          message: i18nMain.t("windows.pttUnavailable"),
        });
      }
    });

    windowsKeyManager.on("ready", () => {
      debugLogger.debug("[Push-to-Talk] WindowsKeyManager is ready and listening");
    });

    const startWindowsKeyListener = () => {
      if (!isLiveWindow(windowManager.mainWindow)) return;
      const activationMode = windowManager.getActivationMode();
      const currentHotkey = hotkeyManager.getCurrentHotkey();

      if (needsNativeListener(currentHotkey, activationMode)) {
        windowsKeyManager.start(currentHotkey);
      }
    };

    const STARTUP_DELAY_MS = 3000;
    setTimeout(startWindowsKeyListener, STARTUP_DELAY_MS);

    ipcMain.on("activation-mode-changed", (_event, mode) => {
      windowManager.resetWindowsPushState();
      const currentHotkey = hotkeyManager.getCurrentHotkey();
      if (needsNativeListener(currentHotkey, mode)) {
        windowsKeyManager.start(currentHotkey);
      } else {
        windowsKeyManager.stop();
      }
    });

    ipcMain.on("hotkey-changed", (_event, hotkey) => {
      if (!isLiveWindow(windowManager.mainWindow)) return;
      windowManager.resetWindowsPushState();
      const activationMode = windowManager.getActivationMode();
      windowsKeyManager.stop();
      if (needsNativeListener(hotkey, activationMode)) {
        windowsKeyManager.start(hotkey);
      }
    });
  }
}

// Listen for usage limit reached from dictation overlay, forward to control panel
ipcMain.on("limit-reached", (_event, data) => {
  if (isLiveWindow(windowManager?.controlPanelWindow)) {
    windowManager.controlPanelWindow.webContents.send("limit-reached", data);
  }
});

// App event handlers
if (gotSingleInstanceLock) {
  app.on("second-instance", async (_event, commandLine) => {
    await app.whenReady();
    if (!windowManager) {
      return;
    }

    if (isLiveWindow(windowManager.controlPanelWindow)) {
      if (windowManager.controlPanelWindow.isMinimized()) {
        windowManager.controlPanelWindow.restore();
      }
      windowManager.controlPanelWindow.show();
      windowManager.controlPanelWindow.focus();
      if (windowManager.controlPanelWindow.webContents.isCrashed()) {
        windowManager.loadControlPanel();
      }
    } else {
      windowManager.createControlPanelWindow();
    }

    if (isLiveWindow(windowManager.mainWindow)) {
      windowManager.enforceMainWindowOnTop();
    } else {
      windowManager.createMainWindow();
    }

    // Check for OAuth protocol URL in command line arguments (Windows/Linux)
    const url = commandLine.find((arg) => arg.startsWith(`${OAUTH_PROTOCOL}://`));
    if (url) {
      if (url.includes("upgrade-success")) {
        handleUpgradeDeepLink();
      } else {
        handleOAuthDeepLink(url);
      }
    }
  });

  app
    .whenReady()
    .then(() => {
      // On Linux, --enable-transparent-visuals requires a short delay before creating
      // windows to allow the compositor to set up the ARGB visual correctly.
      // Without this delay, transparent windows flicker on both X11 and Wayland.
      const delay = process.platform === "linux" ? 300 : 0;
      return new Promise((resolve) => setTimeout(resolve, delay));
    })
    .then(() => {
      startApp().catch((error) => {
        console.error("Failed to start app:", error);
        dialog.showErrorBox(
          i18nMain.t("startup.error.title"),
          i18nMain.t("startup.error.message", { error: error.message })
        );
        app.exit(1);
      });
    });

  app.on("window-all-closed", () => {
    // Don't quit on macOS when all windows are closed
    // The app should stay in the dock/menu bar
    if (process.platform !== "darwin") {
      app.quit();
    }
    // On macOS, keep the app running even without windows
  });

  app.on("browser-window-focus", (event, window) => {
    // Only apply always-on-top to the dictation window, not the control panel
    if (windowManager && isLiveWindow(windowManager.mainWindow)) {
      // Check if the focused window is the dictation window
      if (window === windowManager.mainWindow) {
        windowManager.enforceMainWindowOnTop();
      }
    }

    // Control panel doesn't need any special handling on focus
    // It should behave like a normal window
  });

  app.on("activate", () => {
    // On macOS, re-create windows when dock icon is clicked
    if (BrowserWindow.getAllWindows().length === 0) {
      if (windowManager) {
        windowManager.createMainWindow();
        windowManager.createControlPanelWindow();
      }
    } else {
      // Show control panel when dock icon is clicked (most common user action)
      if (windowManager && isLiveWindow(windowManager.controlPanelWindow)) {
        // Ensure dock icon is visible when control panel opens
        if (process.platform === "darwin" && app.dock) {
          app.dock.show();
        }
        if (windowManager.controlPanelWindow.isMinimized()) {
          windowManager.controlPanelWindow.restore();
        }
        windowManager.controlPanelWindow.show();
        windowManager.controlPanelWindow.focus();
      } else if (windowManager) {
        // If control panel doesn't exist, create it
        windowManager.createControlPanelWindow();
      }

      // Ensure dictation panel maintains its always-on-top status
      if (windowManager && isLiveWindow(windowManager.mainWindow)) {
        windowManager.enforceMainWindowOnTop();
      }
    }
  });

  // A second quit while the first is draining must wait for the same writes.
  let drainingForQuit = false;
  let readyToQuit = false;
  app.on("before-quit", (event) => {
    // The updater emits a bare event before closing its windows.
    if (!event || readyToQuit) return;
    const panel = windowManager?.controlPanelWindow;
    const recording = ipcHandlers?.isMeetingRecording();
    if (!drainingForQuit && !recording && !isLiveWindow(panel)) return;
    event.preventDefault();
    if (drainingForQuit) return;
    drainingForQuit = true;
    const finishQuit = async () => {
      if (recording) {
        // Keep the existing upper bound for an unresponsive transcription engine.
        const timeout = new Promise((resolve) => setTimeout(resolve, 20_000).unref());
        await Promise.race([ipcHandlers.stopMeetingTranscription(), timeout]);
      }
      const { flushNoteDrafts } = require("./src/helpers/noteDraftQuit");
      if (!(await flushNoteDrafts(panel, ipcMain))) {
        const { response } = await dialog.showMessageBox({
          type: "warning",
          message: i18nMain.t("notes.editor.saveFailed"),
          buttons: [i18nMain.t("titleBar.cancel"), i18nMain.t("notes.editor.quitWithoutSaving")],
          defaultId: 0,
          cancelId: 0,
        });
        if (response !== 1) {
          if (isLiveWindow(panel)) panel.show();
          return;
        }
      }
      readyToQuit = true;
      app.quit();
    };
    finishQuit().catch((error) => {
      debugLogger.error("Failed to finish pending saves before quitting", { error: error.message });
    }).finally(() => {
      drainingForQuit = false;
      if (!readyToQuit && windowManager) windowManager.isQuitting = false;
    });
  });

  app.on("will-quit", () => {
    // WhisperWoof: Flush vocabulary cache to disk
    try {
      const { flushToDisk } = require("./src/whisperwoof/bridge/vocabulary");
      flushToDisk();
    } catch { /* */ }

    // WhisperWoof: Shutdown WhisperWoof subsystems
    const { shutdownWhisperWoof } = require("./src/whisperwoof/bridge/app-init");
    shutdownWhisperWoof().catch(() => {});

    if (authBridgeServer) {
      authBridgeServer.close();
      authBridgeServer = null;
    }
    if (windowManager && isLiveWindow(windowManager.agentWindow)) {
      windowManager.agentWindow.destroy();
    }
    if (hotkeyManager) {
      hotkeyManager.unregisterAll();
    } else {
      globalShortcut.unregisterAll();
    }
    if (globeKeyManager) {
      globeKeyManager.stop();
    }
    if (windowsKeyManager) {
      windowsKeyManager.stop();
    }
    if (meetingDetectionEngine) {
      meetingDetectionEngine.stop();
    }
    if (googleCalendarManager) {
      googleCalendarManager.stop();
    }
    if (audioTapManager) {
      audioTapManager.stop().catch(() => {});
    }
    if (ipcHandlers) {
      ipcHandlers._cleanupTextEditMonitor();
      ipcHandlers.shutdownLocalMeeting().catch(() => {});
    }
    if (textEditMonitor) {
      textEditMonitor.stopMonitoring();
    }
    if (updateManager) {
      updateManager.cleanup();
    }
    // Stop whisper server if running
    if (whisperManager) {
      whisperManager.stopServer().catch(() => {});
    }
    // Stop parakeet WS server if running
    if (parakeetManager) {
      parakeetManager.stopServer().catch(() => {});
    }
    // Stop llama-server if running
    const modelManager = require("./src/helpers/modelManagerBridge").default;
    modelManager.stopServer().catch(() => {});
  });
}
