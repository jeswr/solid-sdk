#!/usr/bin/env node
// AUTHORED-BY Claude Opus 5.5
// Rewrites <package>/test/durations.json, the measured seconds per test file that a
// package's vitest.sequencer.ts uses to balance and order CI shards (apps/suite). The
// durations never decide a result, only which shard runs a file and when.
//
// Usage: node scripts/record-test-durations.mjs <package-dir> <input>...
// Each input is a Vitest JSON report (`vitest run --reporter=json --outputFile=<file>`, or
// `vitest --merge-reports --reporter=json` over the gate's suite-blob-* artifacts) or a
// gate job log (`gh api repos/<owner>/<repo>/actions/jobs/<id>/logs`), whose default
// reporter prints one line per file. With several inputs a file takes the median of its
// measurements. Files no input measured keep their value; files that no longer exist are
// dropped.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colour codes
const ANSI = /\u001b\[[0-9;]*m/g;
const LOG_LINE =
  /^\S*\s*[✓↓×❯]\s+(\S+\.test\.(?:ts|tsx|mts|js|mjs))\s+\(\d+ tests?[^)]*\)\s*(\d+)ms/;

/** Per-file seconds from one input's text: a Vitest JSON report or a job log. */
export function measure(text, packageDir) {
  const found = new Map();
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{")) {
    for (const result of JSON.parse(trimmed).testResults ?? [])
      found.set(
        relative(packageDir, result.name).split("\\").join("/"),
        (result.endTime - result.startTime) / 1000,
      );
    return found;
  }
  for (const raw of text.split("\n")) {
    const match = LOG_LINE.exec(raw.replace(ANSI, "").trim());
    if (match) found.set(match[1], Number(match[2]) / 1000);
  }
  return found;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The updated durations document. */
export function record(current, measurements, exists) {
  const samples = new Map();
  for (const found of measurements)
    for (const [path, seconds] of found) samples.set(path, [...(samples.get(path) ?? []), seconds]);
  const files = { ...current.files };
  for (const [path, values] of samples) files[path] = Math.round(median(values) * 10) / 10;
  const kept = Object.entries(files)
    .filter(([path]) => exists(path))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { ...current, files: Object.fromEntries(kept) };
}

function main() {
  const [packageArg, ...inputs] = process.argv.slice(2);
  if (!packageArg || inputs.length === 0)
    throw new Error("usage: record-test-durations.mjs <package-dir> <report-or-log>...");
  const packageDir = join(process.cwd(), packageArg);
  const target = join(packageDir, "test/durations.json");
  const current = JSON.parse(readFileSync(target, "utf8"));
  const measurements = inputs.map((input) => measure(readFileSync(input, "utf8"), packageDir));
  const next = record(current, measurements, (path) => existsSync(join(packageDir, path)));
  writeFileSync(target, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`${Object.keys(next.files).length} files in ${relative(process.cwd(), target)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
