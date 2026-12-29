import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { PERCEIVED_LATENCY_BUDGET_MS } from "./types";

const Database = require("better-sqlite3-multiple-ciphers");
const { summarize, formatReport, readReport } = require("../../../../scripts/bench-latency.js");

// No raw_text or polished columns: the query must work without either one.
function fixture(file = ":memory:") {
  const db = new Database(file);
  db.exec(
    "CREATE TABLE bf_entries (source TEXT, hotkey_used TEXT, created_at TEXT, metadata TEXT)"
  );
  return db;
}

describe("retained dictation latency", () => {
  let db: ReturnType<typeof fixture>;
  beforeEach(() => {
    db = fixture();
  });
  afterEach(() => db.close());

  function add(metadata: unknown, source = "voice", key: string | null = "Fn") {
    db.prepare("INSERT INTO bf_entries VALUES (?, ?, ?, ?)").run(
      source,
      key,
      "2026-11-12T12:00:00Z",
      typeof metadata === "string" ? metadata : JSON.stringify(metadata)
    );
  }

  it("uses nearest-rank percentiles, includes 500 ms and measures optional stages separately", () => {
    for (let i = 1; i <= 20; i++) {
      add({
        delivery: "pasted",
        timings: {
          perceivedMs: 400 + 10 * i,
          sttMs: 260,
          pasteMs: 0,
          polishMs: i <= 5 ? 80 : null,
          startupMs: 240,
          micAcquireMs: i <= 10 ? 200 : 100,
        },
      });
    }
    const result = summarize(db);
    expect(result).toMatchObject({
      totalCaptures: 20,
      budgetMs: PERCEIVED_LATENCY_BUDGET_MS,
      overBudget: 10,
      overBudgetPct: 50,
      perceived: { p50: 500, p95: 590 },
      stt: { count: 20, p50: 260 },
      paste: { count: 20, p50: 0 },
      polish: { count: 5, p95: 80 },
      pipelineSetup: { count: 20, p50: 40 },
      warmStarts: { count: 10 },
      coldStarts: { count: 10 },
    });
    expect(formatReport(result)).toContain("Above 500 ms: 10/20 (50%)");
  });

  it("counts failed attempts, legacy timings and non-paste outcomes outside the budget", () => {
    const timings = { perceivedMs: 9000, polishMs: 8000 };
    for (const delivery of ["failed", "saved", "copied", "transcribed", undefined]) {
      add({ delivery, timings });
    }
    add({
      delivery: "pasted",
      timings: { perceivedMs: 250, pasteMs: "oops", sttMs: -5 },
      project: "private marker",
    });
    const result = summarize(db);
    expect(result).toMatchObject({
      examined: 6,
      totalCaptures: 1,
      overBudget: 0,
      overBudgetPct: 0,
      excluded: { failed: 1, otherDelivery: 3, legacy: 1, invalid: 0 },
      perceived: { p95: 250 },
      polish: { count: 0 },
      paste: { count: 0 },
      stt: { count: 0 },
    });
    for (const output of [JSON.stringify(result), formatReport(result)]) {
      expect(output).not.toMatch(/private marker|2026-11-12/);
    }
  });

  it("limits to the latest dictations before filtering failed attempts and ignores typed commands", () => {
    const ok = { delivery: "pasted", timings: { perceivedMs: 250 } };
    add(ok);
    add(ok, "voice", null);
    add({ delivery: "failed" });
    add(ok, "voice", "Cmd+K");
    add(ok, "clipboard");
    add(ok, "meeting");
    expect(summarize(db, 2)).toMatchObject({
      examined: 2,
      totalCaptures: 1,
      excluded: { failed: 1 },
    });
    expect(summarize(db, -1)).toMatchObject({ examined: 3, totalCaptures: 2 });
  });

  it("does not claim a passing budget on empty or invalid samples", () => {
    expect(summarize(db).overBudgetPct).toBeNull();
    add("{");
    add(null);
    for (const perceivedMs of [-4, "8", true, null, undefined]) {
      add({ delivery: "pasted", timings: { perceivedMs } });
    }
    const result = summarize(db);
    expect(result).toMatchObject({
      totalCaptures: 0,
      excluded: { invalid: 7 },
      overBudgetPct: null,
      perceived: { count: 0, p50: null, p95: null },
    });
    expect(formatReport(result)).toContain("Budget not evaluated");
  });

  it("runs read-only on an explicit synthetic database, and declines vault profiles", () => {
    const dir = mkdtempSync(join(process.cwd(), ".bench-test-"));
    try {
      const file = join(dir, "test.db");
      fixture(file).close();
      const before = readFileSync(file);
      const run = spawnSync(
        process.execPath,
        ["scripts/bench-latency.js", "--db", file, "--json", "--last", "1"],
        { encoding: "utf8" }
      );
      expect(run.status, run.stderr).toBe(0);
      expect(JSON.parse(run.stdout)).toMatchObject({ examined: 0, overBudgetPct: null });
      expect(readFileSync(file)).toEqual(before);
      mkdirSync(join(dir, "vault"));
      writeFileSync(join(dir, "vault", "vault.json.bak"), "{}");
      expect(() => readReport(file)).toThrow("vault-protected");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
