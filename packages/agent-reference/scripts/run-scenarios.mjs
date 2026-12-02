#!/usr/bin/env node
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { execFile } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { promisify } from "util";
import { availableAdapters } from "../dist/derive/adapters/index.js";
import { SPARQ_AGGREGATE } from "../dist/derive/adapters/sparq-aggregate.js";
import { ProofCache } from "../dist/derive/cache.js";
import { loadCase } from "../dist/engine/load.js";
import { assertPublishable } from "../dist/engine/publication.js";
import { runScenario } from "../dist/engine/run.js";
import { outlineOf } from "../dist/trace/types.js";
import { publishScenarioRuns, readScenarioRuns } from "./publish-scenario-runs.mjs";
import { jointPaths, recordedJoint, shouldRecordJoint, traceHash } from "./recorded-joint.mjs";
import { ScenarioTraceWriter } from "./write-scenario-traces.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const linked = !process.argv.includes("--no-linked");
const compact = process.argv.includes("--compact");
const record = process.argv.includes("--record-outlines");
const rerecord = process.argv.includes("--rerecord-joint");
const selected = process.argv.find((arg) => arg.startsWith("--scenario="))?.slice(11);
if (rerecord && (!record || !selected))
  throw new Error("--rerecord-joint requires a targeted --scenario and --record-outlines");
const requestedConfiguration = process.argv
  .find((arg) => arg.startsWith("--configuration="))
  ?.slice(16);
const selectedConfiguration = requestedConfiguration === "all" ? undefined : requestedConfiguration;
if (selectedConfiguration && !selected)
  throw new Error("A configuration selection requires --scenario");
const authorship =
  "Codex GPT-6; AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28); AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)";
const status = {
  "x-authored-by": `${authorship}; AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)`,
  schema: "agent-scenario-runs/0.1",
  paths: [],
};
const recordedPaths = readScenarioRuns(root);
const index = [];
const writers = [];
using stages = new DisposableStack();
let retained = 0;
let executed = 0;
const registry = await availableAdapters();
if (rerecord && !registry.jointProtocols.has("sparq-aggregate/1"))
  throw new Error("--rerecord-joint requires the installed aggregate adapter");
let commit = "unknown";
try {
  commit = (await promisify(execFile)("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
} catch {}
mkdirSync(join(root, "traces"), { recursive: true });
mkdirSync(join(root, "outlines"), { recursive: true });
// Stage each configuration on disk before running the next. The full matrix includes large traces.
async function* pathsFor(profile, scenario) {
  const configurations =
    selectedConfiguration === "baseline"
      ? [undefined]
      : selectedConfiguration
        ? [selectedConfiguration]
        : [undefined, ...scenario.configurations.map((entry) => entry.id)];
  const proofCache = new ProofCache(join(root, "proofs"));
  for (const configuration of configurations) {
    const writer = stages.use(
      new ScenarioTraceWriter(join(root, "traces"), scenario.id, configuration ?? "baseline", {
        compact,
      }),
    );
    const paths = await runScenario(profile, scenario, {
      commit,
      linked,
      configuration,
      compare: !record,
      reportExpectationFailures: true,
      registry,
      proofCache,
    });
    for (const path of paths) yield { path, writer };
    writer.stageViews();
    writers.push(writer);
  }
}
for (const file of readdirSync(join(root, "scenarios"))
  .filter((f) => f.endsWith(".json"))
  .sort()) {
  const id = file.slice(0, -5);
  if (selected && selected !== id) continue;
  const { profile, scenario } = loadCase(root, id);
  for await (const { path, writer } of pathsFor(profile, scenario)) {
    assertPublishable(path);
    const stem = path.pathKind === "main" ? id : `${id}--${path.path}`;
    const suffix = path.configuration ?? "baseline";
    const jointRecording = !path.configuration && jointPaths.has(`${id}/${path.path}`);
    if (jointRecording && rerecord && !path.trace)
      throw new Error(`Cannot re-record a joint path without a live trace: ${id}/${path.path}`);
    const recordJoint =
      jointRecording &&
      shouldRecordJoint({
        record,
        rerecord,
        selected,
        scenario: id,
        hasTrace: !!path.trace,
        hasRecording:
          existsSync(join(root, "traces", `${stem}--${suffix}.json`)) ||
          recordedPaths.some(
            (row) => row.scenario === id && row.path === path.path && !row.configuration,
          ),
      });
    if (jointRecording && !recordJoint) {
      const saved = recordedJoint(root, recordedPaths, id, path.path);
      status.paths.push(saved);
      const trace = JSON.parse(readFileSync(join(root, "traces", saved.trace), "utf8"));
      index.push({
        file: saved.trace,
        scenario: trace.scenario,
        configuration: trace.configuration.id,
        events: trace.events.length,
      });
      retained++;
      continue;
    }
    const authoredBy = rerecord ? authorship : "Codex GPT-6";
    const traceBytes = path.trace
      ? writer.write(`${stem}--${suffix}.json`, { "x-authored-by": authoredBy, ...path.trace })
      : undefined;
    status.paths.push({
      scenario: id,
      useCase: scenario.useCase ?? scenario.id,
      ...(scenario.cataloguePath ? { cataloguePath: scenario.cataloguePath } : {}),
      path: path.path,
      settlement: path.trace?.configuration.layers.settlement ?? "rdf-order",
      ...(path.configuration ? { configuration: path.configuration } : {}),
      ...(path.pathKind === "branch"
        ? {
            what:
              path.what ??
              scenario.branches.find((b) => b.id === path.path)?.what ??
              path.trace?.path?.what,
          }
        : {}),
      ...(path.blocked
        ? { status: "blocked", reason: path.blocked }
        : {
            status: path.disagrees ? "disagrees" : "runs",
            actual: path.actual,
            expected: path.expected,
            consequences: path.consequences,
            ...(path.notReached?.length ? { notReached: path.notReached } : {}),
            ...(path.setup ? { setup: path.setup } : {}),
            ...(path.note ? { note: path.note } : {}),
            // Brief 31 §1: messages sent inside the configuration's own added segments.
            ...(path.configuration
              ? {
                  addedExchanges: path.trace.events.filter(
                    (event) => event.addedBy && event.kind === "message-out",
                  ).length,
                }
              : {}),
            trace: `${stem}--${suffix}.json`,
            ...(jointRecording && traceBytes
              ? { traceSha256: traceHash(traceBytes), recordedWith: SPARQ_AGGREGATE }
              : {}),
          }),
    });
    if (!path.trace) continue;
    executed++;
    const outline = outlineOf(path.trace);
    if (record && !path.configuration) {
      if (path.pathKind === "main") scenario.expect = outline;
      else scenario.branches.find((b) => b.id === path.path).outline = outline;
    }
    const outlinePath = join(root, "outlines", `${stem}--${suffix}.json`);
    let legacyArray = false;
    try {
      legacyArray = Array.isArray(JSON.parse(readFileSync(outlinePath, "utf8")));
    } catch {}
    writeFileSync(
      outlinePath,
      `${JSON.stringify(legacyArray ? outline : { "x-authored-by": authoredBy, schema: "agent-outline/0.1", entries: outline }, null, 2)}\n`,
    );
    index.push({
      file: `${stem}--${suffix}.json`,
      scenario: path.trace.scenario,
      configuration: path.trace.configuration.id,
      events: path.trace.events.length,
    });
  }
  if (record && (!selectedConfiguration || selectedConfiguration === "baseline")) {
    // Update expectations on the authoring object, preserving its 0.2 envelope and omissions.
    const original = JSON.parse(readFileSync(join(root, "scenarios", file), "utf8"));
    original.expect = scenario.expect;
    for (const branch of original.branches)
      branch.outline = scenario.branches.find((b) => b.id === branch.id).outline;
    writeFileSync(join(root, "scenarios", file), `${JSON.stringify(original, null, 2)}\n`);
  }
}
const paths = publishScenarioRuns(root, status, index, {
  scenario: selected,
  configuration: selectedConfiguration,
  writers,
});
console.log(
  `${executed} live data paths ran; manifest: ${paths.filter((p) => p.status === "runs").length} runs, ${paths.filter((p) => p.status === "disagrees").length} disagree, ${paths.filter((p) => p.status === "blocked").length} blocked`,
);

if (retained)
  console.log(
    `${retained} recorded real joint paths retained after SHA-256 verification; original trace bytes kept.`,
  );
