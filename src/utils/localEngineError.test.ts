import { describe, it, expect } from "vitest";
import { isLocalEngineMissingError } from "./localEngineError";

describe("isLocalEngineMissingError", () => {
  it("recognizes the message the main process sends for a missing llama-server", () => {
    expect(
      isLocalEngineMissingError(
        "llama-server binary not found. Please ensure the app is installed correctly."
      )
    ).toBe(true);
    expect(isLocalEngineMissingError("Error: llama-server binary not found")).toBe(true);
  });

  it("ignores other errors and empty input", () => {
    expect(isLocalEngineMissingError("Model file not found: /x/y.gguf")).toBe(false);
    expect(isLocalEngineMissingError("")).toBe(false);
    expect(isLocalEngineMissingError(undefined)).toBe(false);
  });
});
