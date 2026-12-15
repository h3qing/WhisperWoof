// The main process reports a missing bundled llama-server as plain text over
// IPC (see ModelError LLAMASERVER_NOT_FOUND in modelManagerBridge.js), so the
// renderer can only recognize it by message.
const LOCAL_ENGINE_MISSING_PATTERN = /llama-server binary not found/i;

export function isLocalEngineMissingError(message: string | null | undefined): boolean {
  return !!message && LOCAL_ENGINE_MISSING_PATTERN.test(message);
}
