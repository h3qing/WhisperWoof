import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { parse } from "yaml";

const require = createRequire(import.meta.url);
const { verifyEngines } = require("../../../../scripts/smoke-macos-zip.js");

const workflow = (file: string) =>
  parse(fs.readFileSync(new URL("../../../../.github/workflows/" + file, import.meta.url), "utf8"));
const release = workflow("release.yml").jobs;
const ci = workflow("ci.yml");

describe("release gates", () => {
  it("requires the local reusable workflow to succeed on the release commit", () => {
    expect(ci.on).toHaveProperty("workflow_call");
    expect(release.quality.uses).toBe("./.github/workflows/ci.yml");
    expect(release.release.needs).toContain("quality");
    expect(release.release.if).toContain("needs.quality.result == 'success'");
    for (const job of [ci.jobs.test, ci.jobs.lint, release.release]) {
      // No ref override: checkout uses the event commit, even for a manual release.
      expect(job.steps[0].uses).toMatch(/^actions\/checkout@/);
      expect(job.steps[0].with?.ref).toBeUndefined();
      expect(job["continue-on-error"]).toBeFalsy();
    }
  });

  it.each([
    ["test", "npx vitest run"],
    ["test", "cd src && npx vite build"],
    ["lint", "cd src && npx tsc --noEmit"],
  ])("keeps failures blocking in %s for %s", (key, run) => {
    const job = ci.jobs[key];
    expect(job.if).toBeUndefined();
    const step = job.steps.find((item) => item.run === run);
    expect(step).toBeDefined();
    expect(step.if).toBeUndefined();
    expect(step["continue-on-error"]).toBeFalsy();
  });

  it("checks the packaged ZIP before publishing or uploading", () => {
    for (const job of [release.release, ci.jobs["build-mac"]]) {
      const gate = job.steps.findIndex(
        (step) => step.run === "node scripts/smoke-macos-zip.js dist/*-arm64-mac.zip"
      );
      expect(gate).toBeGreaterThan(
        job.steps.findLastIndex((step) => step.run?.includes("electron-builder"))
      );
      expect(job.steps[gate].if).toBeUndefined();
      expect(job.steps[gate]["continue-on-error"]).toBeFalsy();
      const publish = job.steps.findIndex((step) =>
        /action-gh-release|upload-artifact/.test(step.uses)
      );
      expect(publish).toBeGreaterThan(gate);
      expect(job.steps[publish].if).toBeUndefined();
    }
  });
});

describe("packaged engine smoke test", () => {
  let bin: string;
  const llama = "llama-server-darwin-arm64";
  const fallback = { ALLOW_MISSING_SHERPA: "1", ALLOW_MISSING_WHISPER: "1" };
  const add = (name: string) => fs.writeFileSync(path.join(bin, name), "", { mode: 0o755 });

  beforeEach(() => {
    bin = fs.mkdtempSync(path.join(os.tmpdir(), "ww-smoke-test-"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(bin, { recursive: true, force: true });
  });

  it("rejects a missing llama-server even if both other downloads failed", () => {
    expect(() => verifyEngines(bin, fallback, vi.fn())).toThrow(llama);
  });

  it("requires the optional engines unless runtime fallback was explicitly enabled", () => {
    add(llama);
    expect(() => verifyEngines(bin, {}, vi.fn())).toThrow("whisper-server");
    expect(() => verifyEngines(bin, { ALLOW_MISSING_WHISPER: "1" }, vi.fn())).toThrow(
      "sherpa-onnx"
    );
    const run = vi.fn();
    verifyEngines(bin, fallback, run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(path.join(bin, llama), ["--help"], expect.anything());
  });

  it("fails on a broken bundled binary even when runtime fallback is enabled", () => {
    add(llama);
    add("whisper-server-darwin-arm64");
    const run = vi
      .fn()
      .mockReturnValueOnce("")
      .mockImplementation(() => {
        throw new Error("missing dylib");
      });
    expect(() => verifyEngines(bin, fallback, run)).toThrow("missing dylib");
  });
});
