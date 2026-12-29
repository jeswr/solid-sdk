// AUTHORED-BY Claude Opus 5.5
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { DataFactory, type Quad, type Store, Writer } from "n3";
import type { ProseClause } from "./load.js";

const { namedNode, literal, quad } = DataFactory;
const ns = "https://answerableagents.org/ns/";
const ans = "https://answerableagents.org/ns#";
const type = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const partOf = "http://purl.org/dc/terms/isPartOf";
const prefixes = {
  ans,
  c: `${ns}clause/`,
  level: `${ns}level/`,
  gate: `${ns}checks/`,
  rule: `${ns}rule/`,
  v: "https://w3id.org/jeswr/awp#verdict/",
  awp: "https://w3id.org/jeswr/awp#",
  dcterms: "http://purl.org/dc/terms/",
  skos: "http://www.w3.org/2004/02/skos/core#",
  rdfs: "http://www.w3.org/2000/01/rdf-schema#",
  vs: "http://www.w3.org/2003/06/sw-vocab-status/ns#",
};

/** The first keyword of the strongest BCP 14 family (MUST, then SHOULD, then MAY),
 * keeping NOT, or `informative` when the clause has no uppercase keyword. */
export function clauseLevel(text: string): string {
  const found = [...text.matchAll(/\b(MUST NOT|MUST|SHOULD NOT|SHOULD|MAY)\b/g)].map((m) => m[1]);
  for (const family of ["MUST", "SHOULD", "MAY"]) {
    const first = found.find((keyword) => keyword?.startsWith(family));
    if (first) return first;
  }
  return "informative";
}

/**
 * Rewrite the clause graph from the Markdown: each clause's text, section and level come
 * from the prose and its order follows the prose. Only the formalisation status, its
 * links and its reason are kept by hand in the graph. A clause the prose has and the
 * graph lacks, or the reverse, is an error: add or remove it by hand first.
 */
export function refreshClauses(source: string, prose: readonly ProseClause[]): Promise<string> {
  const store: Store = parseRdfSync(source);
  const ids = new Map(
    store.getQuads(null, `${ans}clauseId`, null, null).map((q) => [q.object.value, q.subject]),
  );
  const missing = prose.filter((c) => !ids.has(c.id)).map((c) => c.id);
  const extra = [...ids.keys()].filter((id) => !prose.some((c) => c.id === id));
  if (missing.length || extra.length)
    throw new Error(
      `Clause graph and prose differ. Missing: ${missing.join(", ") || "none"}. Extra: ${extra.join(", ") || "none"}.`,
    );
  const clauseSubjects = new Set([...ids.values()].map((s) => s.value));
  const quads: Quad[] = store
    .getQuads(null, null, null, null)
    .filter((q) => !clauseSubjects.has(q.subject.value));
  const kept = (subject: string, predicate: string) =>
    store
      .getObjects(subject, predicate, null)
      .sort((a, b) => a.value.localeCompare(b.value))
      .map((object) => quad(namedNode(subject), namedNode(predicate), object));
  for (const clause of prose) {
    const subject = ids.get(clause.id)?.value as string;
    const node = namedNode(subject);
    const level = clauseLevel(clause.text).replace(" ", "-");
    quads.push(
      quad(node, namedNode(type), namedNode(`${ans}Clause`)),
      quad(node, namedNode(`${ans}clauseId`), literal(clause.id)),
      quad(node, namedNode(partOf), namedNode(clause.document)),
      quad(node, namedNode(`${ans}section`), literal(clause.section)),
      quad(node, namedNode(`${ans}level`), namedNode(`${ns}level/${level}`)),
      quad(node, namedNode(`${ans}text`), literal(clause.text)),
      ...kept(subject, `${ans}formalisation`),
      ...kept(subject, `${ans}formalisedBy`),
      ...kept(subject, `${ans}proseOnlyBecause`),
    );
  }
  const header = source
    .split("\n")
    .filter(
      (line, index, lines) =>
        line.startsWith("#") && lines.slice(0, index).every((l) => l.startsWith("#")),
    )
    .join("\n");
  return new Promise((resolve, reject) => {
    const writer = new Writer({ prefixes });
    writer.addQuads(quads);
    writer.end((error, result: string) =>
      error ? reject(error) : resolve(`${header}\n${result.replace(/\.\n(?=[^@\s])/g, ".\n\n")}`),
    );
  });
}
