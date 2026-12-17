// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c)
/** Trace contract; legacy hostile-input inspector entries remain readable. */
import { z } from "zod";
import {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_EXPANDED_BYTES,
  DEFAULT_MAX_EXPANDED_NODES,
  isObject,
  measureTrace,
  measureTraceStructure,
  packetDocumentSchema,
  recordKeyPattern,
  TraceRecordError,
  verifyCompactRecords,
} from "./records.js";
import {
  type CompactTraceFile,
  LINKED_KINDS,
  PACKET_LAYERS,
  TRACE_SCHEMA,
  TRACE_SCHEMA_COMPACT,
} from "./types.js";

export { packetDocumentSchema, recordKeyPattern } from "./records.js";

const linkedKey = z.string().regex(recordKeyPattern);

const layer = z.object({
  present: z.boolean(),
  summary: z.string(),
  raw: z.unknown().optional(),
  digest: z.string().optional(),
  untrusted: z.array(z.object({ path: z.string(), text: z.string() })).optional(),
});
const packetLayers = <T extends z.ZodType>(schema: T) =>
  z.object(
    Object.fromEntries(PACKET_LAYERS.map((name) => [name, schema])) as Record<
      (typeof PACKET_LAYERS)[number],
      T
    >,
  );
const fields = {
  id: z.string(),
  from: z.string(),
  to: z.string(),
  kind: z.string(),
  carriage: z.object({ suite: z.string(), summary: z.string() }),
  layers: packetLayers(layer),
};
export const documentPacketSchema = z.strictObject({ ...fields, ...packetDocumentSchema.shape });
export const packetViewSchema = z.union([documentPacketSchema, z.object(fields).strict()]);

const compactLayer = layer
  .extend({ rawRef: linkedKey.optional() })
  .superRefine((part, ctx) => {
    if (Object.hasOwn(part, "rawRef") && Object.hasOwn(part, "raw"))
      ctx.addIssue({ code: "custom", path: ["rawRef"], message: "Conflicts with inline raw" });
  })
  .meta({ not: { required: ["raw", "rawRef"] } });
const compactPacketFields = { ...fields, layers: packetLayers(compactLayer) };
const compactPacket = z
  .looseObject({ documentRef: linkedKey.optional() })
  .superRefine((packet, ctx) => {
    if (
      Object.hasOwn(packet, "documentRef") &&
      Object.keys(packetDocumentSchema.shape).some((key) => Object.hasOwn(packet, key))
    )
      ctx.addIssue({
        code: "custom",
        path: ["documentRef"],
        message: "Conflicts with inline packet document fields",
      });
  })
  .pipe(
    z.union([
      z.strictObject({ ...compactPacketFields, ...packetDocumentSchema.shape }),
      z.strictObject(compactPacketFields),
      z.strictObject({ ...compactPacketFields, documentRef: linkedKey }),
    ]),
  );
export const linkedTablePath = /^linked\/[a-z0-9][a-z0-9-]*\.json$/;
const linkedView = z.strictObject({
  what: z.enum(LINKED_KINDS),
  context: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  jsonld: z.string().min(1),
  turtle: z.string().min(1),
});
export const traceLinkedTableSchema = z.record(linkedKey, linkedView);
export const traceFileShapeSchema = z
  .object({
    schema: z.literal(TRACE_SCHEMA),
    events: z.array(
      z
        .object({
          packet: packetViewSchema.optional(),
          linked: z.array(linkedKey).optional(),
          contextReason: z.enum(["no-agreement", "evidence-invalid"]).optional(),
        })
        .passthrough(),
    ),
    linked: traceLinkedTableSchema.optional(),
    linkedTable: z.string().regex(linkedTablePath, { abort: true }).optional(),
  })
  .passthrough();

export const compactTraceFileShapeSchema = traceFileShapeSchema.extend({
  schema: z.literal(TRACE_SCHEMA_COMPACT),
  records: z.record(linkedKey, z.unknown()).optional(),
  events: z.array(
    traceFileShapeSchema.shape.events.element
      .extend({
        packet: compactPacket.optional(),
        settlementRef: linkedKey.optional(),
      })
      .superRefine((event, ctx) => {
        if (Object.hasOwn(event, "settlementRef") && Object.hasOwn(event, "settlement"))
          ctx.addIssue({
            code: "custom",
            path: ["settlementRef"],
            message: "Conflicts with inline settlement",
          });
      })
      .meta({ not: { required: ["settlement", "settlementRef"] } }),
  ),
});

const trace01 = traceFileShapeSchema.superRefine((trace, ctx) => {
  if (Object.hasOwn(trace, "records"))
    ctx.addIssue({ code: "custom", path: ["records"], message: "Requires agent-trace/0.2" });
  for (const [i, event] of trace.events.entries()) {
    if (Object.hasOwn(event, "settlementRef"))
      ctx.addIssue({
        code: "custom",
        path: ["events", i, "settlementRef"],
        message: "Requires agent-trace/0.2",
      });
  }
});

export const anyTraceFileSchema = z.discriminatedUnion("schema", [
  trace01,
  compactTraceFileShapeSchema,
]);

/** Validate references with the caller's table lookup. The schema does no I/O. */
function withLinkedTable<T extends typeof trace01 | typeof anyTraceFileSchema>(
  schema: T,
  resolve?: (reference: string) => unknown,
) {
  return schema.superRefine((trace, ctx) => {
    let table = trace.linked;
    if (trace.linkedTable !== undefined) {
      if (table !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["linkedTable"],
          message: "Trace has both linked tables",
        });
        return;
      }
      const resolved = traceLinkedTableSchema.safeParse(resolve?.(trace.linkedTable));
      if (!resolved.success) {
        ctx.addIssue({
          code: "custom",
          path: ["linkedTable"],
          message: "Invalid or unavailable linked table",
        });
        return;
      }
      table = resolved.data;
    }
    for (const [eventIndex, event] of trace.events.entries()) {
      event.linked?.forEach((key, keyIndex) => {
        if (!table || !Object.hasOwn(table, key))
          ctx.addIssue({
            code: "custom",
            path: ["events", eventIndex, "linked", keyIndex],
            message: "Missing linked view",
          });
      });
    }
  });
}

export function traceShapeSchemaWithLinkedTable(resolve?: (reference: string) => unknown) {
  return resolve ? withLinkedTable(anyTraceFileSchema, resolve) : traceShapeWithInlineTable;
}

const traceShapeWithInlineTable = withLinkedTable(anyTraceFileSchema);

export function traceFileSchemaWithLinkedTable(resolve?: (reference: string) => unknown) {
  const shape = traceShapeSchemaWithLinkedTable(resolve);
  return z.unknown().transform((value, ctx) => {
    try {
      const compact = isObject(value) && value.schema === TRACE_SCHEMA_COMPACT;
      const { nodes } = measureTraceStructure(
        value,
        compact ? "records" : "$",
        DEFAULT_MAX_EXPANDED_NODES,
      );
      const bytes = measureTrace(value, DEFAULT_MAX_EXPANDED_BYTES);
      const result = shape.safeParse(value);
      if (!result.success) {
        for (const { path, message } of result.error.issues) {
          ctx.addIssue({ code: "custom", path, message });
        }
        return z.NEVER;
      }
      if (result.data.schema === TRACE_SCHEMA_COMPACT) {
        // Verify and keep the original packet layers, including extensions.
        verifyCompactRecords(value as CompactTraceFile, {
          bytes: DEFAULT_MAX_EXPANDED_BYTES - bytes,
          nodes: DEFAULT_MAX_EXPANDED_NODES - nodes,
          maxDepth: DEFAULT_MAX_DEPTH,
        });
        return value as typeof result.data;
      }
      return result.data;
    } catch (error) {
      if (!(error instanceof TraceRecordError)) throw error;
      ctx.addIssue({ code: "custom", message: error.message });
      return z.NEVER;
    }
  });
}

export const traceFileSchema = withLinkedTable(trace01);
