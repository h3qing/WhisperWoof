import { describe, it, expect } from "vitest";
import { isPermissionProblem, meetingIssueMessageKey, type MeetingIssue } from "./meeting-issue";

const issue = (over: Partial<MeetingIssue>): MeetingIssue => ({
  kind: "startFailed",
  detail: "boom",
  fatal: true,
  ...over,
});

describe("isPermissionProblem", () => {
  it("knows the system audio helper's and the browser's permission codes", () => {
    expect(isPermissionProblem("permission_denied", "x")).toBe(true);
    expect(isPermissionProblem("NotAllowedError", "x")).toBe(true);
    expect(isPermissionProblem("SecurityError", "x")).toBe(true);
  });

  it("reads the text when there is no code (the tap's 3 second timeout is a permission prompt nobody answered)", () => {
    expect(
      isPermissionProblem(
        null,
        "Timed out starting macOS audio tap. Check System Audio permissions."
      )
    ).toBe(true);
    expect(isPermissionProblem(undefined, "Permission denied")).toBe(true);
  });

  it("is false for other failures", () => {
    expect(
      isPermissionProblem(null, "macOS audio tap exited before start (code 1, signal null).")
    ).toBe(false);
    expect(isPermissionProblem("NotFoundError", "Requested device not found")).toBe(false);
  });
});

describe("meetingIssueMessageKey", () => {
  it("tells the user where to allow system audio when macOS blocked it", () => {
    expect(
      meetingIssueMessageKey(
        issue({ kind: "systemAudioFailed", code: "permission_denied", fatal: false })
      )
    ).toBe("systemAudioPermission");
    expect(
      meetingIssueMessageKey(
        issue({ kind: "systemAudioFailed", detail: "tap exited", fatal: false })
      )
    ).toBe("systemAudioFailed");
  });

  it("separates a blocked mic from a mic that is just not there", () => {
    expect(
      meetingIssueMessageKey(
        issue({ kind: "micUnavailable", code: "NotAllowedError", fatal: false })
      )
    ).toBe("micBlocked");
    expect(
      meetingIssueMessageKey(issue({ kind: "micUnavailable", code: "NotFoundError", fatal: false }))
    ).toBe("micUnavailable");
  });

  it("points at Privacy settings when neither source could start because of permissions", () => {
    expect(
      meetingIssueMessageKey(issue({ kind: "noAudioSource", code: "permission_denied" }))
    ).toBe("noAudioSourcePermission");
    expect(meetingIssueMessageKey(issue({ kind: "noAudioSource", detail: "no devices" }))).toBe(
      "noAudioSource"
    );
  });

  it("shows the real message for any other failed start", () => {
    expect(
      meetingIssueMessageKey(issue({ kind: "startFailed", detail: "Unlock WhisperWoof" }))
    ).toBe("startFailed");
  });
});
