// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readLiteral, sanitizeText, tryRead } from "@jeswr/model-runtime";
import type { Literal } from "@rdfjs/types";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { isHttpIri } from "./iri.js";
import { scalarDates, storedObjects } from "./task-policy.js";
import { wf, xsd } from "./vocab.js";

// issue-pane 4.1.0 edits dc:title and wf:description. A second spelling may be a
// translation, a different title, or an old copy. Only change the displayed value
// and exact copies. Prefer plain text, then English, then another readable literal.
function literal(doc: TermWrapper, predicate: string): Literal | undefined {
  const terms = storedObjects(doc, predicate).filter(
    (term): term is Literal => term.termType === "Literal" && !!sanitizeText(term.value).trim(),
  );
  return (
    terms.find((term) => term.datatype.value === xsd("string")) ??
    terms.find((term) => /^en(-|$)/i.test(term.language)) ??
    terms.find((term) => term.language) ??
    terms[0]
  );
}

export function issueText(doc: TermWrapper, ...predicates: string[]): string | undefined {
  for (const predicate of predicates) {
    const term = literal(doc, predicate);
    if (term) return sanitizeText(term.value);
  }
  return undefined;
}

export function editIssueText(
  doc: TermWrapper,
  predicates: string[],
  value: string | undefined,
  mirrorMissing = false,
): void {
  const previous = predicates.map((p) => literal(doc, p)).find((term) => term !== undefined);
  const text = value === undefined ? undefined : sanitizeText(value);
  if (text === previous?.value) return;
  for (const predicate of predicates) {
    const terms = SetFrom.subjectPredicate(doc, predicate, TermAs.term, TermFrom.itself);
    if (previous && !terms.delete(previous) && (!mirrorMissing || terms.size)) continue;
    if (text !== undefined) terms.add(doc.factory.literal(text, previous?.language || undefined));
  }
}

/** A calendar day stays on the given day regardless of the reader's time zone. */
export function issueDueDay(doc: TermWrapper): string | undefined {
  const values = storedObjects(doc, scalarDates.dueDate);
  const [date] = values;
  if (
    values.length !== 1 ||
    date?.termType !== "Literal" ||
    ![xsd("date"), xsd("string")].includes(date.datatype.value)
  )
    return undefined;
  const day = /^(\d{4}-\d\d-\d\d)(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))?$/.exec(
    date.value,
  )?.[1];
  if (!day) return undefined;
  const midnight = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(midnight.getTime()) && midnight.toISOString().startsWith(day)
    ? day
    : undefined;
}

/** Read a timestamp written as simple text with the same calendar checks as the model. */
export function issueDueDate(doc: TermWrapper): Date | undefined {
  const day = issueDueDay(doc);
  if (day) return new Date(`${day}T00:00:00Z`);
  const [term, extra] = storedObjects(doc, scalarDates.dueDate);
  if (
    extra ||
    term?.termType !== "Literal" ||
    ![xsd("string"), xsd("dateTimeStamp")].includes(term.datatype.value)
  )
    return undefined;
  const value = doc.factory.literal(term.value, doc.factory.namedNode(xsd("dateTime")));
  const read = tryRead(() => readLiteral(value));
  return read instanceof Date ? read : undefined;
}

export function dependentParent(doc: TermWrapper): string | undefined {
  const nn = doc.factory.namedNode.bind(doc.factory);
  for (const { subject } of doc.dataset.match(null, nn(wf("dependent")), nn(doc.value))) {
    if (subject.termType === "NamedNode" && isHttpIri(subject.value)) return subject.value;
  }
  return undefined;
}

export function dependents(doc: TermWrapper, parent: string): Set<string> {
  const subject = new TermWrapper(parent, doc.dataset, doc.factory);
  return SetFrom.subjectPredicate(
    subject,
    wf("dependent"),
    NamedNodeAs.string,
    NamedNodeFrom.string,
  );
}
