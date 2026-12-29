// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-16)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (L1 train 1: outline check reads contextReason)
// AUTHORED-BY Claude Opus 5.5 (L1 fix-apps: source digests, empty and fixture refusals)
// Bundles data/model.json, data/scenarios.json, data/roadmap.json (if present), traces/*.json,
// tours/*.json, media/chapters.json and the optional spec and conformance documents into
// data/bundle.js (metadata and summaries), plus fetchable traces and their shared tables.
// Usage: node scripts/bundle-data.mjs
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import linked from "../js/linked.js";
import traceData from "../js/trace-data.js";
import { printSizeReport, readConformance } from "./site-files.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const referenceRoot = join(root, "../../packages/agent-reference");
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const readDir = (dir) =>
  existsSync(join(root, dir))
    ? readdirSync(join(root, dir))
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((f) => ({ file: f, data: readJson(join(root, dir, f)) }))
    : [];

const model = readJson(join(root, "data/model.json"));
const scenariosPath = join(root, "data/scenarios.json");
const scenarios = existsSync(scenariosPath) ? readJson(scenariosPath) : {};

// Only these recorded metadata fields are needed before a trace is opened. The full
// document (including agents, parties and stand-ins) lives in its per-trace file.
const INDEX_FIELDS = [
  "schema",
  "scenario",
  "configuration",
  "generated",
  "expected",
  "useCase",
  "path",
];
const baselineLayers = Object.fromEntries(
  [...model.layers, ...(model.settlement ? [model.settlement] : [])].map((l) => [
    l.id,
    (l.suites.find((s) => s.baseline) || l.suites[0]).id,
  ]),
);
const traces = [];
const traceFiles = [];
const linkedTables = new Map();
const outlines = new Map();
const stories = new Map();
const seen = new Set();
// A public build (AX_PUBLIC=1) leaves out the roadmap and refuses development fixtures.
const isPublic = process.env.AX_PUBLIC === "1";
const outPath = process.env.AX_BUNDLE_OUT ?? join(root, "data/bundle.js");
const traceDir = join(dirname(outPath), "traces");
const MAX_TRACE_BYTES = 12_000_000;
const MAX_LINKED_TABLE_BYTES = 12_000_000;
function linkedTable(reference) {
  if (!linkedTables.has(reference)) {
    const tracesRoot = join(root, "traces");
    if (!lstatSync(tracesRoot).isDirectory()) {
      throw new Error(`${reference}: traces must be a regular directory`);
    }
    const directory = realpathSync(tracesRoot);
    const source = join(directory, reference);
    const shared = dirname(source);
    if (!lstatSync(shared).isDirectory() || realpathSync(shared) !== shared) {
      throw new Error(`${reference}: linked tables require a regular directory inside traces`);
    }
    const stat = lstatSync(source);
    if (!stat.isFile() || realpathSync(source) !== source) {
      throw new Error(`${reference}: linked table must be a regular file in traces/linked`);
    }
    const bytes = stat.size;
    // Match the importer allowance for the three-path, six-party cohort recording.
    const limit =
      reference === "linked/cohort-count--baseline.json" ? 15_000_000 : MAX_LINKED_TABLE_BYTES;
    if (bytes > limit) {
      throw new Error(`${reference}: linked table is ${bytes} bytes; limit is ${limit} bytes`);
    }
    const text = readFileSync(source, "utf8");
    linkedTables.set(reference, { text, table: linked.validateTable(JSON.parse(text)) });
  }
  return linkedTables.get(reference).table;
}
// Like the reference's outlineOf(): a wait for the record belongs to the outline too.
const isOutlineEvent = (e) =>
  /^(check|decision|message-in|message-out|ask-principal)$/.test(e.kind) ||
  (e.part === "record" && e.kind === "record" && e.reason === "record-unavailable");
function outline(events) {
  return events
    .filter(isOutlineEvent)
    .map((e) => [e.agent, e.part, e.kind, e.check || "", e.verdict || "", e.reason || ""].join("|"))
    .join("\n");
}
function verifyReferenceOutline(file, events) {
  const path = join(referenceRoot, "outlines", file);
  if (!existsSync(path)) throw new Error(`${file}: reference outline is missing`);
  const document = readJson(path);
  const expected = Array.isArray(document) ? document : document.entries;
  // Like the reference's outlineOf(): an event's contextReason (the registry reason a
  // settlement-local reason maps to, #885) is what the outline records.
  const actual = events
    .filter(isOutlineEvent)
    .map(({ agent, part, kind, check, verdict, reason: local, contextReason }) => {
      const reason = contextReason ?? local;
      return {
        agent,
        part,
        kind,
        ...(check ? { check } : {}),
        ...(verdict ? { verdict } : {}),
        ...(reason ? { reason } : {}),
      };
    });
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${file}: recording differs from the reference outline`);
  }
}
// Each reference recording must come from the reference trace (and linked table) now
// committed: the importer records their sha-256 in the run index, and a regenerated trace
// whose outline did not change is still caught here (PR #882 review, M2).
const REIMPORT =
  "cd apps/agent-explorer && python3 scripts/import-engine-runs.py ../../packages/agent-reference/traces ../../packages/agent-reference/scenario-runs.json";
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
function sourceProblem(file, row, linkedTable) {
  const source = join(referenceRoot, "traces", file);
  if (!existsSync(source)) return "reference trace is missing";
  if (typeof row?.sourceSha256 !== "string") return "run index records no source digest";
  if (linkedTable !== undefined && typeof row.linkedSha256 !== "string")
    return "run index records no source digest for its linked table";
  if (sha256(source) !== row.sourceSha256) return "imported from a different reference trace";
  if (linkedTable === undefined) return undefined;
  const table = join(referenceRoot, "traces", linkedTable);
  if (!existsSync(table) || sha256(table) !== row.linkedSha256)
    return "imported from a different reference linked table";
  return undefined;
}
const staleSources = [];
// Compare what the run does, ignoring changes in the number and wording of routine checks.
// Keep event positions so Explore can use the recorded language and reasons when it renders.
function storyEvent(e, i) {
  if (e.kind === "decision") {
    const outcome = e.outcome || e.reason || e.verdict;
    const priority = /^(stop|refuse|fail)$/i.test(outcome)
      ? 4
      : /^(ask[-_]more|ask[-_]principal)$/i.test(outcome)
        ? 3
        : 0;
    return { i, priority, key: JSON.stringify([e.kind, e.agent, e.part, outcome, e.reason]) };
  }
  if (e.kind === "principal-reply" || e.kind === "propose" || e.kind === "core-output") {
    return { i, priority: 2, key: JSON.stringify([e.kind, e.agent, e.caption]) };
  }
  if (e.kind === "message-out" || e.kind === "message-in") {
    return { i, priority: 1, key: JSON.stringify([e.kind, e.agent, e.packet?.kind]) };
  }
  return null;
}
function target(e) {
  return e ? { step: e.step, seq: e.seq } : null;
}
const runIndex = readJson(join(root, "data/scenario-runs.json"));
const referenceIndex = readJson(join(referenceRoot, "scenario-runs.json"));
const runnableFiles = (index) =>
  new Set(index.paths.filter(({ status }) => status !== "blocked").map(({ trace }) => trace));
const indexedFiles = runnableFiles(runIndex);
const referenceFiles = runnableFiles(referenceIndex);
const indexRows = new Map(
  runIndex.paths.filter(({ status }) => status !== "blocked").map((row) => [row.trace, row]),
);
// Empty manifests would make every coverage check below pass vacuously. Fixture
// repositories in the tests opt out with AX_ALLOW_EMPTY_REFERENCE=1.
if (referenceFiles.size === 0 && process.env.AX_ALLOW_EMPTY_REFERENCE !== "1") {
  throw new Error(
    "packages/agent-reference/scenario-runs.json: the reference lists no runnable path, so nothing can be checked",
  );
}
function requireReferenceRuns(files, location) {
  const missing = referenceFiles.difference(files);
  if (missing.size) {
    throw new Error(
      `${[...missing].join(", ")}: reference runs missing from the explorer ${location}`,
    );
  }
}
requireReferenceRuns(indexedFiles, "run index");
const verifiedFiles = new Set();
const fixtureFiles = new Set();
for (const file of readdirSync(join(root, "traces"))
  .filter((f) => f.endsWith(".json"))
  .sort()) {
  if (!indexedFiles.has(file)) throw new Error(`${file}: trace file is not in the run index`);
  const source = join(root, "traces", file);
  if (!lstatSync(source).isFile()) throw new Error(`${file}: expected a regular trace file`);
  const packed = readJson(source);
  if (packed.schema !== "agent-trace/0.1") {
    console.warn(`skip ${file}: schema is ${packed.schema}, expected agent-trace/0.1`);
    continue;
  }
  if (!packed.scenario?.id || !packed.configuration?.id || !Array.isArray(packed.events)) {
    throw new Error(`${file}: missing scenario.id, configuration.id or events`);
  }
  const key = packed.scenario.id + "--" + packed.configuration.id;
  if (!/^[a-zA-Z0-9_-]+$/.test(key)) throw new Error(`${file}: unsafe trace key`);
  if (seen.has(key)) throw new Error(`${file}: duplicate trace key ${key}`);
  seen.add(key);
  const text = JSON.stringify(packed) + "\n";
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_TRACE_BYTES)
    throw new Error(`${key}: trace file is ${bytes} bytes; limit is ${MAX_TRACE_BYTES} bytes`);
  traceFiles.push({ name: key + ".json", text });
  const t = traceData.restore(packed);
  if (t.generated?.core === "fixture") {
    if (referenceFiles.has(file)) {
      throw new Error(
        `${file}: fixture trace uses the name of a reference run; replace it with the reference recording or rename the fixture`,
      );
    }
    if (isPublic) throw new Error(`${file}: fixture traces are not published (AX_PUBLIC=1)`);
    fixtureFiles.add(file);
  } else if (referenceFiles.has(file)) {
    const table = t.linkedTable === undefined ? undefined : linked.tablePath(t);
    const problem = sourceProblem(file, indexRows.get(file), table);
    if (problem) staleSources.push(`${file}: ${problem}`);
    else verifyReferenceOutline(file, t.events);
    verifiedFiles.add(file);
  }
  if (t.linkedTable !== undefined) {
    linked.checkKeys(t, linkedTable(linked.tablePath(t)));
  }
  const summary = {
    eventCount: t.events.length,
    checkCounts: {},
    parts: {},
    checks: {},
    segments: {},
    requirements: {},
  };
  const grouped = {};
  const story = [];
  let step;
  t.events.forEach((e, i) => {
    grouped[e.step] ??= [];
    grouped[e.step].push(e);
    if (!step || step.n !== e.step) {
      step = { n: e.step, first: i, events: [] };
      story.push(step);
    }
    const entry = storyEvent(e, i);
    if (entry) step.events.push(entry);
    if (e.kind === "check") {
      summary.checkCounts[e.verdict] = (summary.checkCounts[e.verdict] || 0) + 1;
      if (e.verdict !== "not-applicable") summary.checks[e.check] ??= target(e);
    }
    summary.parts[e.part] ??= target(e);
    if (e.segment)
      summary.segments[e.segment] ??= { range: [i, t.events.length - 1], ...target(e) };
    if (e.segmentEnd && summary.segments[e.segmentEnd]) summary.segments[e.segmentEnd].range[1] = i;
  });
  for (const risk of model.requirements?.owaspAgentic || []) {
    if (risk.trace !== key) continue;
    // model.json names the event that shows the answer: the first one with these values.
    const e = t.events.find((e) => Object.entries(risk.event).every(([k, v]) => e[k] === v));
    if (!e) throw new Error(`${risk.id}: ${key} has no event ${JSON.stringify(risk.event)}`);
    summary.requirements[risk.id] = target(e);
  }
  outlines.set(
    key,
    Object.fromEntries(Object.entries(grouped).map(([step, events]) => [step, outline(events)])),
  );
  stories.set(key, story);
  const index = Object.fromEntries(INDEX_FIELDS.filter((k) => k in t).map((k) => [k, t[k]]));
  index.file = file;
  index.key = key;
  index.traceUrl = "data/traces/" + key + ".json";
  index.summary = summary;
  traces.push(index);
}
if (staleSources.length) {
  throw new Error(
    `${staleSources.length} recording(s) do not match the committed reference traces:\n  ${staleSources.join("\n  ")}\nRe-import them: ${REIMPORT}`,
  );
}
requireReferenceRuns(verifiedFiles, "recordings");
// And the other way: every runnable path in the explorer index is a reference run or a
// development fixture, so a path the reference dropped or now blocks cannot ship stale.
const staleFiles = indexedFiles.difference(referenceFiles).difference(fixtureFiles);
if (staleFiles.size) {
  throw new Error(
    `${[...staleFiles].join(", ")}: explorer run index lists runs the reference does not run; reimport from packages/agent-reference`,
  );
}
// Preserve the browser's baseline preference and outline comparison without fetching a
// second trace when a configuration is opened (or any traces when the matrix is opened).
function isBaseline(t) {
  const layers = { ...baselineLayers, ...t.configuration.layers };
  return Object.keys(baselineLayers).every((k) => layers[k] === baselineLayers[k]);
}
function sameLayers(a, b) {
  return Object.keys(baselineLayers).every(
    (k) =>
      (a.configuration.layers?.[k] ?? baselineLayers[k]) ===
      (b.configuration.layers?.[k] ?? baselineLayers[k]),
  );
}
function mainScript(t) {
  // The three original mortgage branches use separate scenario ids and follow the short script.
  const id = /^mortgage-(over-ask|injected-fee|out-of-limit)$/.test(t.scenario.id)
    ? "mortgage-core"
    : t.scenario.id.split("--")[0];
  const peers = traces.filter(
    (x) => x.scenario.id === id && !x.path?.index && x.generated?.core !== "fixture",
  );
  return peers.find((x) => x !== t && sameLayers(t, x)) || peers.find(isBaseline) || peers[0];
}
for (const t of traces) {
  const list = traces.filter((x) => x.scenario.id === t.scenario.id);
  const base =
    list.find((x) => isBaseline(x) && x.generated?.core !== "fixture") ||
    list.find(isBaseline) ||
    list[0];
  const bs = outlines.get(base.key),
    ts = outlines.get(t.key);
  t.summary.diffSteps = Object.fromEntries(
    Object.keys(ts)
      .filter((k) => bs[k] !== ts[k])
      .map((k) => [k, true]),
  );
  const main = mainScript(t);
  const mainSteps = new Map();
  for (const step of stories.get(main?.key) || []) {
    const runs = mainSteps.get(step.n) ?? [];
    runs.push(new Set(step.events.map((e) => e.key)));
    mainSteps.set(step.n, runs);
  }
  const stepTitleEvents = {};
  for (const step of stories.get(t.key)) {
    const mainEvents = mainSteps.get(step.n)?.shift();
    const titled = t.scenario.steps?.[step.n] || scenarios[t.scenario.id]?.steps?.[step.n];
    if (main === t && titled) continue;
    let priority = !titled || (t.path?.index && mainEvents) ? 1 : 3;
    // A late successful send can carry a refusal, so prefer the gate decision that caused it.
    for (const e of step.events) {
      if (e.priority < priority || mainEvents?.has(e.key)) continue;
      stepTitleEvents[step.first] = e.i;
      priority = e.priority;
    }
  }
  if (Object.keys(stepTitleEvents).length) t.summary.stepTitleEvents = stepTitleEvents;
}
const tours = readDir("tours").map(({ data }) => data);

const roadmapPath = join(root, "data/roadmap.json");
// The roadmap is a working plan for the project's own team. A public build (AX_PUBLIC=1)
// leaves it out, and the Roadmap tab then does not appear.
const roadmap = !isPublic && existsSync(roadmapPath) ? readJson(roadmapPath) : null;

function readSpecs() {
  const specsDir = join(realpathSync(join(root, "../..")), "docs/specs/agent");
  const stats = lstatSync(specsDir, { throwIfNoEntry: false });
  if (!stats) return [];
  if (stats.isSymbolicLink() || (stats.isDirectory() && realpathSync(specsDir) !== specsDir)) {
    console.warn(`skip ${specsDir}: symlink or directory resolves outside the specs path`);
    return [];
  }
  if (!stats.isDirectory()) {
    console.warn(`skip ${specsDir}: expected a directory`);
    return [];
  }

  const specs = [];
  const add = (dir, file, id) => {
    const path = join(dir, file);
    const entry = lstatSync(path);
    if (entry.isSymbolicLink()) {
      console.warn(`skip ${path}: symlink`);
      return;
    }
    if (!entry.isFile()) {
      console.warn(`skip ${path}: expected a regular file`);
      return;
    }
    const resolved = realpathSync(path);
    if (dirname(resolved) !== dir) {
      console.warn(`skip ${path}: resolves outside the specs directory`);
      return;
    }
    const markdown = readFileSync(resolved, "utf8");
    const heading = markdown.match(/^#\s+(.+?)\s*#*\s*$/m);
    specs.push({ id, title: heading?.[1] ?? id, markdown });
  };
  for (const file of readdirSync(specsDir).sort()) {
    if (file.endsWith(".md")) add(specsDir, file, file.slice(0, -3));
  }
  // The formal model describes itself in its folder's README; its graphs stay in the repository.
  const formalDir = join(specsDir, "formal");
  if (
    lstatSync(formalDir, { throwIfNoEntry: false })?.isDirectory() &&
    existsSync(join(formalDir, "README.md"))
  ) {
    add(formalDir, "README.md", "formal");
  }
  return specs;
}
const specs = readSpecs();

const payload = { model, scenarios, traces, tours, specs };
const chaptersPath = join(root, "media/chapters.json");
if (existsSync(chaptersPath)) payload.walkthrough = readJson(chaptersPath);
const conformanceSource = join(referenceRoot, "conformance");
const sourceDocuments = readConformance(conformanceSource);
const conformance = sourceDocuments.length
  ? sourceDocuments
  : readConformance(join(root, "data/conformance"));
if (conformance.length) payload.conformance = conformance;
if (roadmap) payload.roadmap = roadmap;
const useCasesPath = join(root, "data/use-cases.json");
if (existsSync(useCasesPath)) payload.useCases = readJson(useCasesPath);
const catalogueFiles = new Set(
  (payload.useCases?.useCases ?? []).flatMap(({ runs }) =>
    (runs ?? []).filter(({ status }) => status !== "blocked").map(({ traceFile }) => traceFile),
  ),
);
requireReferenceRuns(catalogueFiles, "catalogue");
// And the other way: a runnable catalogue run must open a recording, not a dead link.
const unrecorded = catalogueFiles.difference(verifiedFiles).difference(fixtureFiles);
if (unrecorded.size) {
  throw new Error(`${[...unrecorded].join(", ")}: catalogue lists runs with no recording`);
}
const evalPath = join(root, "data/eval-agentdojo.json");
if (existsSync(evalPath)) payload.evalAgentDojo = readJson(evalPath);
const evalE2Path = join(root, "data/eval-agentdojo-e2.json");
if (existsSync(evalE2Path)) payload.evalAgentDojoE2 = readJson(evalE2Path);
const header = "// Generated by scripts/bundle-data.mjs. Do not edit by hand.\n";
const out = `${header}window.AGENT_EXPLORER_DATA = ${JSON.stringify(payload)};\n`;
// Validate all trace sizes and keys before replacing generated output. Remove stale
// per-trace files and the old eager chunks, so uploads cannot accidentally include both.
mkdirSync(dirname(outPath), { recursive: true });
rmSync(traceDir, { recursive: true, force: true });
mkdirSync(traceDir, { recursive: true });
for (const { name, text } of traceFiles) writeFileSync(join(traceDir, name), text);
if (linkedTables.size) mkdirSync(join(traceDir, "linked"));
for (const [reference, { text }] of linkedTables) writeFileSync(join(traceDir, reference), text);
for (const f of readdirSync(dirname(outPath))) {
  if (/^traces-\d+\.js$/.test(f)) rmSync(join(dirname(outPath), f));
}
const contextDir = join(dirname(outPath), "contexts");
mkdirSync(contextDir, { recursive: true });
for (const file of ["v1.jsonld", "store-v1.jsonld", "store-v1.1.jsonld", "odrl-v1.jsonld", "scenario-v1.jsonld"]) {
  copyFileSync(join(referenceRoot, "vocab/context", file), join(contextDir, file));
}
writeFileSync(outPath, out);
console.log(
  `wrote ${outPath}: ${traces.length} trace index entries, ${tours.length} tours, ${specs.length} specs, roadmap ${roadmap ? "yes" : "no"}`,
);
printSizeReport(dirname(outPath));
