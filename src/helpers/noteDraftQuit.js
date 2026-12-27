const { randomUUID } = require("crypto");

// Wait for the control panel's outstanding writes, including drafts from
// inactive tabs. Only the matching window and request can acknowledge them.
function flushNoteDrafts(panel, ipcMain, timeoutMs = 4000) {
  if (!panel || panel.isDestroyed()) return Promise.resolve(true);
  const contents = panel.webContents;
  if (!contents || contents.isDestroyed()) return Promise.resolve(true);
  const request = randomUUID();
  return new Promise((resolve) => {
    const finish = (ok) => {
      clearTimeout(timer);
      ipcMain.removeListener("note-drafts-flushed", onResult);
      contents.removeListener("destroyed", onGone);
      resolve(ok);
    };
    const onResult = (event, id, ok) => {
      if (event.sender === contents && id === request) finish(ok === true);
    };
    const onGone = () => finish(false);
    const timer = setTimeout(onGone, timeoutMs);
    ipcMain.on("note-drafts-flushed", onResult);
    contents.on("destroyed", onGone);
    try {
      contents.send("flush-note-drafts", request);
    } catch {
      finish(false);
    }
  });
}

module.exports = { flushNoteDrafts };
