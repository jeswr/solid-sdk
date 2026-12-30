// AUTHORED-BY Claude Opus 5.6
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { DataFactory, type Quad, type Store, Writer } from "n3";
import type { Context, Finding, Result } from "../model.ts";
import { ANS, AWP, DCTERMS, FORMAL, NS, RDF, RDFS, SKOS, SPECS, VOCAB } from "../names.ts";
import { type ClauseDocument, clauseDocuments, coreDocuments } from "./documents.ts";
import {
  citedClauses,
  clauseLevel,
  codeSpans,
  heading,
  type ProseClause,
  proseClauses,
  split,
} from "./prose.ts";

const { literal, namedNode, quad } = DataFactory;
const OWL = "http://www.w3.org/2002/07/owl#";
const FOLDER = `${FORMAL}/clauses`;
const TYPE = `${RDF}type`;
const clauseIri = (id: string) => `${NS}clause/${id}`;
const STATUSES = ["Formalised", "PartlyFormalised", "ProseOnly"] as const;

/** The properties kept by hand. Everything else about a clause comes from the Markdown. */
const BY_HAND = ["formalisation", "formalisedBy", "proseOnlyBecause"].map((name) => ANS + name);

const prefixes = {
  ans: ANS,
  c: clauseIri(""),
  level: `${NS}level/`,
  ns: NS,
  gate: `${NS}checks/`,
  rule: `${NS}rule/`,
  awp: AWP,
  reason: `${AWP}reason/`,
  result: `${AWP}result/`,
  v: `${AWP}verdict/`,
  assurance: `${AWP}assurance/`,
  method: `${NS}method/`,
  dcterms: DCTERMS,
  owl: OWL,
  rdfs: RDFS,
};

/** What a clause can point to: every clause of every document, and every code with one meaning. */
export interface Targets {
  clauses: readonly string[];
  codes: ReadonlyMap<string, string>;
}

/** The closed lists whose values a clause names in backticks to mean the value itself. */
const CITED_SCHEMES = [
  "reason-codes",
  "reason-codes/reference",
  "assurances",
  "methods",
  "message-kinds",
];

/**
 * Codes by notation. A notation that several concepts of any list share is left out, because
 * the text alone doesn't say which is meant.
 */
function codesByNotation(data: Store): Map<string, string> {
  const found = new Map<string, Set<string>>();
  for (const { subject, object } of data.match(null, namedNode(`${SKOS}notation`), null))
    found.set(object.value, (found.get(object.value) ?? new Set()).add(subject.value));
  const cited = (iri: string) =>
    CITED_SCHEMES.some((scheme) => data.countQuads(iri, `${SKOS}inScheme`, NS + scheme, null) > 0);
  return new Map(
    [...found].flatMap(([code, [iri = "", ...others]]) =>
      others.length === 0 && cited(iri) ? [[code, iri] as const] : [],
    ),
  );
}

/**
 * The clause graph of one document. Identifier, section, level, text, order and references come
 * from the Markdown. The status, its links and its reason are kept from `source`, where an entry
 * can be as short as `c:DA-1 ans:formalisation ans:ProseOnly; ans:proseOnlyBecause "...".`
 */
export async function buildClauses(
  document: ClauseDocument,
  markdown: string,
  source: string,
  targets: Targets,
): Promise<{ text: string; findings: Finding[] }> {
  const findings: Finding[] = [];
  const report = (where: string, what: string) => findings.push({ where, what });
  const existing = parseRdfSync(source);
  const clauses = proseClauses(markdown);
  const ids = new Set(clauses.map(({ id }) => id));

  const quads: Quad[] = [];
  const add = (subject: string, predicate: string, object: Quad["object"]) =>
    quads.push(quad(namedNode(subject), namedNode(predicate), object));

  const { title, version } = heading(markdown);
  if (!document.iri.endsWith(`/${version}`))
    report(document.name, `the Markdown is draft ${version}, and documents.ts has ${document.iri}`);
  if (!document.published) {
    const series = document.iri.slice(0, document.iri.lastIndexOf("/"));
    const standard = namedNode(`${DCTERMS}Standard`);
    const label = title.replace(/ \(draft\)$/, "");
    add(series, TYPE, standard);
    add(series, `${RDFS}label`, literal(label));
    add(series, `${DCTERMS}hasVersion`, namedNode(document.iri));
    add(document.iri, TYPE, standard);
    add(document.iri, `${RDFS}label`, literal(`${label}, draft ${version}`));
    add(document.iri, `${DCTERMS}isVersionOf`, namedNode(series));
    add(document.iri, `${OWL}versionInfo`, literal(version));
    add(
      document.iri,
      `${RDFS}seeAlso`,
      namedNode(`https://github.com/jeswr/solid-sdk/blob/main/${SPECS}/${document.name}.md`),
    );
  }

  const prefixesInUse = new Set(targets.clauses.map((id) => split(id).prefix));
  for (const clause of clauses) {
    const iri = clauseIri(clause.id);
    add(iri, TYPE, namedNode(`${ANS}Clause`));
    add(iri, `${ANS}clauseId`, literal(clause.id));
    add(iri, `${DCTERMS}isPartOf`, namedNode(document.iri));
    add(iri, `${ANS}section`, literal(clause.section));
    add(iri, `${ANS}level`, namedNode(`${NS}level/${clauseLevel(clause.text).replace(" ", "-")}`));
    add(iri, `${ANS}text`, literal(clause.text));
    for (const target of references(clause, targets, prefixesInUse, (id) =>
      report(clause.id, `cites ${id}, which no document prints`),
    ))
      add(iri, `${DCTERMS}references`, namedNode(target));
    for (const property of BY_HAND)
      for (const object of existing
        .getObjects(iri, property, null)
        .sort((a, b) => (a.value < b.value ? -1 : 1)))
        add(iri, property, object as Quad["object"]);
  }
  for (const subject of new Set(existing.getSubjects(null, null, null).map((s) => s.value)))
    if (subject.startsWith(clauseIri("")) && !ids.has(subject.slice(clauseIri("").length)))
      report(subject, `is in the RDF of ${document.name}, which prints no such clause`);

  return { text: await serialise(quads, header(source)), findings };
}

function references(
  clause: ProseClause,
  { clauses, codes }: Targets,
  prefixesInUse: ReadonlySet<string>,
  undefinedClause: (id: string) => void,
): string[] {
  const found: string[] = [];
  for (const id of citedClauses(clause.text, clauses)) {
    if (id === clause.id) continue;
    if (clauses.includes(id)) found.push(clauseIri(id));
    else if (prefixesInUse.has(split(id).prefix)) undefinedClause(id);
  }
  for (const span of codeSpans(clause.text)) {
    const code = codes.get(span);
    if (code) found.push(code);
  }
  return [...new Set(found)].sort();
}

const header = (source: string) =>
  source
    .slice(0, /^(?!#)/m.exec(source)?.index ?? 0)
    .split("\n")
    .filter(Boolean)
    .join("\n");

function serialise(quads: readonly Quad[], comments: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const writer = new Writer({ prefixes });
    writer.addQuads([...quads]);
    writer.end((error, result: string) =>
      error ? reject(error) : resolve(`${comments}\n${result.replace(/\.\n(?=[^@\s])/g, ".\n\n")}`),
    );
  });
}

/** Every clause that a document prints, and the documents that nobody listed. */
function survey(context: Context) {
  const listed = new Set<string>([...clauseDocuments.map(({ name }) => name), ...coreDocuments]);
  const findings: Finding[] = [];
  const clauses = new Map<string, string>();
  for (const file of context.list(`${SPECS}/*.md`)) {
    const printed = proseClauses(context.read(file));
    for (const { id } of printed) {
      const other = clauses.get(id);
      if (other) findings.push({ where: file, what: `prints ${id}, as ${other} does` });
      clauses.set(id, file);
    }
    if (printed.length && !listed.has(file.slice(SPECS.length + 1, -3)))
      findings.push({ where: file, what: "has numbered clauses and is not in documents.ts" });
  }
  return { clauses: [...clauses.keys()], findings };
}

/** The links kept by hand can also go to a shape, so the shapes count as described. */
function describedIris(context: Context): Set<string> {
  const described = new Set(context.data.getSubjects(null, null, null).map(({ value }) => value));
  for (const file of [
    ...context.list(`${VOCAB}/*.ttl`),
    ...context.list(`${FORMAL}/**/*.shacl.ttl`),
  ])
    for (const { value } of parseRdfSync(context.read(file)).getSubjects(null, null, null))
      described.add(value);
  return described;
}

/** The clauses of every document but Core and Decision Semantics, which check-formal.mjs keeps. */
export async function clauses(context: Context): Promise<Result> {
  const { clauses: printed, findings } = survey(context);
  const targets: Targets = { clauses: printed, codes: codesByNotation(context.data) };
  const described = describedIris(context);
  const files: { file: string; text: string }[] = [];
  const notes: string[] = [];
  const total = new Map<string, number>();
  for (const document of clauseDocuments) {
    const file = `${FOLDER}/${document.name}.ttl`;
    if (!context.exists(file)) {
      if (document.pending) notes.push(`${document.name}: not in RDF yet`);
      else findings.push({ where: file, what: "is missing" });
      continue;
    }
    if (document.pending)
      findings.push({ where: file, what: "exists: remove `pending` in documents.ts" });
    const built = await buildClauses(
      document,
      context.read(`${SPECS}/${document.name}.md`),
      context.read(file),
      targets,
    );
    findings.push(...built.findings);
    files.push({ file, text: built.text });
    const graph = parseRdfSync(built.text);
    for (const { subject, object } of graph.match(null, namedNode(`${ANS}formalisedBy`), null))
      if (!described.has(object.value))
        findings.push({ where: subject.value, what: `links to ${object.value}, which is nowhere` });
    const counts = STATUSES.map((status) => {
      const count = graph.countQuads(null, `${ANS}formalisation`, ANS + status, null);
      total.set(status, (total.get(status) ?? 0) + count);
      return `${count} ${status}`;
    });
    notes.push(`${document.name}: ${counts.join(", ")}`);
  }
  for (const file of context.list(`${FOLDER}/*.ttl`))
    if (!file.endsWith(".shacl.ttl") && !files.some((given) => given.file === file))
      findings.push({ where: file, what: "belongs to no document in documents.ts" });
  notes.push(`together: ${[...total].map(([status, count]) => `${count} ${status}`).join(", ")}`);
  return { findings, files, notes };
}
