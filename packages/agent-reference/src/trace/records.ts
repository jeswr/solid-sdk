// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-41)
import { z } from "zod";
import { digestOf } from "../core/canonical.js";
import { Buffer } from "../platform/index.js";
import { type CompactTraceFile, TRACE_SCHEMA_COMPACT, type TraceRecordKey } from "./types.js";

export const recordKeyPattern = /^sha-256:[a-f0-9]{64}$/;
export const DEFAULT_MAX_EXPANDED_BYTES = 128_000_000;
export const DEFAULT_MAX_EXPANDED_NODES = 2_000_000;
export const DEFAULT_MAX_DEPTH = 100;
const settlementFields = ["suite", "objects", "facts", "from", "sameDocument", "note"];
const settlementObjectFields = ["name", "form", "shown", "raw"];

// Containers above the value after expansion. The document group's wrapper is the packet.
export const recordParentDepth = { settlementRef: 3, documentRef: 3, rawRef: 6 } as const;

export const packetDocumentSchema = z
  .object({
    jsonld: z.string().min(1),
    context: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
    rdf: z.string().min(1),
    attachments: z.array(
      z
        .object({
          digest: z.string().regex(recordKeyPattern),
          mediaType: z.string().min(1),
          byteLength: z.number().int().nonnegative(),
        })
        .strict(),
    ),
  })
  .strict();
export const documentFields = Object.keys(packetDocumentSchema.shape);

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

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isJsonData(value: unknown, onUndefined?: () => void): boolean {
  if (value === undefined && onUndefined) {
    onUndefined();
    return true;
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) {
    for (const item of value) if (!isJsonData(item, onUndefined)) return false;
    return true;
  }
  if (!isObject(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (
    (prototype === null || Object.getPrototypeOf(prototype) === null) &&
    Object.values(value).every((item) => isJsonData(item, onUndefined))
  );
}

export function validSettlement(value: unknown): boolean {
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

export function validDocument(value: unknown): boolean {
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

// Keep the traversal stack proportional to depth, even for wide arrays.
export function measureTraceStructure(
  value: unknown,
  path: string,
  maxNodes: number,
  maxDepth = DEFAULT_MAX_DEPTH,
) {
  let nodes = 0;
  let depth = 0;
  const stack: { children: Iterator<unknown>; array: boolean }[] = [];
  function visit(item: unknown) {
    if (++nodes > maxNodes)
      throw new TraceRecordError(path, "Expanded trace exceeds the node limit");
    if (item === null || typeof item !== "object") return;
    if (stack.length >= maxDepth) throw new TraceRecordError("$", "Too many nested JSON levels");
    depth = Math.max(depth, stack.length + 1);
    if (Array.isArray(item)) stack.push({ children: item.values(), array: true });
    else {
      const children = Object.values(item);
      if (children.length) stack.push({ children: children.values(), array: false });
    }
  }
  visit(value);
  for (let parent = stack.at(-1); parent; parent = stack.at(-1)) {
    const child = parent.children.next();
    if (child.done) stack.pop();
    // JSON.stringify omits undefined members but writes null for undefined array elements.
    else if (parent.array || child.value !== undefined) visit(child.value);
  }
  return { nodes, depth };
}

export function measureRecord(value: unknown, json = JSON.stringify(value)) {
  return {
    bytes: Buffer.byteLength(json),
    ...measureTraceStructure(value, "records", Infinity, Infinity),
  };
}

export function measureTrace(value: unknown, maxBytes: number, fileBytes?: number): number {
  const bytes = fileBytes ?? Buffer.byteLength(JSON.stringify(value) ?? "");
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > maxBytes) {
    const path = isObject(value) && value.schema === TRACE_SCHEMA_COMPACT ? "records" : "$";
    throw new TraceRecordError(path, "Expanded trace exceeds the byte limit");
  }
  return bytes;
}

export interface ExpansionBudget {
  bytes: number;
  nodes: number;
  maxDepth: number;
}

/** Verify the original wire members before a caller uses or copies any record. */
export function verifyCompactRecords(trace: CompactTraceFile, budget: ExpansionBudget): void {
  const { records } = trace;
  if (Object.hasOwn(trace, "records") && !isObject(records))
    throw new TraceRecordError("records", "Expected an object");
  const table: Readonly<Record<string, unknown>> =
    Object.hasOwn(trace, "records") && records ? records : {};
  const sizes = new Map<string, ReturnType<typeof measureRecord>>();
  let { bytes, nodes } = budget;
  for (const [key, value] of Object.entries(table)) {
    const path = `records[${JSON.stringify(key)}]`;
    if (!recordKeyPattern.test(key)) throw new TraceRecordError(path, "Invalid record key");
    try {
      if (!isJsonData(value)) throw new TypeError("Expected JSON data");
      sizes.set(key, measureRecord(value));
    } catch (error) {
      throw new TraceRecordError(path, "Record is not canonicalisable JSON", { cause: error });
    }
  }

  const used = new Set<string>();
  const documents = new Map<string, string>();
  const settlements = new Map<string, string>();
  function verify(
    owner: object,
    inlineFields: string[],
    key: unknown,
    path: string,
    ref: keyof typeof recordParentDepth,
  ): string {
    if (inlineFields.some((name) => Object.hasOwn(owner, name)))
      throw new TraceRecordError(path, "Conflicts with an inline value");
    if (typeof key !== "string" || !recordKeyPattern.test(key))
      throw new TraceRecordError(path, "Invalid record key");
    const size = sizes.get(key);
    if (!size) throw new TraceRecordError(path, "Missing record");
    if (size.depth > 0 && recordParentDepth[ref] + size.depth > budget.maxDepth)
      throw new TraceRecordError(path, "Too many nested JSON levels after expansion");
    used.add(key);
    bytes -= size.bytes;
    nodes -= size.nodes;
    if (bytes < 0) throw new TraceRecordError(path, "Expanded trace exceeds the byte limit");
    if (nodes < 0) throw new TraceRecordError(path, "Expanded trace exceeds the node limit");
    const value = table[key];
    if (isObject(value) && Object.hasOwn(value, "__proto__"))
      throw new TraceRecordError(path, "Record must have no own __proto__ member");
    return key;
  }

  for (const [index, event] of trace.events.entries()) {
    const path = `events[${index}]`;
    if (Object.hasOwn(event, "settlementRef")) {
      const settlementPath = `${path}.settlementRef`;
      const key = verify(
        event,
        ["settlement"],
        event.settlementRef,
        settlementPath,
        "settlementRef",
      );
      if (!settlements.has(key)) settlements.set(key, settlementPath);
    }
    const { packet } = event;
    if (!packet) continue;
    if (Object.hasOwn(packet, "documentRef")) {
      const documentPath = `${path}.packet.documentRef`;
      const key = verify(packet, documentFields, packet.documentRef, documentPath, "documentRef");
      if (!documents.has(key)) documents.set(key, documentPath);
    }
    for (const [name, layer] of Object.entries(packet.layers)) {
      if (isObject(layer) && Object.hasOwn(layer, "rawRef"))
        verify(layer, ["raw"], layer.rawRef, `${path}.packet.layers.${name}.rawRef`, "rawRef");
    }
  }
  for (const [key, value] of Object.entries(table)) {
    const path = `records[${JSON.stringify(key)}]`;
    if (!used.has(key)) throw new TraceRecordError(path, "Unreferenced record");
    let digest: TraceRecordKey;
    try {
      digest = digestOf(value);
    } catch (error) {
      throw new TraceRecordError(path, "Record is not canonicalisable JSON", { cause: error });
    }
    if (digest !== key) throw new TraceRecordError(path, "Record digest mismatch");
  }
  for (const [key, path] of settlements) {
    if (!validSettlement(table[key]))
      throw new TraceRecordError(path, "Record must contain a settlement object");
  }
  for (const [key, path] of documents) {
    if (!validDocument(table[key]))
      throw new TraceRecordError(path, "Record must contain the packet document group");
  }
}
