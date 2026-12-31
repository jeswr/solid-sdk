// AUTHORED-BY Claude Opus 5.6
/**
 * Compares what `formal/flows/messages.ttl` says about the parts and kinds of message with the
 * tables of Core, with the published shapes and with every recorded message.
 */
import { parseRdfSync } from "@jeswr/fetch-rdf";
import type { Store } from "n3";
import type { Context, Finding } from "../model.ts";
import { ANS, AWP, NS, SKOS, SPECS, VOCAB } from "../names.ts";
import { graphOf, localName, type Node, nodeOf } from "./graph.ts";
import type { Trace } from "./traces.ts";

const CORE = `${SPECS}/01-core.md`;
const SH = "http://www.w3.org/ns/shacl#";
const SCHEME = `${NS}message-kinds`;

const same = (a: Iterable<string>, b: Iterable<string>) =>
  [...a].sort().join(" ") === [...b].sort().join(" ");

export const kindsOf = (data: Store): Node[] =>
  data
    .getSubjects(`${SKOS}inScheme`, SCHEME, null)
    .map((term) => nodeOf(data, term.value))
    .sort((a, b) => (a.value < b.value ? -1 : 1));

/** Each part is a row of the table of section 4.1, letter for letter. */
export function checkParts(context: Context): Finding[] {
  const lines = new Set(context.read(CORE).split("\n"));
  return graphOf(context.data)
    .all("MessagePart")
    .map((part) => ({ part, row: `| ${part.label} | ${part.texts("holds")[0]} |` }))
    .filter(({ row }) => !lines.has(row))
    .map(({ part, row }) => ({ where: part.value, what: `${CORE} has no such row: ${row}` }));
}

/** The fields of a kind are those of its published shape, and the same ones are required. */
export function checkFields(context: Context): Finding[] {
  const shapes: Store = parseRdfSync(context.read(`${VOCAB}/answerable.shacl.ttl`));
  return kindsOf(context.data).flatMap((kind) => {
    const name = localName(kind.value);
    const target = `${AWP}${name[0]?.toUpperCase()}${name.slice(1)}Body`;
    const [shape] = shapes.getSubjects(`${SH}targetClass`, target, null);
    if (!shape) return [{ where: kind.value, what: `no published shape for ${target}` }];
    const required: string[] = [];
    const optional: string[] = [];
    for (const property of shapes.getObjects(shape, `${SH}property`, null)) {
      const [path] = shapes.getObjects(property, `${SH}path`, null);
      const [least] = shapes.getObjects(property, `${SH}minCount`, null);
      if (path) (Number(least?.value ?? 0) > 0 ? required : optional).push(path.value);
    }
    const values = (property: string) => kind.nodes(property).map((node) => node.value);
    return [["requiresField", required] as const, ["optionalField", optional] as const].flatMap(
      ([property, published]) =>
        same(values(property), published)
          ? []
          : [
              {
                where: kind.value,
                what: `${property} is ${values(property).map(localName).join(", ")}, and the published shape has ${published.map(localName).join(", ")}`,
              },
            ],
    );
  });
}

/** The recordings call one field by another name than the ontology does. */
const PROPERTY: Readonly<Record<string, string>> = { purpose: "hasPurpose" };

/** Every recorded message has the parts and fields that its kind asks for, and no others. */
export function checkRecorded(data: Store, traces: readonly Trace[]) {
  const kinds = new Map(kindsOf(data).map((kind) => [localName(kind.value), kind]));
  const findings: Finding[] = [];
  let messages = 0;
  for (const { name, events } of traces)
    for (const event of events) {
      const packet = event.kind === "message-out" ? event.packet : undefined;
      if (!packet || packet.id.startsWith("urn:settlement:")) continue;
      messages++;
      const where = `${name}[${event.seq}]`;
      const kind = kinds.get(packet.kind);
      if (!kind) {
        findings.push({ where, what: `${packet.kind} is no kind of message` });
        continue;
      }
      const header = (packet.layers.header?.raw ?? {}) as Record<string, unknown>;
      const isPublic = header.proof === undefined;
      const present = new Set(
        Object.keys(packet.layers).filter((part) => packet.layers[part]?.present),
      );
      const required = [
        ...kind.names("requiresPart"),
        ...(isPublic ? [] : kind.names("requiresPartUnlessPublic")),
      ];
      const known = [...required, ...kind.names("optionalPart")];
      for (const part of required)
        if (!present.has(part)) findings.push({ where, what: `${packet.kind} has no ${part}` });
      for (const part of present)
        if (!known.includes(part))
          findings.push({ where, what: `${packet.kind} has the part ${part}` });
      const raw = (packet.layers.content?.raw ?? {}) as Record<string, unknown>;
      const body = ("content" in raw ? raw.body : raw) as Record<string, unknown>;
      const fields = Object.keys(body).map((field) => PROPERTY[field] ?? field);
      const needed = kind.names("requiresField");
      for (const field of needed)
        if (!fields.includes(field))
          findings.push({ where, what: `${packet.kind} has no field ${field}` });
      for (const field of fields)
        if (![...needed, ...kind.names("optionalField")].includes(field))
          findings.push({ where, what: `${packet.kind} has the field ${field}` });
    }
  return { findings, messages };
}

/** Every `ans:statedIn` names a document and a heading that it has. */
export function checkSources(context: Context): Finding[] {
  return context.data.getQuads(null, `${ANS}statedIn`, null, null).flatMap((quad) => {
    const [file = "", heading = ""] = quad.object.value.split(": ");
    const path = `${SPECS}/${file}`;
    const headings = context.exists(path)
      ? context
          .read(path)
          .split("\n")
          .filter((line) => line.startsWith("#"))
      : [];
    const plain = headings.map((line) => line.replace(/^#+ /, "").replaceAll("`", ""));
    return plain.some((line) => line === heading || line.startsWith(`${heading}:`))
      ? []
      : [{ where: quad.subject.value, what: `no heading "${heading}" in ${path}` }];
  });
}
