#!/usr/bin/env node
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync, writeFileSync } from "fs";
import { z } from "zod";
import { domainProfileSchema, scenarioSchema } from "../dist/engine/schema.js";
import { compactTraceFileShapeSchema, traceFileShapeSchema } from "../dist/trace/schema.js";
import { SCENARIO_CONTEXT } from "../dist/wire/store-contexts.js";
import { schemaAuthorship } from "./schema-authorship.mjs";

// Keep the runtime schemas on 0.1. The authoring files add a pinned JSON-LD envelope.
const authoringSchema = (schema, kind) =>
  schema.safeExtend({
    "@context": z.literal(SCENARIO_CONTEXT),
    schema: z.literal(`agent-${kind}/0.2`),
  });

// The runtime trace schema passes through optional event fields.
const withTraceFault = (shape) =>
  shape.extend({
    events: z.array(
      shape.shape.events.element
        .safeExtend({
          fault: z
            .string()
            .regex(/^[a-z0-9][a-z0-9-]*$/)
            .optional(),
        })
        .meta(shape.shape.events.element.meta() ?? {}),
    ),
  });
const exportedTraceSchema = withTraceFault(traceFileShapeSchema);
const exportedCompactTraceSchema = withTraceFault(compactTraceFileShapeSchema).describe(
  "Compact agent trace. JSON Schema cannot verify record digests, resolve references or reject unused records. A reader must also perform those checks.",
);

for (const [name, schema, version] of [
  ["domain-profile", authoringSchema(domainProfileSchema, "profile"), "0.2"],
  ["agent-scenario", authoringSchema(scenarioSchema, "scenario"), "0.2"],
  ["agent-trace", exportedTraceSchema, "0.1"],
  ["agent-trace-0.2", exportedCompactTraceSchema, "0.2"],
]) {
  const path = new URL(`../schemas/${name}.schema.json`, import.meta.url);
  const value = {
    ...z.toJSONSchema(schema, { target: "draft-2020-12" }),
    ...(name.startsWith("agent-trace") ? { not: { required: ["linked", "linkedTable"] } } : {}),
    "x-authored-by": schemaAuthorship(name),
    ["$id"]: `urn:agent-reference:schema:${name}:${version}`,
  };
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (process.argv.includes("--check")) {
    if (readFileSync(path, "utf8") !== text) throw new Error(`${name} JSON Schema has drifted`);
  } else writeFileSync(path, text);
}
