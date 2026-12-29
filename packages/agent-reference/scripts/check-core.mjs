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
//   --traces=<directory>                   reads the traces from there instead
//   --record=<file>                        checks the record of another implementation, given as
//                                          a JSON file in the CoreRecord form of core-record.ts
//   --decision-semantics                   with --record: every question and outcome needs a run
//
// Exits 1 when a reviewed recording is missing or its file holds another run, when a run gives a
// reason outside its reviewed set or one its trace does not show, or when a reviewed subject is
// absent. A code that the reviewed data lists as not shown is printed with the reason and does not
// fail the command. Neither do the other findings, which are gaps in the trace format or the
// engine. Any file with a member name given twice is refused (CF-14).
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { dirname, join, resolve } from "path";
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
import { readTraceText } from "../dist/trace/compact.js";
import { strictJson } from "../dist/wire/strict-json.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const reviewed = JSON.parse(
  readFileSync(join(root, "conformance/core-permitted-reasons.json"), "utf8"),
);
const tally = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const readJson = (path) => strictJson(readFileSync(path), 1 << 26, 128, 5_000_000);
const option = (name) =>
  process.argv.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
const directory = resolve(option("--traces") ?? join(root, "traces"));
const readTrace = (file) => {
  const path = resolve(directory, file);
  return readTraceText(readFileSync(path), {
    resolveLinkedTable: (reference) => readJson(join(dirname(path), reference)),
  });
};
const wrong = [];

/** Compares the main path of a reviewed recording with its sets. True when nothing is wrong. */
function matches(projection, { scenario, configuration }, label) {
  const report = (problem) => {
    console.log(`  ${label}: ${problem}`);
    wrong.push(label);
    return false;
  };
  if (projection.scenario !== scenario || projection.configuration !== configuration)
    return report(`holds ${projection.scenario} under ${projection.configuration}`);
  const findings = checkPermittedReasons(projection, reviewed);
  for (const { subject, at, code, problem, because } of findings ?? []) {
    const line = `${subject} ${at} ${code ?? ""}: ${problem}`;
    // Listed in the reviewed data: the recording fails, and that is not news.
    if (because) console.log(`  ${label}: ${line}. ${because}`);
    else report(line);
  }
  return findings ? findings.length === 0 : report("no reviewed sets");
}

const wanted = option("--trace");
const foreign = option("--record");
if (wanted) {
  console.log(JSON.stringify(projectCore(readTrace(wanted)), null, 2));
} else if (foreign) {
  const report = checkCoreRecord(readJson(foreign), {
    decisionSemantics: process.argv.includes("--decision-semantics"),
  });
  console.log(JSON.stringify(report, null, 2));
} else if (process.argv.includes("--records")) {
  const problems = new Map();
  for (const recording of reviewed.recordings) {
    const id = recording.scenario;
    const loaded = loadCase(root, id);
    const paths = await runScenario(loaded.profile, loaded.scenario, {
      compare: false,
      collectRecords: true,
    });
    const main = paths.find((path) => path.pathKind === "main");
    if (!main?.trace) throw new Error(`${id} has no main path: ${main?.blocked}`);
    matches(projectCore(main.trace), recording, id);
    for (const [agent, { entries, head }] of main.records) {
      const { clauses, findings, unjudged } = verifyCoreRecord(entries, head, {
        decisionSemantics: true,
      });
      console.log(
        `${id} ${agent}: ${entries.length} entries; ${RECORD_CLAUSES.map((c) => `${c} ${clauses[c]}`).join(", ")}`,
      );
      for (const f of unjudged) tally(problems, `${f.clause} cannot be judged: ${f.detail}`);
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
  const files = readdirSync(directory)
    .filter((name) => name.endsWith(".json") && name !== "index.json")
    .sort();
  const withGap = new Map();
  const unshown = new Map();
  let clear = 0;
  let matched = 0;
  const expected = new Map(
    reviewed.recordings.map((r) => [`${r.scenario}--${r.configuration}.json`, r]),
  );
  for (const file of files) {
    const projection = projectCore(readTrace(file));
    const gaps = new Set(projection.gaps.map((entry) => entry.gap));
    if (!gaps.size) clear++;
    for (const gap of gaps) tally(withGap, gap);
    for (const reason of projection.reasons)
      if (!reason.notEstablished.includes(reason.code)) tally(unshown, `${reason.code} ${file}`);
    const recording = expected.get(file);
    if (recording && matches(projection, recording, file)) matched++;
    expected.delete(file);
  }
  for (const file of expected.keys()) {
    console.log(`  ${file}: no such trace`);
    wrong.push(file);
  }
  console.log(
    `${files.length} traces. No trace carries whole records, so none is evidence for a claim to Core alone.`,
  );
  console.log(`${clear} have nothing else missing. Traces with each other gap:`);
  for (const gap of PROJECTION_GAPS) console.log(`  ${withGap.get(gap) ?? 0} ${gap}`);
  console.log(
    `${matched} of ${reviewed.recordings.length} reviewed recordings give only permitted reasons that the trace shows.`,
  );
  const { length } = reviewed.required;
  console.log(
    `None of the ${length} scenarios a baseline claim needs is recorded: the recordings with those names show other or earlier definitions (conformance/core-permitted-reasons.json).`,
  );
  console.log("Reasons given where no check in the trace shows the question as open:");
  for (const [reason, count] of [...unshown].sort()) console.log(`  ${count} ${reason}`);
}
if (wrong.length) process.exitCode = 1;
