// AUTHORED-BY Claude Opus 5.6
import type { Term } from "@rdfjs/types";
import { iriSchemeForPattern } from "./patterns.js";
import { type Graph, RDF, SH, XSD } from "./rdf.js";

/** What a link-or-text property asks of each kind of value. */
export interface EitherConstraint {
  /** The reviewed http(s) `sh:pattern` of the link alternative. */
  linkPattern?: string;
  /** `\S`: the text has a visible character. */
  textPattern?: string;
  textMinLength?: number;
}

const own = (graph: Graph, node: Term) => graph.store.getQuads(node as never, null, null, null);

/** The members of a property's `sh:or`, or undefined when its list is malformed. */
export function alternatives(graph: Graph, property: Term | string): Term[] | undefined {
  const heads = graph.objects(property, `${SH}or`);
  if (heads.length !== 1 || !heads[0]) return undefined;
  const members: Term[] = [];
  let cell = heads[0];
  while (!(cell.termType === "NamedNode" && cell.value === `${RDF}nil`)) {
    const first = graph.objects(cell, `${RDF}first`);
    const rest = graph.objects(cell, `${RDF}rest`);
    if (first.length !== 1 || rest.length !== 1 || !first[0] || !rest[0] || members.length > 1)
      return undefined;
    members.push(first[0]);
    cell = rest[0];
  }
  return members;
}

/**
 * `sh:or ( [ sh:nodeKind sh:IRI ] [ sh:datatype xsd:string ] )`, in either order, is the one form of
 * alternatives between kinds of value that has a runtime projection. The link may ask for a web
 * address (`sh:pattern "^https?://"`) and the text for a visible character (`\S`) or a least length.
 * Anything else gives undefined, and admission then refuses the `sh:or`.
 */
export function eitherConstraint(
  graph: Graph,
  property: Term | string,
): EitherConstraint | undefined {
  const members = alternatives(graph, property);
  if (members?.length !== 2) return undefined;
  const found: EitherConstraint = {};
  const kinds = new Set<"link" | "text">();
  for (const member of members) {
    const says = new Map(own(graph, member).map((q) => [q.predicate.value, q.object]));
    if (says.size !== own(graph, member).length) return undefined;
    const kind = says.get(`${SH}nodeKind`);
    const datatype = says.get(`${SH}datatype`);
    const pattern = says.get(`${SH}pattern`)?.value;
    const minLength = says.get(`${SH}minLength`)?.value;
    const known = ["nodeKind", "datatype", "pattern", "minLength"].map((name) => SH + name);
    if ([...says.keys()].some((predicate) => !known.includes(predicate))) return undefined;
    if (kind?.value === `${SH}IRI` && !datatype && minLength === undefined) {
      if (pattern !== undefined && iriSchemeForPattern(pattern) === undefined) return undefined;
      if (pattern !== undefined) found.linkPattern = pattern;
      kinds.add("link");
    } else if (datatype?.value === `${XSD}string` && !kind) {
      if (pattern !== undefined && pattern !== "\\S") return undefined;
      if (pattern !== undefined) found.textPattern = pattern;
      if (minLength !== undefined) found.textMinLength = Number(minLength);
      kinds.add("text");
    } else return undefined;
  }
  return kinds.size === 2 ? found : undefined;
}
