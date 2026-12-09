// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-41)
// AUTHORED-BY Claude Opus 5.5 (zod 4.6 upgrade)
import type { z } from "zod";
import { canonicalJson, digestBytes } from "../core/canonical.js";
import { copyData } from "../model/copy.js";
import { strictJson } from "../wire/strict-json.js";
import {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_EXPANDED_BYTES,
  DEFAULT_MAX_EXPANDED_NODES,
  documentFields,
  isJsonData,
  isObject,
  measureRecord,
  measureTrace,
  measureTraceStructure,
  recordParentDepth,
  TraceRecordError,
  validDocument,
  validSettlement,
  verifyCompactRecords,
} from "./records.js";
import { traceShapeSchemaWithLinkedTable } from "./schema.js";
import {
  type CompactPacketView,
  type CompactTraceEvent,
  type CompactTraceFile,
  type PacketLayerView,
  type PacketView,
  TRACE_SCHEMA,
  TRACE_SCHEMA_COMPACT,
  type TraceEvent,
  type TraceFile,
  type TraceRecordKey,
} from "./types.js";

const RECORD_INLINE_LIMIT = 256;
const encoder = new TextEncoder();

export { TraceRecordError } from "./records.js";

export interface TraceReadOptions {
  /** UTF-8 file bytes plus the JSON bytes of every resolved occurrence. Defaults to 128,000,000. */
  readonly maxExpandedBytes?: number;
  /** Input JSON nodes plus every resolved occurrence. Defaults to 2,000,000. */
  readonly maxExpandedNodes?: number;
  /** Resolve a shared linked view table by its trace-relative reference. */
  readonly resolveLinkedTable?: (reference: string) => unknown;
  /** Maximum input and expanded JSON container levels, including the root. Defaults to 100. */
  readonly maxDepth?: number;
  /** Original UTF-8 file size for parsed input. Defaults to the serialized JSON size. */
  readonly fileBytes?: number;
}

// Restore the replaced member at its original position.
function replaceFields<T>(owner: object, fields: string[], replacement: object): T {
  const entries: [string, unknown][] = [];
  let inserted = false;
  for (const [name, value] of Object.entries(owner)) {
    if (!fields.includes(name)) entries.push([name, value]);
    else if (!inserted) {
      entries.push(...Object.entries(replacement));
      inserted = true;
    }
  }
  return Object.fromEntries(entries) as T;
}

export function compactTrace(trace: TraceFile): CompactTraceFile {
  const records = new Map<TraceRecordKey, { value: unknown; json: string }>();
  let nodes = measureTraceStructure(trace, "$", DEFAULT_MAX_EXPANDED_NODES).nodes;
  let bytes = measureTrace(trace, DEFAULT_MAX_EXPANDED_BYTES);

  function prepareRecord(value: unknown, settlementPath?: string) {
    let hasUndefined = false;
    if (
      !isJsonData(value, () => {
        hasUndefined = true;
      })
    ) {
      if (settlementPath)
        throw new TraceRecordError(settlementPath, "Settlement is not canonicalisable JSON");
      throw new TypeError("Record is not canonicalisable JSON");
    }
    const normalized: unknown = hasUndefined ? JSON.parse(JSON.stringify(value)) : value;
    const canonical = canonicalJson(normalized);
    // UTF-8 uses at least one byte per code unit. Avoid encoding large strings twice.
    if (
      canonical.length < RECORD_INLINE_LIMIT &&
      encoder.encode(canonical).length < RECORD_INLINE_LIMIT
    )
      return undefined;
    const json = JSON.stringify(normalized);
    return {
      value: normalized,
      key: digestBytes(canonical),
      json,
      size: measureRecord(normalized, json),
    };
  }

  const memo = new WeakMap<object, ReturnType<typeof prepareRecord>>();
  function intern(
    value: unknown,
    ref: keyof typeof recordParentDepth,
    settlementPath?: string,
  ): TraceRecordKey | undefined {
    if (ref === "rawRef" && isObject(value) && Object.hasOwn(value, "__proto__")) return undefined;
    const object = value !== null && typeof value === "object" ? value : undefined;
    const candidate =
      object && memo.has(object) ? memo.get(object) : prepareRecord(value, settlementPath);
    if (object) memo.set(object, candidate);
    if (!candidate) return undefined;
    const { key, size, json } = candidate;
    const stored = records.get(key);
    if (stored && stored.json !== json) return undefined;
    if (recordParentDepth[ref] + size.depth > DEFAULT_MAX_DEPTH) return undefined;

    // The removed inline value and the expanded occurrence cancel out. The reference adds
    // one node, and a document record also adds its wrapper, whose braces were absent inline.
    const document = ref === "documentRef";
    const refBytes = ref.length + key.length + 5; // quotes around both strings, plus the colon
    const inlineOverhead = document ? -2 : ref.length; // the inline name is the ref name without "Ref"
    let addedBytes = refBytes - inlineOverhead;
    let addedNodes = document ? 2 : 1;
    if (!stored) {
      addedBytes += key.length + 3 + size.bytes + (records.size ? 1 : ',"records":{}'.length);
      addedNodes += size.nodes + (records.size ? 0 : 1);
    }
    if (
      nodes + addedNodes > DEFAULT_MAX_EXPANDED_NODES ||
      bytes + addedBytes > DEFAULT_MAX_EXPANDED_BYTES
    )
      return undefined;
    if (ref === "settlementRef" && !validSettlement(candidate.value)) return undefined;
    if (document && !validDocument(candidate.value)) return undefined;

    if (!stored) records.set(key, { value: copyData(candidate.value), json });
    bytes += addedBytes;
    nodes += addedNodes;
    return key;
  }

  const events = trace.events.map((event, index): CompactTraceEvent => {
    const settlementRef =
      event.settlement === undefined
        ? undefined
        : intern(event.settlement, "settlementRef", `events[${index}].settlement`);
    const compactEvent = settlementRef
      ? replaceFields<CompactTraceEvent>(event, ["settlement"], { settlementRef })
      : event;
    if (!event.packet) return compactEvent;

    const { packet } = event;
    const entries = Object.entries(packet);
    const start = entries.findIndex(([name]) => documentFields.includes(name));
    const group = start < 0 ? [] : entries.slice(start, start + documentFields.length);
    const documentRef =
      group.length === documentFields.length &&
      group.every(([name]) => documentFields.includes(name))
        ? intern(Object.fromEntries(group), "documentRef")
        : undefined;
    const compactPacket = documentRef
      ? replaceFields<CompactPacketView>(packet, documentFields, { documentRef })
      : packet;
    const layers = Object.fromEntries(
      Object.entries(packet.layers).map(([name, layer]) => {
        const rawRef = layer.raw === undefined ? undefined : intern(layer.raw, "rawRef");
        return [name, rawRef ? replaceFields(layer, ["raw"], { rawRef }) : layer];
      }),
    ) as CompactPacketView["layers"];
    return { ...compactEvent, packet: { ...compactPacket, layers } };
  });

  return {
    ...trace,
    schema: TRACE_SCHEMA_COMPACT,
    events,
    ...(records.size
      ? {
          records: Object.fromEntries(
            [...records]
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, record]) => [key, record.value]),
          ),
        }
      : {}),
  };
}

function readLimits({
  maxExpandedBytes = DEFAULT_MAX_EXPANDED_BYTES,
  maxExpandedNodes = DEFAULT_MAX_EXPANDED_NODES,
  maxDepth = DEFAULT_MAX_DEPTH,
}: TraceReadOptions) {
  if (!Number.isSafeInteger(maxExpandedBytes) || maxExpandedBytes < 1)
    throw new TraceRecordError("$", "Invalid expanded byte limit");
  if (!Number.isSafeInteger(maxExpandedNodes) || maxExpandedNodes < 1)
    throw new TraceRecordError("$", "Invalid expanded node limit");
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 1)
    throw new TraceRecordError("$", "Invalid JSON depth limit");
  return { maxExpandedBytes, maxExpandedNodes, maxDepth };
}

export function expandTrace(
  trace: TraceFile | CompactTraceFile,
  options: TraceReadOptions = {},
): TraceFile {
  return readTrace(trace, options);
}

function expandChecked(
  trace: TraceFile | CompactTraceFile,
  budget: Parameters<typeof verifyCompactRecords>[1],
): TraceFile {
  if (trace.schema === TRACE_SCHEMA) {
    if (Object.hasOwn(trace, "records"))
      throw new TraceRecordError("records", "Requires agent-trace/0.2");
    for (const [i, event] of trace.events.entries()) {
      if (Object.hasOwn(event, "settlementRef"))
        throw new TraceRecordError(`events[${i}].settlementRef`, "Requires agent-trace/0.2");
      if (event.packet && Object.hasOwn(event.packet, "documentRef"))
        throw new TraceRecordError(`events[${i}].packet.documentRef`, "Requires agent-trace/0.2");
      for (const [name, layer] of Object.entries(event.packet?.layers ?? {})) {
        if (isObject(layer) && Object.hasOwn(layer, "rawRef"))
          throw new TraceRecordError(
            `events[${i}].packet.layers.${name}.rawRef`,
            "Requires agent-trace/0.2",
          );
      }
    }
    return trace;
  }
  verifyCompactRecords(trace, budget);
  const { records, ...inline } = trace;
  function copied(key: TraceRecordKey): unknown {
    return copyData(records?.[key]);
  }
  const events = trace.events.map((event): TraceEvent => {
    const expanded =
      Object.hasOwn(event, "settlementRef") && event.settlementRef
        ? replaceFields<TraceEvent>(event, ["settlementRef"], {
            settlement: copied(event.settlementRef),
          })
        : event;
    const { packet } = event;
    if (!packet) return expanded;
    const document =
      Object.hasOwn(packet, "documentRef") && packet.documentRef
        ? replaceFields<PacketView>(packet, ["documentRef"], copied(packet.documentRef) as object)
        : packet;
    const layers = Object.fromEntries(
      Object.entries(packet.layers).map(([name, layer]): [string, PacketLayerView] => [
        name,
        layer?.rawRef && Object.hasOwn(layer, "rawRef")
          ? replaceFields(layer, ["rawRef"], { raw: copied(layer.rawRef) })
          : layer,
      ]),
    ) as PacketView["layers"];
    return { ...expanded, packet: { ...document, layers } };
  });
  return { ...inline, schema: TRACE_SCHEMA, events };
}

export function readTrace(value: unknown, options: TraceReadOptions = {}): TraceFile {
  const limits = readLimits(options);
  return readChecked(value, limits, options);
}

/**
 * Report the issue every branch of a failed union shares, when there is one. zod 4.6 no
 * longer narrows a union to the one branch whose only failure is a refinement (an
 * unrecognised key no longer aborts the others), so a conflict that every packet form
 * reports would otherwise surface as the union's generic "Invalid input".
 */
function sharedUnionIssue(issue: z.core.$ZodIssue | undefined): z.core.$ZodIssue | undefined {
  while (issue?.code === "invalid_union") {
    const [first = [], ...rest] = issue.errors;
    const same = (a: z.core.$ZodIssue, b: z.core.$ZodIssue) =>
      a.code === b.code &&
      a.message === b.message &&
      a.path.length === b.path.length &&
      a.path.every((key, i) => key === b.path[i]);
    const shared = first.find((candidate) =>
      rest.every((branch) => branch.some((other) => same(candidate, other))),
    );
    if (!shared) break;
    issue = { ...shared, path: [...issue.path, ...shared.path] };
  }
  return issue;
}

function readChecked(
  value: unknown,
  { maxExpandedBytes, maxExpandedNodes, maxDepth }: ReturnType<typeof readLimits>,
  options: TraceReadOptions,
): TraceFile {
  const path = isObject(value) && value.schema === TRACE_SCHEMA_COMPACT ? "records" : "$";
  const { nodes } = measureTraceStructure(value, path, maxExpandedNodes, maxDepth);
  const fileBytes = measureTrace(value, maxExpandedBytes, options.fileBytes);
  const result = traceShapeSchemaWithLinkedTable(options.resolveLinkedTable).safeParse(value);
  if (!result.success) {
    const issue = sharedUnionIssue(result.error.issues[0]);
    if (!issue) throw new TraceRecordError("$", "Invalid trace");
    if (issue.code === "invalid_key" && issue.path[0] === "records")
      throw new TraceRecordError(`records[${JSON.stringify(issue.path[1])}]`, "Invalid record key");
    const path = issue.path.reduce<string>(
      (path, key) =>
        typeof key === "number" ? `${path}[${key}]` : `${path}${path ? "." : ""}${String(key)}`,
      "",
    );
    const field = issue.path.at(-1);
    const invalidRef =
      (issue.code === "invalid_format" || issue.code === "invalid_type") &&
      (field === "settlementRef" || field === "documentRef" || field === "rawRef");
    throw new TraceRecordError(path || "$", invalidRef ? "Invalid record key" : issue.message);
  }
  // The shape schema validates the wire form. Keep the original member order and extensions.
  return expandChecked(value as TraceFile | CompactTraceFile, {
    bytes: maxExpandedBytes - fileBytes,
    nodes: maxExpandedNodes - nodes,
    maxDepth,
  });
}

/** Read a UTF-8 trace file and reject ambiguous member names before verification. */
export function readTraceText(
  text: string | Uint8Array,
  options: Omit<TraceReadOptions, "fileBytes"> = {},
): TraceFile {
  const limits = readLimits(options);
  const { maxExpandedBytes, maxExpandedNodes, maxDepth } = limits;
  if (text.length > maxExpandedBytes)
    throw new TraceRecordError("$", "Expanded trace exceeds the byte limit");
  const bytes = typeof text === "string" ? encoder.encode(text) : text;
  if (bytes.length > maxExpandedBytes)
    throw new TraceRecordError("$", "Expanded trace exceeds the byte limit");
  let value: unknown;
  try {
    value = strictJson(bytes, maxExpandedBytes, maxDepth, maxExpandedNodes);
  } catch (error) {
    throw new TraceRecordError("$", error instanceof Error ? error.message : "Invalid JSON", {
      cause: error,
    });
  }
  return readChecked(value, limits, { ...options, fileBytes: bytes.length });
}
