// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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
import { type FileKind, fileKinds } from "../files";
import { PICTURE_NAME } from "../form-url";
import {
  ANSWERS,
  type Condition,
  cellsOf,
  type FieldDescriptor,
  type FormModel,
  MAX_MARKS,
  type Picture,
  rightAnswers,
  rowPath,
  worthOf,
} from "../questions";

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
/** The document: `schema:expires` is the last day the form is of use, `dateDeleted` when it went to the trash. */
class FormDocument extends Said {
  get expires(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}expires`, LiteralAs.date);
  }
  set expires(value: Date | undefined) {
    OptionalAs.object(this, `${SCHEMA}expires`, value, LiteralFrom.date);
  }
  get deleted(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}dateDeleted`, LiteralAs.date);
  }
  set deleted(value: Date | undefined) {
    OptionalAs.object(this, `${SCHEMA}dateDeleted`, value, LiteralFrom.dateTime);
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
/** A grid (`ui:Group`) has a heading and its rows as parts, each with words of its own. */
class Named extends Said {
  get words(): string | undefined {
    return this.text(`${UI}label`);
  }
  set words(value: string | undefined) {
    this.setText(`${UI}label`, value);
  }
}
class Grid extends Named {
  asGroup() {
    this.setNode(RDF_TYPE, `${UI}Group`);
  }
  get parts(): Set<Named> {
    return SetFrom.subjectPredicate(this, `${UI}part`, TermAs.instance(Named), TermFrom.instance);
  }
}
/** What files a question asks for: something like this one. */
class Sample extends Said {
  get format(): string | undefined {
    return this.text(`${SCHEMA}encodingFormat`);
  }
  set format(value: string | undefined) {
    this.setNode(RDF_TYPE, `${SCHEMA}MediaObject`);
    this.setText(`${SCHEMA}encodingFormat`, value);
  }
}
/** What a question is worth: the best rating an answer to it can get. */
class Worth extends Said {
  get marks(): number | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}bestRating`, LiteralAs.number);
  }
  set marks(value: number | undefined) {
    this.setNode(RDF_TYPE, `${SCHEMA}Rating`);
    OptionalAs.object(this, `${SCHEMA}bestRating`, value, LiteralFrom.integer);
  }
  set question(value: string) {
    this.setNode(`${SCHEMA}itemReviewed`, value);
  }
}
/** A form that is marked is a `schema:Quiz`. Marking at once is an action of its own. */
class Typed extends Said {
  get type(): string | undefined {
    return this.node(RDF_TYPE);
  }
  set type(value: string | undefined) {
    this.setNode(RDF_TYPE, value);
  }
}
/** The author will assess this question after the answer arrives. */
class Assessment extends Typed {
  get question(): string | undefined {
    return this.type === `${SCHEMA}AssessAction` ? this.node(`${SCHEMA}object`) : undefined;
  }
  set question(path: string) {
    this.type = `${SCHEMA}AssessAction`;
    this.setNode(`${SCHEMA}object`, path);
  }
}
/** The choices have no fixed order for people answering. The SHACL list
 * still carries the order the author chose while editing. */
class Choices extends Typed {
  get unordered() {
    return (
      this.type === `${SCHEMA}ItemList` &&
      this.node(`${SCHEMA}itemListOrder`) === `${SCHEMA}ItemListUnordered`
    );
  }
  shuffle() {
    this.type = `${SCHEMA}ItemList`;
    this.setNode(`${SCHEMA}itemListOrder`, `${SCHEMA}ItemListUnordered`);
  }
}
class RightAnswer extends Typed {
  get words(): string | undefined {
    return this.text(`${SCHEMA}text`);
  }
  set words(value: string | undefined) {
    this.type = `${SCHEMA}Answer`;
    this.setText(`${SCHEMA}text`, value);
  }
}
class Question extends Typed {
  get about(): string | undefined {
    return this.node(`${SCHEMA}about`);
  }
  set about(value: string | undefined) {
    this.type = `${SCHEMA}Question`;
    this.setNode(`${SCHEMA}about`, value);
  }
  get accepted(): Set<RightAnswer> {
    return SetFrom.subjectPredicate(
      this,
      `${SCHEMA}acceptedAnswer`,
      TermAs.instance(RightAnswer),
      TermFrom.instance,
    );
  }
}
/**
 * A picture the form shows. It says what the file is called and never where it is: the reader works
 * that out from the form's own address.
 */
class Shown extends Typed {
  private number(predicate: string): number | undefined {
    return OptionalFrom.subjectPredicate(this, predicate, LiteralAs.number);
  }
  get picture(): Picture | undefined {
    const name = this.text(`${SCHEMA}identifier`);
    const [width, height] = [this.number(`${SCHEMA}width`), this.number(`${SCHEMA}height`)];
    const pixels = (side: number | undefined): side is number =>
      Number.isInteger(side) && (side as number) > 0 && (side as number) <= MAX_SIDE;
    if (!name || !PICTURE_NAME.test(name) || !pixels(width) || !pixels(height)) return undefined;
    const description = attempt(() => this.text(`${SCHEMA}description`))?.slice(0, MAX_WORDS);
    return { name, width, height, ...(description?.trim() ? { description } : {}) };
  }
  set picture({ name, width, height, description }: Picture) {
    this.type = `${SCHEMA}ImageObject`;
    this.setText(`${SCHEMA}identifier`, name);
    this.setText(`${SCHEMA}description`, description);
    OptionalAs.object(this, `${SCHEMA}width`, width, LiteralFrom.integer);
    OptionalAs.object(this, `${SCHEMA}height`, height, LiteralFrom.integer);
  }
  set about(value: string) {
    this.setNode(`${SCHEMA}about`, value);
  }
}
/** Far more than a picture that was made smaller has, and few enough to lay out. */
const MAX_SIDE = 20_000;
const documentOf = (shape: string) => shape.split("#")[0] as string;
const replyOf = (shape: string) => `${documentOf(shape)}#sent`;
const optionsOf = (section: string) => `${section}-when`;

/** Questions made here have an id of their own. Another tool's may differ only in what comes before. */
const pathId = (path: string) =>
  path.startsWith(ANSWERS) ? path.slice(ANSWERS.length) : encodeURIComponent(path);
/** Something said in `document` about the question at `path`. */
const besides = (
  document: string,
  path: string,
  what: "grid" | "files" | "marks" | "right" | "picture" | "choices" | "assess" | "reference",
) => `${document}#${pathId(path)}-${what}`;
const topOf = (shape: string) => `${documentOf(shape)}#picture`;
const quizOf = (shape: string) => `${documentOf(shape)}#quiz`;
const markingOf = (shape: string) => `${documentOf(shape)}#marking`;
/** Parts and answers are named by number, which is the order they were written in. */
const inOrder = <T extends { value: string }>(all: Iterable<T>) =>
  [...all].sort((a, b) => a.value.localeCompare(b.value, "en", { numeric: true }));

/** The right answers to a quiz, in whichever document may hold them. */
export function addRightAnswers(dataset: DatasetCore, document: string, form: FormModel): void {
  for (const field of form.fields.flatMap(cellsOf)) {
    // A suggested answer kept for a later switch back to automatic marking
    // belongs only in the key, under a name older readers won't publish.
    if (field.manual && document === documentOf(form.shape)) continue;
    const right = rightAnswers(field);
    if (!right.length) continue;
    const name = besides(document, field.path, field.manual ? "reference" : "right");
    const question = new Question(name, dataset, DataFactory);
    question.about = field.path;
    for (const [index, words] of right.entries()) {
      const answer = new RightAnswer(`${name}-${index + 1}`, dataset, DataFactory);
      answer.words = words;
      question.accepted.add(answer);
    }
  }
}
/** The right answers a document gives to these questions, by question. */
export function readRightAnswers(
  dataset: DatasetCore,
  document: string,
  paths: Iterable<string>,
  references?: ReadonlySet<string>,
): Map<string, string[]> {
  const right = new Map<string, string[]>();
  for (const path of paths) {
    const question = new Question(
      besides(document, path, references?.has(path) ? "reference" : "right"),
      dataset,
      DataFactory,
    );
    const answers = attempt(() =>
      question.about === path
        ? inOrder(question.accepted)
            .slice(0, MAX_ANSWERS)
            .flatMap((one) => attempt(() => one.words) ?? [])
        : [],
    );
    if (answers?.length) right.set(path, answers);
  }
  return right;
}

export function addExtras(dataset: DatasetCore, form: FormModel): void {
  if (form.closes !== undefined)
    new FormDocument(documentOf(form.shape), dataset, DataFactory).expires = new Date(
      `${form.closes}T00:00:00Z`,
    );
  if (form.deleted !== undefined)
    new FormDocument(documentOf(form.shape), dataset, DataFactory).deleted = new Date(form.deleted);
  if (form.thanks !== undefined)
    new Reply(replyOf(form.shape), dataset, DataFactory).words = form.thanks;
  if (form.quiz) {
    new Typed(quizOf(form.shape), dataset, DataFactory).type = `${SCHEMA}Quiz`;
    if (form.quiz.shown) {
      new Typed(markingOf(form.shape), dataset, DataFactory).type = `${SCHEMA}AssessAction`;
      addRightAnswers(dataset, documentOf(form.shape), form);
    }
  }
  const show = (name: string, about: string, picture: Picture) => {
    const shown = new Shown(name, dataset, DataFactory);
    shown.picture = picture;
    shown.about = about;
  };
  if (form.picture) show(topOf(form.shape), form.shape, form.picture);
  for (const { path, label, rows, files, picture, shuffle, manual } of form.fields) {
    const name = (what: "grid" | "files" | "marks" | "picture" | "choices" | "assess") =>
      besides(documentOf(form.shape), path, what);
    if (form.quiz && manual) new Assessment(name("assess"), dataset, DataFactory).question = path;
    if (rows) {
      const grid = new Grid(name("grid"), dataset, DataFactory);
      grid.asGroup();
      grid.words = label;
      for (const { id, label: words } of rows) {
        const row = new Named(rowPath({ path }, id), dataset, DataFactory);
        row.words = words;
        grid.parts.add(row);
      }
    }
    if (picture) show(name("picture"), path, picture);
    if (shuffle) new Choices(name("choices"), dataset, DataFactory).shuffle();
    if (files) new Sample(name("files"), dataset, DataFactory).format = fileKinds[files].accept;
  }
  if (form.quiz) {
    for (const field of form.fields.flatMap(cellsOf)) {
      if (
        !field.manual &&
        !rightAnswers(field).length &&
        (!form.quiz.unread || field.marks === undefined)
      )
        continue;
      const worth = new Worth(
        besides(documentOf(form.shape), field.path, "marks"),
        dataset,
        DataFactory,
      );
      worth.marks = field.marks ?? worthOf(field);
      worth.question = field.path;
    }
  }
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
  deleted?: string;
  when: Map<string, Condition>;
  quiz?: { shown: boolean };
  /** Each of these by the question's own address. */
  grids: Map<string, { label?: string; rows: Map<string, string> }>;
  files: Map<string, FileKind>;
  marks: Map<string, number>;
  right: Map<string, string[]>;
  pictures: Map<string, Picture>;
  shuffled?: Set<string>;
  manual?: Set<string>;
  /** The one at the top of the form. */
  picture?: Picture;
}
export function readExtras(
  dataset: DatasetCore,
  shape: string,
  {
    fields,
    groups,
  }: { fields: readonly Pick<FieldDescriptor, "path">[]; groups: readonly { iri: string }[] },
): Extras {
  const document = documentOf(shape);
  const thanks = attempt(() => new Reply(replyOf(shape), dataset, DataFactory).words);
  const closes = attempt(() =>
    new FormDocument(document, dataset, DataFactory).expires?.toISOString().slice(0, 10),
  );
  // A date that makes no sense can't be written as one either, and is no date.
  const deleted = attempt(() =>
    new FormDocument(document, dataset, DataFactory).deleted?.toISOString(),
  );
  const when = new Map<string, Condition>();
  for (const { iri } of groups) {
    const options = new Options(optionsOf(iri), dataset, DataFactory);
    const found = attempt(() => ({
      question: options.question,
      answers: inOrder([...options.cases].slice(0, MAX_ANSWERS)).flatMap(
        (one) => attempt(() => one.answer) ?? [],
      ),
    }));
    if (found?.question && found.answers.length)
      when.set(iri, { question: found.question, answers: found.answers });
  }
  const typed = (name: string, type: string) =>
    attempt(() => new Typed(name, dataset, DataFactory).type) === `${SCHEMA}${type}`;
  const paths = fields.map(({ path }) => path);
  const grids: Extras["grids"] = new Map();
  const files: Extras["files"] = new Map();
  const marks: Extras["marks"] = new Map();
  const pictures: Extras["pictures"] = new Map();
  const shuffled = new Set<string>();
  const manual = new Set<string>();
  const shown = (name: string) => attempt(() => new Shown(name, dataset, DataFactory).picture);
  for (const path of paths) {
    const base = path.replace(/-row-[\w-]+$/, "");
    // A grid's picture is beside the grid, not beside each of its rows.
    for (const at of new Set([path, base])) {
      if (
        attempt(
          () => new Assessment(besides(document, at, "assess"), dataset, DataFactory).question,
        ) === at
      )
        manual.add(at);
      const picture = pictures.has(at) ? undefined : shown(besides(document, at, "picture"));
      if (picture) pictures.set(at, picture);
      if (
        attempt(() => new Choices(besides(document, at, "choices"), dataset, DataFactory).unordered)
      )
        shuffled.add(at);
    }
    if (base !== path && !grids.has(base)) {
      const grid = new Grid(besides(document, base, "grid"), dataset, DataFactory);
      const parts = [...grid.parts];
      const rows = parts.flatMap((part) => {
        const words = attempt(() => part.words)?.trim();
        return words ? [[part.value, words] as const] : [];
      });
      const label = attempt(() => grid.words);
      grids.set(base, { ...(label?.trim() ? { label } : {}), rows: new Map(rows) });
    }
    const format = attempt(
      () => new Sample(besides(document, path, "files"), dataset, DataFactory).format,
    );
    for (const kind of Object.keys(fileKinds) as FileKind[])
      if (fileKinds[kind].accept === format) files.set(path, kind);
    const worth = attempt(
      () => new Worth(besides(document, path, "marks"), dataset, DataFactory).marks,
    );
    if (worth !== undefined && Number.isInteger(worth) && worth >= 0 && worth <= MAX_MARKS)
      marks.set(path, worth);
  }
  const quiz = typed(quizOf(shape), "Quiz")
    ? { shown: typed(markingOf(shape), "AssessAction") }
    : undefined;
  const picture = shown(topOf(shape));
  return {
    ...(thanks?.trim() ? { thanks: thanks.slice(0, MAX_WORDS) } : {}),
    ...(closes && /^\d{4}-\d{2}-\d{2}$/.test(closes) ? { closes } : {}),
    ...(deleted ? { deleted } : {}),
    ...(quiz ? { quiz } : {}),
    ...(picture ? { picture } : {}),
    when,
    grids,
    files,
    marks,
    pictures,
    ...(shuffled.size ? { shuffled } : {}),
    ...(manual.size ? { manual } : {}),
    right: quiz?.shown ? readRightAnswers(dataset, document, paths) : new Map(),
  };
}
