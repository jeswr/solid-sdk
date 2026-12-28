#!/usr/bin/env node
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { execFile, fork } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { availableParallelism, totalmem } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { promisify } from "util";
import { availableAdapters } from "../dist/derive/adapters/index.js";
import { SPARQ_AGGREGATE } from "../dist/derive/adapters/sparq-aggregate.js";
import { ProofCache } from "../dist/derive/cache.js";
import { assertGateRuns } from "../dist/engine/gate-runs.js";
import { loadCase } from "../dist/engine/load.js";
import { assertOutline, readExpectedOutline } from "../dist/engine/outline.js";
import { assertPublishable } from "../dist/engine/publication.js";
import { runScenario } from "../dist/engine/run.js";
import { outlineOf } from "../dist/trace/types.js";
import { publishScenarioRuns, readScenarioRuns } from "./publish-scenario-runs.mjs";
import { jointPaths, recordedJoint, shouldRecordJoint, traceHash } from "./recorded-joint.mjs";
import { scenarioTimeout, startRun, within } from "./scenario-progress.mjs";
import { ScenarioTraceWriter } from "./write-scenario-traces.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const linked = !process.argv.includes("--no-linked");
const compact = process.argv.includes("--compact");
const record = process.argv.includes("--record-outlines");
const rerecord = process.argv.includes("--rerecord-joint");
const selected = process.argv.find((arg) => arg.startsWith("--scenario="))?.slice(11);
// AUTHORED-BY Claude Opus 5.5 (PR 885 review): a path whose proof adapter
// (sparq-zk-result, sparq-zk-query, sparq-aggregate) is not installed comes out blocked and
// is never compared. When its outline is committed, or the committed manifest says it runs,
// the run fails, so a reviewed expectation is never skipped in silence. Environments that
// cannot install the adapters (the CI shards: scripts/install-sparq.mjs needs tarballs that
// are not in the repository) opt in with --allow-blocked-adapters or
// AGENT_REFERENCE_ALLOW_BLOCKED_ADAPTERS=1, which skips only the paths committed in
// scripts/blocked-adapter-paths.json; every path that skips is then printed.
const allowBlockedAdapters =
  process.argv.includes("--allow-blocked-adapters") ||
  process.env.AGENT_REFERENCE_ALLOW_BLOCKED_ADAPTERS === "1";
if (allowBlockedAdapters && !record)
  console.warn(
    "!! --allow-blocked-adapters is in effect: a reviewed path blocked by a missing proof adapter is skipped, not compared.",
  );
if (rerecord && (!record || !selected))
  throw new Error("--rerecord-joint requires a targeted --scenario and --record-outlines");
// The opt-in covers exactly the committed list (PR 885 review M1): a reviewed path blocked
// for any other reason, or blocked but not listed, fails; so does a listed path that the
// selection covers and that did not come out blocked, so the list cannot go stale.
const blockedPaths = allowBlockedAdapters
  ? JSON.parse(readFileSync(join(root, "scripts", "blocked-adapter-paths.json"), "utf8"))
  : { paths: [] };
const allowedBlocked = blockedPaths.paths;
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
const unverified = [];
const writers = [];
const expectationWrites = new Map();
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
const configurationsOf = (scenario) =>
  selectedConfiguration === "baseline"
    ? [undefined]
    : selectedConfiguration
      ? [selectedConfiguration]
      : [undefined, ...scenario.configurations.map((entry) => entry.id)];
const runOptions = { commit, linked, compare: !record, reportExpectationFailures: true };
const expectedOutline = (id, path, configuration) =>
  readExpectedOutline(id, path, configuration, (file) => readFileSync(join(root, file), "utf8"));
const files = readdirSync(join(root, "scenarios"))
  .filter((f) => f.endsWith(".json"))
  .sort()
  .filter((file) => !selected || selected === file.slice(0, -5));
// Every scenario configuration runs on its own, so a pool of child processes runs them in
// parallel (`--jobs=<n>`, default one per core; `--jobs=1` runs in this process). Results are
// consumed in the same order as a sequential run, so every written file is identical, and at
// most a few results wait in memory: the full matrix includes large traces.
const jobsArg = process.argv.find((arg) => arg.startsWith("--jobs="))?.slice(7);
// Each child holds about 2 GB on the largest scenarios, so the default is also capped by
// memory (2.5 GiB per child) and at four.
const defaultJobs = Math.min(availableParallelism(), 4, Math.floor(totalmem() / 2.5 / 2 ** 30));
const jobCount = Math.max(1, Number(jobsArg ?? defaultJobs) || 1);
const queue = files.flatMap((file) => {
  const id = file.slice(0, -5);
  return configurationsOf(loadCase(root, id).scenario).map((configuration) => ({
    id,
    configuration,
  }));
});
// Recording rewrites expectations on the scenario object between configurations, so it
// keeps the single-process run.
const workers = !record && jobCount > 1 && queue.length > 1 ? Math.min(jobCount, queue.length) : 0;
// AUTHORED-BY Claude Opus 5.6: one line per finished configuration, and a time limit for each
// (`--scenario-timeout=<seconds>`, 0 for none), so that a stuck scenario is named instead of
// holding the run. Recording has no limit unless one is given: a joint proof takes long.
const limitMs = scenarioTimeout(process.argv, { recording: record });
const progress = startRun(queue.length);
const results = [];
const idle = [];
let submitted = 0;
let consumed = 0;
const lookahead = workers * 2;
function submit() {
  while (idle.length && submitted < queue.length && submitted < consumed + lookahead) {
    const child = idle.pop();
    if (child.dead || !child.connected) continue;
    const job = submitted++;
    child.job = job;
    child.run = progress.begin(queue[job]);
    if (limitMs)
      child.limit = setTimeout(() => {
        results[job]?.settle({ error: child.run.overran(limitMs) });
        // A proof can hold the worker's thread, so only a signal it cannot handle ends it.
        child.kill("SIGKILL");
      }, limitMs);
    try {
      child.send({
        job,
        scenario: queue[job].id,
        configuration: queue[job].configuration,
        options: runOptions,
      });
    } catch (error) {
      child.job = undefined;
      clearTimeout(child.limit);
      results[job].settle({ error: `could not reach a scenario worker: ${error.message}` });
    }
  }
}
for (let job = 0; job < queue.length; job++) {
  let settle;
  const promise = new Promise((resolve) => {
    settle = resolve;
  });
  results[job] = { promise, settle };
}
const children = [];
let finished = false;
for (let i = 0; i < workers; i++) {
  const child = fork(fileURLToPath(new URL("./run-scenarios-worker.mjs", import.meta.url)), [], {
    serialization: "advanced",
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  children.push(child);
  child.on("message", (message) => {
    if (!message.ready) {
      clearTimeout(child.limit);
      child.run.finished(message.error);
      child.job = undefined;
      results[message.job]?.settle(message);
    }
    idle.push(child);
    submit();
  });
  // A send to a child that has just died must not crash the run without saying why;
  // its exit below fails the job instead.
  child.on("error", () => {});
  // Any exit before the run ends (a crash, a signal such as an out-of-memory kill) fails the
  // job the child held. When no child is left, every job not yet settled fails too, so
  // the run never waits forever.
  child.on("exit", (code, signal) => {
    child.dead = true;
    clearTimeout(child.limit);
    if (finished) return;
    const reason = `scenario worker exited (${signal ?? `code ${code}`})`;
    if (child.job !== undefined) results[child.job]?.settle({ error: reason });
    child.job = undefined;
    if (children.every((other) => other.dead))
      for (const result of results) result?.settle({ error: reason });
  });
}
const proofCache = new ProofCache(join(root, "proofs"));
async function pathsOf(job, profile, scenario) {
  const { id, configuration } = queue[job];
  if (!workers) {
    const run = progress.begin(queue[job]);
    const paths = await within(
      runScenario(profile, scenario, {
        ...runOptions,
        configuration,
        registry,
        proofCache,
        expectedOutline,
      }),
      limitMs,
      () => `${id} (${configuration ?? "baseline"}): ${run.overran(limitMs)}`,
    );
    run.finished();
    return paths;
  }
  submit();
  const message = await results[job].promise;
  results[job] = undefined;
  if (message.error) throw new Error(`${id} (${configuration ?? "baseline"}): ${message.error}`);
  return message.paths;
}
// Stage each configuration on disk before running the next. The full matrix includes large traces.
async function* pathsFor(profile, scenario) {
  for (const configuration of configurationsOf(scenario)) {
    const job = consumed;
    if (queue[job]?.id !== scenario.id || queue[job].configuration !== configuration)
      throw new Error("scenario queue out of order");
    const writer = stages.use(
      new ScenarioTraceWriter(join(root, "traces"), scenario.id, configuration ?? "baseline", {
        compact,
      }),
    );
    const paths = await pathsOf(job, profile, scenario);
    consumed++;
    for (const path of paths) yield { path, writer };
    writer.stageViews();
    writers.push(writer);
  }
}
try {
  for (const file of files) {
    const id = file.slice(0, -5);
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
        assertOutline(
          `${id}/${path.path} (${suffix}, recorded)`,
          expectedOutline(id, path.path, suffix),
          outlineOf(trace),
        );
        index.push({
          file: saved.trace,
          scenario: trace.scenario,
          configuration: trace.configuration.id,
          events: trace.events.length,
        });
        retained++;
        continue;
      }
      // Comparing must not remove an earlier recording when a proof adapter is unavailable.
      // Verify the stored bytes and outline. This is never counted as a live run.
      const label = `${id}/${path.path} (${suffix})`;
      const filename = `${stem}--${suffix}.json`;
      const kept =
        path.blocked && path.missingAdapter && allowedBlocked.includes(label)
          ? recordedPaths.find(
              (row) =>
                row.scenario === id &&
                row.path === path.path &&
                (row.configuration ?? "baseline") === suffix &&
                row.status === "runs",
            )
          : undefined;
      if (kept && (record || existsSync(join(root, "traces", filename)))) {
        const bytes = readFileSync(join(root, "traces", filename));
        if (kept.trace !== filename || traceHash(bytes) !== blockedPaths.traceSha256?.[filename])
          throw new Error(`Recorded trace SHA-256 mismatch: ${label}`);
        const trace = JSON.parse(bytes.toString("utf8"));
        assertOutline(
          `${label} (recorded)`,
          expectedOutline(id, path.path, suffix),
          outlineOf(trace),
        );
        status.paths.push(kept);
        index.push({
          file: kept.trace,
          scenario: trace.scenario,
          configuration: trace.configuration.id,
          events: trace.events.length,
        });
        unverified.push({
          label,
          missingAdapter: path.missingAdapter,
          reviewed: "its earlier recording was checked and kept",
          blocked: path.blocked,
        });
        continue;
      }
      if (path.blocked && !record) {
        const outlineFile = `outlines/${stem}--${suffix}.json`;
        const committed = recordedPaths.find(
          (row) =>
            row.scenario === id &&
            row.path === path.path &&
            (row.configuration ?? "baseline") === suffix,
        );
        const reviewed = [
          ...(existsSync(join(root, outlineFile)) ? [`${outlineFile} is committed`] : []),
          ...(committed?.status === "runs" ? ["scenario-runs.json records it as runs"] : []),
        ];
        if (reviewed.length)
          unverified.push({
            label,
            missingAdapter: path.missingAdapter,
            reviewed: reviewed.join(" and "),
            blocked: path.blocked,
          });
      }
      if (path.trace) assertGateRuns(label, path.trace.events);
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
      if (record) {
        const outline = outlineOf(path.trace);
        assertOutline(`${id}/${path.path} (${suffix}, recording)`, outline, outline);
        if (!path.configuration) {
          if (path.pathKind === "main") scenario.expect = outline;
          else scenario.branches.find((b) => b.id === path.path).outline = outline;
        }
        const outlinePath = join(root, "outlines", `${stem}--${suffix}.json`);
        const legacyArray =
          existsSync(outlinePath) && Array.isArray(JSON.parse(readFileSync(outlinePath, "utf8")));
        expectationWrites.set(
          outlinePath,
          `${JSON.stringify(legacyArray ? outline : { "x-authored-by": authoredBy, schema: "agent-outline/0.1", entries: outline }, null, 2)}\n`,
        );
      }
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
      expectationWrites.set(
        join(root, "scenarios", file),
        `${JSON.stringify(original, null, 2)}\n`,
      );
    }
  }
} finally {
  finished = true;
  for (const child of children) {
    clearTimeout(child.limit);
    child.kill();
  }
}
const tolerated = unverified.filter(
  (entry) => entry.missingAdapter && allowedBlocked.includes(entry.label),
);
const stale = allowedBlocked.filter((label) => {
  const [, scenario, configuration] = /^([^/]+)\/.* \(([^)]+)\)$/.exec(label) ?? [];
  return (
    (!selected || selected === scenario) &&
    (!selectedConfiguration || selectedConfiguration === configuration) &&
    !tolerated.some((entry) => entry.label === label)
  );
});
if (stale.length)
  throw new Error(
    [
      `${stale.length} path(s) in scripts/blocked-adapter-paths.json did not come out blocked:`,
      ...stale.map((label) => `  ${label}`),
      "Remove them from the list (or stop passing --allow-blocked-adapters where the adapters are installed).",
    ].join("\n"),
  );
if (unverified.length) {
  const failed = unverified.filter((entry) => !tolerated.includes(entry));
  if (tolerated.length) {
    const rule = "!".repeat(78);
    console.warn(
      [
        rule,
        `!! --allow-blocked-adapters: ${tolerated.length} reviewed path(s) NOT compared with their outlines`,
        "!! because a proof adapter is not installed (node scripts/install-sparq.mjs <tarball>):",
        ...tolerated.map(
          (entry) => `!!   ${entry.label}: needs ${entry.missingAdapter}; ${entry.reviewed}`,
        ),
        rule,
      ].join("\n"),
    );
  }
  if (failed.length)
    throw new Error(
      [
        `${failed.length} path(s) with a reviewed expectation came out blocked and were not compared:`,
        ...failed.map(
          (entry) =>
            `  ${entry.label}: ${entry.missingAdapter ? `the ${entry.missingAdapter.replace(/\/[^/]*$/, "")} adapter package (${entry.missingAdapter}) is not installed${allowBlockedAdapters ? ", and the path is not in scripts/blocked-adapter-paths.json" : ""}` : entry.blocked}; ${entry.reviewed}`,
        ),
        failed.some((entry) => entry.missingAdapter)
          ? "Install the adapters with node scripts/install-sparq.mjs <tarball>, or, where they cannot be installed, pass --allow-blocked-adapters (or AGENT_REFERENCE_ALLOW_BLOCKED_ADAPTERS=1) to skip the paths listed in scripts/blocked-adapter-paths.json loudly."
          : "If the path is meant to be blocked now, remove its outline and re-record with --record-outlines.",
      ].join("\n"),
    );
}
if (record) {
  mkdirSync(join(root, "outlines"), { recursive: true });
  for (const [file, contents] of expectationWrites) writeFileSync(file, contents);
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
