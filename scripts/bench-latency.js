#!/usr/bin/env node
/**
 * npm run bench:latency -- [--last N | --all] [--json] [--db PATH]
 *
 * Read-only summary of retained dictations (default: latest 100). A successful
 * paste means the paste command finished, not that the target app drew a glyph.
 * Older builds recorded pasteEnd even on failure, so those timings cannot serve
 * as a baseline. No text, identifiers or individual timestamps are reported.
 */
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const BUDGET_MS = 500; // Kept in sync with latency/types.ts by the bench tests.
const COLD_THRESHOLD_MS = 200;

function getDbPath() {
  const home = os.homedir();
  const root =
    process.platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : process.platform === "win32"
        ? process.env.APPDATA
        : process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  if (!root) return null;
  // Preserve the development-first order. --db selects a specific profile.
  for (const name of ["WhisperWoof-development", "WhisperWoof", "whisperwoof"]) {
    for (const file of ["transcriptions-dev.db", "transcriptions.db"]) {
      const candidate = path.join(root, name, file);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function stats(values) {
  const sorted = values.sort((a, b) => a - b);
  const count = sorted.length;
  const percentile = (p) => sorted[Math.ceil((p / 100) * count) - 1] ?? null;
  return {
    count,
    min: sorted[0] ?? null,
    max: sorted[count - 1] ?? null,
    mean: count ? Math.round(sorted.reduce((sum, x) => sum + x, 0) / count) : null,
    p50: percentile(50),
    p90: percentile(90),
    p95: percentile(95),
    p99: percentile(99),
  };
}

const valid = (value) => Number.isSafeInteger(value) && value >= 0;

function summarize(db, limit = 100) {
  // Apply the window to dictations, before filtering outcomes. Clipboard activity
  // and typed commands must not displace dictations or distort failure counts.
  const rows = db
    .prepare(
      `
    SELECT CASE WHEN json_valid(metadata)
      THEN json_extract(metadata, '$.delivery', '$.timings') END AS sample
    FROM bf_entries
    WHERE source = 'voice' AND hotkey_used IS NOT 'Cmd+K'
    ORDER BY created_at DESC, rowid DESC LIMIT ?
  `
    )
    .iterate(limit);

  let examined = 0;
  const excluded = { legacy: 0, failed: 0, otherDelivery: 0, invalid: 0 };
  const durations = {
    perceived: [],
    stt: [],
    polish: [],
    paste: [],
    total: [],
    startup: [],
    micAcquire: [],
  };
  const setup = [];
  for (const { sample } of rows) {
    examined++;
    const [delivery, timings] = sample ? JSON.parse(sample) : [];
    if (delivery === "failed") excluded.failed++;
    else if (["copied", "saved", "transcribed"].includes(delivery)) excluded.otherDelivery++;
    else if (delivery == null && timings) excluded.legacy++;
    else if (delivery !== "pasted" || !valid(timings?.perceivedMs)) excluded.invalid++;
    else {
      for (const [stage, values] of Object.entries(durations)) {
        const value = timings[stage + "Ms"];
        if (valid(value)) values.push(value);
      }
      const { startupMs, micAcquireMs } = timings;
      if (valid(startupMs) && valid(micAcquireMs) && startupMs >= micAcquireMs) {
        setup.push(startupMs - micAcquireMs);
      }
    }
  }

  const totalCaptures = durations.perceived.length;
  const overBudget = durations.perceived.filter((v) => v > BUDGET_MS).length;
  return {
    examined,
    excluded,
    totalCaptures,
    budgetMs: BUDGET_MS,
    overBudget,
    overBudgetPct: totalCaptures ? Number(((100 * overBudget) / totalCaptures).toFixed(2)) : null,
    ...Object.fromEntries(Object.entries(durations).map(([key, values]) => [key, stats(values)])),
    withStartupData: durations.startup.length,
    withMicAcquireData: durations.micAcquire.length,
    pipelineSetup: stats(setup),
    coldStarts: stats(durations.micAcquire.filter((v) => v >= COLD_THRESHOLD_MS)),
    warmStarts: stats(durations.micAcquire.filter((v) => v < COLD_THRESHOLD_MS)),
  };
}

function formatReport(report) {
  const { examined, totalCaptures, excluded, budgetMs, overBudget, overBudgetPct } = report;
  const lines = [
    "WhisperWoof · Stop to paste command completion",
    `${totalCaptures} measured pastes from ${examined} retained dictations`,
    `Excluded: ${excluded.failed} failed, ${excluded.otherDelivery} other routes, ${excluded.legacy} legacy (unverified), ${excluded.invalid} invalid or missing`,
  ];
  if (!totalCaptures) {
    lines.push("No confirmed paste timings available. Budget not evaluated.");
    return lines.join("\n");
  }
  lines.push(`Above ${budgetMs} ms: ${overBudget}/${totalCaptures} (${overBudgetPct}%)`, "");
  for (const [key, label] of Object.entries({
    perceived: "Stop → paste",
    stt: "Recognition",
    polish: "Polish (when used)",
    paste: "Paste dispatch",
    total: "Full capture",
    startup: "Button → ready",
    micAcquire: "Mic acquisition",
    coldStarts: "Mic ≥200 ms",
    warmStarts: "Mic <200 ms",
    pipelineSetup: "Pipeline setup",
  })) {
    const { count, p50, p95 } = report[key];
    const metrics = count ? `n=${count}   p50=${p50} ms   p95=${p95} ms` : "no samples";
    lines.push(label.padEnd(22) + metrics);
  }
  return lines.join("\n");
}

function readReport(file, limit) {
  if (!file) throw new Error("No local history database found. Specify --db PATH.");
  const vault = path.join(path.dirname(file), "vault");
  const markers = ["vault.json", "vault.json.bak", "vault.next.json", "migration.json"];
  if (markers.some((name) => fs.existsSync(path.join(vault, name)))) {
    throw new Error("This tool does not open vault-protected profiles.");
  }
  const Database = require("better-sqlite3-multiple-ciphers");
  let db;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    db.pragma("temp_store = MEMORY");
    return summarize(db, limit);
  } catch {
    throw new Error(
      "Cannot read local history. Check the database and schema. Encrypted databases are unsupported."
    );
  } finally {
    db?.close();
  }
}

function main(args) {
  let limit;
  let file;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--json") json = true;
    else if (arg === "--all" && limit === undefined) limit = -1;
    else if (
      arg === "--last" &&
      limit === undefined &&
      /^[1-9]\d*$/.test(args[i + 1]) &&
      Number.isSafeInteger(Number(args[i + 1]))
    ) {
      limit = Number(args[++i]);
    } else if (arg === "--db" && !file && args[i + 1] && !args[i + 1].startsWith("--")) {
      file = path.resolve(args[++i]);
    } else {
      throw new Error("Usage: npm run bench:latency -- [--last N | --all] [--json] [--db PATH]");
    }
  }
  const report = readReport(file ?? getDbPath(), limit);
  console.log(json ? JSON.stringify(report, null, 2) : formatReport(report));
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { summarize, formatReport, readReport };
