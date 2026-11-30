// AUTHORED-BY Codex GPT-6.2 Sol (Briefs 60-32 and 60-32b)
import { canonicalJson, digestBytes, digestOf } from "../core/canonical.js";
import { copyData } from "../model/copy.js";
import { strictJson } from "../wire/strict-json.js";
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
const DEFAULT_MAX_EXPANDED_BYTES = 128_000_000;
const DEFAULT_MAX_DEPTH = 100;
const encoder = new TextEncoder();
const documentFields = Object.keys(packetDocumentSchema.shape);
const settlementFields = ["suite", "objects", "facts", "from", "sameDocument", "note"];
const settlementObjectFields = ["name", "form", "shown", "raw"];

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
  /** UTF-8 file bytes plus the JSON bytes of every resolved occurrence. Defaults to 128,000,000. */
  readonly maxExpandedBytes?: number;
  /** Maximum input JSON container levels, including the root. Defaults to 100. */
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
  const memo = new WeakMap<object, TraceRecordKey | undefined>();
  function intern(value: unknown): TraceRecordKey | undefined {
    if (isObject(value) && Object.hasOwn(value, "__proto__")) return undefined;
    const object = value !== null && typeof value === "object" ? value : undefined;
    if (object && memo.has(object)) return memo.get(object);
    if (!isJsonData(value)) throw new TypeError("Record is not canonicalisable JSON");
    const canonical = canonicalJson(value);
    // UTF-8 uses at least one byte per code unit. Avoid encoding large strings twice.
    let key =
      canonical.length >= RECORD_INLINE_LIMIT ||
      encoder.encode(canonical).length >= RECORD_INLINE_LIMIT
        ? digestBytes(canonical)
        : undefined;
    if (key) {
      const json = JSON.stringify(value);
      const stored = records.get(key);
      if (!stored) records.set(key, { value: copyData(value), json });
      else if (stored.json !== json) key = undefined;
    }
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
    const entries = Object.entries(packet);
    const start = entries.findIndex(([name]) => documentFields.includes(name));
    const group = start < 0 ? [] : entries.slice(start, start + documentFields.length);
    const documentRef =
      group.length === documentFields.length &&
      group.every(([name]) => documentFields.includes(name))
        ? intern(Object.fromEntries(group))
        : undefined;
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
            [...records]
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, record]) => [key, record.value]),
          ),
        }
      : {}),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isJsonData(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return Array.from(value).every(isJsonData);
  if (!isObject(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (
    (prototype === null || Object.getPrototypeOf(prototype) === null) &&
    Object.values(value).every(isJsonData)
  );
}

function validSettlement(value: unknown): boolean {
  return (
    isObject(value) &&
    Object.keys(value).every((name) => settlementFields.includes(name)) &&
    typeof value.suite === "string" &&
    (value.note === undefined || typeof value.note === "string") &&
    (value.sameDocument === undefined || typeof value.sameDocument === "string") &&
    (value.from === undefined ||
      (isObject(value.from) &&
        Object.values(value.from).every((item) => typeof item === "string"))) &&
    (value.objects === undefined ||
      (Array.isArray(value.objects) &&
        value.objects.every(
          (item: unknown) =>
            isObject(item) &&
            Object.keys(item).every((name) => settlementObjectFields.includes(name)) &&
            typeof item.name === "string" &&
            (item.form === undefined || typeof item.form === "string"),
        )))
  );
}

function validDocument(value: unknown): boolean {
  return (
    isObject(value) &&
    Object.keys(value).length === documentFields.length &&
    documentFields.every((name) => Object.hasOwn(value, name)) &&
    Array.isArray(value.attachments) &&
    value.attachments.every(
      (item: unknown) => isObject(item) && !Object.hasOwn(item, "__proto__"),
    ) &&
    packetDocumentSchema.safeParse(value).success
  );
}

function readLimits({
  maxExpandedBytes = DEFAULT_MAX_EXPANDED_BYTES,
  maxDepth = DEFAULT_MAX_DEPTH,
}: TraceReadOptions) {
  if (!Number.isSafeInteger(maxExpandedBytes) || maxExpandedBytes < 1)
    throw new TraceRecordError("$", "Invalid expanded byte limit");
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 1)
    throw new TraceRecordError("$", "Invalid JSON depth limit");
  return { maxExpandedBytes, maxDepth };
}

function checkDepth(value: unknown, maxDepth: number) {
  const stack: Iterator<unknown>[] = [];
  function descend(item: unknown) {
    if (item === null || typeof item !== "object") return;
    if (stack.length >= maxDepth) throw new TraceRecordError("$", "Too many nested JSON levels");
    stack.push((Array.isArray(item) ? item : Object.values(item)).values());
  }
  descend(value);
  for (let parent = stack.at(-1); parent; parent = stack.at(-1)) {
    const child = parent.next();
    if (child.done) stack.pop();
    else descend(child.value);
  }
}

function measureTrace(value: unknown, maxExpandedBytes: number, fileBytes?: number): number {
  const bytes = fileBytes ?? encoder.encode(JSON.stringify(value)).length;
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > maxExpandedBytes) {
    const path = isObject(value) && value.schema === TRACE_SCHEMA_COMPACT ? "records" : "$";
    throw new TraceRecordError(path, "Expanded trace exceeds the byte limit");
  }
  return bytes;
}

export function expandTrace(
  trace: TraceFile | CompactTraceFile,
  options: TraceReadOptions = {},
): TraceFile {
  const { maxExpandedBytes, maxDepth } = readLimits(options);
  checkDepth(trace, maxDepth);
  return expandChecked(
    trace,
    measureTrace(trace, maxExpandedBytes, options.fileBytes),
    maxExpandedBytes,
  );
}

function expandChecked(
  trace: TraceFile | CompactTraceFile,
  fileBytes: number,
  maxExpandedBytes: number,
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

  const table: Readonly<Record<string, unknown>> =
    Object.hasOwn(trace, "records") && records ? records : {};
  const sizes = new Map<string, number>();
  let expandedBytes = fileBytes;
  for (const [key, value] of Object.entries(table)) {
    const path = `records[${JSON.stringify(key)}]`;
    if (!recordKeyPattern.test(key)) throw new TraceRecordError(path, "Invalid record key");
    let digest: TraceRecordKey;
    try {
      if (!isJsonData(value)) throw new TypeError("Expected JSON data");
      digest = digestOf(value);
    } catch (error) {
      throw new TraceRecordError(path, "Record is not canonicalisable JSON", { cause: error });
    }
    if (digest !== key) throw new TraceRecordError(path, "Record digest mismatch");
    sizes.set(key, encoder.encode(JSON.stringify(value)).length);
  }

  const used = new Set<string>();
  const documents = new Map<string, string>();
  const settlements = new Map<string, string>();
  function verify(owner: object, inlineFields: string[], key: unknown, path: string): string {
    if (inlineFields.some((name) => Object.hasOwn(owner, name)))
      throw new TraceRecordError(path, "Conflicts with an inline value");
    if (typeof key !== "string" || !recordKeyPattern.test(key))
      throw new TraceRecordError(path, "Invalid record key");
    if (!Object.hasOwn(table, key)) throw new TraceRecordError(path, "Missing record");
    used.add(key);
    expandedBytes += sizes.get(key) ?? 0;
    if (expandedBytes > maxExpandedBytes)
      throw new TraceRecordError(path, "Expanded trace exceeds the byte limit");
    const value = table[key];
    if (isObject(value) && Object.hasOwn(value, "__proto__"))
      throw new TraceRecordError(path, "Record must have no own __proto__ member");
    return key;
  }

  for (const [index, event] of trace.events.entries()) {
    const path = `events[${index}]`;
    if (Object.hasOwn(event, "settlementRef")) {
      const settlementPath = `${path}.settlementRef`;
      const key = verify(event, ["settlement"], event.settlementRef, settlementPath);
      if (!settlements.has(key)) settlements.set(key, settlementPath);
    }
    const { packet } = event;
    if (!packet) continue;
    if (Object.hasOwn(packet, "documentRef")) {
      const documentPath = `${path}.packet.documentRef`;
      const key = verify(packet, documentFields, packet.documentRef, documentPath);
      if (!documents.has(key)) documents.set(key, documentPath);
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
  for (const [key, path] of settlements) {
    if (!validSettlement(table[key]))
      throw new TraceRecordError(path, "Record must contain a settlement object");
  }
  for (const [key, path] of documents) {
    if (!validDocument(table[key]))
      throw new TraceRecordError(path, "Record must contain the packet document group");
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

export function readTrace(value: unknown, options: TraceReadOptions = {}): TraceFile {
  const { maxExpandedBytes, maxDepth } = readLimits(options);
  checkDepth(value, maxDepth);
  const fileBytes = measureTrace(value, maxExpandedBytes, options.fileBytes);
  return readChecked(value, fileBytes, maxExpandedBytes);
}

function readChecked(value: unknown, fileBytes: number, maxExpandedBytes: number): TraceFile {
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
  return expandChecked(value as TraceFile | CompactTraceFile, fileBytes, maxExpandedBytes);
}

/** Read a UTF-8 trace file and reject ambiguous member names before verification. */
export function readTraceText(
  text: string | Uint8Array,
  options: Omit<TraceReadOptions, "fileBytes"> = {},
): TraceFile {
  const { maxExpandedBytes, maxDepth } = readLimits(options);
  if (text.length > maxExpandedBytes)
    throw new TraceRecordError("$", "Expanded trace exceeds the byte limit");
  const bytes = typeof text === "string" ? encoder.encode(text) : text;
  if (bytes.length > maxExpandedBytes)
    throw new TraceRecordError("$", "Expanded trace exceeds the byte limit");
  let value: unknown;
  try {
    value = strictJson(bytes, maxExpandedBytes, maxDepth);
  } catch (error) {
    throw new TraceRecordError("$", error instanceof Error ? error.message : "Invalid JSON", {
      cause: error,
    });
  }
  return readChecked(value, bytes.length, maxExpandedBytes);
}
