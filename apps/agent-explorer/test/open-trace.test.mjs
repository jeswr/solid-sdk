// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-08)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import traceData from "../js/trace-data.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const errand = read("./fixtures/errand-session.json");
const model = JSON.parse(read("../data/model.json"));
const engine = read("../../../packages/agent-reference/traces/mortgage-core--baseline.json");
const scripts = Object.fromEntries(
  ["util", "highlight", "linked", "diagram", "phone", "explore", "app"].map((name) => [
    name,
    read(`../js/${name}.js`),
  ]),
);
const localBanner = "Opened from a file. This site did not produce or check this run.";

async function browser(hash = "#/explore", { stored, indexed } = {}) {
  const trace = JSON.parse(errand);
  trace.scenario.id = "indexed-fixture";
  const index = {
    ...trace,
    events: undefined,
    traceUrl: "data/traces/indexed.json",
    summary: { diffSteps: {}, segments: {} },
  };
  const requests = [];
  const storageCalls = [];
  const window = {
    AGENT_EXPLORER_DATA: { model, traces: indexed ? [index] : [] },
    AXTraceData: traceData,
    innerWidth: 1200,
    addEventListener() {},
    sessionStorage: {
      getItem(key) {
        storageCalls.push(["read", key]);
        return stored ?? null;
      },
      removeItem(key) {
        storageCalls.push(["remove", key]);
        stored = null;
      },
    },
  };
  window.self = window.top = window;
  const nodes = new Map();
  function node(selector) {
    if (!nodes.has(selector))
      nodes.set(selector, {
        innerHTML: "",
        textContent: "",
        style: { setProperty() {} },
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {},
        removeAttribute() {},
        querySelector: (key) => (/^(?:\.(?:tick|scrub)|#ax-)/.test(key) ? null : node(key)),
        querySelectorAll: () => [],
        addEventListener(type, listener) {
          const previous = this[type];
          this[type] = (event) => {
            previous?.(event);
            return listener(event);
          };
        },
        closest: node,
      });
    return nodes.get(selector);
  }
  const documentListeners = new Map();
  const context = vm.createContext({
    window,
    TextEncoder,
    location: { hash },
    history: { replaceState() {}, pushState() {} },
    document: {
      body: node("body"),
      documentElement: node("html"),
      getElementById: (id) => node(`#${id}`),
      addEventListener: (name, listener) => documentListeners.set(name, listener),
      dispatchEvent: (e) => documentListeners.get(e.type)?.(e),
    },
    CustomEvent: class {
      constructor(type, { detail }) {
        this.type = type;
        this.detail = detail;
      }
    },
    cancelAnimationFrame() {},
    fetch: async (url) => {
      requests.push(url);
      assert.equal(url, index.traceUrl);
      return { ok: true, json: async () => structuredClone(trace) };
    },
  });
  for (const [name, code] of Object.entries(scripts)) {
    if (name !== "app") vm.runInContext(code, context, { filename: `${name}.js` });
  }
  const { AX } = window;
  let mounted;
  const mount = AX.explore.mount;
  AX.explore.mount = (...args) => {
    mounted = mount(...args);
    return mounted;
  };
  vm.runInContext(scripts.app, context, { filename: "app.js" });
  await mounted;
  AX.explore.mount = mount;
  return { AX, node, requests, storageCalls };
}

function openFile({ node }, file) {
  return node("#open-trace").change({ target: { files: [file] } });
}

function openText(setup, input) {
  return openFile(setup, new File([input], "trace.json", { type: "application/json" }));
}

const gateChecks = [
  ["Integrity", ["integrity"]],
  ["Trust framework", ["source"]],
  ["Mandate", ["authority"]],
  ["Conditions of use", ["terms"]],
  ["Reliance", ["fitness"]],
  ["Mandate", ["mandate", "limits-approval"]],
  ["Recipient", ["recipient"]],
  ["Disclosure", ["disclosure"]],
  ["Conditions of use", ["data-terms"]],
  ["Accountability", ["evidence"]],
];

test("the architecture diagram renders five named checks in order at each gate", async () => {
  const { AX } = await browser();
  const svg = AX.diagram.agent({ name: "Sam's agent", full: true, anchors: "arch" }).svg;
  const [, inbound, outbound] = svg.split(/data-anchor="arch\.(?:inbound|outbound)-gate"/);
  const names = (gate) =>
    [...gate.matchAll(/class="row-name">([^<]+)<\/text>/g)].map((row) => row[1]);
  assert.deepEqual(
    names(inbound),
    gateChecks.slice(0, 5).map(([name]) => name),
  );
  assert.deepEqual(
    names(outbound),
    gateChecks.slice(5).map(([name]) => name),
  );
});

test("the outbound Mandate row displays a recorded limits failure and both verdicts", async () => {
  const { AX } = await browser();
  const trace = JSON.parse(read("../traces/mortgage-stopped--baseline.json"));
  const index = trace.events.findIndex(
    (e) => e.check === "limits-approval" && e.verdict === "fail",
  );
  assert.ok(index >= 0);
  const event = trace.events[index];
  assert.equal(event.part, "outbound-gate");
  const state = AX.gateAt(trace, event.agent, event.part, index);
  assert.equal(state.checks.mandate, "pass");
  const svg = AX.diagram.agent({
    name: "Sam's agent",
    gates: { [event.part]: state },
    lit: event,
    anchors: "stage",
  }).svg;
  assert.match(svg, /class="row lit has-v v-fail" data-anchor="stage.check"><title>1\. Mandate:/);
  assert.match(svg, /mandate: Pass\s+limits-approval: Fail/);
});

test("the reference architecture table documents every trace check ID", () => {
  const spec = read("../../../docs/specs/agent/02-reference-architecture.md");
  const table = spec.match(/\| Check name \| Trace check ID \|\n[^\n]+\n((?:\|[^\n]+\n)+)/);
  assert.ok(table);
  const rows = table[1]
    .trim()
    .split("\n")
    .map((row) => {
      const [, name, ids] = row.split("|");
      return [
        name.trim().replace(/ \((inbound|outbound)\)$/, ""),
        [...ids.matchAll(/`([^`]+)`/g)].map((id) => id[1]),
      ];
    });
  assert.deepEqual(rows, gateChecks);
});

test("opens the committed engine trace locally with its own configuration and provenance", async () => {
  const setup = await browser();
  assert.match(setup.node("#view").innerHTML, /Open a trace file/);
  const { linkedTable, ...local } = JSON.parse(engine);
  local.linked = JSON.parse(read(`../../../packages/agent-reference/traces/${linkedTable}`));
  await openText(setup, JSON.stringify(local));
  const { AX, node, requests } = setup;
  const trace = AX.explore.state.trace;
  assert.equal(trace.scenario.id, "mortgage-core");
  assert.equal(trace.events.length, JSON.parse(engine).events.length);
  assert.match(node("#local-config").innerHTML, /\bbaseline\b/);
  assert.match(node("#local-config").innerHTML, /direct-http/);
  assert.ok(node("#evidence").innerHTML.includes(localBanner));
  assert.doesNotMatch(node("#evidence").innerHTML, /Real run|Development fixture/);
  assert.equal(AX.traces.length, 0);
  assert.deepEqual(requests, []);
  assert.match(AX.hash.cur, /^#\/explore\?local=1&step=/);
  AX.explore.end();
  assert.match(AX.hash.cur, new RegExp(`step=${trace.events.at(-1).step}&`));
});

test("a step summary opens the selected check before the final event", async () => {
  const setup = await browser();
  const { AX, node } = setup;
  const { linkedTable, ...local } = JSON.parse(engine);
  local.linked = JSON.parse(read(`../../../packages/agent-reference/traces/${linkedTable}`));
  await openText(setup, JSON.stringify(local));
  const { events } = AX.explore.state.trace;
  const i = events.findIndex((e, idx) => e.kind === "check" && events[idx + 1]?.step === e.step);
  assert.ok(i >= 0);
  await AX.explore.apply({ local: "1", level: "steps", seq: String(events[i].seq) });
  assert.ok(AX.explore.state.idx > i);
  const inspector = node("#inspector");
  assert.ok(inspector.innerHTML.includes(`data-jump="${i}"`));
  inspector.click({
    target: {
      closest: (selector) => (selector === "[data-jump]" ? { dataset: { jump: String(i) } } : null),
    },
  });
  assert.equal(AX.explore.state.idx, i);
  assert.equal(AX.parseHash().params.level, "checks");
  assert.equal(AX.parseHash().params.seq, String(events[i].seq));
  assert.match(inspector.innerHTML, /data-anchor="inspector.check"/);
});

test("opens an Errand fixture, showing recorded chat and plain unknown suite IDs", async () => {
  const setup = await browser();
  await openText(setup, errand);
  const { AX, node } = setup;
  assert.match(node("#local-config").innerHTML, /errand-library-demo/);
  assert.match(node("#local-config").innerHTML, /fictional-library-desk/);
  assert.match(node("#local-config").innerHTML, /library-hold.*juniper-hold-rules/s);
  assert.doesNotMatch(node("#local-config").innerHTML, /href="[^"]*fictional-library-desk/);
  assert.ok(node("#evidence").innerHTML.includes(localBanner));
  assert.match(node("#evidence").innerHTML, /Development fixture/);
  assert.match(node("#phone-host").innerHTML, /Could you put the field guide on hold\?/);
  assert.doesNotMatch(node("#phone-host").innerHTML, /Lantern branch/);
  AX.explore.move(1);
  assert.match(node("#phone-host").innerHTML, /Should I use the Lantern branch\?/);
  AX.explore.move(1);
  assert.match(node("#phone-host").innerHTML, /Yes, the Lantern branch, please/);
  assert.doesNotMatch(node("#phone-host").innerHTML, /Signed on this phone|Approved|Illustrative/);
});

function compactPayment(settlement = { facts: { note: "Payment facts" }, suite: "rdf-order" }) {
  // These fixtures use sorted keys, so their plain JSON is also their canonical JSON.
  const key = `sha-256:${createHash("sha256").update(JSON.stringify(settlement)).digest("hex")}`;
  const trace = JSON.parse(errand);
  trace.schema = "agent-trace/0.2";
  trace.events = trace.events.slice(0, 2).map((event) => ({ ...event, settlementRef: key }));
  trace.records = { [key]: settlement };
  return { trace, key };
}

test("opens a compact file and handed-over session with payment evidence on each event", async () => {
  const { trace, key } = compactPayment();
  const input = JSON.stringify(trace);
  const setup = await browser();
  await openText(setup, input);
  assert.match(setup.node("#inspector").innerHTML, /Payment: rdf-order/);
  setup.AX.explore.move(1);
  assert.match(setup.node("#inspector").innerHTML, /Payment: rdf-order/);
  const session = await browser("#/explore?local=session", { stored: input });
  assert.match(session.node("#inspector").innerHTML, /Payment: rdf-order/);
  assert.equal(session.storageCalls.length, 2);
  assert.equal(session.AX.explore.state.trace.schema, "agent-trace/0.1");

  trace.records[key].facts.note = "Payment factS";
  const refused = await browser();
  await openText(refused, JSON.stringify(trace));
  assert.ok(refused.node("#trace-status").textContent.includes(`records["${key}"]`));
  assert.match(refused.node("#trace-status").textContent, /digest mismatch/);
  assert.equal(refused.AX.explore.state.trace, null);
});

test("refuses a small compact file before expanding repeated large records", async () => {
  const { trace } = compactPayment({ facts: { note: "z".repeat(1_000_000) }, suite: "rdf-order" });
  trace.events = Array.from({ length: 50 }, (_, i) => ({ ...trace.events[0], seq: i + 1 }));
  const input = JSON.stringify(trace);
  assert.ok(Buffer.byteLength(input) < 12_000_000);
  const setup = await browser();
  await openText(setup, input);
  assert.match(setup.node("#trace-status").textContent, /Expanded trace exceeds the byte limit/);
  assert.equal(setup.AX.explore.state.trace, null);
});

test("rejects duplicate schema, record and reference members in both local entry points", async (t) => {
  const { trace } = compactPayment();
  const input = JSON.stringify(trace);
  const setup = await browser();
  const digest = t.mock.method(crypto.subtle, "digest");
  for (const [member, duplicate] of [
    ["schema", input.replace('"schema":', '"schema":"agent-trace/0.1","schema":')],
    ["suite", input.replace('"suite":"rdf-order"', '"su\\u0069te":"other","suite":"rdf-order"')],
    [
      "settlementRef",
      input.replace('"settlementRef":', '"settlementRef":"other","settlementRef":'),
    ],
  ]) {
    assert.notEqual(duplicate, input);
    await openText(setup, duplicate);
    const session = await browser("#/explore?local=session", { stored: duplicate });
    for (const { AX, node } of [setup, session]) {
      assert.match(
        node("#trace-status").textContent,
        new RegExp(`Duplicate JSON member.*${member}`),
      );
      assert.equal(AX.explore.state.trace, null);
    }
  }
  assert.equal(digest.mock.callCount(), 0);
});

test("refuses a trace nested past the depth limit before parsing it", async (t) => {
  const setup = await browser();
  const nested = (levels) =>
    errand.replace("{", `{"extra":${"[".repeat(levels - 1)}0${"]".repeat(levels - 1)},`);
  const parse = t.mock.method(JSON, "parse");
  for (const levels of [101, 12_000]) {
    await openText(setup, nested(levels));
    assert.match(setup.node("#trace-status").textContent, /too many nested JSON levels/);
    assert.equal(setup.AX.explore.state.trace, null);
  }
  assert.equal(parse.mock.callCount(), 0);
  await openText(setup, nested(100));
  assert.doesNotMatch(setup.node("#trace-status").textContent, /nested JSON levels/);
});

test("shows a depth message for JSON-LD inside a verified packet document record", async () => {
  const trace = JSON.parse(errand);
  trace.schema = "agent-trace/0.2";
  const event = trace.events[0];
  const setup = await browser();
  async function openDocument(jsonld) {
    const document = { attachments: [], context: "urn:test", jsonld, rdf: "# Recorded RDF" };
    const key = `sha-256:${createHash("sha256").update(JSON.stringify(document)).digest("hex")}`;
    trace.records = { [key]: document };
    trace.events = [
      {
        ...event,
        kind: "message-out",
        packet: {
          id: "packet",
          from: trace.agents[0].id,
          to: trace.agents[0].id,
          kind: "test",
          carriage: { suite: "test", summary: "Test packet" },
          documentRef: key,
        },
      },
    ];
    await openText(setup, JSON.stringify(trace));
  }
  await openDocument(`${"[".repeat(12_000)}0${"]".repeat(12_000)}`);
  assert.match(setup.node("#inspector").innerHTML, /JSON-LD is too deeply nested/);
  assert.match(setup.node("#inspector").innerHTML, /Recorded RDF/);
  await openDocument(JSON.stringify({ title: `Quoted braces "${"{".repeat(120)}` }));
  assert.match(setup.node("#inspector").innerHTML, /Quoted braces/);
  assert.doesNotMatch(setup.node("#inspector").innerHTML, /too deeply nested/);
});

test("renders markup from a verified settlement record as escaped text", async () => {
  const markup = '<script>alert("fictional")</script>';
  const { trace } = compactPayment({ facts: { note: markup }, suite: markup });
  const setup = await browser();
  await openText(setup, JSON.stringify(trace));
  const html = setup.node("#inspector").innerHTML;
  assert.match(html, /Payment: &lt;script&gt;/);
  assert.match(html, /&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<\/?script\b/);
});

test("rejects wrong schema, invalid JSON, missing fields and too many events with plain messages", async () => {
  const setup = await browser();
  const trace = JSON.parse(errand);
  await openText(setup, JSON.stringify({ ...trace, schema: "agent-trace/9" }));
  assert.match(setup.node("#trace-status").textContent, /agent-trace\/0\.1/);
  await openText(setup, "{");
  assert.match(setup.node("#trace-status").textContent, /valid JSON/);
  const { caption: _caption, ...missing } = trace.events[0];
  await openText(setup, JSON.stringify({ ...trace, events: [missing] }));
  assert.match(setup.node("#trace-status").textContent, /Event 1/);
  await openText(
    setup,
    JSON.stringify({ ...trace, events: [{ ...trace.events[0], chat: { who: "agent" } }] }),
  );
  assert.match(setup.node("#trace-status").textContent, /Event 1/);
  await openText(setup, JSON.stringify({ ...trace, events: Array(20_001).fill(trace.events[0]) }));
  assert.match(setup.node("#trace-status").textContent, /20,000 events/);
  assert.equal(setup.AX.explore.state.trace, null);
});

test("rejects an oversized file before reading it and measures session size in UTF-8", async () => {
  const setup = await browser();
  await openFile(setup, {
    size: 12_000_001,
    text: () => assert.fail("oversized file was read"),
  });
  assert.match(setup.node("#trace-status").textContent, /12 MB/);
  const session = await browser("#/explore?local=session", {
    stored: errand + "é".repeat(6_000_000),
  });
  assert.match(session.node("#trace-status").textContent, /12 MB/);
  assert.equal(session.AX.explore.state.trace, null);
});

test("escapes imported strings in the phone, configuration, stage, inspector and raw view", async () => {
  const setup = await browser();
  const trace = JSON.parse(errand);
  const markup = '<script>alert("fictional")</script>';
  trace.scenario.title = markup;
  trace.scenario.steps[1] = markup;
  trace.configuration.id = markup;
  trace.configuration.layers.transport = markup;
  trace.agents[0].name = markup;
  trace.events[0].caption = markup;
  trace.events[0].chat.text = markup;
  await openText(setup, JSON.stringify(trace));
  const { AX, node } = setup;
  await AX.go("#/explore?local=1&step=1&level=raw");
  for (const id of ["local-config", "phone-host", "stage-figure", "inspector", "raw"]) {
    const rendered = node(`#${id}`).innerHTML;
    assert.doesNotMatch(rendered, /<\/?script\b/);
    assert.match(rendered, /&lt;script&gt;/);
  }
  assert.equal(node("#caption").textContent, markup);
});

test("uses inline RDF and ignores the table URL in a local file", async () => {
  const setup = await browser();
  const trace = JSON.parse(errand);
  const key = `sha-256:${"a".repeat(64)}`;
  delete trace.events[0].chat;
  trace.events[0].linked = [key];
  trace.linkedTable = "https://example.invalid/send-my-trace.json";
  trace.traceUrl = "https://example.invalid/another-trace.json";
  await openText(setup, JSON.stringify(trace));
  assert.match(setup.node("#trace-status").textContent, /invalid inline RDF table/);
  trace.linked = {
    [key]: {
      what: "policy",
      context: "https://example.invalid/private",
      jsonld: '{"caption":"<script>"}',
      turtle: "# Fictional inline policy",
    },
  };
  await openText(setup, JSON.stringify(trace));
  assert.match(setup.node("#inspector").innerHTML, /The rule as policy/);
  assert.match(setup.node("#inspector").innerHTML, /&lt;script&gt;/);
  assert.match(setup.node("#inspector").innerHTML, /Fictional inline policy/);
  assert.deepEqual(setup.requests, []);
});

test("refuses missing linked views in local files and sessions without a linked table", async () => {
  const trace = JSON.parse(errand);
  delete trace.linked;
  delete trace.linkedTable;
  trace.events[0].linked = [`sha-256:${"a".repeat(64)}`];
  for (const schema of ["agent-trace/0.1", "agent-trace/0.2"]) {
    const stored = JSON.stringify({ ...trace, schema });
    const file = await browser();
    await openText(file, stored);
    const session = await browser("#/explore?local=session", { stored });
    for (const setup of [file, session]) {
      assert.match(setup.node("#trace-status").textContent, /invalid inline RDF table/);
      assert.equal(setup.AX.explore.state.trace, null);
      assert.deepEqual(setup.requests, []);
    }
  }
});

test("consumes the session key once, opens the trace and converts the hash", async () => {
  const setup = await browser("#/explore?local=session", { stored: errand });
  const { AX, node, storageCalls } = setup;
  assert.equal(AX.explore.state.trace.scenario.id, "library-hold");
  assert.ok(node("#evidence").innerHTML.includes(localBanner));
  assert.match(AX.hash.cur, /^#\/explore\?local=1&step=/);
  await AX.go("#/home");
  await AX.go("#/explore?local=1&step=2");
  assert.match(node("#phone-host").innerHTML, /Lantern branch/);
  assert.deepEqual(storageCalls, [
    ["read", AX.LOCAL_TRACE_SESSION_KEY],
    ["remove", AX.LOCAL_TRACE_SESSION_KEY],
  ]);
  assert.equal(typeof AX.LOCAL_TRACE_SESSION_KEY, "string");
});

test("invalid sessions are also consumed and stale local hashes return to indexed Explore", async () => {
  const bad = await browser("#/explore?local=session", { stored: "{}", indexed: true });
  assert.match(bad.node("#trace-status").textContent, /agent-trace\/0\.1/);
  assert.deepEqual(
    bad.storageCalls.map(([action]) => action),
    ["read", "remove"],
  );
  const reloaded = await browser("#/explore?local=1&step=2&url=https://example.invalid", {
    indexed: true,
  });
  assert.match(reloaded.node("#trace-status").textContent, /Open the file again/);
  assert.doesNotMatch(reloaded.AX.hash.cur, /local=/);
  assert.equal(reloaded.AX.explore.state.trace.scenario.id, "indexed-fixture");
  assert.deepEqual(reloaded.requests, ["data/traces/indexed.json"]);
});
