// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@jeswr/fetch-rdf";
import {
  compileForm,
  type FieldDescriptor as ShapeField,
  type FormModel as ShapeForm,
  type GroupDescriptor as ShapeGroup,
} from "@jeswr/shacl-forms";
import { readExtras } from "./data/extras";

export type { FormValue, FormValues } from "@jeswr/shacl-forms";

/** A question. What SHACL can say of it is in the shape; the rest is said beside it. */
export interface FieldDescriptor extends ShapeField {
  /** People can write an answer of their own beside the choices (`OTHER`). */
  other?: true;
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
  /** What people read once their answers are sent. */
  thanks?: string;
  /** The last day the form takes answers, as YYYY-MM-DD. */
  closes?: string;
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
const literal = (value: string) => ({ value, termType: "Literal" as const });

/** The form as a SHACL shape can hold it. What is left out is written by `addExtras`. */
export function shapeOf(form: FormModel): ShapeForm {
  const { thanks: _thanks, closes: _closes, ...rest } = form;
  return {
    ...rest,
    groups: form.groups.map(({ when: _when, ...group }) => group),
    fields: form.fields.flatMap(({ other, ...field }) =>
      other
        ? [{ ...field, options: [...(field.options ?? []), literal(OTHER)] }, otherField(field)]
        : [field],
    ),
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

/** What the person building a form chooses from. Each is an existing kind of stored question. */
export const questionTypes = {
  text: "Short answer",
  multiline: "Paragraph",
  choice: "One choice",
  choices: "Several choices",
  boolean: "Yes or no",
  scale: "Scale",
  integer: "Whole number",
  decimal: "Number",
  date: "Date",
  dateTime: "Date and time",
  iri: "Link",
} as const;
export type QuestionType = keyof typeof questionTypes;

const XSD = "http://www.w3.org/2001/XMLSchema#";
const DATATYPE: Record<Exclude<QuestionType, "iri">, string> = {
  text: "string",
  multiline: "string",
  choice: "string",
  choices: "string",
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

export function newQuestion(id: string, type: QuestionType = "text"): FieldDescriptor {
  return {
    path: `https://jeswr.org/ns/forms/answer/${id}`,
    key: `q_${id}`,
    kind: type === "choices" ? "choice" : type === "scale" ? "integer" : type,
    minCount: 0,
    ...(type === "choices" ? {} : { maxCount: 1 }),
    severity: "violation",
    ...(type === "iri" ? {} : { datatype: XSD + DATATYPE[type] }),
    ...(type === "choice" || type === "choices"
      ? { options: [{ value: "Option 1", termType: "Literal" as const }] }
      : {}),
    ...(type === "scale" ? { minInclusive: 1, maxInclusive: 5 } : {}),
  };
}

/**
 * A form as stored. A question still without words is stored under its own id, and that id comes
 * back as its label: nobody should be shown it, and the question must still count as unfinished.
 */
export function formFrom(dataset: DatasetCore, shape: string): FormModel {
  const compiled = compileForm(dataset, shape);
  const extras = readExtras(
    dataset,
    shape,
    compiled.groups.map(({ iri }) => iri),
  );
  return {
    ...compiled,
    ...(extras.thanks === undefined ? {} : { thanks: extras.thanks }),
    ...(extras.closes === undefined ? {} : { closes: extras.closes }),
    groups: compiled.groups.map((group) => {
      const when = extras.when.get(group.iri);
      return when ? { ...group, when } : group;
    }),
    fields: fieldsOf(compiled).map((field) => {
      const { label, ...wordless } = field;
      return label === newQuestion(field.path.slice(field.path.lastIndexOf("/") + 1)).key
        ? wordless
        : field;
    }),
  };
}

/** Another answer type for the same question: its words, place and address stay. */
export function changeType(field: FieldDescriptor, type: QuestionType): FieldDescriptor {
  const { path, key, name, label, description, order, group, options, other } = field;
  const next = newQuestion("", type);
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
    ...(next.options && options ? { options } : {}),
    ...(next.options && other ? { other } : {}),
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

const words = (value: string | undefined) => (value?.trim() ? value : undefined);
/**
 * A form as it can be stored while it is still being written: unfinished parts (an empty title, a
 * blank choice, a lowest number above the highest) are left out rather than stopping the save.
 */
export function storable(form: FormModel): FormModel {
  const { label, description, thanks, closes, ...rest } = form;
  return {
    ...rest,
    ...(words(thanks) ? { thanks: thanks as string } : {}),
    ...(isDay(closes) ? { closes } : {}),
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
        ...kept
      } = field;
      // "Other" is stored as the last choice, so it can't also be one of the author's own.
      const seen = new Set<string>(field.other ? [OTHER] : []);
      const choices = options
        ?.map((option) =>
          option.termType === "Literal" ? { ...option, value: option.value.trim() } : option,
        )
        .filter(({ value }) => value && !seen.has(value) && seen.add(value));
      const bounded = !(low !== undefined && high !== undefined && low > high);
      const number = (value: number | undefined): value is number =>
        value !== undefined && bounded && Number.isFinite(value);
      return {
        ...kept,
        ...(words(title) ? { label: title as string } : {}),
        ...(words(help) ? { description: help as string } : {}),
        ...(choices
          ? { options: choices.length ? choices : [{ value: "Option 1", termType: "Literal" }] }
          : {}),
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
  for (const { iri, label, when } of form.groups)
    if (when && !conditionFor(form, iri))
      issues.push({ message: `Choose when to show the section “${label || "Untitled section"}”.` });
  for (const field of form.fields) {
    const say = (message: string) => issues.push({ key: field.key, message });
    if (!words(field.label)) say("Write the question.");
    const options = field.options?.map((option) => option.value.trim());
    if (field.other && options?.some((option) => option === OTHER))
      say("“Other” is there already. Remove the choice you wrote.");
    if (options?.some((option) => !option)) say("Fill in or remove the empty choice.");
    else if (options && new Set(options).size !== options.length) say("Two choices are the same.");
    if (
      field.minInclusive !== undefined &&
      field.maxInclusive !== undefined &&
      field.minInclusive > field.maxInclusive
    )
      say("The lowest number is above the highest.");
  }
  return issues;
}
