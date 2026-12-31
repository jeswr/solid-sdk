// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { DatasetCore } from "@jeswr/fetch-rdf";
import {
  compileForm,
  type FieldDescriptor as ShapeField,
  type FormModel as ShapeForm,
  type GroupDescriptor as ShapeGroup,
} from "@jeswr/shacl-forms";
import { readExtras } from "./data/extras";
import type { FileKind } from "./files";

export type { FormValue, FormValues } from "@jeswr/shacl-forms";

/** One line of a grid. Its id is part of where its answers are stored, so it stays when reworded. */
export interface Row {
  id: string;
  label: string;
  /** The value of this row in a saved quiz, even without the private key. */
  marks?: number;
}
export type Choice = NonNullable<ShapeField["options"]>[number] & {
  /** In a quiz: a right answer. */
  right?: true;
  /** Which rows accept this choice. Stays with the choice while it is reworded. */
  rightIn?: string[];
};
/**
 * A picture beside a question or at the top of a form. `name` is its file in the form's own folder
 * for pictures (`pictureUrl`); a form never says where a picture is.
 */
export interface Picture {
  name: string;
  /** Its size in pixels, so that a page keeps the place while it loads. */
  width: number;
  height: number;
  /** For people who can't see it. */
  description?: string;
}
/** A question. What SHACL can say of it is in the shape; the rest is said beside it. */
export interface FieldDescriptor extends Omit<ShapeField, "options"> {
  options?: Choice[];
  /** Offer the choices in a fresh order with each answer. */
  shuffle?: true;
  /** People can write an answer of their own beside the choices (`OTHER`). */
  other?: true;
  /** A grid: the choices are asked for each of these. */
  rows?: Row[];
  /** People answer with files of this kind. */
  files?: FileKind;
  picture?: Picture;
  /** In a quiz: what a right answer is worth. */
  marks?: number;
  /** Leave this for the author to mark, even if there is an answer key. */
  manual?: true;
  /** In a quiz: the right answers to a question without choices. */
  right?: string[];
}
/** Show a section only to people who gave one of these answers to an earlier question. */
export interface Condition {
  /** The question's predicate, which stays when the question is reworded. */
  question: string;
  answers: string[];
  /**
   * The place of the choice this follows, while its words are the same as another choice's: "Yes"
   * on the way to "Yes, later". Only while the form is written; it is not stored.
   */
  following?: number;
}
export interface GroupDescriptor extends ShapeGroup {
  when?: Condition;
}
export interface FormModel extends Omit<ShapeForm, "fields" | "groups"> {
  fields: FieldDescriptor[];
  groups: GroupDescriptor[];
  /** Shown at the top of the form. */
  picture?: Picture;
  /** What people read once their answers are sent. */
  thanks?: string;
  /** The last day the form takes answers, as YYYY-MM-DD. */
  closes?: string;
  /** When its author put it in the trash. It is closed then, and kept for a while. */
  deleted?: string;
  /**
   * Answers are marked. `shown`: people see their marks once they have answered, for which the
   * right answers have to travel with the form.
   */
  quiz?: {
    shown: boolean;
    /** The right answers are kept somewhere that couldn't be read just now. Never stored. */
    unread?: boolean;
  };
}

/** The choice stored when someone writes their own; their words are the answer to `otherField`. */
export const OTHER = "Other";
/**
 * Where the words of someone's own answer are stored: a question of its own, right after the
 * choices, so any SHACL tool can read and check it.
 */
export function otherField(field: FieldDescriptor): ShapeField {
  return {
    path: `${field.path}-other`,
    key: otherKey(field),
    label: `${field.label?.trim() || "Question"} (${OTHER})`,
    kind: "text",
    datatype: `${XSD}string`,
    minCount: 0,
    maxCount: 1,
    severity: "violation",
    ...(field.order === undefined ? {} : { order: field.order }),
    ...(field.group === undefined ? {} : { group: field.group }),
  };
}
export const otherKey = (field: { key: string }) => `${field.key}-other`;

export const rowPath = (field: { path: string }, id: string) => `${field.path}-row-${id}`;
export const rowKey = (field: { key: string }, id: string) => `${field.key}-row-${id}`;
/** The questions a field stores answers to: a grid has one for each of its rows. */
export function cellsOf(field: FieldDescriptor): FieldDescriptor[] {
  const { rows, name: _name, ...cell } = field;
  if (!rows) return [field];
  const { marks, options, ...base } = cell;
  const perRow = rows.find((row) => row.marks !== undefined)?.marks;
  return rows.map(({ id, label, marks: saved }) => {
    const choices = options?.map(({ rightIn, right: _right, ...choice }) =>
      rightIn?.includes(id) ? { ...choice, right: true as const } : choice,
    );
    const worth =
      field.manual || choices?.some((option: Choice) => option.right)
        ? (marks ?? saved ?? perRow)
        : saved;
    return {
      ...base,
      path: rowPath(field, id),
      key: rowKey(field, id),
      label: `${field.label?.trim() || "Question"}: ${label}`,
      ...(choices && { options: choices }),
      ...(worth !== undefined && { marks: worth }),
    };
  });
}
/** The most questions one shape can hold, counting each row of a grid and each "Other". */
export const MAX_FIELDS = 256;
export const literal = (value: string) => ({ value, termType: "Literal" as const });

/** The form as a SHACL shape can hold it. What is left out is written by `addExtras`. */
export function shapeOf(form: FormModel): ShapeForm {
  const {
    thanks: _thanks,
    closes: _closes,
    deleted: _deleted,
    quiz: _quiz,
    picture: _top,
    ...rest
  } = form;
  const fields = form.fields.flatMap(cellsOf).flatMap((cell) => {
    const {
      other,
      files: _files,
      marks: _marks,
      manual: _manual,
      right: _right,
      picture: _picture,
      shuffle: _shuffle,
      options,
      ...field
    } = cell;
    const choices = options?.map(({ right: _is, rightIn: _rows, ...option }) => option);
    return [
      {
        ...field,
        ...(other
          ? { options: [...(choices ?? []), literal(OTHER)] }
          : choices && { options: choices }),
      },
      ...(other ? [otherField(cell)] : []),
    ];
  });
  return {
    ...rest,
    groups: form.groups.map(({ when: _when, ...group }) => group),
    // The rows of a grid share its place, and are kept in their own order.
    fields: form.fields.some(({ rows }) => rows)
      ? fields.map((field, order) => ({ ...field, order }))
      : fields,
  };
}
type ShapeOptions = NonNullable<ShapeField["options"]>;
/** The questions of a shape, with each "Other" answer put back beside the choices it belongs to. */
function fieldsOf(shape: ShapeForm): FieldDescriptor[] {
  const paths = new Map(shape.fields.map((field) => [field.path, field]));
  const isOther = (field: ShapeField | undefined) => field?.kind === "text" && !field.minCount;
  const own = (field: ShapeField) =>
    field.kind === "choice" &&
    field.options?.at(-1)?.value === OTHER &&
    field.options.length > 1 &&
    isOther(paths.get(`${field.path}-other`));
  const written = new Set(shape.fields.filter(own).map((field) => `${field.path}-other`));
  return shape.fields
    .filter((field) => !written.has(field.path))
    .map((field) =>
      own(field)
        ? { ...field, options: (field.options as ShapeOptions).slice(0, -1), other: true }
        : field,
    );
}

/** The questions with each grid put back together, from what is said of it beside the shape. */
function withGrids(
  fields: readonly FieldDescriptor[],
  grids: ReadonlyMap<string, { label?: string; rows: ReadonlyMap<string, string> }>,
): FieldDescriptor[] {
  const made = new Map<string, FieldDescriptor>();
  return fields.flatMap((field) => {
    const [, path = "", id = ""] = /^(.+)-row-([\w-]+)$/.exec(field.path) ?? [];
    const label = grids.get(path)?.rows.get(field.path);
    const key = field.key.slice(0, -`-row-${id}`.length);
    if (label === undefined || field.kind !== "choice" || field.key !== rowKey({ key }, id))
      return [field];
    const { label: _cell, name: _name, ...first } = field;
    const grid = made.get(path);
    const row = { id, label };
    if (!grid) {
      const title = grids.get(path)?.label;
      const next = { ...first, path, key, rows: [row], ...(title ? { label: title } : {}) };
      made.set(path, next);
      return [next];
    }
    // Rows that ask for something else are questions of their own.
    const same = (one: FieldDescriptor) =>
      JSON.stringify([one.options, one.minCount, one.maxCount, one.group]);
    if (same(grid) !== same(field)) return [field];
    grid.rows?.push(row);
    return [];
  });
}

/** What the person building a form chooses from. Each is an existing kind of stored question. */
export const questionTypes = {
  text: "Short answer",
  multiline: "Paragraph",
  choice: "One choice",
  choices: "Several choices",
  grid: "Grid, one choice a row",
  ticks: "Grid, several choices a row",
  boolean: "Yes or no",
  scale: "Scale",
  integer: "Whole number",
  decimal: "Number",
  date: "Date",
  dateTime: "Date and time",
  iri: "Link",
  file: "File upload",
} as const;
export type QuestionType = keyof typeof questionTypes;

const XSD = "http://www.w3.org/2001/XMLSchema#";
const DATATYPE: Record<Exclude<QuestionType, "iri" | "file">, string> = {
  text: "string",
  multiline: "string",
  choice: "string",
  choices: "string",
  grid: "string",
  ticks: "string",
  boolean: "boolean",
  scale: "integer",
  integer: "integer",
  decimal: "decimal",
  date: "date",
  dateTime: "dateTime",
};
/** The most steps a scale shows as a row of buttons; a wider whole number is typed in. */
export const MAX_SCALE = 10;

/** The steps of a scale, or undefined for a question that is not one. */
export function scaleSteps(field: FieldDescriptor): number[] | undefined {
  const { kind, minInclusive: low, maxInclusive: high } = field;
  if (kind !== "integer" || low === undefined || high === undefined) return undefined;
  const count = high - low;
  if (!Number.isInteger(low) || !Number.isInteger(count) || count < 1 || count > MAX_SCALE)
    return undefined;
  return Array.from({ length: count + 1 }, (_, index) => low + index);
}

export const takesSeveral = (field: FieldDescriptor) =>
  field.kind === "choice" && field.maxCount !== 1;

/** Undefined for a question another tool made that this app has no control for. */
export function questionType(field: FieldDescriptor): QuestionType | undefined {
  if (field.kind === "node" || (field.kind !== "choice" && field.minCount > 1)) return undefined;
  if (field.rows) return takesSeveral(field) ? "ticks" : "grid";
  if (field.files) return "file";
  if (takesSeveral(field)) return "choices";
  return scaleSteps(field) ? "scale" : field.kind;
}

export function newForm(shape: string): FormModel {
  return {
    shape,
    targetClass: "https://schema.org/Answer",
    label: "Untitled form",
    fields: [],
    groups: [],
  };
}

const KIND: Partial<Record<QuestionType, ShapeField["kind"]>> = {
  choices: "choice",
  grid: "choice",
  ticks: "choice",
  scale: "integer",
  file: "iri",
};
/** Where the questions made here have their addresses. */
export const ANSWERS = "https://jeswr.org/ns/forms/answer/";
/** Never the id of a row that was there before: its answers would count for this one. */
export const newRowId = () => crypto.randomUUID().slice(0, 8);
export function newQuestion(id: string, type: QuestionType = "text"): FieldDescriptor {
  const kind = KIND[type] ?? (type as ShapeField["kind"]);
  const grid = type === "grid" || type === "ticks";
  return {
    path: `${ANSWERS}${id}`,
    key: `q_${id}`,
    kind,
    minCount: 0,
    ...(type === "choices" || type === "ticks" ? {} : { maxCount: 1 }),
    severity: "violation",
    ...(type === "iri" || type === "file" ? {} : { datatype: XSD + DATATYPE[type] }),
    ...(kind === "choice" ? { options: [literal("Option 1")] } : {}),
    ...(grid ? { rows: [{ id: newRowId(), label: "Row 1" }] } : {}),
    ...(type === "scale" ? { minInclusive: 1, maxInclusive: 5 } : {}),
    ...(type === "file" ? { files: "any" as const } : {}),
  };
}

/**
 * A form as stored. A question still without words is stored under its own id, and that id comes
 * back as its label: nobody should be shown it, and the question must still count as unfinished.
 */
export function formFrom(dataset: DatasetCore, shape: string): FormModel {
  const compiled = compileForm(dataset, shape);
  const extras = readExtras(dataset, shape, compiled);
  return {
    ...compiled,
    ...(extras.thanks === undefined ? {} : { thanks: extras.thanks }),
    ...(extras.closes === undefined ? {} : { closes: extras.closes }),
    ...(extras.deleted === undefined ? {} : { deleted: extras.deleted }),
    ...(extras.quiz ? { quiz: extras.quiz } : {}),
    ...(extras.picture ? { picture: extras.picture } : {}),
    groups: compiled.groups.map((group) => {
      const when = extras.when.get(group.iri);
      return when ? { ...group, when } : group;
    }),
    fields: withGrids(fieldsOf(compiled), extras.grids).map((stored) => {
      const files = stored.kind === "iri" ? extras.files.get(stored.path) : undefined;
      const marks = extras.quiz ? extras.marks.get(stored.path) : undefined;
      const picture = extras.pictures.get(stored.path);
      const field = withAnswerKey(
        {
          ...stored,
          ...(stored.rows &&
            extras.quiz && {
              rows: stored.rows.map((row) => {
                const value = extras.marks.get(rowPath(stored, row.id));
                return value === undefined ? row : { ...row, marks: value };
              }),
            }),
          ...(stored.options && extras.shuffled?.has(stored.path) ? { shuffle: true } : {}),
          ...(files ? { files } : {}),
          ...(marks !== undefined ? { marks } : {}),
          ...(extras.quiz && extras.manual?.has(stored.path) && { manual: true as const }),
          ...(picture ? { picture } : {}),
        },
        extras.right,
      );
      const { label, ...wordless } = field;
      return label === newQuestion(field.path.slice(field.path.lastIndexOf("/") + 1)).key
        ? wordless
        : field;
    }),
  };
}

/** Use the same question paths for a public key and for the author's separate copy. */
export function withAnswerKey(
  field: FieldDescriptor,
  key: ReadonlyMap<string, string[]>,
): FieldDescriptor {
  const { rows, options } = field;
  if (!rows || !options) return withRight(field, key.get(field.path));
  return {
    ...field,
    options: options.map(({ rightIn: _rows, ...choice }) => {
      const rightIn = rows
        .filter(({ id }) => key.get(rowPath(field, id))?.includes(choice.value.trim()))
        .map(({ id }) => id);
      return rightIn.length ? { ...choice, rightIn } : choice;
    }),
  };
}

/** A question with these right answers and no others. */
export function withRight(
  field: FieldDescriptor,
  answers: readonly string[] | undefined,
): FieldDescriptor {
  const { right: _right, options, ...rest } = field;
  if (options)
    return {
      ...rest,
      options: options.map(({ right: _is, ...option }) =>
        answers?.includes(option.value) ? { ...option, right: true } : option,
      ),
    };
  return answers?.length ? { ...rest, right: [...answers] } : rest;
}
/** What counts as a right answer to a question, in the order it was written. */
export const rightAnswers = (field: FieldDescriptor): string[] =>
  field.options
    ? field.options.flatMap(({ value, right }) => (right && value.trim() ? [value.trim()] : []))
    : questionType(field) === "scale"
      ? // A scale made shorter no longer offers some of them.
        (field.right ?? []).filter((right) =>
          offered(field).some(({ value }) => value === right.trim()),
        )
      : (field.right ?? []);
/** The kinds of question that can be marked by comparing an answer with the right one. */
export function markable(field: FieldDescriptor): boolean {
  const type = questionType(field);
  return !!type && type !== "file";
}

/** Use the same default as a Link answer. Paths, queries and fragments stay significant. */
export function webAnswer(text: string): string | undefined {
  const value = text.trim();
  if (!value || /[\s\\]/.test(value) || value.startsWith("/")) return undefined;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password)
      return url.href;
  } catch {
    // An address can be unfinished while the author is typing.
  }
  return undefined;
}

/** A datetime-local control uses the clock of the person looking at it. */
export function localMinute(instant: string) {
  // Keep a local time that falls in a daylight saving gap visible for correction.
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(instant)) return instant;
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Refuse a missing hour rather than letting Date silently move the answer forward. */
export function fromLocal(value: string): Date {
  const date = new Date(value);
  if (Number.isFinite(date.getTime()) && localMinute(date.toISOString()) === value) return date;
  return new Date(Number.NaN);
}

export function keyIssue(field: FieldDescriptor): string | undefined {
  if (field.manual) return undefined;
  const value = field.right?.[0]?.trim();
  if (field.kind === "iri" && value && !webAnswer(value))
    return "Enter a web address without a username or password.";
  if (
    field.kind === "dateTime" &&
    value &&
    (!/T.*(Z|[+-]\d\d:\d\d)$/.test(value) || !localMinute(value))
  )
    return "Choose a date and time in your time zone.";
  return undefined;
}

/** Another answer type for the same question: its words, place and address stay. */
export function changeType(field: FieldDescriptor, type: QuestionType): FieldDescriptor {
  const { path, key, name, label, description, order, group, options, other } = field;
  const next = newQuestion("", type);
  const { rows, marks, picture } = field;
  const keepsMarks = marks !== undefined && (field.manual || markable(next));
  return {
    ...next,
    path,
    key,
    minCount: field.minCount > 0 ? 1 : 0,
    ...(name === undefined ? {} : { name }),
    ...(label === undefined ? {} : { label }),
    ...(description === undefined ? {} : { description }),
    ...(order === undefined ? {} : { order }),
    ...(group === undefined ? {} : { group }),
    // Moving between one and several choices keeps the choices.
    ...(next.options && options
      ? {
          options:
            !!rows === !!next.rows
              ? options
              : options.map(({ right: _is, rightIn: _in, ...choice }) => choice),
        }
      : {}),
    ...(next.options && field.shuffle ? { shuffle: true } : {}),
    ...(next.options && !next.rows && other ? { other } : {}),
    ...(next.rows && rows ? { rows } : {}),
    ...(keepsMarks ? { marks } : {}),
    ...(field.manual && { manual: true }),
    ...(picture ? { picture } : {}),
  };
}

const numbered = (form: FormModel, fields: FieldDescriptor[]): FormModel => ({
  ...form,
  fields: fields.map((field, order) => ({ ...field, order })),
});

export function replaceQuestion(form: FormModel, field: FieldDescriptor): FormModel {
  const old = form.fields.find((item) => item.key === field.key);
  return {
    ...form,
    fields: form.fields.map((item) => (item === old ? field : item)),
    ...(old ? { groups: reworded(form.groups, old, field) } : {}),
  };
}
/**
 * A choice that is reworded still decides the sections it decided before. It is called for every
 * letter, so on the way a choice can read the same as another one, whose sections stay its own.
 */
function reworded(groups: GroupDescriptor[], old: FieldDescriptor, field: FieldDescriptor) {
  const before = old.options?.map(({ value }) => value) ?? [];
  const after = field.options?.map(({ value }) => value) ?? [];
  if (field.options && before.length !== after.length) {
    // A choice that is gone decides nothing, so that the next new one can't take over from it.
    const gone = new Set(before.filter((value) => !after.includes(value)));
    return groups.map((group) => {
      if (group.when?.question !== old.path) return group;
      const { question, answers, following } = group.when;
      const left = answers.filter((answer) => !gone.has(answer));
      if (left.length === answers.length && following === undefined) return group;
      return { ...group, when: { question, answers: left } };
    });
  }
  const at = before.findIndex((value, index) => value !== after[index]);
  if (at < 0 || !field.options) return groups;
  const [from, to] = [before[at], after[at]] as [string, string];
  const shared = (all: string[], value: string) => all.filter((one) => one === value).length > 1;
  return groups.map((group) => {
    if (group.when?.question !== old.path) return group;
    const { following, ...when } = group.when;
    const place = when.answers.indexOf(from);
    const mine = !shared(before, from) || following === at || shared(when.answers, from);
    if (place < 0 || !mine) return group;
    return {
      ...group,
      when: {
        ...when,
        answers: when.answers.with(place, to),
        ...(shared(after, to) ? { following: at } : {}),
      },
    };
  });
}
export function removeQuestion(form: FormModel, key: string): FormModel {
  return numbered(
    form,
    form.fields.filter((field) => field.key !== key),
  );
}
/** After the named question and in its section, or at the end. */
export function addQuestion(form: FormModel, field: FieldDescriptor, after?: string): FormModel {
  const fields = [...form.fields];
  const index = fields.findIndex((item) => item.key === after);
  const group = fields[index]?.group ?? field.group;
  fields.splice(index < 0 ? fields.length : index + 1, 0, {
    ...field,
    ...(group === undefined ? {} : { group }),
  });
  return numbered(form, fields);
}

/** Questions as they are asked: those outside every section first, then section by section. */
export interface Section {
  iri: string | undefined;
  label: string | undefined;
  fields: FieldDescriptor[];
}
export function sections(form: FormModel): Section[] {
  const known = new Set(form.groups.map((group) => group.iri));
  const inside = (iri: string | undefined) =>
    form.fields.filter(
      (field) => (field.group && known.has(field.group) ? field.group : undefined) === iri,
    );
  return [
    { iri: undefined, label: undefined, fields: inside(undefined) },
    ...[...form.groups]
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map(({ iri, label }) => ({ iri, label, fields: inside(iri) })),
  ];
}
/** Every question in the order it is asked. */
export const asked = (form: FormModel) => sections(form).flatMap((section) => section.fields);

/** Move a question one place in the order it is asked, stepping into the next section at an edge. */
export function moveQuestion(form: FormModel, key: string, by: 1 | -1): FormModel {
  const all = sections(form);
  const at = all.findIndex((section) => section.fields.some((field) => field.key === key));
  const from = all[at];
  if (!from) return form;
  const index = from.fields.findIndex((field) => field.key === key);
  const other = from.fields[index + by];
  if (other) return placeQuestion(form, key, other.key);
  const next = all[at + by];
  if (!next) return form;
  const moved = inSection(from.fields[index] as FieldDescriptor, next.iri);
  const rest = form.fields.filter((field) => field.key !== key);
  return numbered(form, by === 1 ? [moved, ...rest] : [...rest, moved]);
}
export function inSection(field: FieldDescriptor, iri: string | undefined): FieldDescriptor {
  const { group: _group, ...rest } = field;
  return iri === undefined ? rest : { ...rest, group: iri };
}
/** Drop one question where another is, taking that one's section. */
export function placeQuestion(form: FormModel, key: string, over: string): FormModel {
  const order = asked(form);
  const from = order.findIndex((field) => field.key === key);
  const to = order.findIndex((field) => field.key === over);
  const moving = order[from];
  const target = order[to];
  if (!moving || !target || from === to) return form;
  const rest = order.filter((field) => field.key !== key);
  rest.splice(to, 0, inSection(moving, target.group));
  return numbered(form, rest);
}

export function duplicateQuestion(form: FormModel, key: string, id: string): FormModel {
  const field = form.fields.find((item) => item.key === key);
  if (!field) return form;
  const { name: _name, ...copy } = structuredClone(field);
  return addQuestion(form, { ...copy, path: newQuestion(id).path, key: newQuestion(id).key }, key);
}

export function addSection(form: FormModel, id: string): FormModel {
  const order = Math.max(-1, ...form.groups.map((group) => group.order ?? 0)) + 1;
  const iri = `${form.shape.split("#")[0]}#section-${id}`;
  return { ...form, groups: [...form.groups, { iri, label: "New section", order }] };
}
/** A deleted section keeps its questions, which join the start of the form. */
export function removeSection(form: FormModel, iri: string): FormModel {
  return {
    ...form,
    groups: form.groups.filter((group) => group.iri !== iri),
    fields: form.fields.map((field) => (field.group === iri ? inSection(field, undefined) : field)),
  };
}

/** The same form at another address: sections are named inside the form's own document. */
export function atAddress(form: FormModel, shape: string): FormModel {
  const [from, to] = [form.shape.split("#")[0] as string, shape.split("#")[0] as string];
  const move = (iri: string) => (iri.startsWith(`${from}#`) ? to + iri.slice(from.length) : iri);
  return {
    ...form,
    shape,
    groups: form.groups.map((group) => ({ ...group, iri: move(group.iri) })),
    fields: form.fields.map((field) =>
      field.group === undefined ? field : { ...field, group: move(field.group) },
    ),
  };
}

export const isDay = (value: string | undefined): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

/** The last moment a form takes answers is the end of its day, by the clock of whoever asks. */
export function hasClosed(form: Pick<FormModel, "closes">, now = new Date()): boolean {
  if (!isDay(form.closes)) return false;
  const [year, month, day] = form.closes.split("-").map(Number) as [number, number, number];
  return now >= new Date(year, month - 1, day + 1);
}

/** Whether that day has ended everywhere, so that nobody can be turned away too early. */
export function hasClosedEverywhere(form: Pick<FormModel, "closes">, now = new Date()): boolean {
  if (!isDay(form.closes)) return false;
  const [year, month, day] = form.closes.split("-").map(Number) as [number, number, number];
  // The last places to end a day are 12 hours behind UTC.
  return now.getTime() >= Date.UTC(year, month - 1, day + 1, 12);
}

/**
 * A Fisher–Yates shuffle seeded by the random answer id and question path.
 * This gives all the rows in a grid the same columns and keeps the order on Back,
 * validation and resuming a saved draft. `offered` adds Other afterwards.
 */
export function inAnswerOrder(field: FieldDescriptor, answer: string): FieldDescriptor {
  if (!field.shuffle || !field.options) return field;
  const options = [...field.options];
  let state = 2166136261;
  for (const char of `${field.path}\n${answer}`)
    state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  for (let i = options.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const j = Math.floor((state / 4294967296) * (i + 1));
    [options[i], options[j]] = [options[j] as Choice, options[i] as Choice];
  }
  return { ...field, options };
}

/** Every answer a question offers, for the kinds that have a fixed set of them. */
export function offered(field: FieldDescriptor): { value: string; label: string }[] {
  if (field.kind === "boolean")
    return [
      { value: "true", label: "Yes" },
      { value: "false", label: "No" },
    ];
  return (
    scaleSteps(field)?.map((step) => ({ value: String(step), label: String(step) })) ?? [
      ...(field.options ?? [])
        .filter((option) => option.value.trim())
        .map((option) => ({ value: option.value, label: option.label ?? option.value })),
      ...(field.other ? [{ value: OTHER, label: OTHER }] : []),
    ]
  );
}
/** Whether a question can decide which sections people see. */
export const decides = (field: FieldDescriptor) =>
  ["choice", "choices", "boolean", "scale"].includes(questionType(field) ?? "");
/** The questions asked before a section, which are the ones that can decide whether it is shown. */
export function questionsBefore(form: FormModel, iri: string): FieldDescriptor[] {
  const all = sections(form);
  return all
    .slice(
      0,
      all.findIndex((section) => section.iri === iri),
    )
    .flatMap((section) => section.fields)
    .filter(decides);
}
/** A section's condition while it still makes sense: an earlier question still has that answer. */
export function conditionFor(form: FormModel, iri: string): Condition | undefined {
  const when = form.groups.find((group) => group.iri === iri)?.when;
  const question = questionsBefore(form, iri).find(({ path }) => path === when?.question);
  if (!when || !question) return undefined;
  const answers = offered(question)
    .filter(({ value }) => when.answers.includes(value))
    .map(({ value }) => value.trim());
  return answers.length ? { question: when.question, answers } : undefined;
}

/** The most one question can be worth. */
export const MAX_MARKS = 100;
const wholeMarks = (marks = 1) => Math.min(MAX_MARKS, Math.max(0, Math.round(marks) || 0));
/** What a right answer earns: a whole number, and nothing while no answer is the right one. */
export function worthOf(field: FieldDescriptor): number {
  if (field.rows) return cellsOf(field).reduce((total, cell) => total + worthOf(cell), 0);
  if (field.manual) return questionType(field) ? wholeMarks(field.marks) : 0;
  return markable(field) && !keyIssue(field) && rightAnswers(field).some((answer) => answer.trim())
    ? wholeMarks(field.marks)
    : 0;
}
const words = (value: string | undefined) => (value?.trim() ? value : undefined);
const described = ({ description, ...picture }: Picture): Picture => ({
  ...picture,
  ...(words(description) ? { description: description as string } : {}),
});
/** The files of the pictures a form shows. Two questions can show the same one. */
export const picturesOf = (form: Pick<FormModel, "picture" | "fields">): Set<string> =>
  new Set(
    [form.picture, ...form.fields.map(({ picture }) => picture)].flatMap((one) => one?.name ?? []),
  );
/**
 * A form as it can be stored while it is still being written: unfinished parts (an empty title, a
 * blank choice, a lowest number above the highest) are left out rather than stopping the save.
 */
export function storable(form: FormModel): FormModel {
  const { label, description, thanks, closes, quiz, picture, ...rest } = form;
  return {
    ...rest,
    ...(words(thanks) ? { thanks: thanks as string } : {}),
    ...(isDay(closes) ? { closes } : {}),
    ...(quiz ? { quiz } : {}),
    ...(picture ? { picture: described(picture) } : {}),
    ...(words(label) ? { label: label as string } : {}),
    ...(words(description) ? { description: description as string } : {}),
    groups: form.groups.map(({ label: name, when: _when, ...group }) => {
      const when = conditionFor(form, group.iri);
      return {
        ...group,
        ...(words(name) ? { label: name as string } : {}),
        ...(when ? { when } : {}),
      };
    }),
    fields: form.fields.map((field) => {
      const {
        label: title,
        description: help,
        options,
        minInclusive: low,
        maxInclusive: high,
        minLength,
        rows,
        marks,
        manual,
        right,
        picture: beside,
        ...kept
      } = field;
      const marked = quiz && markable(field);
      const rightOnes = marked ? right?.map((one) => one.trim()).filter(Boolean) : undefined;
      // "Other" is stored as the last choice, so it can't also be one of the author's own.
      const seen = new Set<string>(field.other ? [OTHER] : []);
      const choices = options
        ?.map((option) =>
          option.termType === "Literal" ? { ...option, value: option.value.trim() } : option,
        )
        .filter(({ value }) => value && !seen.has(value) && seen.add(value));
      const named = new Set<string>();
      const lines = rows
        ?.map(({ id, label, marks: saved }) => ({
          id,
          label: label.trim(),
          ...(quiz && saved !== undefined && { marks: saved }),
        }))
        .filter((row) => row.label && !named.has(row.label) && named.add(row.label));
      const bounded = !(low !== undefined && high !== undefined && low > high);
      const number = (value: number | undefined): value is number =>
        value !== undefined && bounded && Number.isFinite(value);
      return {
        ...kept,
        ...(words(title) ? { label: title as string } : {}),
        ...(words(help) ? { description: help as string } : {}),
        ...(beside ? { picture: described(beside) } : {}),
        ...(choices
          ? {
              options: (choices.length ? choices : [literal("Option 1")]).map((choice) => {
                const { right: is, rightIn, ...plain } = choice as Choice;
                if (lines && marked && rightIn) return { ...plain, rightIn };
                return is && marked ? { ...plain, right: true as const } : plain;
              }),
            }
          : {}),
        ...(lines
          ? { rows: lines.length ? lines : [{ id: rows?.[0]?.id ?? newRowId(), label: "Row 1" }] }
          : {}),
        ...(quiz && manual && { manual }),
        ...((quiz && manual && !lines) ||
        (marked && (rightAnswers(field).length || (lines && marks !== undefined)))
          ? { marks: wholeMarks(marks) }
          : quiz?.unread && marks !== undefined
            ? { marks }
            : {}),
        ...(rightOnes?.length ? { right: rightOnes } : {}),
        ...(number(low) ? { minInclusive: low } : {}),
        ...(number(high) ? { maxInclusive: high } : {}),
        ...(minLength !== undefined && Number.isInteger(minLength) && minLength > 0
          ? { minLength }
          : {}),
      };
    }),
  };
}

/** What still needs doing before other people should see the form, by question where it applies. */
export function unfinished(form: FormModel): { key?: string; message: string }[] {
  const issues: { key?: string; message: string }[] = [];
  if (!words(form.label)) issues.push({ message: "Give the form a title." });
  if (!form.fields.length) issues.push({ message: "Add a question." });
  if (hasClosed(form))
    issues.push({ message: "The last day for answers has passed. Change it below the questions." });
  if (form.quiz && !form.quiz.unread && !form.fields.some(worthOf))
    issues.push({ message: "Mark the right answer to a question, or turn the quiz off." });
  for (const { iri, label, when } of form.groups)
    if (when && !conditionFor(form, iri))
      issues.push({ message: `Choose when to show the section “${label || "Untitled section"}”.` });
  for (const field of form.fields) {
    const say = (message: string) => issues.push({ key: field.key, message });
    if (!words(field.label)) say("Write the question.");
    const issue = form.quiz && keyIssue(field);
    if (issue) say(issue);
    const options = field.options?.map((option) => option.value.trim());
    if (field.other && options?.some((option) => option === OTHER))
      say("“Other” is there already. Remove the choice you wrote.");
    if (options?.some((option) => !option)) say("Fill in or remove the empty choice.");
    else if (options && new Set(options).size !== options.length) say("Two choices are the same.");
    const rows = field.rows?.map((row) => row.label.trim());
    if (rows?.some((row) => !row)) say("Fill in or remove the empty row.");
    else if (rows && new Set(rows).size !== rows.length) say("Two rows are the same.");
    if (
      field.minInclusive !== undefined &&
      field.maxInclusive !== undefined &&
      field.minInclusive > field.maxInclusive
    )
      say("The lowest number is above the highest.");
  }
  return issues;
}
