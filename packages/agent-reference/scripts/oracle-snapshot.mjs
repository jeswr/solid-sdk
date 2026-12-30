#!/usr/bin/env node
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdirSync, readFileSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";

export function decisionsOf(trace) {
  return trace.events.map((event) => ({
    agent: event.agent,
    part: event.part,
    kind: event.kind,
    ...(event.check === undefined ? {} : { check: event.check }),
    ...(event.verdict === undefined ? {} : { verdict: event.verdict }),
    ...(event.reason === undefined ? {} : { reason: event.reason }),
    ...(event.outcome === undefined ? {} : { outcome: event.outcome }),
  }));
}

// test/example-runs.test.ts and the reviewed outlines cover these scenarios.
const exampleRuns = new Set([
  "change-approval",
  "change-not-carried-out",
  "mortgage-discovery-mismatch",
  "mortgage-key-rotation",
  "mortgage-reply-correlation",
  "mortgage-tool-error",
  "mortgage-trust-root",
  "payment-over-task-budget",
  "repair-reply",
]);

export function inDecisionOracle(scenario, path) {
  if (exampleRuns.has(scenario)) return false;
  // The named approver tests cover the two paths introduced after the pre-RDF snapshot.
  if (scenario === "named-approver") return false;
  // The record policy scenario test covers its path, which is also newer than the snapshot.
  if (scenario === "record-policy") return false;
  // The mandate status scenario test covers the paths with a signed status answer.
  if (scenario === "mortgage-status-answer") return false;
  // The mortgage suite scenario test covers the subject-scoped payroll branch.
  return scenario !== "mortgage-income-answer" || path !== "query-about-second-person";
}

export function snapshot(root) {
  const manifest = JSON.parse(readFileSync(new URL("scenario-runs.json", root), "utf8"));
  const oracle = {};
  for (const row of manifest.paths) {
    // The pre-RDF oracle covers the default configuration and predates the ZK proof methods.
    if (row.status === "blocked" || row.configuration || !inDecisionOracle(row.scenario, row.path))
      continue;
    // Only the branch changes and required methods matter here, independently of the envelope.
    const { branches, requiredMethods } = JSON.parse(
      readFileSync(new URL(`scenarios/${row.scenario}.json`, root), "utf8"),
    );
    const branch = branches.find((branch) => branch.id === row.path);
    const methods = branch?.change.requiredMethods ?? requiredMethods ?? [];
    if (methods.some((method) => method !== "sparq-aggregate/1")) continue;
    oracle[`${row.scenario}/${row.path}`] = decisionsOf(
      JSON.parse(readFileSync(new URL(`traces/${row.trace}`, root), "utf8")),
    );
  }
  return oracle;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL("../", import.meta.url);
  const output = new URL(process.argv[2] ?? "test/oracle/pre-rdf.json", root);
  mkdirSync(new URL(".", output), { recursive: true });
  const result = snapshot(root);
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`Captured ${Object.keys(result).length} executable paths`);
}
