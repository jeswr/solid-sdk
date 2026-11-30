// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32)
import { canonicalDataJson, digestBytes } from "../core/canonical.js";
import { copyData } from "../model/copy.js";
import { anyTraceFileSchema, packetDocumentSchema, recordKeyPattern } from "./schema.js";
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
const documentFields = Object.keys(packetDocumentSchema.shape);

export class TraceRecordError extends Error {
  constructor(
    readonly path: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(`${path}: ${message}`, options);
    this.name = "TraceRecordError";
  }
}

export interface TraceReadOptions {
  /** Limit the compact JSON's UTF-8 bytes plus the JSON bytes of every resolved occurrence. */
  readonly maxExpandedBytes?: number;
  /** Original UTF-8 file size. Defaults to the size of the compact value serialized as JSON. */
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
  const records = new Map<TraceRecordKey, unknown>();
  const memo = new WeakMap<object, TraceRecordKey | undefined>();
  function intern(value: unknown): TraceRecordKey | undefined {
    const object = value !== null && typeof value === "object" ? value : undefined;
    if (object && memo.has(object)) return memo.get(object);
    const canonical = canonicalDataJson(value);
    // UTF-8 uses at least one byte per code unit. Avoid encoding large strings twice.
    const key =
      canonical.length >= RECORD_INLINE_LIMIT ||
      encoder.encode(canonical).length >= RECORD_INLINE_LIMIT
        ? digestBytes(canonical)
        : undefined;
    if (key && !records.has(key)) records.set(key, copyData(value));
    if (object) memo.set(object, key);
    return key;
  }

  const events = trace.events.map((event): CompactTraceEvent => {
    const settlementRef = event.settlement === undefined ? undefined : intern(event.settlement);
    const compactEvent = settlementRef
      ? replaceFields<CompactTraceEvent>(event, ["settlement"], { settlementRef })
      : event;
    if (!event.packet) return compactEvent;

    const { packet } = event;
    const document = Object.fromEntries(
      Object.entries(packet).filter(([name]) => documentFields.includes(name)),
    );
    const documentRef = Object.keys(document).length ? intern(document) : undefined;
    const compactPacket = documentRef
      ? replaceFields<CompactPacketView>(packet, documentFields, { documentRef })
      : packet;
    const layers = Object.fromEntries(
      Object.entries(packet.layers).map(([name, layer]) => {
        const rawRef = layer.raw === undefined ? undefined : intern(layer.raw);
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
            [...records.keys()].sort().map((key) => [key, records.get(key)]),
          ),
        }
      : {}),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function expandTrace(
  trace: TraceFile | CompactTraceFile,
  { maxExpandedBytes = Infinity, fileBytes }: TraceReadOptions = {},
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
  if (trace.schema !== TRACE_SCHEMA_COMPACT)
    throw new TraceRecordError("schema", "Unsupported trace version");

  const { records, ...inline } = trace;
  if (Object.hasOwn(trace, "records") && !isObject(records))
    throw new TraceRecordError("records", "Expected an object");

  const table = Object.assign(
    Object.create(null),
    Object.hasOwn(trace, "records") ? records : undefined,
  ) as Record<string, unknown>;
  const sizes = new Map<string, number>();
  let expandedBytes =
    maxExpandedBytes === Infinity ? 0 : (fileBytes ?? encoder.encode(JSON.stringify(trace)).length);
  const checkSize = (path: string) => {
    if (!(expandedBytes <= maxExpandedBytes))
      throw new TraceRecordError(path, "Expanded trace exceeds the byte limit");
  };
  checkSize("records");
  for (const [key, value] of Object.entries(table)) {
    const path = `records[${JSON.stringify(key)}]`;
    if (!recordKeyPattern.test(key)) throw new TraceRecordError(path, "Invalid record key");
    let canonical: string;
    try {
      canonical = canonicalDataJson(value);
    } catch (error) {
      throw new TraceRecordError(path, "Record is not canonicalisable JSON", { cause: error });
    }
    if (digestBytes(canonical) !== key) throw new TraceRecordError(path, "Record digest mismatch");
    if (maxExpandedBytes !== Infinity) sizes.set(key, encoder.encode(JSON.stringify(value)).length);
  }

  const used = new Set<string>();
  const documents = new Set<TraceRecordKey>();
  function verify(owner: object, inlineFields: string[], key: unknown, path: string): unknown {
    if (inlineFields.some((name) => Object.hasOwn(owner, name)))
      throw new TraceRecordError(path, "Conflicts with an inline value");
    if (typeof key !== "string" || !recordKeyPattern.test(key))
      throw new TraceRecordError(path, "Invalid record key");
    if (!Object.hasOwn(table, key)) throw new TraceRecordError(path, "Missing record");
    used.add(key);
    expandedBytes += sizes.get(key) ?? 0;
    checkSize(path);
    return table[key];
  }

  for (const [index, event] of trace.events.entries()) {
    const path = `events[${index}]`;
    if (Object.hasOwn(event, "settlementRef")) {
      const settlementPath = `${path}.settlementRef`;
      const settlement = verify(event, ["settlement"], event.settlementRef, settlementPath);
      if (!isObject(settlement))
        throw new TraceRecordError(settlementPath, "Record must contain a settlement object");
    }
    const { packet } = event;
    if (!packet) continue;
    if (Object.hasOwn(packet, "documentRef")) {
      const { documentRef } = packet;
      const documentPath = `${path}.packet.documentRef`;
      const document = verify(packet, documentFields, documentRef, documentPath);
      if (documentRef && !documents.has(documentRef)) {
        if (!packetDocumentSchema.safeParse(document).success)
          throw new TraceRecordError(documentPath, "Record must contain the packet document group");
        documents.add(documentRef);
      }
    }
    for (const [name, layer] of Object.entries(packet.layers)) {
      if (isObject(layer) && Object.hasOwn(layer, "rawRef"))
        verify(layer, ["raw"], layer.rawRef, `${path}.packet.layers.${name}.rawRef`);
    }
  }
  for (const key of Object.keys(table)) {
    if (!used.has(key))
      throw new TraceRecordError(`records[${JSON.stringify(key)}]`, "Unreferenced record");
  }

  function copied(key: TraceRecordKey): unknown {
    return copyData(table[key]);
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

export function readTrace(value: unknown, options?: TraceReadOptions): TraceFile {
  const result = anyTraceFileSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    if (!issue) throw new TraceRecordError("$", "Invalid trace");
    const path = issue.path.reduce<string>(
      (path, key) =>
        typeof key === "number" ? `${path}[${key}]` : `${path}${path ? "." : ""}${String(key)}`,
      "",
    );
    throw new TraceRecordError(path || "$", issue.message);
  }
  // The shape schema validates the wire form. Keep the original member order and extensions.
  return expandTrace(value as TraceFile | CompactTraceFile, options);
}
