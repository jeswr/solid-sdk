// AUTHORED-BY Codex GPT-6.1-Sol
import type { DataFactory, Quad, Quad_Graph, Quad_Object, Quad_Subject } from "@rdfjs/types";
import canonicalizeImport from "canonicalize";
import { Util } from "jsonld-context-parser";
import { array, type Node } from "./jsonld-expand.js";

const canonicalize = canonicalizeImport as unknown as (value: unknown) => string | undefined;
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
/** Reserve terms during expansion, before an expanded tree can retain them. */
export function jsonLdTerms(factory: DataFactory) {
  const resources = new Map<string, Quad_Subject | null>();
  const literals = new WeakMap<Node, { type: unknown; term: Quad_Object | null }>();
  const makeResource = (id: string): Quad_Subject | null =>
    typeof id !== "string"
      ? null
      : id.startsWith("_:")
        ? factory.blankNode(id.slice(2))
        : Util.isValidIri(id)
          ? factory.namedNode(id)
          : null;

  const resource = (id: string): Quad_Subject | null => {
    if (!resources.has(id)) resources.set(id, makeResource(id));
    return resources.get(id) ?? null;
  };
  const makeLiteral = (node: Node): Quad_Object | null => {
    // Preserve base direction in RDF 1.2 literals, as the previous reader did.
    let v = node["@value"];
    let type = node["@type"];
    const lang = node["@language"];
    if (type === "@json") {
      v = canonicalize(v);
      type = `${RDF}JSON`;
    } else if (typeof v === "boolean") {
      v = v ? "true" : "false";
      type ??= `${XSD}boolean`;
    } else if (typeof v === "number") {
      if (!Number.isFinite(v)) return null;
      if (!Number.isInteger(v) || Math.abs(v) >= 1e21 || type === `${XSD}double`) {
        v = v
          .toExponential(15)
          .replace(/(\.\d*?[1-9])0+e|\.0+e/, "$1e")
          .replace(/e\+?(-?)0*(\d+)/, "E$1$2");
        if (!v.includes(".")) v = v.replace("E", ".0E");
        type ??= `${XSD}double`;
      } else {
        v = String(v);
        type ??= `${XSD}integer`;
      }
    }
    if (
      typeof v !== "string" ||
      (type && (typeof type !== "string" || type.startsWith("_:") || !Util.isValidIri(type))) ||
      (Object.hasOwn(node, "@language") && !Util.REGEX_LANGUAGE_TAG.test(lang))
    )
      return null;
    const direction = node["@direction"];
    return factory.literal(
      v,
      direction
        ? { language: lang ?? "", direction }
        : lang || (type ? factory.namedNode(type) : undefined),
    );
  };

  const literal = (node: Node): Quad_Object | null => {
    if (!literals.has(node) || literals.get(node)?.type !== node["@type"])
      literals.set(node, { type: node["@type"], term: makeLiteral(node) });
    return literals.get(node)?.term ?? null;
  };
  const reserve = (id: string) => {
    // Count each expansion allocation before retaining it, even when spelling repeats.
    resources.set(id, makeResource(id));
  };
  return { resource, literal, reserve };
}

/** §8.1–8.3: emit expanded objects directly, retaining document order and graph scope. */
export async function emitJsonLd(
  nodes: Node[],
  factory: DataFactory,
  terms: ReturnType<typeof jsonLdTerms>,
  insert: (quad: Quad) => void,
  tick: () => Promise<void> | undefined,
): Promise<void> {
  const names = new WeakMap<Node, Quad_Subject | null>();
  const { resource, literal } = terms;
  const subject = (node: Node): Quad_Subject | null => {
    if (names.has(node)) return names.get(node) ?? null;
    const term = "@id" in node ? resource(node["@id"]) : factory.blankNode();
    names.set(node, term);
    return term;
  };
  const emit = (s: Quad_Subject | null, p: string, o: Quad_Object | null, g: Quad_Graph | null) => {
    if (s && o && g && !p.startsWith("_:") && Util.isValidIri(p))
      insert(factory.quad(s, resource(p) as ReturnType<DataFactory["namedNode"]>, o, g));
  };
  const item = async (
    node: Node,
    graph: Quad_Graph | null,
    link?: (term: Quad_Object | null) => void,
  ): Promise<Quad_Object | null> => {
    const pause = tick();
    if (pause) await pause;
    if ("@value" in node) {
      const term = literal(node);
      link?.(term);
      return term;
    }
    if ("@list" in node) {
      // §8.3: every cell and nested item belongs to the surrounding graph.
      const values = node["@list"] as Node[];
      // §8.1.2: invalid containing statements skip list conversion, but not nested nodes.
      if (!link) {
        for (const value of values) await item(value, graph);
        return null;
      }
      if (!values.length) {
        const term = factory.namedNode(`${RDF}nil`);
        link?.(term);
        return term;
      }
      const head = factory.blankNode();
      link(head);
      let cell = head;
      for (let at = 0; at < values.length; at++) {
        await item(values[at] as Node, graph, (term) => emit(cell, `${RDF}first`, term, graph));
        const next =
          at === values.length - 1 ? factory.namedNode(`${RDF}nil`) : factory.blankNode();
        emit(cell, `${RDF}rest`, next, graph);
        if (next.termType === "BlankNode") cell = next;
      }
      return head;
    }
    const s = subject(node);
    link?.(s);
    await walk(node, s, graph);
    return s;
  };
  const walk = async (
    node: Node,
    s: Quad_Subject | null,
    graph: Quad_Graph | null,
  ): Promise<void> => {
    for (const key of Object.keys(node)) {
      const pause = tick();
      if (pause) await pause;
      if (key === "@graph") {
        for (const value of array(node[key])) {
          if (!("@list" in value) && !("@value" in value))
            await item(value, s as Quad_Graph | null);
        }
      } else if (key === "@included") {
        for (const value of array(node[key])) await item(value, graph);
      } else if (key === "@reverse") {
        for (const p of Object.keys(node[key])) {
          const link =
            s && graph && !p.startsWith("_:") && Util.isValidIri(p)
              ? (term: Quad_Object | null) => emit(term as Quad_Subject | null, p, s, graph)
              : undefined;
          for (const value of node[key][p]) await item(value, graph, link);
        }
      } else if (key === "@type") {
        for (const type of array(node[key])) emit(s, `${RDF}type`, resource(type), graph);
      } else if (!key.startsWith("@")) {
        const link =
          s && graph && !key.startsWith("_:") && Util.isValidIri(key)
            ? (term: Quad_Object | null) => emit(s, key, term, graph)
            : undefined;
        for (const value of array(node[key])) await item(value, graph, link);
      }
    }
  };
  for (const node of nodes) {
    if (Object.keys(node).length === 1 && "@graph" in node)
      for (const value of node["@graph"]) await item(value, factory.defaultGraph());
    else await item(node, factory.defaultGraph());
  }
}
