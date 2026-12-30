// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-16)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c)
// AUTHORED-BY Claude Opus 5.5 (L1 fix-apps: source digests, approval hold rendering)
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import vm from "node:vm";
import traceData from "../js/trace-data.js";

test("expands the shared engine digest vectors without rewriting data members", async () => {
  const { vectors } = JSON.parse(
    readFileSync(
      new URL(
        "../../../packages/agent-reference/test/fixtures/trace-digest-vectors.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  for (const { value, repeat, key } of vectors) {
    const raw = repeat ? repeat.text.repeat(repeat.count) : value;
    const trace = {
      schema: "agent-trace/0.2",
      records: { [key]: raw },
      events: [
        { packet: { layers: { content: { rawRef: key } } } },
        { packet: { layers: { content: { rawRef: key } } } },
      ],
    };
    const expanded = await traceData.expandRecords(trace, 1_000_000);
    assert.equal(expanded.schema, "agent-trace/0.1");
    assert.equal(Object.hasOwn(expanded, "records"), false);
    const [first, second] = expanded.events.map(({ packet }) => packet.layers.content.raw);
    assert.deepEqual(first, raw);
    assert.deepEqual(second, raw);
    if (typeof raw === "object") assert.notEqual(first, second);
    assert.deepEqual(trace.events[0].packet.layers.content, { rawRef: key });
  }
});

test("refuses an oversized expansion before cloning even the first record", async (t) => {
  const value = "x".repeat(256);
  const key = `sha-256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
  const trace = {
    schema: "agent-trace/0.2",
    records: { [key]: value },
    events: Array.from({ length: 3 }, () => ({
      packet: { layers: { content: { rawRef: key } } },
    })),
  };
  const bytes = Buffer.byteLength(JSON.stringify(trace));
  const clone = t.mock.method(globalThis, "structuredClone");
  await assert.rejects(
    traceData.expandRecords(trace, bytes + 2 * 258),
    /events\[2\].*Expanded trace exceeds the byte limit/,
  );
  assert.equal(clone.mock.callCount(), 0);
});

test(
  "refuses a million empty objects referenced forty times before cloning any record",
  async (t) => {
    const value = `[${"{},".repeat(999_999)}{}]`;
    const key = `sha-256:${createHash("sha256").update(value).digest("hex")}`;
    const event = { packet: { layers: { content: { rawRef: key } } } };
    const head = JSON.stringify({ schema: "agent-trace/0.2", events: Array(40).fill(event) });
    const text = `${head.slice(0, -1)},"records":{"${key}":${value}}}`;
    const bytes = Buffer.byteLength(text);
    assert.ok(bytes < 12_000_000);
    assert.ok(bytes + 14 * value.length < 48_000_000);
    const digest = t.mock.method(crypto.subtle, "digest");
    const clone = t.mock.method(globalThis, "structuredClone", () => {
      throw new Error("Record was copied before the node check");
    });
    const trace = traceData.parseTraceJson(text);
    await assert.rejects(
      traceData.expandRecords(trace, 48_000_000, bytes),
      /events\[0\]\.packet\.layers\.content\.rawRef: Expanded trace exceeds the node limit/,
    );
    assert.equal(digest.mock.callCount(), 0);
    assert.equal(clone.mock.callCount(), 0);
  },
  { timeout: 5_000 },
);

test("accepts 100 trace JSON container levels including the root and refuses 101", () => {
  const atDepth = (levels) =>
    `{"schema":"agent-trace/0.1","events":[],"extra":${"[".repeat(levels - 1)}0${"]".repeat(levels - 1)}}`;
  assert.equal(traceData.parseTraceJson(atDepth(100)).schema, "agent-trace/0.1");
  assert.throws(() => traceData.parseTraceJson(atDepth(101)), /too many nested JSON levels/);
});

test("checks the nesting limit where a raw record lands", async (t) => {
  function atDepth(depth) {
    const json = `${"[".repeat(depth)}0${"]".repeat(depth)}`;
    const key = `sha-256:${createHash("sha256").update(json).digest("hex")}`;
    return traceData.parseTraceJson(
      `{"schema":"agent-trace/0.2","records":{"${key}":${json}},` +
        `"events":[{"packet":{"layers":{"content":{"rawRef":"${key}"}}}}]}`,
    );
  }
  const allowed = await traceData.expandRecords(atDepth(94), 100_000);
  assert.equal(traceData.parseTraceJson(JSON.stringify(allowed)).schema, "agent-trace/0.1");
  const clone = t.mock.method(globalThis, "structuredClone");
  const digest = t.mock.method(crypto.subtle, "digest");
  await assert.rejects(
    traceData.expandRecords(atDepth(95), 100_000),
    /events\[0\]\.packet\.layers\.content\.rawRef: Too many nested JSON levels after expansion/,
  );
  assert.equal(clone.mock.callCount(), 0);
  assert.equal(digest.mock.callCount(), 0);
});

test("refuses over-budget inline trace text before parsing in either format", (t) => {
  const parse = t.mock.method(JSON, "parse");
  const start = performance.now();
  for (const version of ["0.1", "0.2"]) {
    const text = `{"schema":"agent-trace/${version}","events":[],"extra":[${"{},".repeat(2_000_000)}{}]}`;
    assert.ok(text.length < 12_000_000);
    assert.throws(() => traceData.parseTraceJson(text), /node limit/);
  }
  assert.equal(parse.mock.callCount(), 0);
  assert.ok(performance.now() - start < 3_000);
});

test("refuses too many records before hashing any of them", async (t) => {
  const records = Object.fromEntries(
    Array.from({ length: 20_001 }, (_, index) => [
      `sha-256:${index.toString(16).padStart(64, "0")}`,
      null,
    ]),
  );
  const digest = t.mock.method(crypto.subtle, "digest");
  await assert.rejects(
    traceData.expandRecords({ schema: "agent-trace/0.2", records, events: [] }, 12_000_000),
    /at most 20,000 records/,
  );
  assert.equal(digest.mock.callCount(), 0);
});

test("refuses missing, unused, mixed and inherited compact records", async () => {
  const key = "sha-256:44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";
  const records = { [key]: {} };
  const compact = (events, table = records) => ({
    schema: "agent-trace/0.2",
    records: table,
    events,
  });
  const raw = (part) => [{ packet: { layers: { content: part } } }];
  for (const [trace, error] of [
    [compact(raw({ rawRef: key }), {}), /content\.rawRef: Missing record/],
    [compact(raw({ rawRef: key }), Object.create(records)), /content\.rawRef: Missing record/],
    [compact(raw({ rawRef: "constructor" })), /content\.rawRef: Invalid record key/],
    [compact(raw({ rawRef: "__proto__" })), /content\.rawRef: Invalid record key/],
    [compact(raw({ raw: false, rawRef: key })), /content\.rawRef: Conflicts/],
    [compact([{ settlement: {}, settlementRef: key }]), /settlementRef: Conflicts/],
    [compact([{ settlementRef: key }]), /settlementRef: Record must contain a settlement object/],
    [compact([{ packet: { rdf: "inline", documentRef: key } }]), /documentRef: Conflicts/],
    [compact([{ packet: { documentRef: key } }]), /documentRef: Record must contain/],
    [compact([{ packet: { rdf: "inline" } }], {}), /packet: Expected a complete inline/],
    [compact([]), /records\[.*\]: Unreferenced record/],
  ]) {
    await assert.rejects(traceData.expandRecords(trace, 100_000), error);
  }
});

const root = fileURLToPath(new URL("../", import.meta.url));
const util = readFileSync(new URL("../js/util.js", import.meta.url), "utf8");
const highlighter = readFileSync(new URL("../js/highlight.js", import.meta.url), "utf8");
const model = JSON.parse(readFileSync(new URL("../data/model.json", import.meta.url), "utf8"));

async function fixture() {
  const { stdout } = await promisify(execFile)(
    "python3",
    [
      "-c",
      `
import copy, importlib.util, json, sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('importer', sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
def attachment(n): return dict(digest='sha-256:test-' + str(n), mediaType='text/plain', byteLength=n, bytes='A'*n)
shared = {'literal': 'signed “text” with unicode ’ ' * 30, '$ref': 'recorded, not a reference'}
packet = {'jsonld': {'@context': shared, 'constructor': shared, '__proto__': shared}, 'rdf': 'original RDF\\n' * 100, 'attachments': [attachment(2048), attachment(2049)]}
t = dict(schema='agent-trace/0.1', scenario=dict(id='fixture'), configuration=dict(id='baseline'), agents=[],
         events=[dict(seq=1, step=1, kind='message-out', packet=copy.deepcopy(packet), settlement=dict(objects=[shared], facts=shared)),
                 dict(seq=2, step=1, kind='message-in', packet=copy.deepcopy(packet), settlement=dict(objects=[shared], facts=shared))])
original = copy.deepcopy(t)
m.omit_attachment_bytes(t)
omitted = copy.deepcopy(t)
m.intern_event_values(t)
print(json.dumps(dict(original=original, omitted=omitted, packed=t)))
`,
      root + "scripts/import-engine-runs.py",
    ],
    { encoding: "utf8" },
  );
  return JSON.parse(stdout);
}

function browser(fetch, data) {
  const index = {
    key: "fixture--baseline",
    schema: "agent-trace/0.1",
    scenario: { id: "fixture" },
    configuration: { id: "baseline" },
    generated: {},
    traceUrl: "data/traces/fixture--baseline.json",
    summary: {},
  };
  const window = {
    AGENT_EXPLORER_DATA: data || { model, traces: [index] },
    AXTraceData: traceData,
  };
  window.self = window.top = window;
  const context = vm.createContext({
    window,
    fetch,
    location: { hash: "#/start" },
    history: {},
    Map,
  });
  vm.runInContext(util, context);
  vm.runInContext(highlighter, context);
  vm.runInContext(readFileSync(root + "js/linked.js", "utf8"), context);
  return { AX: window.AX, index, context, window };
}

const copy = await fixture();

test("mortgage replay holds the gate, with its checks, until the later stop decision", () => {
  const { AX } = browser();
  const trace = traceData.restore(
    JSON.parse(readFileSync(join(root, "traces/mortgage-out-of-limit--baseline.json"), "utf8")),
  );
  const agent = "sams-agent";
  const gate = "outbound-gate";
  const cursor = (seq) => trace.events.findIndex((event) => event.seq === seq);
  const state = (seq, recording = trace) => AX.gateAt(recording, agent, gate, cursor(seq));
  for (const event of trace.events) {
    if (event.kind === "decision") event.outcomeKey = AX.outcomeKey(event);
  }
  const legacy = { events: trace.events.map(({ gateRun: _, ...event }) => event) };

  for (const recording of [trace, legacy]) {
    assert.equal(state(86, recording).outcome, null);
    for (const seq of [87, 88, 89]) assert.equal(state(seq, recording).outcome, "ASK_PRINCIPAL");
    assert.equal(state(90, recording).outcome, "STOP");
    assert.equal(state(91, recording).outcome, null);
    assert.equal(state(88, recording).outcome, "ASK_PRINCIPAL", "scrubbing back to the hold");
    // While the principal is asked the gate is holding, not idle, in recorded and legacy traces.
    for (const seq of [87, 88, 89, 90]) assert.equal(state(seq, recording).idle, false);
    assert.equal(state(91, recording).idle, false);
    // The hold's checks stay beside the decision that resolves it, then the next run starts.
    for (const seq of [89, 90]) {
      assert.equal(state(seq, recording).checks["limits-approval"], "ask-principal");
    }
    assert.equal(state(91, recording).checks["limits-approval"], undefined);
    assert.equal(state(91, recording).checks.mandate, "not-applicable");
  }
});

test("an approval hold does not take in a later run about another action", () => {
  const { AX } = browser();
  const event = (kind, gateRun, actionDigest, more) => ({
    agent: "a",
    part: "outbound-gate",
    kind,
    gateRun,
    actionDigest,
    ...more,
  });
  const check = (run, digest, name, verdict) =>
    event("check", run, digest, { check: name, verdict });
  const decision = (run, digest, outcomeKey) => event("decision", run, digest, { outcomeKey });
  const hold = [
    check(1, "sha-256:one", "limits-approval", "ask-principal"),
    decision(1, "sha-256:one", "ASK_PRINCIPAL"),
  ];
  const passes = (events) => AX.passesOf({ events })["a|outbound-gate"].length;
  const next = (digest) => [check(2, digest, "mandate", "pass"), decision(2, digest, "SEND")];
  // The held action's own later run, or one that names no action, resolves the hold.
  assert.equal(passes([...hold, ...next("sha-256:one")]), 1);
  assert.equal(passes([...hold, ...next(undefined)]), 1);
  // A run about another action is a new pass, without the held action's checks.
  const other = { events: [...hold, ...next("sha-256:two")] };
  assert.equal(passes(other.events), 2);
  const state = AX.gateAt(other, "a", "outbound-gate", 3);
  assert.equal(state.outcome, "SEND");
  assert.equal(state.checks["limits-approval"], undefined);
  // Several items through one check: the light keeps what matters.
  const light = (...verdicts) => {
    const events = verdicts.map((verdict) => check(1, "sha-256:one", "disclosure", verdict));
    return AX.gateAt({ events }, "a", "outbound-gate", events.length - 1).checks.disclosure;
  };
  assert.equal(light("pass", "not-applicable"), "pass");
  assert.equal(light("fail", "pass", "not-applicable"), "fail");
  assert.equal(light("not-applicable", "pass"), "pass");
  assert.equal(light("pass", "fail"), "fail");
  assert.equal(light("ask-principal", "pass"), "pass");
  assert.equal(light("ask-principal", "not-applicable"), "not-applicable");
});

test("importer omits only attachment bytes over 2 KB, preserving boundary and metadata", () => {
  for (const e of copy.omitted.events) {
    const [small, large] = e.packet.attachments;
    assert.deepEqual(small, copy.original.events[0].packet.attachments[0]);
    assert.deepEqual(large, {
      ...copy.original.events[0].packet.attachments[1],
      bytes: null,
      bytesOmitted: true,
    });
    assert.deepEqual(e.packet.jsonld, copy.original.events[0].packet.jsonld);
    assert.equal(e.packet.rdf, copy.original.events[0].packet.rdf);
  }
});

test("Python interning and shared JS decoder round-trip nested values without sentinel collisions", () => {
  assert.ok(copy.packed.explorerCopy.refs.length > 2);
  const decoded = traceData.restore(structuredClone(copy.packed));
  assert.deepEqual(decoded, copy.omitted);
  decoded.events[0].settlement.facts.literal = "edited for display";
  assert.equal(
    decoded.events[1].settlement.facts.literal,
    copy.omitted.events[1].settlement.facts.literal,
  );
  assert.equal(Object.prototype.literal, undefined);
});

test("decoder rejects unsupported encodings and references outside the event/pool data", () => {
  assert.throws(() => traceData.restore({ explorerCopy: { encoding: "future" } }), /encoding/);
  const packed = structuredClone(copy.packed);
  packed.explorerCopy.refs[0][0] = ["scenario", "id"];
  assert.throws(() => traceData.restore(packed), /reference/);
});

test("async accessor shares in-flight and resolved requests and keeps the index event-free", async () => {
  let count = 0,
    finish;
  const { AX, index } = browser((url) => {
    assert.equal(url, "data/traces/fixture--baseline.json");
    count++;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const first = AX.loadTrace(index),
    second = AX.loadTrace(index.key);
  assert.equal(first, second);
  assert.equal(count, 1);
  assert.equal(index.events, undefined);
  finish({ ok: true, json: async () => structuredClone(copy.packed) });
  const full = await first;
  assert.deepEqual(full.events[0].packet, copy.omitted.events[0].packet);
  assert.equal(full.events[1]._i, 1);
  assert.equal(await AX.loadTrace(index.key), full);
  assert.equal(count, 1);
  assert.equal(index.events, undefined);
});

test("failed requests can be retried and mismatched trace documents are rejected", async () => {
  let count = 0;
  const { AX, index } = browser(async () => {
    count++;
    if (count === 1) return { ok: false, status: 404 };
    return { ok: true, json: async () => structuredClone(copy.packed) };
  });
  await assert.rejects(AX.loadTrace(index), /HTTP 404/);
  assert.ok((await AX.loadTrace(index)).events.length);
  assert.equal(count, 2);
  const bad = browser(async () => ({
    ok: true,
    json: async () => ({ ...structuredClone(copy.packed), scenario: { id: "wrong" } }),
  }));
  await assert.rejects(bad.AX.loadTrace(bad.index), /does not match/);
});

test("overview views render from the index without fetching event data", () => {
  const index = {
    key: "mortgage-main--baseline",
    schema: "agent-trace/0.1",
    scenario: { id: "mortgage-main", title: "Mortgage" },
    configuration: { id: "baseline" },
    generated: {},
    summary: {
      eventCount: 7,
      checkCounts: { pass: 3 },
      parts: { core: { step: 1, seq: 1 } },
      checks: { integrity: { step: 1, seq: 2 } },
      segments: { payment: { range: [3, 6], step: 2, seq: 4 } },
      requirements: {},
      diffSteps: {},
    },
  };
  const once = { ...index, key: "alone--baseline", scenario: { id: "alone", title: "Run once" } };
  const byEmail = {
    ...index,
    key: "mortgage-main--transport-email",
    configuration: { id: "transport-email", layers: { transport: "email" } },
    summary: { ...index.summary, eventCount: 9, diffSteps: { 2: true } },
  };
  const window = {
    AGENT_EXPLORER_DATA: {
      model,
      traces: [index, byEmail, once],
      useCases: JSON.parse(
        readFileSync(new URL("../data/use-cases.json", import.meta.url), "utf8"),
      ),
      specs: [{ id: "01-core", title: "Answerable Core", markdown: "# Answerable Core\n\nContent." }],
    },
  };
  window.self = window.top = window;
  const context = vm.createContext({
    window,
    fetch: () => {
      throw new Error("overview fetched a trace");
    },
    location: { hash: "#/start" },
    history: {},
  });
  for (const file of [
    "util",
    "highlight",
    "markdown",
    "diagram",
    "views",
    "requirements",
    "specs",
    "start",
  ]) {
    vm.runInContext(readFileSync(root + "js/" + file + ".js", "utf8"), context);
  }
  const Ax = window.AX;
  const output = {};
  for (const [view, params] of [
    ["architecture", { select: "integrity" }],
    ["message", {}],
    ["layers", {}],
    ["tests", {}],
    ["requirements", {}],
    ["specs", {}],
    ["start", {}],
  ]) {
    const container = { innerHTML: "", querySelectorAll: () => [] };
    Ax.render[view](container, params);
    assert.ok(container.innerHTML.length > 100, view);
    output[view] = container.innerHTML;
  }
  assert.match(output.architecture, /seq=2/);
  // Only a scenario with runs to compare is listed, one row for each configuration.
  assert.equal(output.tests.match(/<details/g).length, 1);
  assert.doesNotMatch(output.tests, /Run once/);
  assert.match(output.tests, /2 configurations/);
  assert.match(output.tests, />Transport: Email<\/a>.*?<td class="num">9<\/td>.*?<td>1 step</s);
  assert.match(
    output.layers,
    new RegExp("<h1>" + model.layers.length + " layers, one profile each</h1>"),
  );
  assert.match(
    output.layers,
    /id="layer-settlement".*?Part of commitments, chosen at the point of payment/s,
  );
  vm.runInContext(readFileSync(root + "js/usecases.js", "utf8"), context);
  for (const tab of ["catalogue", "struggles", "coverage"]) {
    const container = { innerHTML: "" };
    Ax.render.usecases(container, { tab });
    assert.ok(container.innerHTML.includes("situations, one design"));
  }
  assert.equal(index.events, undefined);
});

function bundleFixture(t) {
  const repo = mkdtempSync(join(tmpdir(), "explorer-bundle-test-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const dir = join(repo, "apps/agent-explorer");
  for (const name of ["scripts", "js", "data", "traces"]) {
    mkdirSync(join(dir, name), { recursive: true });
  }
  for (const name of [
    "scripts/bundle-data.mjs",
    "scripts/site-files.mjs",
    "js/linked.js",
    "js/trace-data.js",
    "data/model.json",
  ]) {
    copyFileSync(root + name, join(dir, name));
  }
  const contextPath = "packages/agent-reference/vocab/context";
  mkdirSync(join(repo, contextPath), { recursive: true });
  for (const file of ["v1.jsonld", "store-v1.jsonld", "store-v1.1.jsonld", "store-v1.2.jsonld", "store-v1.3.jsonld", "odrl-v1.jsonld", "scenario-v1.jsonld"]) {
    copyFileSync(join(root, "../..", contextPath, file), join(repo, contextPath, file));
  }
  writeFileSync(join(repo, "packages/agent-reference/scenario-runs.json"), '{"paths":[]}');
  writeTraceIndex(dir, []);
  // Most fixture repositories have no reference runs; the bundler refuses that by default.
  const allowEmpty = process.env.AX_ALLOW_EMPTY_REFERENCE;
  process.env.AX_ALLOW_EMPTY_REFERENCE = "1";
  t.after(() => {
    if (allowEmpty === undefined) delete process.env.AX_ALLOW_EMPTY_REFERENCE;
    else process.env.AX_ALLOW_EMPTY_REFERENCE = allowEmpty;
  });
  return dir;
}

function writeTraceIndex(dir, files, digests = {}) {
  const paths = files.map((trace) => ({ status: "runs", trace, ...digests[trace] }));
  writeFileSync(join(dir, "data/scenario-runs.json"), JSON.stringify({ paths }));
}

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

// Copies each reference trace (and its linked table) into the fixture reference and records
// their digests in the explorer run index, the way scripts/import-engine-runs.py does.
function writeReferenceSources(dir, files) {
  const reference = join(dir, "../../packages/agent-reference/traces");
  mkdirSync(join(reference, "linked"), { recursive: true });
  const digests = {};
  for (const file of files) {
    const source = join(root, "../../packages/agent-reference/traces", file);
    copyFileSync(source, join(reference, file));
    digests[file] = { sourceSha256: sha256(source) };
    const { linkedTable } = JSON.parse(readFileSync(source, "utf8"));
    if (linkedTable) {
      const table = join(root, "../../packages/agent-reference/traces", linkedTable);
      copyFileSync(table, join(reference, linkedTable));
      digests[file].linkedSha256 = sha256(table);
    }
  }
  writeTraceIndex(dir, files, digests);
}

// Lists real recordings as reference runs, with their reference outlines and a catalogue entry,
// so a fixture repository bundles them the way the real one does.
function writeReferenceRuns(dir, files) {
  const reference = join(dir, "../../packages/agent-reference");
  const paths = files.map((trace) => ({ status: "runs", trace }));
  writeFileSync(join(reference, "scenario-runs.json"), JSON.stringify({ paths }));
  mkdirSync(join(reference, "outlines"), { recursive: true });
  for (const file of files) {
    copyFileSync(
      join(root, "../../packages/agent-reference/outlines", file),
      join(reference, "outlines", file),
    );
  }
  const runs = files.map((traceFile) => ({ traceFile }));
  writeFileSync(join(dir, "data/use-cases.json"), JSON.stringify({ useCases: [{ runs }] }));
  writeReferenceSources(dir, files);
}

test("bundler requires every runnable reference path to be indexed and recorded", async (t) => {
  const dir = bundleFixture(t);
  const file = "sample--baseline.json";
  const reference = join(dir, "../../packages/agent-reference/scenario-runs.json");
  writeFileSync(reference, JSON.stringify({ paths: [{ status: "runs", trace: file }] }));
  const output = join(dir, "data/bundle.js");
  writeFileSync(output, "previous valid bundle");
  const bundle = () =>
    promisify(execFile)(process.execPath, [join(dir, "scripts/bundle-data.mjs")]);

  await assert.rejects(bundle(), /sample--baseline\.json.*missing from the explorer run index/);
  writeTraceIndex(dir, [file]);
  await assert.rejects(bundle(), /sample--baseline\.json.*missing from the explorer recordings/);
  assert.equal(readFileSync(output, "utf8"), "previous valid bundle");
});

test("bundler refuses explorer runs the reference does not run and fixtures named after reference runs", async (t) => {
  const dir = bundleFixture(t);
  const file = "sample--baseline.json";
  const reference = join(dir, "../../packages/agent-reference/scenario-runs.json");
  const recording = join(dir, "traces", file);
  const output = join(dir, "data/bundle.js");
  writeFileSync(output, "previous valid bundle");
  const bundle = () =>
    promisify(execFile)(process.execPath, [join(dir, "scripts/bundle-data.mjs")]);
  const trace = {
    schema: "agent-trace/0.1",
    scenario: { id: "sample" },
    configuration: { id: "baseline" },
    events: [{ step: 1, kind: "record" }],
  };
  const stale = /sample--baseline\.json: explorer run index lists runs the reference does not run/;
  writeTraceIndex(dir, [file]);
  writeFileSync(recording, JSON.stringify(trace));
  // The reference dropped the path.
  await assert.rejects(bundle(), stale);
  // The reference now blocks it.
  writeFileSync(reference, JSON.stringify({ paths: [{ status: "blocked", trace: file }] }));
  await assert.rejects(bundle(), stale);
  // The index still lists it, but its recording is gone.
  rmSync(recording);
  await assert.rejects(bundle(), stale);
  assert.equal(readFileSync(output, "utf8"), "previous valid bundle");
  // A development fixture is not a reference run and still bundles.
  writeFileSync(recording, JSON.stringify({ ...trace, generated: { core: "fixture" } }));
  await bundle();
  const previous = readFileSync(output, "utf8");
  // A fixture must not stand in for a reference recording of the same name.
  writeFileSync(reference, JSON.stringify({ paths: [{ status: "runs", trace: file }] }));
  await assert.rejects(
    bundle(),
    /sample--baseline\.json: fixture trace uses the name of a reference run/,
  );
  assert.equal(readFileSync(output, "utf8"), previous);
});

test("bundler compares restored events with both reference outline formats and checks catalogue coverage", async (t) => {
  const dir = bundleFixture(t);
  const file = "sample--baseline.json";
  const reference = join(dir, "../../packages/agent-reference");
  const event = {
    agent: "reviewer-agent",
    part: "outbound-gate",
    kind: "decision",
    reason: "approval-given",
  };
  writeTraceIndex(dir, [file]);
  writeFileSync(
    join(reference, "scenario-runs.json"),
    JSON.stringify({ paths: [{ status: "runs", trace: file }, { status: "blocked" }] }),
  );
  mkdirSync(join(reference, "outlines"));
  const outline = join(reference, "outlines", file);
  // A wait for the record stays in the trace. CF-7 leaves it out of the outline.
  const wait = {
    agent: "reviewer-agent",
    part: "record",
    kind: "record",
    reason: "record-unavailable",
  };
  writeFileSync(outline, JSON.stringify([event]));
  writeFileSync(
    join(dir, "traces", file),
    JSON.stringify({
      schema: "agent-trace/0.1",
      scenario: { id: "sample" },
      configuration: { id: "baseline" },
      events: [
        { step: 1, ...event, reason: null },
        { step: 1, kind: "record" },
        { step: 1, ...wait },
      ],
      explorerCopy: {
        encoding: "event-values/1",
        values: [event.reason],
        refs: [[["events", 0, "reason"], 0]],
      },
    }),
  );
  const sourceTrace = join(reference, "traces", file);
  mkdirSync(join(reference, "traces"));
  writeFileSync(sourceTrace, '{"source":"sample"}\n');
  writeTraceIndex(dir, [file], { [file]: { sourceSha256: sha256(sourceTrace) } });
  const bundle = () =>
    promisify(execFile)(process.execPath, [join(dir, "scripts/bundle-data.mjs")]);
  const catalogue = join(dir, "data/use-cases.json");
  await assert.rejects(bundle(), /sample--baseline\.json.*missing from the explorer catalogue/);
  writeFileSync(catalogue, JSON.stringify({ useCases: [] }));
  await assert.rejects(bundle(), /sample--baseline\.json.*missing from the explorer catalogue/);
  writeFileSync(catalogue, JSON.stringify({ useCases: [{ runs: [{ traceFile: file }] }] }));
  await bundle();
  writeFileSync(outline, JSON.stringify({ schema: "agent-outline/0.1", entries: [event] }));
  await bundle();

  const output = join(dir, "data/bundle.js");
  const previous = readFileSync(output, "utf8");
  for (const refused of [[{ ...event, reason: "within-limits" }], [event, wait]]) {
    writeFileSync(outline, JSON.stringify(refused));
    await assert.rejects(bundle(), /sample--baseline\.json.*differs from the reference outline/);
  }
  assert.equal(readFileSync(output, "utf8"), previous);
  rmSync(outline);
  await assert.rejects(bundle(), /sample--baseline\.json.*reference outline is missing/);
});

const REIMPORT =
  /python3 scripts\/import-engine-runs\.py \.\.\/\.\.\/packages\/agent-reference\/traces \.\.\/\.\.\/packages\/agent-reference\/scenario-runs\.json/;

test("bundler refuses a recording imported from a different reference trace or linked table", async (t) => {
  const dir = bundleFixture(t);
  const file = "sample--baseline.json";
  const reference = join(dir, "../../packages/agent-reference");
  const key = `sha-256:${"a".repeat(64)}`;
  const table = JSON.stringify({
    [key]: {
      what: "record-entry",
      context: "urn:context",
      jsonld: "{}",
      turtle: "<urn:s> a <urn:t> .",
    },
  });
  const linkedTable = "linked/sample--baseline.json";
  writeFileSync(
    join(reference, "scenario-runs.json"),
    JSON.stringify({ paths: [{ status: "runs", trace: file }] }),
  );
  mkdirSync(join(reference, "outlines"));
  writeFileSync(join(reference, "outlines", file), "[]");
  writeFileSync(
    join(dir, "data/use-cases.json"),
    JSON.stringify({ useCases: [{ runs: [{ traceFile: file }] }] }),
  );
  mkdirSync(join(dir, "traces/linked"));
  writeFileSync(
    join(dir, "traces", file),
    JSON.stringify({
      schema: "agent-trace/0.1",
      scenario: { id: "sample" },
      configuration: { id: "baseline" },
      linkedTable,
      events: [{ step: 1, kind: "record", linked: [key] }],
    }),
  );
  writeFileSync(join(dir, "traces", linkedTable), table);
  const sourceTrace = join(reference, "traces", file);
  const sourceTable = join(reference, "traces", linkedTable);
  mkdirSync(join(reference, "traces/linked"), { recursive: true });
  writeFileSync(sourceTrace, '{"source":"one"}\n');
  writeFileSync(sourceTable, table);
  const digests = { sourceSha256: sha256(sourceTrace), linkedSha256: sha256(sourceTable) };
  writeTraceIndex(dir, [file], { [file]: digests });
  const output = join(dir, "data/bundle.js");
  const bundle = () =>
    promisify(execFile)(process.execPath, [join(dir, "scripts/bundle-data.mjs")]);
  await bundle();
  const previous = readFileSync(output, "utf8");
  async function fails(pattern) {
    await assert.rejects(bundle(), (e) => {
      assert.match(e.stderr, pattern);
      assert.match(e.stderr, REIMPORT);
      return true;
    });
    assert.equal(readFileSync(output, "utf8"), previous);
  }
  // The reference trace was regenerated, but the outline did not change.
  writeFileSync(sourceTrace, '{"source":"two"}\n');
  await fails(/sample--baseline\.json.*imported from a different reference trace/);
  writeFileSync(sourceTrace, '{"source":"one"}\n');
  await bundle();
  // The reference linked table changed.
  writeFileSync(sourceTable, `${table}\n`);
  await fails(/sample--baseline\.json.*imported from a different reference linked table/);
  writeFileSync(sourceTable, table);
  // An index without digests (an import that predates them) cannot be checked.
  writeTraceIndex(dir, [file], { [file]: { linkedSha256: digests.linkedSha256 } });
  await fails(/sample--baseline\.json.*records no source digest/);
  writeTraceIndex(dir, [file], { [file]: { sourceSha256: digests.sourceSha256 } });
  await fails(/sample--baseline\.json.*records no source digest/);
  writeTraceIndex(dir, [file], { [file]: digests });
  // The reference no longer has the trace.
  rmSync(sourceTrace);
  await fails(/sample--baseline\.json.*reference trace is missing/);
});

test("bundler refuses an empty reference, fixtures in a public build and catalogue runs with no recording", async (t) => {
  const dir = bundleFixture(t);
  const output = join(dir, "data/bundle.js");
  writeFileSync(output, "previous valid bundle");
  const run = (env = {}) =>
    promisify(execFile)(process.execPath, [join(dir, "scripts/bundle-data.mjs")], {
      env: { ...process.env, AX_ALLOW_EMPTY_REFERENCE: "", ...env },
    });
  // Empty manifests must not pass vacuously.
  await assert.rejects(run(), /reference lists no runnable path/);
  assert.equal(readFileSync(output, "utf8"), "previous valid bundle");
  await run({ AX_ALLOW_EMPTY_REFERENCE: "1" });

  // A development fixture never ships in the public build.
  const fixture = "dev-sample--baseline.json";
  writeTraceIndex(dir, [fixture]);
  writeFileSync(
    join(dir, "traces", fixture),
    JSON.stringify({
      schema: "agent-trace/0.1",
      scenario: { id: "dev-sample" },
      configuration: { id: "baseline" },
      generated: { core: "fixture" },
      events: [{ step: 1, kind: "record" }],
    }),
  );
  await run({ AX_ALLOW_EMPTY_REFERENCE: "1" });
  const previous = readFileSync(output, "utf8");
  await assert.rejects(
    run({ AX_ALLOW_EMPTY_REFERENCE: "1", AX_PUBLIC: "1" }),
    /dev-sample--baseline\.json: fixture traces are not published/,
  );
  assert.equal(readFileSync(output, "utf8"), previous);

  // Every runnable catalogue run has a recording, in both directions.
  const catalogue = join(dir, "data/use-cases.json");
  writeFileSync(
    catalogue,
    JSON.stringify({
      useCases: [
        {
          runs: [
            { traceFile: fixture },
            { traceFile: "gone--baseline.json" },
            { traceFile: "held--baseline.json", status: "blocked" },
          ],
        },
      ],
    }),
  );
  await assert.rejects(
    run({ AX_ALLOW_EMPTY_REFERENCE: "1" }),
    /gone--baseline\.json: catalogue lists runs with no recording/,
  );
  assert.equal(readFileSync(output, "utf8"), previous);
});

test("the public bundle includes optional matrix documents and leaves out the roadmap", (t) => {
  const dir = bundleFixture(t);
  writeFileSync(join(dir, "data/roadmap.json"), '{"note":"Internal fixture roadmap"}');
  const source = join(dir, "../../packages/agent-reference/conformance");
  const readBundle = () => {
    const bundle = { window: {} };
    vm.runInNewContext(buildPublicBundle(dir).output, bundle);
    return bundle.window.AGENT_EXPLORER_DATA;
  };
  const withoutMatrix = readBundle();
  assert.equal(withoutMatrix.conformance, undefined);
  assert.equal(withoutMatrix.roadmap, undefined);

  mkdirSync(source);
  const matrix = {
    schema: "agent-conformance/0.1",
    document: "40-conformance.md",
    requirements: [{ id: "CF-8", status: "partly", note: "Fictional sample." }],
  };
  writeFileSync(join(source, "40-conformance.json"), JSON.stringify(matrix));
  writeFileSync(join(source, "README.md"), "Format notes.");
  const withMatrix = readBundle();
  assert.equal(JSON.stringify(withMatrix.conformance), JSON.stringify([matrix]));
  assert.equal(withMatrix.roadmap, undefined);

  const local = join(dir, "data/conformance");
  mkdirSync(local);
  writeFileSync(join(local, "40-conformance.json"), JSON.stringify(matrix));
  rmSync(source, { recursive: true });
  const withLocalMatrix = readBundle();
  assert.equal(JSON.stringify(withLocalMatrix.conformance), JSON.stringify([matrix]));
});

function buildPublicBundle(dir, { publicBuild = true } = {}) {
  const log = join(dir, "warnings.log");
  const stderr = openSync(log, "w");
  try {
    const child = spawnSync(process.execPath, [join(dir, "scripts/bundle-data.mjs")], {
      env: { ...process.env, AX_PUBLIC: publicBuild ? "1" : "" },
      stdio: ["ignore", "ignore", stderr],
    });
    assert.ifError(child.error);
    const warnings = readFileSync(log, "utf8");
    assert.equal(child.status, 0, warnings);
    const output = readFileSync(join(dir, "data/bundle.js"), "utf8");
    return { output, warnings };
  } finally {
    closeSync(stderr);
  }
}

test("the public bundle reads regular spec Markdown and skips spec symlinks", (t) => {
  const dir = bundleFixture(t);
  const specsDir = join(dir, "../../docs/specs/agent");
  mkdirSync(specsDir, { recursive: true });
  const markdown = "# Public spec\n\nPublic content.\n";
  writeFileSync(join(specsDir, "public.md"), markdown);
  const roadmap = join(dir, "data/roadmap.json");
  writeFileSync(roadmap, JSON.stringify({ text: "private roadmap fixture" }));
  symlinkSync(roadmap, join(specsDir, "external.md"));
  symlinkSync("public.md", join(specsDir, "internal.md"));

  const { output, warnings } = buildPublicBundle(dir);
  assert.equal(
    output.includes("private roadmap fixture"),
    false,
    "the roadmap leaked into the bundle",
  );
  const bundle = { window: {} };
  vm.runInNewContext(output, bundle);
  assert.deepEqual(structuredClone(bundle.window.AGENT_EXPLORER_DATA.specs), [
    { id: "public", title: "Public spec", markdown },
  ]);
  assert.match(warnings, /external\.md.*symlink/);
  assert.match(warnings, /internal\.md.*symlink/);
});

test("the public bundle skips dangling spec symlinks and non-file entries", (t) => {
  const dir = bundleFixture(t);
  const specsDir = join(dir, "../../docs/specs/agent");
  mkdirSync(specsDir, { recursive: true });
  symlinkSync("missing.md", join(specsDir, "dangling.md"));
  mkdirSync(join(specsDir, "directory.md"));

  const { output, warnings } = buildPublicBundle(dir);
  assert.match(output, /"specs":\[\]/);
  assert.match(warnings, /dangling\.md.*symlink/);
  assert.match(warnings, /directory\.md.*regular file/);
});

test("the public bundle skips a specs directory reached through an outside ancestor", (t) => {
  const dir = bundleFixture(t);
  const docs = join(dir, "../../docs");
  const outside = join(dir, "outside");
  mkdirSync(docs);
  mkdirSync(join(outside, "agent"), { recursive: true });
  writeFileSync(join(outside, "agent/outside.md"), "# Private spec");
  symlinkSync(outside, join(docs, "specs"), "dir");

  const { output, warnings } = buildPublicBundle(dir);
  assert.equal(output.includes("Private spec"), false, "the outside spec leaked into the bundle");
  assert.match(output, /"specs":\[\]/);
  assert.match(warnings, /docs\/specs\/agent.*outside/);
});

test("bundler rejects oversized traces, unsafe keys and duplicate keys before replacing output", async (t) => {
  const dir = bundleFixture(t);
  const trace = {
    schema: "agent-trace/0.1",
    scenario: { id: "test" },
    configuration: { id: "baseline" },
    events: [{ seq: 1, step: 1, kind: "record" }],
  };
  const input = join(dir, "traces/a.json");
  const output = join(dir, "data/bundle.js");
  writeTraceIndex(dir, ["a.json", "b.json"]);
  writeFileSync(output, "previous valid bundle");
  async function fails(pattern) {
    await assert.rejects(
      promisify(execFile)(process.execPath, [join(dir, "scripts/bundle-data.mjs")]),
      (e) => {
        assert.match(e.stderr, pattern);
        return true;
      },
    );
    assert.equal(readFileSync(output, "utf8"), "previous valid bundle");
  }
  writeFileSync(input, JSON.stringify({ ...trace, events: [{ caption: "x".repeat(12_000_000) }] }));
  await fails(/trace file is .*limit is 12000000 bytes/);
  writeFileSync(input, JSON.stringify({ ...trace, scenario: { id: "../../escape" } }));
  await fails(/unsafe trace key/);
  writeFileSync(input, JSON.stringify(trace));
  writeFileSync(join(dir, "traces/b.json"), JSON.stringify(trace));
  await fails(/duplicate trace key/);
});

test("bundler refuses a trace file missing from the run index", async (t) => {
  const dir = bundleFixture(t);
  const file = "formerly-runnable--baseline.json";
  writeFileSync(join(dir, "traces", file), "not read");
  await assert.rejects(
    promisify(execFile)(process.execPath, [join(dir, "scripts/bundle-data.mjs")]),
    /formerly-runnable--baseline\.json.*not in the run index/,
  );
});

test("bundler refuses indexed trace symlinks before replacing output", async (t) => {
  const dir = bundleFixture(t);
  const file = "sample--baseline.json";
  writeTraceIndex(dir, [file]);
  const outside = join(dir, "outside.json");
  writeFileSync(
    outside,
    JSON.stringify({
      schema: "agent-trace/0.1",
      scenario: { id: "sample" },
      configuration: { id: "baseline" },
      events: [],
    }),
  );
  symlinkSync(outside, join(dir, "traces", file));
  const output = join(dir, "data/bundle.js");
  writeFileSync(output, "previous valid bundle");
  await assert.rejects(
    promisify(execFile)(process.execPath, [join(dir, "scripts/bundle-data.mjs")]),
    /sample--baseline\.json: expected a regular trace file/,
  );
  assert.equal(readFileSync(output, "utf8"), "previous valid bundle");
});

test("standalone runtime import refuses before changing the trace directory, manifest or bundle", (t) => {
  const dir = bundleFixture(t);
  const script = "scripts/import-traces.mjs";
  copyFileSync(join(root, script), join(dir, script));
  const source = join(dir, "source");
  mkdirSync(source);
  writeFileSync(
    join(source, "aa-trace-sample--baseline.json"),
    JSON.stringify({
      schema: "agent-trace/0.1",
      scenario: { id: "sample" },
      configuration: { id: "baseline" },
      events: [],
    }),
  );
  const manifest = join(dir, "data/scenario-runs.json");
  const before = readFileSync(manifest, "utf8");
  const output = join(dir, "data/bundle.js");
  writeFileSync(output, "previous valid bundle");
  const log = join(dir, "import.log");
  const stderr = openSync(log, "w");
  try {
    const child = spawnSync(process.execPath, [join(dir, script), source], {
      stdio: ["ignore", "ignore", stderr],
    });
    assert.ifError(child.error);
    assert.equal(child.status, 1);
  } finally {
    closeSync(stderr);
  }
  assert.match(
    readFileSync(log, "utf8"),
    /requires a scenario run manifest.*import-engine-runs\.py/,
  );
  assert.deepEqual(readdirSync(join(dir, "traces")), []);
  assert.equal(readFileSync(manifest, "utf8"), before);
  assert.equal(readFileSync(output, "utf8"), "previous valid bundle");
});

test("scenario descriptions use the check names the site shows", () => {
  // The import copies these texts as they are, so an old name in the source reaches the page.
  const { paths } = JSON.parse(readFileSync(join(root, "data/scenario-runs.json"), "utf8"));
  const source = readFileSync(
    join(root, "../../packages/agent-reference/scenarios/mortgage-main.json"),
    "utf8",
  );
  for (const path of ["translation-grants-more", "mailbox-reply-as-evidence", "origin-record-forwarded"]) {
    const { what } = paths.find((run) => run.scenario === "mortgage-main" && run.path === path);
    assert.ok(source.includes(JSON.stringify(what)), path);
  }
  assert.doesNotMatch(source, /\b(?:evidence (?:check|gate)|data terms gate)\b/);
});

test("engine reimport removes blocked traces and wholly unreferenced tables", async (t) => {
  const dir = bundleFixture(t);
  const script = "scripts/import-engine-runs.py";
  for (const name of [script, "scripts/use-cases.src.py"]) {
    copyFileSync(join(root, name), join(dir, name));
  }
  const specs = join(dir, "../../docs/specs/agent");
  mkdirSync(specs, { recursive: true });
  copyFileSync(join(root, "../../docs/specs/agent/01-core.md"), join(specs, "01-core.md"));
  const catalogueSpec = join(specs, "35-use-cases.md");
  writeFileSync(catalogueSpec, "# Fixture catalogue spec\n");
  const source = join(dir, "source");
  mkdirSync(join(source, "linked"), { recursive: true });
  const manifest = join(dir, "source-runs.json");
  const importRuns = () => promisify(execFile)("python3", [join(dir, script), source, manifest]);
  const key = `sha-256:${"a".repeat(64)}`;
  const table = {
    [key]: {
      what: "record-entry",
      context: "urn:context",
      jsonld: "{}",
      turtle: "<urn:s> a <urn:t> .",
    },
  };
  const makeRow = (scenario, path) => {
    const id = path === "main" ? scenario : `${scenario}--${path}`;
    const trace = `${id}--baseline.json`;
    const linkedTable = `linked/${scenario}--baseline.json`;
    writeFileSync(
      join(source, trace),
      JSON.stringify({
        schema: "agent-trace/0.1",
        scenario: { id },
        configuration: { id: "baseline" },
        generated: { core: "fixture" },
        linkedTable,
        agents: [],
        events: [{ step: 1, kind: "record", linked: [key] }],
      }),
    );
    writeFileSync(join(source, linkedTable), JSON.stringify(table));
    return { scenario, path, trace, status: "runs" };
  };
  const keep = makeRow("sample", "main");
  const branch = makeRow("sample", "branch-1");
  const whole = makeRow("whole", "main");
  const writeRuns = (paths) => writeFileSync(manifest, JSON.stringify({ paths }));
  writeRuns([keep, branch, whole]);
  await importRuns();
  assert.equal(readFileSync(catalogueSpec, "utf8"), "# Fixture catalogue spec\n");
  // The run index records the digest of each source trace and linked table it imported.
  const imported = JSON.parse(readFileSync(join(dir, "data/scenario-runs.json"), "utf8"));
  for (const row of [keep, branch, whole]) {
    const entry = imported.paths.find(({ trace }) => trace === row.trace);
    assert.equal(entry.sourceSha256, sha256(join(source, row.trace)));
    assert.equal(entry.linkedSha256, sha256(join(source, `linked/${row.scenario}--baseline.json`)));
  }

  const traces = join(dir, "traces");
  const linked = join(traces, "linked");
  assert.deepEqual(readdirSync(traces).sort(), ["linked", keep.trace, branch.trace, whole.trace]);
  assert.deepEqual(readdirSync(linked).sort(), ["sample--baseline.json", "whole--baseline.json"]);
  // A blocked row never authorizes a trace, even if it still includes its old filename.
  writeRuns([keep, { ...branch, status: "blocked" }, { ...whole, status: "blocked" }]);
  await importRuns();
  assert.deepEqual(readdirSync(traces).sort(), ["linked", keep.trace]);
  assert.deepEqual(readdirSync(linked), ["sample--baseline.json"]);
  assert.deepEqual(readdirSync(join(dir, "data/traces")).sort(), ["linked", keep.trace]);
  assert.deepEqual(readdirSync(join(dir, "data/traces/linked")), ["sample--baseline.json"]);
  assert.deepEqual(readdirSync(join(source, "linked")).sort(), [
    "sample--baseline.json",
    "whole--baseline.json",
  ]);

  // A source trace that is missing fails the import before the manifest is replaced, so the
  // previous import still bundles.
  const runsFile = join(dir, "data/scenario-runs.json");
  const priorRuns = readFileSync(runsFile, "utf8");
  writeRuns([
    { ...keep, status: "blocked" },
    { ...branch, trace: "absent--baseline.json" },
  ]);
  await assert.rejects(importRuns(), /absent--baseline\.json/);
  assert.equal(readFileSync(runsFile, "utf8"), priorRuns);
  assert.deepEqual(readdirSync(traces).sort(), ["linked", keep.trace]);
  writeRuns([keep, { ...branch, status: "blocked" }, { ...whole, status: "blocked" }]);

  const outside = join(dir, "outside.json");
  writeFileSync(outside, "keep");
  for (const path of [join(traces, branch.trace), join(linked, "whole--baseline.json")]) {
    symlinkSync(outside, path);
    await assert.rejects(importRuns(), /expected a regular file inside traces/);
    assert.equal(readFileSync(path, "utf8"), "keep");
    rmSync(path);
  }
  rmSync(linked, { recursive: true });
  symlinkSync(source, linked, "dir");
  await assert.rejects(importRuns(), /linked must be a regular directory inside traces/);
  assert.equal(readFileSync(outside, "utf8"), "keep");
});

test("the bundle copies only referenced tables and validates their size and event keys", async (t) => {
  const dir = bundleFixture(t);
  const reference = "linked/test--baseline.json";
  const key = `sha-256:${"a".repeat(64)}`;
  const trace = {
    schema: "agent-trace/0.1",
    scenario: { id: "test" },
    configuration: { id: "baseline" },
    generated: { core: "fixture" },
    linkedTable: reference,
    events: [{ step: 1, kind: "record", linked: [key] }],
  };
  const table =
    JSON.stringify({
      [key]: {
        what: "record-entry",
        context: "urn:context",
        jsonld: "{}",
        turtle: "<urn:s> a <urn:t> .",
      },
    }) + "\n";
  const input = join(dir, "traces/a.json");
  const source = join(dir, "traces", reference);
  const output = join(dir, "data/traces", reference);
  mkdirSync(join(dir, "traces/linked"));
  writeTraceIndex(dir, ["a.json"]);
  writeFileSync(input, JSON.stringify(trace));
  writeFileSync(source, table);
  writeFileSync(join(dir, "traces/linked/unused.json"), "{}");
  // A fixture recording: the public build refuses fixtures, so this is the development bundle.
  const bundle = buildPublicBundle(dir, { publicBuild: false });
  assert.doesNotMatch(bundle.output, /linkedTable|linked\/test--baseline\.json/);
  assert.deepEqual(readdirSync(join(dir, "data/traces/linked")), ["test--baseline.json"]);
  assert.equal(readFileSync(output, "utf8"), table);
  const deployed = JSON.parse(readFileSync(join(dir, "data/traces/test--baseline.json"), "utf8"));
  assert.equal(deployed.linkedTable, reference);
  assert.deepEqual(deployed.events[0].linked, [key]);

  async function fails(pattern) {
    await assert.rejects(
      promisify(execFile)(process.execPath, [join(dir, "scripts/bundle-data.mjs")]),
      (e) => {
        assert.match(e.stderr, pattern);
        return true;
      },
    );
    assert.equal(readFileSync(output, "utf8"), table);
  }
  writeFileSync(source, " ".repeat(12_000_001));
  await fails(/linked table is .*limit is 12000000 bytes/);
  writeFileSync(source, "{}");
  await fails(/linked view is missing/);
  rmSync(source);
  const outside = join(dir, "outside.json");
  writeFileSync(outside, table);
  symlinkSync(outside, source);
  await fails(/linked table must be a regular file/);
  rmSync(join(dir, "traces/linked"), { recursive: true });
  symlinkSync(dir, join(dir, "traces/linked"), "dir");
  await fails(/linked tables require a regular directory/);
  writeFileSync(input, JSON.stringify({ ...trace, linkedTable: "../roadmap.json" }));
  await fails(/Invalid linked table reference/);
});

// A small DOM seam for asynchronous state tests; browser layout is checked separately.
function exploreDOM(setup) {
  const nodes = new Map();
  function node(key) {
    if (!nodes.has(key))
      nodes.set(key, {
        innerHTML: "",
        style: { setProperty() {} },
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {},
        querySelector: (selector) =>
          [".phone", ".rdf-dialog-content", "[data-rdf-close]"].includes(selector)
            ? node(selector)
            : null,
        querySelectorAll: () => [],
        addEventListener(type, listener) {
          this[type] = listener;
        },
        closest() {
          return node("parent");
        },
      });
    return nodes.get(key);
  }
  const buttons = [node("back"), node("next"), node("play")];
  const container = {
    innerHTML: "",
    querySelector: (selector) => {
      if (
        selector === ".tick.cur" ||
        selector.startsWith(".tick[data-i=") ||
        selector.startsWith(".scrub-step[data-run=")
      )
        return null;
      if (selector === ".scrub-track") return node("#scrub").innerHTML ? node(selector) : null;
      return node(selector);
    },
    querySelectorAll: (selector) => (selector === ".timeline button" ? buttons : []),
  };
  Object.assign(setup.window, { innerWidth: 1200, addEventListener() {} });
  Object.assign(setup.context, {
    document: { body: node("body"), dispatchEvent() {} },
    CustomEvent: class {},
    cancelAnimationFrame() {},
  });
  vm.runInContext(readFileSync(root + "js/explore.js", "utf8"), setup.context);
  return { container, node, buttons, E: setup.AX.explore };
}

test("Explore shows loading, ignores controls until ready and cannot repaint after unmount", async () => {
  let complete,
    calls = 0;
  const setup = browser(() => {
    calls++;
    return new Promise((resolve) => {
      complete = resolve;
    });
  });
  const { E, container, node, buttons } = exploreDOM(setup);
  const ready = E.mount(container, { scenario: "fixture" });
  assert.match(node("#stage-figure").innerHTML, /role="status">Loading trace/);
  assert.ok(buttons.every((b) => b.disabled));
  assert.doesNotThrow(() => {
    E.home();
    E.end();
    E.move(1);
    E.toggle();
  });
  E.unmount();
  container.innerHTML = "another view";
  complete({ ok: true, json: async () => structuredClone(copy.packed) });
  await ready;
  assert.equal(container.innerHTML, "another view");
  assert.equal(E.state.trace, null);
  assert.equal(calls, 1);
});

test("Explore reports a plain loading error and permits an explicit retry", async () => {
  let calls = 0;
  const setup = browser(async () => {
    calls++;
    return { ok: false, status: 503 };
  });
  const { E, container, node } = exploreDOM(setup);
  await E.mount(container, { scenario: "fixture" });
  assert.match(node("#stage-figure").innerHTML, /role="alert"/);
  assert.match(node("#stage-figure").innerHTML, /Could not load this trace.*HTTP 503/);
  assert.match(node("#stage-figure").innerHTML, /Try again/);
  await E.apply({ scenario: "fixture" });
  assert.equal(calls, 2);
  E.unmount();
});

test("Explore keeps the inspector open when a shared table is unavailable", async (t) => {
  const file = "age-check--baseline.json";
  const trace = JSON.parse(readFileSync(join(root, "traces", file), "utf8"));
  delete trace.linked;
  delete trace.linkedTable;
  const dir = bundleFixture(t);
  writeTraceIndex(dir, [file]);
  writeReferenceRuns(dir, [file]);
  writeFileSync(join(dir, "traces", file), JSON.stringify(trace));
  const bundle = { window: {} };
  vm.runInNewContext(buildPublicBundle(dir).output, bundle);
  trace.linkedTable = "linked/age-check--baseline.json";
  const traceUrl = `data/traces/${file}`;
  const requests = [];
  const setup = browser(async (url) => {
    requests.push(url);
    return url === traceUrl ? { ok: true, json: async () => trace } : { ok: false, status: 404 };
  }, bundle.window.AGENT_EXPLORER_DATA);
  for (const name of ["diagram", "phone"])
    vm.runInContext(readFileSync(root + "js/" + name + ".js", "utf8"), setup.context);
  const { E, container, node } = exploreDOM(setup);
  const { seq } = trace.events.find((e) => e.kind === "check" && e.linked?.length);
  await E.mount(container, { scenario: "age-check", seq });
  assert.deepEqual(requests, [traceUrl]);
  const linked = () => node("#inspector").innerHTML.split('<details class="rdf-linked"')[1];
  assert.match(linked(), /Loading/);
  // Opening the group asks for the table, and failing does not ask again by itself.
  const open = { target: { open: true, matches: (s) => s.includes("linked"), contains: () => false } };
  node("#inspector").toggle(open);
  await new Promise(setImmediate);
  node("#inspector").toggle(open);
  await new Promise(setImmediate);
  assert.deepEqual(requests, [traceUrl, "data/traces/linked/age-check--baseline.json"]);
  assert.match(linked(), /^ open>/);
  assert.match(node("#inspector").innerHTML, /The linked RDF views could not be loaded\./);
  assert.match(node("#inspector").innerHTML, /Step \d+ of /);
  E.unmount();
});

test("Home shows the model layer count and seeks the current walkthrough chapters", () => {
  const setup = browser(() => {
    throw new Error("unexpected fetch");
  });
  setup.AX.data.walkthrough = {
    recorded: "1 December 2026",
    chapters: [
      { at: 0, title: "Introduction" },
      { at: 334, title: "Try it" },
    ],
  };
  setup.AX.views = [{ id: "layers" }];
  vm.runInContext(readFileSync(root + "js/home.js", "utf8"), setup.context);
  const video = {
    play() {
      this.played = true;
    },
  };
  const chapter = {
    dataset: { at: "334" },
    addEventListener(type, fn) {
      this[type] = fn;
    },
  };
  const page = {
    innerHTML: "",
    querySelector: (selector) => (selector === "video" ? video : null),
    querySelectorAll: () => [chapter],
  };
  setup.AX.render.home(page);
  assert.match(page.innerHTML, new RegExp("The " + model.layers.length + " questions"));
  assert.match(page.innerHTML, /poster="media\/answerable-walkthrough-poster\.jpg"/);
  assert.match(page.innerHTML, /src="media\/answerable-walkthrough\.vtt"/);
  assert.match(page.innerHTML, /Recorded 1 December 2026\. The narration is a synthetic copy of Jesse Wright’s voice\./);
  const chapters = Array.from(
    page.innerHTML.matchAll(/data-at="(\d+)"><span class="t">([^<]+)<\/span>([^<]+)<\/button>/g),
    (match) => match.slice(1),
  );
  assert.deepEqual(chapters, [
    ["0", "0:00", "Introduction"],
    ["334", "5:34", "Try it"],
  ]);
  chapter.click();
  assert.equal(video.currentTime, 334);
  assert.equal(video.played, true);
});

test("Explore uses one step count, shows recorded branch decisions and keeps the raw trace", async (t) => {
  const dir = bundleFixture(t);
  const keys = [
    "mortgage-main--baseline",
    "mortgage-core--baseline",
    "mortgage-over-ask--baseline",
    "mortgage-injected-fee--baseline",
    "mortgage-main--fee-payee-differs--baseline",
  ];
  writeTraceIndex(
    dir,
    keys.map((key) => `${key}.json`),
  );
  writeReferenceRuns(
    dir,
    keys.map((key) => `${key}.json`),
  );
  for (const key of keys) {
    const source = join(root, "traces", key + ".json");
    copyFileSync(source, join(dir, "traces", key + ".json"));
    const { linkedTable } = JSON.parse(readFileSync(source, "utf8"));
    if (linkedTable) {
      mkdirSync(join(dir, "traces/linked"), { recursive: true });
      copyFileSync(join(root, "traces", linkedTable), join(dir, "traces", linkedTable));
    }
  }
  await promisify(execFile)(process.execPath, [join(dir, "scripts/bundle-data.mjs")]);
  const bundle = { window: {} };
  vm.runInNewContext(readFileSync(join(dir, "data/bundle.js"), "utf8"), bundle);
  const digest = "sha-256:" + "a".repeat(64);
  const setup = browser(
    async (url) => ({
      ok: true,
      json: async () => {
        const doc = traceData.restore(JSON.parse(readFileSync(join(dir, url), "utf8")));
        if (doc.scenario?.id === "mortgage-main") {
          doc.events
            .find((e) => e.seq === 82)
            .packet.attachments.push({ bytes: null, bytesOmitted: true, digest, byteLength: 4096 });
        }
        return doc;
      },
    }),
    bundle.window.AGENT_EXPLORER_DATA,
  );
  for (const name of ["diagram", "phone"])
    vm.runInContext(readFileSync(root + "js/" + name + ".js", "utf8"), setup.context);
  const { E, container, node } = exploreDOM(setup);
  node(".stage").clientWidth = 738;
  await E.mount(container, { scenario: "mortgage-main", step: 29, level: "steps" });
  assert.match(node("#pos").innerHTML, /^<strong>Step 28 of 36<\/strong>/);
  assert.match(node("#inspector").innerHTML, /Step 28 of 36/);
  const scrub = node("#scrub").innerHTML;
  const labels = Array.from(scrub.matchAll(/class="scrub-label"[^>]+>(\d+)<\/button>/g), (match) =>
    Number(match[1]),
  );
  assert.deepEqual(
    labels,
    Array.from({ length: 36 }, (_, i) => i + 1),
  );
  assert.match(setup.AX.lastExploreHash, /step=29/);
  assert.match(scrub, /Sam is asked, and the agent shares the evidence/);

  await E.apply({ scenario: "mortgage-main", seq: 82, level: "checks" });
  const stage = node("#stage-figure").innerHTML;
  assert.match(stage, /viewBox="-28 -4 1112 522"/);
  assert.match(stage, /North Bank’s agent/);
  assert.match(stage, /North Bank \(fictional\)/);
  assert.doesNotMatch(stage, /scale\(/);
  assert.match(node("#parties").innerHTML, /Harbour Bank’s agent/);
  assert.match(node("#caption").textContent, /North Bank’s agent sends/);
  assert.match(stage, /y="472"[^>]*class="msg-label-bg"/);
  assert.match(stage, /id="ax-packet".*?<rect x="-11" y="-8"/s);

  const inspector = node("#inspector");
  assert.match(
    inspector.innerHTML,
    /<pre class="json rdf-doc"[^>]*><code><span class="tok-punctuation">\{<\/span>\n {2}<span class="tok-key">&quot;id&quot;<\/span>/,
  );
  assert.doesNotMatch(inspector.innerHTML, /&quot;@context&quot;/);
  assert.ok(inspector.innerHTML.includes("<code>" + digest + "</code>"));
  inspector.click({
    target: {
      closest: (selector) =>
        selector === ".rdf-view"
          ? { id: "rdf-inspector-0" }
          : selector === "[data-rdf-context]"
            ? {}
            : null,
    },
  });
  assert.match(
    inspector.innerHTML,
    /<pre class="json rdf-doc"[^>]*><code><span class="tok-punctuation">\{<\/span>\n {2}<span class="tok-keyword">&quot;@context&quot;<\/span>/,
  );
  const event = E.state.trace.events.find((e) => e.seq === 82);
  const stripTokens = (html) => html.replace(/<span class="tok-[a-z-]+">([^<>]*)<\/span>/g, "$1");
  const linkedPanes = Array.from(
    inspector.innerHTML.matchAll(/<pre class="json rdf-doc"[^>]*><code>([\s\S]*?)<\/code><\/pre>/g),
    (match) => match[1],
  );
  assert.equal(linkedPanes.length, 2);
  assert.equal(
    stripTokens(linkedPanes[0]),
    setup.AX.esc(JSON.stringify(JSON.parse(event.packet.jsonld), null, 2)),
  );
  assert.match(linkedPanes[1], /<span class="tok-iri">/);
  assert.equal(stripTokens(linkedPanes[1]), setup.AX.esc(event.packet.rdf));

  await E.apply({ scenario: "mortgage-main", seq: 82, level: "raw" });
  assert.equal(node("#raw").hidden, false);
  assert.match(node("#raw").innerHTML, /<span class="tok-key">/);
  assert.equal(stripTokens(node("#raw").innerHTML), setup.AX.esc(JSON.stringify(event, null, 2)));

  node(".stage").clientWidth = 360;
  E.rerender();
  assert.match(node("#stage-figure").innerHTML, /viewBox="-28 -4 556 958"/);
  assert.doesNotMatch(node("#stage-figure").innerHTML, /scale\(/);
  for (const [scenario, step, title] of [
    [
      "mortgage-over-ask",
      11,
      "The gate stops the evidence from being shared because Sam’s mandate does not allow it.",
    ],
    [
      "mortgage-injected-fee",
      13,
      "The gate stops the injected fee because Sam’s mandate does not allow it.",
    ],
    [
      "mortgage-main--fee-payee-differs",
      29,
      "Stop. The payment recipient must be the party named by the agreement&#39;s compensation duty.",
    ],
  ]) {
    await E.apply({ scenario, step, level: "steps" });
    assert.ok(node("#inspector").innerHTML.includes("<h2>" + title + "</h2>"));
    assert.ok(node("#scrub").innerHTML.includes(title));
    assert.ok(node("#phone-host").innerHTML.includes(title.replace(/\.$/, "")));
  }
  E.unmount();
});

test("the hosted artifact keeps the UTF-8 meta and includes the Paper link targets", async (t) => {
  const dir = bundleFixture(t);
  mkdirSync(join(dir, "paper"));
  const paperAssets = ["figure-1.svg", "index.html"];
  for (const name of [
    "index.html",
    "styles.css",
    "scripts/build-artifact.mjs",
    "paper/paper.md",
    ...paperAssets.map((file) => `paper/${file}`),
  ]) {
    copyFileSync(join(root, name), join(dir, name));
  }
  writeFileSync(join(dir, "data/bundle.js"), "");
  mkdirSync(join(dir, "data/traces"));
  const out = join(dir, "artifact");
  await promisify(execFile)(process.execPath, [join(dir, "scripts/build-artifact.mjs"), out]);
  for (const file of [join(dir, "index.html"), join(out, "index.html")]) {
    const head = readFileSync(file, "utf8").slice(0, 200);
    assert.match(head, /<meta charset="utf-8">\s*<title>Answerable Agent Explorer<\/title>/);
  }
  assert.deepEqual(readdirSync(join(out, "paper")).sort(), paperAssets);
  for (const file of paperAssets) {
    assert.deepEqual(
      readFileSync(join(out, "paper", file)),
      readFileSync(join(dir, "paper", file)),
    );
  }
});

test("Explore renders the mortgage approval hold on the stage and in the step summary", async (t) => {
  const dir = bundleFixture(t);
  const file = "mortgage-out-of-limit--baseline.json";
  writeTraceIndex(dir, [file]);
  writeReferenceRuns(dir, [file]);
  copyFileSync(join(root, "traces", file), join(dir, "traces", file));
  const { linkedTable } = JSON.parse(readFileSync(join(root, "traces", file), "utf8"));
  if (linkedTable) {
    mkdirSync(join(dir, "traces/linked"), { recursive: true });
    copyFileSync(join(root, "traces", linkedTable), join(dir, "traces", linkedTable));
  }
  const bundle = { window: {} };
  vm.runInNewContext(buildPublicBundle(dir).output, bundle);
  const setup = browser(
    async (url) => ({
      ok: true,
      json: async () => traceData.restore(JSON.parse(readFileSync(join(dir, url), "utf8"))),
    }),
    bundle.window.AGENT_EXPLORER_DATA,
  );
  for (const name of ["diagram", "phone"])
    vm.runInContext(readFileSync(root + "js/" + name + ".js", "utf8"), setup.context);
  const { E, container, node } = exploreDOM(setup);
  node(".stage").clientWidth = 1200;
  await E.mount(container, { scenario: "mortgage-out-of-limit", seq: 86, level: "steps" });
  // Sam's outbound gate is the second gate drawn; its outcome strip follows the cursor.
  const outbound = () => {
    const strips = node("#stage-figure").innerHTML.match(
      /<g class="outcome v-[a-z]+">.*?<\/text><\/g>|No outcome yet/g,
    );
    const strip = strips[1];
    return strip === "No outcome yet"
      ? strip
      : strip.match(/class="outcome v-([a-z]+)".*>([^<]+)<\/text><\/g>$/).slice(1);
  };
  const at = async (seq, level = "checks") => {
    await E.apply({ scenario: "mortgage-out-of-limit", seq, level });
    const event = E.state.trace.events[E.state.idx];
    // Checks replay one event at a time; Steps snaps to the last event of step 11.
    if (level === "checks") assert.equal(event.seq, seq);
    else assert.equal(event.step, 11);
  };
  await at(86);
  assert.equal(outbound(), "No outcome yet");
  for (const seq of [87, 88, 89]) {
    await at(seq);
    assert.deepEqual(outbound(), ["askp", "Step-up authorization"], `event ${seq} holds`);
  }
  await at(90);
  assert.deepEqual(outbound(), ["fail", "Stop"]);
  await at(91);
  assert.equal(outbound(), "No outcome yet");
  await at(88);
  assert.deepEqual(outbound(), ["askp", "Step-up authorization"], "scrubbing back to the hold");

  // The step summary keeps the hold beside the decision that resolves it, in order.
  await at(88, "steps");
  const summary = node("#inspector").innerHTML.match(
    /<section class="step-sum">[\s\S]*?<\/section>/,
  )[0];
  const heads = Array.from(summary.matchAll(/<div class="gate-sum-head">([\s\S]*?)<\/div>/g), (m) =>
    m[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  assert.deepEqual(heads, [
    "Sam’s agent Inbound gate Admit",
    "Sam’s agent Outbound gate Step-up authorization then Stop",
    "Sam’s agent Outbound gate Go",
    "North Bank’s agent Inbound gate Admit",
  ]);
  assert.match(
    summary,
    /<span class="gate-sum-outcome"><span class="pill v-askp">Step-up authorization<\/span><span class="muted small">then<\/span><span class="pill v-fail">Stop<\/span><\/span>/,
  );
  E.unmount();
});
