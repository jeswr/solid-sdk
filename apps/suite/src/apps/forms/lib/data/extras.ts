// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@jeswr/fetch-rdf";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import type { Condition, FormModel } from "../questions";

const SCHEMA = "https://schema.org/";
const UI = "http://www.w3.org/ns/ui#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
/** The longest thank-you message that is read back. */
export const MAX_WORDS = 2_000;
const MAX_ANSWERS = 200;

/**
 * What a form says that a SHACL shape has no words for, kept in the same document about other
 * subjects, so that the shape itself stays plain SHACL. Written by a stranger when the form is
 * someone else's: whatever does not fit is left out, and nothing here is ever followed as a link.
 */
class Said extends TermWrapper {
  protected text(predicate: string): string | undefined {
    return OptionalFrom.subjectPredicate(this, predicate, LiteralAs.string);
  }
  protected setText(predicate: string, value: string | undefined) {
    OptionalAs.object(this, predicate, value, LiteralFrom.string);
  }
  protected node(predicate: string): string | undefined {
    return OptionalFrom.subjectPredicate(this, predicate, NamedNodeAs.string);
  }
  protected setNode(predicate: string, value: string | undefined) {
    OptionalAs.object(this, predicate, value, NamedNodeFrom.string);
  }
}
/** The document: `schema:expires` is the last day the form is of use. */
class FormDocument extends Said {
  get expires(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}expires`, LiteralAs.date);
  }
  set expires(value: Date | undefined) {
    OptionalAs.object(this, `${SCHEMA}expires`, value, LiteralFrom.date);
  }
}
/** The author's reply to everyone who answers. */
class Reply extends Said {
  get words(): string | undefined {
    return this.text(`${SCHEMA}description`);
  }
  set words(value: string | undefined) {
    this.setNode(RDF_TYPE, `${SCHEMA}ReplyAction`);
    this.setText(`${SCHEMA}description`, value);
  }
}
/** One answer that shows a section (`ui:for` the answer, `ui:use` the section). */
class Case extends Said {
  get answer(): string | undefined {
    return this.text(`${UI}for`);
  }
  set answer(value: string | undefined) {
    this.setText(`${UI}for`, value);
  }
  set section(value: string | undefined) {
    this.setNode(`${UI}use`, value);
  }
}
/** The form ontology's own way to let one answer decide what comes next. */
class Options extends Said {
  get question(): string | undefined {
    return this.node(`${UI}dependingOn`);
  }
  set question(value: string | undefined) {
    this.setNode(RDF_TYPE, `${UI}Options`);
    this.setNode(`${UI}dependingOn`, value);
  }
  get cases(): Set<Case> {
    return SetFrom.subjectPredicate(this, `${UI}case`, TermAs.instance(Case), TermFrom.instance);
  }
}
const documentOf = (shape: string) => shape.split("#")[0] as string;
const replyOf = (shape: string) => `${documentOf(shape)}#sent`;
const optionsOf = (section: string) => `${section}-when`;

export function addExtras(dataset: DatasetCore, form: FormModel): void {
  if (form.closes !== undefined)
    new FormDocument(documentOf(form.shape), dataset, DataFactory).expires = new Date(
      `${form.closes}T00:00:00Z`,
    );
  if (form.thanks !== undefined)
    new Reply(replyOf(form.shape), dataset, DataFactory).words = form.thanks;
  for (const { iri, when } of form.groups) {
    if (!when) continue;
    const options = new Options(optionsOf(iri), dataset, DataFactory);
    options.question = when.question;
    for (const [index, answer] of when.answers.entries()) {
      const one = new Case(`${optionsOf(iri)}-${index + 1}`, dataset, DataFactory);
      one.answer = answer;
      one.section = iri;
      options.cases.add(one);
    }
  }
}

const attempt = <T>(read: () => T): T | undefined => {
  try {
    return read();
  } catch {
    return undefined;
  }
};
export interface Extras {
  thanks?: string;
  closes?: string;
  when: Map<string, Condition>;
}
export function readExtras(
  dataset: DatasetCore,
  shape: string,
  sections: readonly string[],
): Extras {
  const thanks = attempt(() => new Reply(replyOf(shape), dataset, DataFactory).words);
  const closes = attempt(() =>
    new FormDocument(documentOf(shape), dataset, DataFactory).expires?.toISOString().slice(0, 10),
  );
  const when = new Map<string, Condition>();
  for (const iri of sections) {
    const options = new Options(optionsOf(iri), dataset, DataFactory);
    const found = attempt(() => ({
      question: options.question,
      answers: [...options.cases]
        .slice(0, MAX_ANSWERS)
        .sort((a, b) => a.value.localeCompare(b.value, "en", { numeric: true }))
        .flatMap((one) => attempt(() => one.answer) ?? []),
    }));
    if (found?.question && found.answers.length)
      when.set(iri, { question: found.question, answers: found.answers });
  }
  return {
    ...(thanks?.trim() ? { thanks: thanks.slice(0, MAX_WORDS) } : {}),
    ...(closes && /^\d{4}-\d{2}-\d{2}$/.test(closes) ? { closes } : {}),
    when,
  };
}
