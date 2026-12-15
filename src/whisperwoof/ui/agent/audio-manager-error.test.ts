import { describe, it, expect } from "vitest";
import { formatAudioManagerError } from "./audio-manager-error";

describe("formatAudioManagerError", () => {
  it("joins the title and description audioManager actually sends", () => {
    expect(
      formatAudioManagerError({
        title: "Microphone Access Denied",
        description: "Please grant microphone permission in your system settings and try again.",
      })
    ).toBe(
      "Microphone Access Denied: Please grant microphone permission in your system settings and try again."
    );
  });

  it("does not fall back to Transcription failed when a title is present", () => {
    expect(
      formatAudioManagerError({ title: "No Microphone Found", description: "Connect one." })
    ).toBe("No Microphone Found: Connect one.");
    expect(formatAudioManagerError({ message: "only message" })).toBe("only message");
    expect(formatAudioManagerError("plain")).toBe("plain");
    expect(formatAudioManagerError(undefined)).toBe("Transcription failed");
  });
});
