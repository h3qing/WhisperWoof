import { expect, it } from "vitest";
import { stopTime } from "./stop-time";

it("accounts for queued IPC without comparing process-local timestamps", () => {
  expect(stopTime(10045, 10, 60, 10000)).toBe(45);
});
it("ignores stale, missing or inconsistent main-process timestamps", () => {
  for (const at of [undefined, 10003, 10100, NaN]) {
    expect(stopTime(at, 10, 60, 10000)).toBe(60);
  }
});
