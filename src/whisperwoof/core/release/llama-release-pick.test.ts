import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";

// llama.cpp flags every build as a prerelease, so GitHub's /releases/latest
// returned an old non-build release (v0.6.0, now v1.1.0) with no binaries.
// The release job swallowed that failure and v2.8.0 / v2.8.1 shipped without
// llama-server, which broke "Generate Notes" for meeting recordings.
const require = createRequire(import.meta.url);
const { pickReleaseWithAsset } = require("../../../../scripts/lib/download-utils.js");

const MAC_ARM64 = /^llama-.*-bin-macos-arm64\.tar\.gz$/;
const rel = (tag: string, names: string[], extra: object = {}) => ({
  tag_name: tag,
  html_url: `https://example.test/${tag}`,
  prerelease: false,
  draft: false,
  assets: names.map((name) => ({ name, browser_download_url: `https://example.test/${name}` })),
  ...extra,
});

describe("pickReleaseWithAsset", () => {
  it("takes the newest prerelease build that has the asset", () => {
    const releases = [
      rel("b2", ["llama-b2-bin-macos-arm64.tar.gz"], { prerelease: true }),
      rel("b1", ["llama-b1-bin-macos-arm64.tar.gz"], { prerelease: true }),
      rel("v1.1.0", ["nightly-tag.txt"]),
    ];
    expect(pickReleaseWithAsset(releases, MAC_ARM64).tag).toBe("b2");
  });

  it("skips releases without a matching asset and drafts", () => {
    const releases = [
      rel("b3", ["llama-b3-bin-macos-arm64.tar.gz"], { prerelease: true, draft: true }),
      rel("b2", ["llama-b2-bin-ubuntu-x64.tar.gz"], { prerelease: true }),
      rel("b1", ["llama-b1-bin-macos-arm64.tar.gz"], { prerelease: true }),
    ];
    const picked = pickReleaseWithAsset(releases, MAC_ARM64);
    expect(picked.tag).toBe("b1");
    expect(picked.assets[0]).toEqual({
      name: "llama-b1-bin-macos-arm64.tar.gz",
      url: "https://example.test/llama-b1-bin-macos-arm64.tar.gz",
    });
  });

  it("can exclude prereleases and returns null when nothing matches", () => {
    const releases = [rel("b1", ["llama-b1-bin-macos-arm64.tar.gz"], { prerelease: true })];
    expect(pickReleaseWithAsset(releases, MAC_ARM64, { includePrerelease: false })).toBeNull();
    expect(pickReleaseWithAsset([], MAC_ARM64)).toBeNull();
    expect(pickReleaseWithAsset(null, MAC_ARM64)).toBeNull();
  });
});
