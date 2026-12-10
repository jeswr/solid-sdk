#!/usr/bin/env node
// AUTHORED-BY Claude Opus 5.5
// Regenerates every trace: scripts/generate-traces.mjs, then scripts/run-scenarios.mjs.
//
//   node scripts/traces.mjs           the `traces` task. On a CI shard
//                                     (AGENT_REFERENCE_SHARD=<index>/<count>) it does
//                                     nothing: the shard's test task decides.
//   node scripts/traces.mjs --shard   the first step of `test`. Unsharded it does nothing
//                                     (the `traces` task ran); on a shard it regenerates
//                                     when the shard runs a test file that reads the
//                                     artefacts (scripts/test-shards.mjs).
// The decision lives in the test task because the plan reads the test files, which the test
// task's Turbo hash covers and the traces task's need not.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { execFileSync } from "child_process";
import {
  generatedReaders,
  parseShard,
  regenerates,
  restoreGenerated,
  root,
} from "./test-shards.mjs";

const shard = parseShard(process.env.AGENT_REFERENCE_SHARD);
const step = process.argv.includes("--shard");
// A killed run may have left the artefacts withheld; never regenerate beside them.
restoreGenerated();
if (shard && !step) {
  console.log(
    `Shard ${shard.index}/${shard.count}: the test task regenerates the traces if its files read them.`,
  );
  process.exit(0);
}
if (!shard && step) process.exit(0);
if (shard) {
  if (!regenerates(shard)) {
    console.log(
      `Shard ${shard.index}/${shard.count} runs no test file that reads the regenerated artefacts; regeneration skipped, and they are withheld while its tests run.`,
    );
    process.exit(0);
  }
  console.log(
    `Shard ${shard.index}/${shard.count} regenerates the traces for ${generatedReaders(shard).length} test files.`,
  );
}
for (const script of ["scripts/generate-traces.mjs", "scripts/run-scenarios.mjs"])
  execFileSync(process.execPath, [script], { cwd: root, stdio: "inherit" });
