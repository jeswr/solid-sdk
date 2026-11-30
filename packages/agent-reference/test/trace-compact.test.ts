// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { createRequire } from "module";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { isDeepStrictEqual } from "util";
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import * as copy from "../src/model/copy.js";
import { compactTrace, expandTrace, readTrace, TraceRecordError } from "../src/trace/compact.js";
import { traceFileSchema, traceFileSchemaWithLinkedTable } from "../src/trace/schema.js";
import {
  type CompactTraceFile,
  outlineOf,
  PACKET_LAYERS,
  TRACE_SCHEMA,
  TRACE_SCHEMA_COMPACT,
  type TraceFile,
} from "../src/trace/types.js";

const traces = new URL("../traces/", import.meta.url);
const read = (path: string | URL) => readFileSync(path, "utf8");
const pretty = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const load = (name: string): TraceFile => JSON.parse(read(new URL(`${name}.json`, traces)));
const invoice = "pay-an-invoice--baseline";
const document = { jsonld: "{}", context: "urn:context", rdf: "rdf ".repeat(100), attachments: [] };
const layer = { present: false, summary: "Layer" };
const packet = {
  ...document,
  id: "packet",
  from: "sender",
  to: "receiver",
  kind: "test",
  carriage: { suite: "direct-http", summary: "Transport" },
  layers: {
    header: layer,
    authority: layer,
    content: { ...layer, raw: { documentRef: "ordinary data", text: "é".repeat(160) } },
    evidence: layer,
    terms: layer,
    provenance: layer,
  },
} as const;
const settlement = {
  suite: "rdf-order",
  objects: [],
  facts: { rawRef: "ordinary data", settlementRef: "ordinary data", text: "x".repeat(256) },
};
const synthetic: TraceFile = {
  schema: TRACE_SCHEMA,
  scenario: { id: "compact", title: "Compact trace" },
  configuration: load("mortgage-core--baseline").configuration,
  agents: [],
  generated: { commit: "test", core: "scripted" },
  events: [
    {
      seq: 1,
      step: 1,
      agent: "sender",
      part: "transport",
      kind: "message-out",
      packet,
      settlement,
      caption: "Sent",
    },
  ],
};

it("round-trips every committed trace and detects any new byte differences", () => {
  const files = readdirSync(traces)
    .filter((name) => name.endsWith(".json") && name !== "index.json")
    .map((name) => ({
      name,
      path: new URL(name, traces),
      bytes: statSync(new URL(name, traces)).size,
    }))
    .sort((a, b) => b.bytes - a.bytes);
  expect(files.length).toBeGreaterThanOrEqual(5);
  const reordered: string[] = [];
  for (const [i, { name, path, bytes }] of files.entries()) {
    const original = read(path);
    const trace: TraceFile = JSON.parse(original);
    const compact = compactTrace(trace);
    const expanded = expandTrace(compact);
    expect(isDeepStrictEqual(expanded, trace), name).toBe(true);
    if (pretty(expanded) !== original) reordered.push(name);
    if (i === 0) console.info(name, bytes, Buffer.byteLength(pretty(compact)));
  }
  // A canonical key identifies values regardless of their object member order. These
  // recordings repeat canonically equal values in multiple orders.
  expect(reordered.sort()).toEqual(
    [
      "mortgage-main--graph-reordered--authenticity-data-integrity.json",
      ...["acp", "ap2", "mpp", "x402"].flatMap((suite) => [
        `mortgage-main--settlement-${suite}.json`,
        `mortgage-main--${suite}-fee-amount-differs--settlement-${suite}.json`,
        `mortgage-main--${suite}-object-tampered--settlement-${suite}.json`,
      ]),
    ].sort(),
  );
}, 200_000);

it("writes a deterministic fixed point with sorted digest keys and the same outline", () => {
  const trace = load(invoice);
  const compact = compactTrace(trace);
  const serialised = pretty(compact);
  expect(pretty(compactTrace(structuredClone(trace))) === serialised).toBe(true);
  expect(pretty(compactTrace(expandTrace(compact))) === serialised).toBe(true);
  const keys = Object.keys(compact.records ?? {});
  expect(keys).toEqual(keys.toSorted());
  for (const [key, record] of Object.entries(compact.records ?? {}))
    expect(key).toBe(digestOf(record));
  expect(outlineOf(readTrace(JSON.parse(serialised)))).toEqual(outlineOf(trace));
  expect(readTrace(trace)).toBe(trace);
  expect(traceFileSchema.safeParse(compact).success).toBe(false);
  expect(Buffer.byteLength(serialised)).toBeLessThan(1_000_000);
  const refs = compact.events.flatMap(({ settlementRef }) => settlementRef ?? []);
  expect(refs).toHaveLength(100);
  expect(new Set(refs).size).toBe(5);
  expect(compact.events.some((event) => Object.hasOwn(event, "settlement"))).toBe(false);
});

it("keeps external linked views available to the existing resolver in either format", () => {
  const linkedFile = readdirSync(traces).find((name) => {
    if (!name.endsWith("--baseline.json")) return false;
    return JSON.parse(read(new URL(name, traces))).linkedTable !== undefined;
  });
  if (!linkedFile) throw new Error("Expected a committed trace with an external table");
  const original: TraceFile = JSON.parse(read(new URL(linkedFile, traces)));
  const schema = traceFileSchemaWithLinkedTable((ref) => JSON.parse(read(new URL(ref, traces))));
  const compact = compactTrace(original);
  expect(schema.safeParse(original).success).toBe(true);
  expect(schema.safeParse(compact).success).toBe(true);
  expect(isDeepStrictEqual(readTrace(compact), original)).toBe(true);
});

it("compacts a scenario write only when requested and after rewriting principal questions", async () => {
  // @ts-expect-error Standalone trace writer is deliberately JavaScript.
  const { ScenarioTraceWriter } = await import("../scripts/write-scenario-traces.mjs");
  const directory = mkdtempSync(join(tmpdir(), "compact-scenario-write-"));
  const question = {
    ...synthetic.events[0],
    part: "principal",
    kind: "ask-principal",
    actionDigest: digestOf("action"),
    rule: { id: "ask", text: "Ask first." },
  };
  const trace = { ...synthetic, events: [question] };
  try {
    using plain = new ScenarioTraceWriter(directory, "test", "baseline");
    using compact = new ScenarioTraceWriter(directory, "test", "baseline", { compact: true });
    const file = "test--baseline.json";
    const ordinary = JSON.parse(plain.write(file, trace));
    const packed = JSON.parse(compact.write(file, trace));
    expect(ordinary.schema).toBe(TRACE_SCHEMA);
    expect(ordinary.events[0]).not.toHaveProperty("actionDigest");
    expect(ordinary.events[0]).not.toHaveProperty("rule");
    expect(packed.schema).toBe(TRACE_SCHEMA_COMPACT);
    expect(packed.events[0].settlementRef).toBe(digestOf(question.settlement));
    expect(pretty(readTrace(packed))).toBe(pretty(ordinary));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function refuses(action: () => unknown, path: string, reason: string) {
  expect(action).toThrow(TraceRecordError);
  expect(action).toThrow(
    expect.objectContaining({ path, message: expect.stringContaining(reason) }),
  );
}

it("rejects altered, missing, unused and malformed records and inherited reference names", () => {
  const compact = compactTrace(synthetic);
  const [event] = compact.events;
  if (!event?.settlementRef) throw new Error("Expected a settlement reference");
  const key = event.settlementRef;
  const recordPath = `records["${key}"]`;
  const badValue = { ...settlement, suite: "rdf-ordeR" };
  const tampered = { ...compact, records: { ...compact.records, [key]: badValue } };
  refuses(() => readTrace(tampered), recordPath, "digest mismatch");
  const { [key]: _missing, ...records } = compact.records ?? {};
  refuses(() => readTrace({ ...compact, records }), "events[0].settlementRef", "Missing record");
  const orphaned = { ...compact, events: [{ ...event, settlementRef: undefined }] };
  const { settlementRef: _unused, ...withoutRef } = orphaned.events[0] ?? {};
  refuses(
    () => expandTrace({ ...orphaned, events: [withoutRef] } as CompactTraceFile),
    recordPath,
    "Unreferenced record",
  );
  refuses(
    () => expandTrace({ ...compact, records: { "sha-256:0": 0 } }),
    'records["sha-256:0"]',
    "Invalid record key",
  );
  for (const key of ["constructor", "__proto__"]) {
    const candidate = { ...compact, events: [{ ...event, settlementRef: key }] };
    refuses(
      () => expandTrace(candidate as CompactTraceFile),
      "events[0].settlementRef",
      "Invalid record key",
    );
    expect(() => readTrace(candidate)).toThrow(TraceRecordError);
  }
  const inherited = Object.create(compact.records ?? null);
  refuses(
    () => expandTrace({ ...compact, records: inherited }),
    "events[0].settlementRef",
    "Missing record",
  );
});

it("rejects mixed reference forms and mislabelled 0.1 traces", () => {
  const compact = compactTrace(synthetic);
  const [event] = compact.events;
  if (!event?.packet) throw new Error("Expected a packet");
  const withEvent = (overrides: Partial<typeof event>) => ({
    ...compact,
    events: [{ ...event, ...overrides }],
  });
  const mixedSettlement = withEvent({ settlement });
  const mixedDocument = withEvent({ packet: { ...event.packet, rdf: "Inline" } });
  const mixedRaw = withEvent({
    packet: {
      ...event.packet,
      layers: { ...event.packet.layers, content: { ...event.packet.layers.content, raw: null } },
    },
  });
  for (const [candidate, path] of [
    [mixedSettlement, "events[0].settlementRef"],
    [mixedDocument, "events[0].packet.documentRef"],
    [mixedRaw, "events[0].packet.layers.content.rawRef"],
  ] as const) {
    refuses(() => expandTrace(candidate), path, "Conflicts");
    refuses(() => readTrace(candidate), path, "Conflicts");
  }
  refuses(() => readTrace({ ...synthetic, records: {} }), "records", "Requires agent-trace/0.2");
  const mislabelled = { ...synthetic, events: [{ settlementRef: event.settlementRef }] };
  refuses(() => readTrace(mislabelled), "events[0].settlementRef", "Requires agent-trace/0.2");
  expect(traceFileSchema.safeParse(mislabelled).success).toBe(false);
});

it("recognises references only in place and gives every occurrence its own record copy", () => {
  const [event] = synthetic.events;
  if (!event) throw new Error("Expected an event");
  const original = { ...synthetic, events: [{ ...event }, { ...event, seq: 2 }] };
  const compact = compactTrace(original);
  const expanded = readTrace(compact);
  expect(expanded.events).toEqual(original.events);
  const [first, second] = expanded.events;
  if (!first?.settlement || !second?.settlement || !first.packet || !second.packet)
    throw new Error("Expected the expanded evidence");
  first.settlement.suite = "changed";
  (first.packet.layers.content.raw as { text: string }).text = "changed";
  expect(second.settlement.suite).toBe(settlement.suite);
  expect(second.packet.layers.content.raw).toEqual(packet.layers.content.raw);
  expect(first.packet.attachments).not.toBe(second.packet.attachments);
  expect(readTrace(compact).events).toEqual(original.events);
});

it("refuses expanded size above the limit before copying any record", () => {
  const [event] = synthetic.events;
  if (!event) throw new Error("Expected an event");
  const big = { ...settlement, facts: { text: "x".repeat(1_000_000) } };
  const trace = {
    ...synthetic,
    events: Array.from({ length: 100 }, (_, i) => ({ ...event, seq: i + 1, settlement: big })),
  };
  const compact = compactTrace(trace);
  expect(Buffer.byteLength(JSON.stringify(compact))).toBeLessThan(2_000_000);
  const clone = vi.spyOn(copy, "copyData");
  try {
    expect(() => readTrace(compact, { maxExpandedBytes: 50_000_000 })).toThrow(
      /events\[\d+\]\.settlementRef: Expanded trace exceeds the byte limit/,
    );
    refuses(
      () => readTrace(compact, { maxExpandedBytes: 50_000_000, fileBytes: 50_000_001 }),
      "records",
      "Expanded trace exceeds the byte limit",
    );
    expect(clone).not.toHaveBeenCalled();
  } finally {
    clone.mockRestore();
  }
});

it("uses a 256-byte UTF-8 threshold for writers and accepts either form on read", () => {
  const [event] = synthetic.events;
  if (!event) throw new Error("Expected an event");
  const withRaw = (raw: string, seq: number) => ({
    ...event,
    seq,
    packet: { ...packet, layers: { ...packet.layers, content: { ...layer, raw } } },
  });
  const events = [
    withRaw("a".repeat(253), 1),
    withRaw("a".repeat(254), 2),
    withRaw("é".repeat(127), 3),
  ];
  const file = { ...synthetic, events };
  const compact = compactTrace(file);
  expect(compact.events[0]?.packet?.layers.content).toMatchObject({ raw: "a".repeat(253) });
  for (const event of compact.events.slice(1)) {
    expect(event.packet?.layers.content).not.toHaveProperty("raw");
    expect(event.packet?.layers.content.rawRef).toMatch(/^sha-256:/);
  }
  expect(readTrace(compact)).toEqual(file);
  expect(readTrace({ ...file, schema: TRACE_SCHEMA_COMPACT })).toEqual(file);
  const plain = compactTrace({ ...synthetic, events: [] });
  expect(plain).not.toHaveProperty("records");

  const small = "a";
  const key = digestOf(small);
  const layers = Object.fromEntries(PACKET_LAYERS.map((name) => [name, layer]));
  const tinyRef = {
    ...packet,
    layers: { ...layers, content: { ...layer, rawRef: key } },
  };
  const accepted = readTrace({
    ...file,
    schema: TRACE_SCHEMA_COMPACT,
    events: [{ ...event, packet: tinyRef }],
    records: { [key]: small },
  });
  expect(accepted.events[0]?.packet?.layers.content.raw).toBe(small);
});

it("matches the shared RFC 8785 vectors", () => {
  const { vectors } = JSON.parse(
    read(new URL("./fixtures/trace-digest-vectors.json", import.meta.url)),
  );
  for (const { value, repeat, key } of vectors)
    expect(digestOf(repeat ? repeat.text.repeat(repeat.count) : value)).toBe(key);
  const compact = compactTrace(synthetic);
  const ref = compact.events[0]?.settlementRef;
  if (!ref) throw new Error("Expected a reference");
  for (const value of [Infinity, "\ud800", undefined]) {
    const malformed = { ...compact, records: { ...compact.records, [ref]: value } };
    refuses(() => expandTrace(malformed), `records["${ref}"]`, "not canonicalisable");
  }
});

it("exports a JSON Schema that accepts compact traces and rejects mixed reference members", () => {
  const require = createRequire(new URL("../../solid-mcp/package.json", import.meta.url));
  const { default: Ajv2020 } = require("ajv/dist/2020");
  const schema = JSON.parse(
    read(new URL("../schemas/agent-trace-0.2.schema.json", import.meta.url)),
  );
  const validate = new Ajv2020({ strict: false }).compile(schema);
  const compact = compactTrace(load(invoice));
  expect(validate(compact), JSON.stringify(validate.errors)).toBe(true);
  for (const event of compact.events) {
    if (event.settlementRef)
      expect(validate({ ...compact, events: [{ ...event, settlement }] })).toBe(false);
    if (event.packet?.documentRef) {
      expect(
        validate({ ...compact, events: [{ ...event, packet: { ...event.packet, jsonld: "{}" } }] }),
      ).toBe(false);
      return;
    }
  }
  throw new Error("Expected a referenced packet document");
});
