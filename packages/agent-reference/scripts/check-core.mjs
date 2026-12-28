#!/usr/bin/env node
// AUTHORED-BY Claude Opus 5.6
// Reports how far the runs support a claim to Answerable Core alone (conformance document,
// section 2.1). It writes nothing and makes no claim.
//
//   node scripts/check-core.mjs            the committed traces: what a projection lacks, and
//                                          the reasons against the reviewed sets
//   node scripts/check-core.mjs --records  runs the reviewed scenarios again and checks each
//                                          agent's whole record, which a trace does not hold
//   --trace=<file>                         prints the projection of one committed trace
//   --record=<file>                        checks the record of another implementation, given as
//                                          a JSON file in the CoreRecord form of core-record.ts
//
// Exits 1 when a run gives a reason outside its reviewed set, or a reviewed subject is absent.
// The other findings are gaps in the trace format or the engine and do not fail the command.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import {
  checkPermittedReasons,
  PROJECTION_GAPS,
  projectCore,
} from "../dist/engine/core-projection.js";
import { checkCoreRecord, RECORD_CLAUSES, verifyCoreRecord } from "../dist/engine/core-record.js";
import { loadCase } from "../dist/engine/load.js";
import { runScenario } from "../dist/engine/run.js";
import { expandTrace } from "../dist/trace/compact.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const reviewed = JSON.parse(
  readFileSync(join(root, "conformance/core-permitted-reasons.json"), "utf8"),
);
const tally = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
// The linked store entries sit in a table beside the trace. A projection does not use them.
const readTrace = (file) => {
  const trace = JSON.parse(readFileSync(join(root, "traces", file), "utf8"));
  return trace.schema === "agent-trace/0.2" ? expandTrace(trace) : trace;
};
const wrong = [];

/** Compares a baseline main path with the reviewed sets. Branches are not reviewed. */
function reasonsOf(projection, label) {
  const findings = checkPermittedReasons(projection, reviewed);
  for (const { subject, at, code, problem } of findings ?? []) {
    console.log(`  ${label}: ${subject} ${at} ${code ?? ""}: ${problem}`);
    wrong.push(label);
  }
  return findings;
}

const option = (name) =>
  process.argv.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
const wanted = option("--trace");
const foreign = option("--record");
if (wanted) {
  console.log(JSON.stringify(projectCore(readTrace(wanted)), null, 2));
} else if (foreign) {
  const report = checkCoreRecord(JSON.parse(readFileSync(foreign, "utf8")));
  console.log(JSON.stringify(report, null, 2));
} else if (process.argv.includes("--records")) {
  const problems = new Map();
  for (const { scenario: id } of reviewed.scenarios) {
    const loaded = loadCase(root, id);
    const paths = await runScenario(loaded.profile, loaded.scenario, {
      compare: false,
      collectRecords: true,
    });
    const main = paths.find((path) => path.pathKind === "main");
    if (!main?.trace) throw new Error(`${id} has no main path: ${main?.blocked}`);
    reasonsOf(projectCore(main.trace), id);
    for (const [agent, { entries, head }] of main.records) {
      const { clauses, findings } = verifyCoreRecord(entries, head);
      console.log(
        `${id} ${agent}: ${entries.length} entries; ${RECORD_CLAUSES.map((c) => `${c} ${clauses[c]}`).join(", ")}`,
      );
      for (const f of findings)
        tally(
          problems,
          `${f.clause} ${f.problem} (${f.type ?? "chain"})${f.problem === "field-missing" ? `: ${f.detail}` : ""}`,
        );
    }
  }
  console.log("Findings:");
  for (const [problem, count] of [...problems].sort()) console.log(`  ${count} ${problem}`);
} else {
  const files = readdirSync(join(root, "traces"))
    .filter((name) => name.endsWith(".json") && name !== "index.json")
    .sort();
  const withGap = new Map();
  const unshown = new Map();
  let clear = 0;
  let matched = 0;
  for (const file of files) {
    const projection = projectCore(readTrace(file));
    const gaps = new Set(projection.gaps.map((entry) => entry.gap));
    if (!gaps.size) clear++;
    for (const gap of gaps) tally(withGap, gap);
    for (const reason of projection.reasons)
      if (!reason.notEstablished.includes(reason.code)) tally(unshown, `${reason.code} ${file}`);
    const isReviewed = reviewed.scenarios.some(
      (s) => file === `${s.scenario}--${s.configuration}.json`,
    );
    if (isReviewed && reasonsOf(projection, file)?.length === 0) matched++;
  }
  console.log(
    `${files.length} traces. No trace carries whole records, so none is evidence for a claim to Core alone.`,
  );
  console.log(`${clear} have nothing else missing. Traces with each other gap:`);
  for (const gap of PROJECTION_GAPS) console.log(`  ${withGap.get(gap) ?? 0} ${gap}`);
  console.log(
    `${matched} of ${reviewed.scenarios.length} reviewed scenarios give only permitted reasons.`,
  );
  console.log("Reasons given where no check in the trace shows the question as open:");
  for (const [reason, count] of [...unshown].sort()) console.log(`  ${count} ${reason}`);
}
if (wrong.length) process.exitCode = 1;
