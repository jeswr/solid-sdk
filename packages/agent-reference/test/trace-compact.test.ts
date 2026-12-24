// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-41)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { isDeepStrictEqual } from "util";
import { expect, it, vi } from "vitest";
import * as canonical from "../src/core/canonical.js";
import { canonicalJson, digestBytes, digestOf } from "../src/core/canonical.js";
import * as copy from "../src/model/copy.js";
import {
  compactTrace,
  expandTrace,
  readTrace,
  readTraceText,
  TraceRecordError,
} from "../src/trace/compact.js";
import { DEFAULT_MAX_EXPANDED_NODES } from "../src/trace/records.js";
import {
  compactTraceFileShapeSchema,
  traceFileSchema,
  traceFileSchemaWithLinkedTable,
} from "../src/trace/schema.js";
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
const countJsonNodes = (value: unknown): number =>
  value !== null && typeof value === "object"
    ? 1 + Object.values(value).reduce<number>((total, child) => total + countJsonNodes(child), 0)
    : 1;
const load = (name: string): TraceFile => JSON.parse(read(new URL(`${name}.json`, traces)));
const resolveLinkedTable = (ref: string): unknown => JSON.parse(read(new URL(ref, traces)));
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

it("round-trips every committed trace byte for byte", () => {
  const files = readdirSync(traces)
    .filter((name) => name.endsWith(".json") && name !== "index.json")
    .map((name) => ({
      name,
      path: new URL(name, traces),
      bytes: statSync(new URL(name, traces)).size,
    }))
    .sort((a, b) => b.bytes - a.bytes);
  expect(files.length).toBeGreaterThanOrEqual(5);
  for (const [i, { name, path, bytes }] of files.entries()) {
    const original = read(path);
    const trace: TraceFile = JSON.parse(original);
    const compact = compactTrace(trace);
    const expanded = expandTrace(compact, { resolveLinkedTable });
    expect(isDeepStrictEqual(expanded, trace), name).toBe(true);
    expect(pretty(expanded) === original, name).toBe(true);
    expect(
      pretty(readTraceText(JSON.stringify(compact), { resolveLinkedTable })) === original,
      name,
    ).toBe(true);
    if (i === 0) console.info(name, bytes, Buffer.byteLength(pretty(compact)));
  }
}, 200_000);

it("keeps different member orders inline even when the record digest matches", () => {
  const [event] = synthetic.events;
  if (!event) throw new Error("Expected an event");
  const reordered = {
    facts: settlement.facts,
    objects: settlement.objects,
    suite: settlement.suite,
  };
  const events = [event, { ...event, seq: 2, settlement: reordered }];
  const trace = { ...synthetic, events };
  expect(digestOf(reordered)).toBe(digestOf(settlement));
  const compact = compactTrace(trace);
  expect(compact.events[0]?.settlementRef).toBe(digestOf(settlement));
  expect(compact.events[1]?.settlement).toBe(reordered);
  expect(pretty(expandTrace(compact))).toBe(pretty(trace));
});

it("keeps a packet document group inline when other members separate it", () => {
  const [event] = synthetic.events;
  if (!event) throw new Error("Expected an event");
  const { jsonld, id, ...rest } = packet;
  const trace = { ...synthetic, events: [{ ...event, packet: { jsonld, id, ...rest } }] };
  const compact = compactTrace(trace);
  expect(compact.events[0]?.packet).not.toHaveProperty("documentRef");
  expect(pretty(readTrace(compact))).toBe(pretty(trace));
});

it("writes a deterministic fixed point with sorted digest keys and the same outline", () => {
  const trace = load(invoice);
  const compact = compactTrace(trace);
  const serialised = pretty(compact);
  const options = { resolveLinkedTable };
  expect(pretty(compactTrace(structuredClone(trace))) === serialised).toBe(true);
  expect(pretty(compactTrace(expandTrace(compact, options))) === serialised).toBe(true);
  const keys = Object.keys(compact.records ?? {});
  expect(keys).toEqual(keys.toSorted());
  for (const [key, record] of Object.entries(compact.records ?? {}))
    expect(key).toBe(digestOf(record));
  expect(outlineOf(readTrace(JSON.parse(serialised), options))).toEqual(outlineOf(trace));
  expect(readTrace(trace, options)).toBe(trace);
  expect(traceFileSchema.safeParse(compact).success).toBe(false);
  expect(Buffer.byteLength(serialised)).toBeLessThan(1_000_000);
  const refs = compact.events.flatMap(({ settlementRef }) => settlementRef ?? []);
  expect(refs).toHaveLength(87);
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
  const schema = traceFileSchemaWithLinkedTable(resolveLinkedTable);
  const compact = compactTrace(original);
  expect(schema.safeParse(original).success).toBe(true);
  expect(schema.safeParse(compact).success).toBe(true);
  const options = { resolveLinkedTable };
  expect(isDeepStrictEqual(readTrace(compact, options), original)).toBe(true);
  expect(isDeepStrictEqual(readTraceText(JSON.stringify(compact), options), original)).toBe(true);
  refuses(() => readTrace(compact), "linkedTable", "Invalid or unavailable linked table");
});

it("checks linked views in both versions and reader entry points", () => {
  const key = digestOf("missing view");
  for (const trace of [synthetic, compactTrace(synthetic)]) {
    const missing = { ...trace, events: [{ ...trace.events[0], linked: [key] }] };
    if (trace.schema === TRACE_SCHEMA)
      expect(traceFileSchema.safeParse(missing).success).toBe(false);
    const path = "events[0].linked[0]";
    refuses(() => readTrace(missing), path, "Missing linked view");
    refuses(() => readTraceText(JSON.stringify(missing)), path, "Missing linked view");
  }
});

it("validates compact record integrity through the linked-table schema", () => {
  const schema = traceFileSchemaWithLinkedTable();
  const compact = compactTrace(synthetic);
  const key = digestOf(settlement);
  const { [key]: _missing, ...withoutSettlement } = compact.records ?? {};
  const unused = digestOf("unused");
  expect(schema.safeParse(compact).success).toBe(true);
  for (const [records, reason] of [
    [{ ...compact.records, [key]: { ...settlement, suite: "altered" } }, "Record digest mismatch"],
    [withoutSettlement, "Missing record"],
    [{ ...compact.records, [unused]: "unused" }, "Unreferenced record"],
  ] as const) {
    const result = schema.safeParse({ ...compact, records });
    expect(result.error?.issues[0]?.message).toContain(reason);
  }
});

it("keeps verified references in extension packet layers in the linked-table schema result", () => {
  const [event] = synthetic.events;
  if (!event) throw new Error("Expected an event");
  const raw = { text: "x".repeat(256) };
  const trace = {
    ...synthetic,
    events: [
      {
        ...event,
        packet: { ...packet, layers: { ...packet.layers, extension: { ...layer, raw } } },
      },
    ],
  };
  const compact = compactTrace(trace);
  expect(compact.records?.[digestOf(raw)]).toEqual(raw);
  const result = traceFileSchemaWithLinkedTable().parse(compact);
  expect(result).toBe(compact);
  expect(readTrace(result)).toEqual(trace);
});

it("counts input nodes before shape parsing and resolving linked tables", () => {
  const resolve = vi.fn(() => ({}));
  const schema = traceFileSchemaWithLinkedTable(resolve);
  const trace = {
    ...compactTrace(synthetic),
    linkedTable: "linked/empty.json",
    extra: new Array(2_000_000),
  };
  expect(schema.safeParse(trace).error?.issues[0]?.message).toContain("node limit");
  expect(resolve).not.toHaveBeenCalled();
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
    const packedText = compact.write(file, trace);
    const packed = JSON.parse(packedText);
    expect(ordinary.schema).toBe(TRACE_SCHEMA);
    expect(ordinary.events[0]).not.toHaveProperty("actionDigest");
    expect(ordinary.events[0]).not.toHaveProperty("rule");
    expect(packed.schema).toBe(TRACE_SCHEMA_COMPACT);
    expect(packed.events[0].settlementRef).toBe(digestOf(question.settlement));
    expect(packedText).toBe(JSON.stringify(packed));
    expect(pretty(readTraceText(packedText))).toBe(pretty(ordinary));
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

it("reports malformed event shapes from expandTrace as typed errors", () => {
  for (const [events, location] of [
    [[null], /^events\[0\]/],
    [[{ ...synthetic.events[0], packet: { ...packet, layers: null } }], /^events\[0\]\.packet/],
  ] as const) {
    const malformed = { ...compactTrace(synthetic), events } as unknown as CompactTraceFile;
    expect(() => expandTrace(malformed)).toThrow(
      expect.objectContaining({ name: "TraceRecordError", path: expect.stringMatching(location) }),
    );
    expect(() => expandTrace(malformed)).toThrow(TraceRecordError);
  }
});

it("keeps large settlements outside the record shape inline", () => {
  for (const invalid of [
    { ...settlement, extra: true },
    { ...settlement, objects: [{ name: "invoice", status: "x".repeat(300) }] },
    { ...settlement, from: { invoice: false } },
  ]) {
    const trace = { ...synthetic, events: [{ ...synthetic.events[0], settlement: invalid }] };
    expect(traceFileSchema.safeParse(trace).success).toBe(true);
    const compact = compactTrace(trace as TraceFile);
    expect(compact.events[0]?.settlementRef).toBeUndefined();
    expect(compact.events[0]?.settlement).toEqual(invalid);
    expect(JSON.stringify(readTraceText(JSON.stringify(compact)))).toBe(JSON.stringify(trace));
  }
});

it("keeps an extended settlement inline when it is below the record threshold", () => {
  const settlement = { suite: "x402", extra: 1 };
  const trace = { ...synthetic, events: [{ ...synthetic.events[0], settlement }] };
  const compact = compactTrace(trace as unknown as TraceFile);
  expect(compact.events[0]?.settlement).toEqual(settlement);
  expect(compact.events[0]?.settlementRef).toBeUndefined();
  expect(JSON.stringify(readTraceText(JSON.stringify(compact)))).toBe(JSON.stringify(trace));
});

it("keeps a small settlement with an undefined array element inline", () => {
  const [event] = synthetic.events;
  if (!event) throw new Error("Expected an event");
  const settlement = { suite: "x402", objects: [], facts: { items: [undefined] } };
  const trace = { ...synthetic, events: [{ ...event, settlement }] };
  const compact = compactTrace(trace);
  expect(compact.events[0]?.settlementRef).toBeUndefined();
  const expanded = readTraceText(JSON.stringify(compact));
  expect(expanded.events[0]?.settlement?.facts.items).toEqual([null]);
  expect(pretty(expanded)).toBe(pretty(trace));
});

it("interns nested undefined members and array elements with the JSON round trip's digest", () => {
  const raw = {
    pad: "z".repeat(256),
    opt: undefined,
    items: [{ keep: "yes", opt: undefined }, undefined],
  };
  const payment = { ...settlement, optional: undefined, facts: raw };
  const trace = {
    ...synthetic,
    events: [
      {
        ...synthetic.events[0],
        settlement: payment,
        packet: { ...packet, layers: { ...packet.layers, content: { ...layer, raw } } },
      },
    ],
  } as TraceFile;
  const ordinary: TraceFile = JSON.parse(JSON.stringify(trace));
  const compact = compactTrace(trace);
  const rawKey = digestOf(ordinary.events[0]?.packet?.layers.content.raw);
  const paymentKey = digestOf(ordinary.events[0]?.settlement);
  expect(compact.events[0]?.packet?.layers.content.rawRef).toBe(rawKey);
  expect(compact.events[0]?.settlementRef).toBe(paymentKey);
  expect(compact.records?.[rawKey]).toStrictEqual(ordinary.events[0]?.packet?.layers.content.raw);
  expect(compact.records?.[paymentKey]).toStrictEqual(ordinary.events[0]?.settlement);
  expect(pretty(readTrace(compact))).toBe(pretty(ordinary));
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

it("refuses expanded size above default and explicit limits before copying any record", () => {
  const [event] = synthetic.events;
  if (!event) throw new Error("Expected an event");
  const big = { ...settlement, facts: { text: "x".repeat(1_000_000) } };
  const compact = compactTrace({ ...synthetic, events: [{ ...event, settlement: big }] });
  const oversized = { ...compact, events: Array(140).fill(compact.events[0]) };
  expect(Buffer.byteLength(JSON.stringify(oversized))).toBeLessThan(2_000_000);
  const clone = vi.spyOn(copy, "copyData").mockImplementation(() => {
    throw new Error("Record was copied before the size check");
  });
  try {
    expect(() => readTrace(oversized)).toThrow(
      /events\[\d+\]\.settlementRef: Expanded trace exceeds the byte limit/,
    );
    expect(() => readTrace(oversized, { maxExpandedBytes: 50_000_000 })).toThrow(
      /events\[\d+\]\.settlementRef: Expanded trace exceeds the byte limit/,
    );
    const digest = vi.spyOn(canonical, "digestOf");
    try {
      refuses(
        () => readTrace(oversized, { maxExpandedBytes: 50_000_000, fileBytes: 50_000_001 }),
        "records",
        "Expanded trace exceeds the byte limit",
      );
      expect(digest).not.toHaveBeenCalled();
    } finally {
      digest.mockRestore();
    }
    expect(clone).not.toHaveBeenCalled();
  } finally {
    clone.mockRestore();
  }
});

it("limits inline trace bytes, including the original file whitespace", () => {
  const text = JSON.stringify(synthetic);
  const bytes = Buffer.byteLength(text);
  refuses(() => readTrace(synthetic, { maxExpandedBytes: bytes - 1 }), "$", "byte limit");
  expect(readTrace(synthetic, { maxExpandedBytes: bytes })).toBe(synthetic);
  refuses(() => readTraceText(`${text}\n`, { maxExpandedBytes: bytes }), "$", "byte limit");
  expect(readTraceText(`${text}\n`, { maxExpandedBytes: bytes + 1 })).toEqual(synthetic);
});

it("refuses a million empty objects referenced forty times before copying any record", () => {
  const record = `[${"{},".repeat(999_999)}{}]`;
  const key = digestBytes(record);
  const event = {
    packet: { ...packet, layers: { ...packet.layers, content: { ...layer, rawRef: key } } },
  };
  const head = JSON.stringify({
    ...synthetic,
    schema: TRACE_SCHEMA_COMPACT,
    events: Array(40).fill(event),
  });
  const text = `${head.slice(0, -1)},"records":{"${key}":${record}}}`;
  expect(Buffer.byteLength(text) + 40 * record.length).toBeLessThan(128_000_000);
  const digest = vi.spyOn(canonical, "digestOf");
  const clone = vi.spyOn(copy, "copyData").mockImplementation(() => {
    throw new Error("Record was copied before the node check");
  });
  try {
    let error: unknown;
    try {
      readTraceText(text);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(TraceRecordError);
    expect(error).toMatchObject({
      path: "events[0].packet.layers.content.rawRef",
      message: expect.stringContaining("Expanded trace exceeds the node limit"),
    });
    expect(digest).not.toHaveBeenCalled();
    expect(clone).not.toHaveBeenCalled();
  } finally {
    digest.mockRestore();
    clone.mockRestore();
  }
}, 5_000);

it("charges input values and every occurrence against the explicit node limit", () => {
  const value = { parts: [0, false, null, "string", {}] }; // Seven JSON values.
  const key = digestOf(value);
  const packetWithRef = {
    ...packet,
    layers: { ...packet.layers, content: { ...layer, rawRef: key } },
  };
  const compact = {
    schema: TRACE_SCHEMA_COMPACT,
    records: { [key]: value },
    events: [{ packet: packetWithRef }, { packet: packetWithRef }],
  };
  const limit = countJsonNodes(compact) + 2 * 7;
  expect(
    readTrace(compact, { maxExpandedNodes: limit }).events[1]?.packet?.layers.content.raw,
  ).toEqual(value);
  expect(
    readTraceText(JSON.stringify(compact), { maxExpandedNodes: limit }).events[1]?.packet?.layers
      .content.raw,
  ).toEqual(value);
  refuses(
    () => readTrace(compact, { maxExpandedNodes: limit - 1 }),
    "events[1].packet.layers.content.rawRef",
    "node limit",
  );
  refuses(() => readTrace(synthetic, { maxExpandedNodes: 1 }), "$", "node limit");
});

it.each([
  // A reference, the records table and the five nodes in the settlement record.
  { representation: "interned", addedNodes: 7, errorPath: "events[0].settlementRef" },
  { representation: "inline", addedNodes: 0, errorPath: "$" },
])("writes an $representation settlement at the default node limit after normalization", ({
  representation,
  addedNodes,
  errorPath,
}) => {
  const [event] = synthetic.events;
  if (!event) throw new Error("Expected an event");
  const base = {
    ...synthetic,
    events: [
      {
        ...event,
        packet: undefined,
        settlement: {
          suite: "x402",
          objects: [],
          facts: { text: "x".repeat(256) },
          omitted: undefined,
        },
      },
    ],
    padding: [],
  };
  const baseNodes = countJsonNodes(JSON.parse(JSON.stringify(base)));
  const padding = Array<number | undefined>(
    DEFAULT_MAX_EXPANDED_NODES - baseNodes - addedNodes,
  ).fill(0);
  padding[0] = undefined; // Serializes as a node.
  const trace = { ...base, padding };
  const compact = compactTrace(trace);
  expect(Boolean(compact.events[0]?.settlementRef)).toBe(representation === "interned");
  const text = JSON.stringify(compact);
  const original = JSON.stringify(trace);
  expect(JSON.stringify(readTrace(compact)) === original).toBe(true);
  expect(JSON.stringify(readTraceText(text)) === original).toBe(true);
  refuses(
    () => readTraceText(text, { maxExpandedNodes: DEFAULT_MAX_EXPANDED_NODES - 1 }),
    errorPath,
    "node limit",
  );
}, 10_000);

it("leaves a million-number raw array inline when interning would exceed the node budget", () => {
  const [event] = synthetic.events;
  if (!event) throw new Error("Expected an event");
  const raw = Array<number>(1_000_000).fill(0);
  const trace = {
    ...synthetic,
    events: [
      {
        ...event,
        packet: { ...packet, layers: { ...packet.layers, content: { ...layer, raw } } },
      },
    ],
  };
  const original = JSON.stringify(trace);
  expect(readTraceText(original).schema).toBe(TRACE_SCHEMA);
  const compact = compactTrace(trace);
  expect(compact.events[0]?.settlementRef).toBeDefined();
  expect(compact.events[0]?.packet?.layers.content.rawRef).toBeUndefined();
  expect(JSON.stringify(readTrace(compact)) === original).toBe(true);
  expect(JSON.stringify(readTraceText(JSON.stringify(compact))) === original).toBe(true);
}, 5_000);

it("refuses over-budget inline input before materialising it", () => {
  const text = `{"schema":"agent-trace/0.1","events":[],"extra":[${"{},".repeat(2_000_000)}{}]}`;
  const parse = vi.spyOn(JSON, "parse");
  const start = performance.now();
  try {
    refuses(() => readTraceText(text), "$", "node limit");
    expect(parse).not.toHaveBeenCalled();
    expect(performance.now() - start).toBeLessThan(3_000);
  } finally {
    parse.mockRestore();
  }
});

it("counts all scalar values and containers without counting member names", () => {
  const text =
    '{"schema":"agent-trace/0.1","events":[],"extra":{"__proto__":[false,true,null,-1.25e+2,"{\\"}"]}}';
  const value = readTraceText(text, { maxExpandedNodes: 10 });
  expect(Object.hasOwn((value as TraceFile & { extra: object }).extra, "__proto__")).toBe(true);
  refuses(() => readTraceText(text, { maxExpandedNodes: 9 }), "$", "node limit");
  refuses(() => readTraceText(text.replace("-1.25e+2", "1e400")), "$", "non-finite JSON number");
});

it("enforces the 100-level boundary on input and at the raw record's destination", () => {
  const inlineAtDepth = (levels: number) =>
    `{"schema":"agent-trace/0.1","events":[],"extra":${"[".repeat(levels - 1)}0${"]".repeat(levels - 1)}}`;
  expect(readTraceText(inlineAtDepth(100)).schema).toBe(TRACE_SCHEMA);
  expect(readTrace(JSON.parse(inlineAtDepth(100))).schema).toBe(TRACE_SCHEMA);
  const parse = vi.spyOn(JSON, "parse");
  try {
    // 12,000 levels overflow the stack of a recursive reviver, so the scan has to come first.
    for (const levels of [101, 12_000])
      refuses(() => readTraceText(inlineAtDepth(levels)), "$", "nested JSON levels");
    expect(parse).not.toHaveBeenCalled();
  } finally {
    parse.mockRestore();
  }
  refuses(() => readTrace(JSON.parse(inlineAtDepth(101))), "$", "nested JSON levels");

  function compactRecordAtDepth(depth: number) {
    const json = `${"[".repeat(depth)}0${"]".repeat(depth)}`;
    const key = digestBytes(json);
    return {
      schema: TRACE_SCHEMA_COMPACT,
      records: { [key]: JSON.parse(json) },
      events: [
        {
          packet: { ...packet, layers: { ...packet.layers, content: { ...layer, rawRef: key } } },
        },
      ],
    };
  }
  const schema = traceFileSchemaWithLinkedTable();
  const allowed = compactRecordAtDepth(94);
  expect(schema.safeParse(allowed).success).toBe(true);
  const expanded = readTraceText(JSON.stringify(allowed));
  expect(readTrace(expanded)).toBe(expanded);

  const deep = compactRecordAtDepth(95);
  const path = "events[0].packet.layers.content.rawRef";
  refuses(() => readTrace(deep), path, "nested JSON levels after expansion");
  refuses(() => readTraceText(JSON.stringify(deep)), path, "nested JSON levels after expansion");
  expect(schema.safeParse(deep).error?.issues[0]?.message).toContain("after expansion");
  const withHigherLimit = readTrace(deep, { maxDepth: 101 });
  expect(readTrace(withHigherLimit, { maxDepth: 101 })).toBe(withHigherLimit);
});

it("rejects a deeply nested record before hashing or copying and allows a higher depth limit", () => {
  const compact = compactTrace(synthetic);
  const deep = `${"[".repeat(110)}0${"]".repeat(110)}`;
  const key = digestBytes(deep);
  const trace = {
    ...compact,
    events: [
      {
        ...compact.events[0],
        packet: {
          ...packet,
          layers: { ...packet.layers, content: { ...layer, rawRef: key } },
        },
      },
    ],
    records: { [digestOf(settlement)]: settlement, [key]: JSON.parse(deep) },
  };
  const digest = vi.spyOn(canonical, "digestOf");
  const clone = vi.spyOn(copy, "copyData");
  try {
    refuses(() => readTrace(trace), "$", "nested JSON levels");
    refuses(() => readTraceText(JSON.stringify(trace)), "$", "nested JSON levels");
    expect(digest).not.toHaveBeenCalled();
    expect(clone).not.toHaveBeenCalled();
  } finally {
    digest.mockRestore();
    clone.mockRestore();
  }
  expect(readTrace(trace, { maxDepth: 120 }).events[0]?.packet?.layers.content.raw).toEqual(
    JSON.parse(deep),
  );
  expect(() =>
    readTraceText(
      JSON.stringify(synthetic).replace('"commit":"test"', `"extra":${deep},"commit":"test"`),
    ),
  ).toThrow("nested JSON levels");
});

it("rejects duplicate member names before verifying a trace from text", () => {
  const compact = compactTrace(synthetic);
  const text = JSON.stringify(compact);
  const ref = compact.events[0]?.settlementRef;
  if (!ref) throw new Error("Expected a settlement reference");
  for (const duplicate of [
    text.replace('"schema":', '"schema":"agent-trace/0.1","schema":'),
    text.replace('"suite":"rdf-order"', '"su\\u0069te":"other","suite":"rdf-order"'),
    text.replace('"settlementRef":', '"settlementRef":"other","settlementRef":'),
  ]) {
    expect(duplicate).not.toBe(text);
    refuses(() => readTraceText(duplicate), "$", "duplicate JSON member");
  }
  expect(readTraceText(new TextEncoder().encode(text))).toEqual(synthetic);
});

it("rejects correctly hashed records with invalid shapes or forbidden own members", () => {
  const compact = compactTrace(synthetic);
  const event = compact.events[0];
  if (!event?.packet) throw new Error("Expected a packet");
  const withoutRaw = { ...event.packet.layers, content: layer };
  for (const candidate of [
    { field: "settlementRef", value: { ...settlement, objects: false } },
    { field: "settlementRef", value: { ...settlement, ["__proto__"]: null } },
    { field: "settlementRef", value: { ...settlement, extra: true } },
    { field: "documentRef", value: { ...document, rdf: false } },
    { field: "documentRef", value: { ...document, ["__proto__"]: null } },
    {
      field: "documentRef",
      value: {
        ...document,
        attachments: [
          { digest: digestOf("x"), mediaType: "text/plain", byteLength: 1, ["__proto__"]: null },
        ],
      },
    },
    { field: "rawRef", value: { ["__proto__"]: null } },
  ] as const) {
    const { field, value } = candidate;
    const key = digestOf(value);
    const { settlementRef: _settlement, packet: _packet, ...base } = event;
    const { documentRef: _document, ...packetBase } = event.packet;
    const cases = {
      settlementRef: [{ ...base, settlementRef: key }, "events[0].settlementRef"],
      documentRef: [
        { ...base, packet: { ...packetBase, layers: withoutRaw, documentRef: key } },
        "events[0].packet.documentRef",
      ],
      rawRef: [
        {
          ...base,
          packet: { ...packet, layers: { ...withoutRaw, content: { ...layer, rawRef: key } } },
        },
        "events[0].packet.layers.content.rawRef",
      ],
    } as const;
    const [referencing, path] = cases[field];
    refuses(
      () => readTrace({ ...compact, events: [referencing], records: { [key]: value } }),
      path,
      "Record must",
    );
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

it("matches the shared engine digest vectors, including legacy serialization", () => {
  const { vectors } = JSON.parse(
    read(new URL("./fixtures/trace-digest-vectors.json", import.meta.url)),
  );
  for (const { value, repeat, key, canonical } of vectors) {
    const input = repeat ? repeat.text.repeat(repeat.count) : value;
    if (canonical !== undefined) expect(canonicalJson(input)).toBe(canonical);
    expect(digestOf(input)).toBe(key);
  }
  const compact = compactTrace(synthetic);
  const ref = compact.events[0]?.settlementRef;
  if (!ref) throw new Error("Expected a reference");
  for (const value of [Infinity, undefined, { nested: Infinity }]) {
    const malformed = { ...compact, records: { ...compact.records, [ref]: value } };
    refuses(() => expandTrace(malformed), `records["${ref}"]`, "not canonicalisable");
  }
});

// The published JSON Schema is generated from this shape (`export-schemas.mjs --check`).
it("the compact trace shape accepts compact traces and rejects mixed reference members", () => {
  const validate = (value: unknown) => compactTraceFileShapeSchema.safeParse(value).success;
  const compact = compactTrace(load(invoice));
  expect(validate(compact)).toBe(true);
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
