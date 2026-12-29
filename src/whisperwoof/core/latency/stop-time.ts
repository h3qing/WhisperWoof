// Main and the overlay have different monotonic clock origins. Convert the
// IPC timestamp once, then measure all durations on the renderer's clock.
export function stopTime(
  sentAt?: number,
  hotkey?: number,
  now = performance.now(),
  origin = performance.timeOrigin
): number {
  if (typeof sentAt !== "number") return now;
  const stop = sentAt - origin;
  return stop >= (hotkey ?? 0) && stop <= now ? stop : now;
}
