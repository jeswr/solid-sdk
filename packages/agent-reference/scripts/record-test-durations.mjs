#!/usr/bin/env node
// AUTHORED-BY Claude Opus 5.5
// Rewrites test/durations.json from a Vitest JSON report:
//   npx vitest run --reporter=json --outputFile=/tmp/report.json
//   node scripts/record-test-durations.mjs /tmp/report.json
// The durations only balance CI shards (vitest.sequencer.ts); they never decide a result.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { relative } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = new URL("../test/durations.json", import.meta.url);
const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
const current = JSON.parse(readFileSync(target, "utf8"));
const files = { ...current.files };
for (const result of report.testResults) {
  const path = relative(root, result.name).split("\\").join("/");
  files[path] = Math.max(1, Math.round((result.endTime - result.startTime) / 1000));
}
current.files = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(target, `${JSON.stringify(current, null, 2)}\n`);
