// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@jeswr/fetch-rdf";
import { compileForm, type FieldDescriptor, type FormModel } from "@jeswr/shacl-forms";

export type { FieldDescriptor, FormModel, FormValue, FormValues } from "@jeswr/shacl-forms";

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
  const form = compileForm(dataset, shape);
  return {
    ...form,
    fields: form.fields.map((field) => {
      const { label, ...wordless } = field;
      return label === newQuestion(field.path.slice(field.path.lastIndexOf("/") + 1)).key
        ? wordless
        : field;
    }),
  };
}

/** Another answer type for the same question: its words, place and address stay. */
export function changeType(field: FieldDescriptor, type: QuestionType): FieldDescriptor {
  const { path, key, name, label, description, order, group, options } = field;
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
  };
}

const numbered = (form: FormModel, fields: FieldDescriptor[]): FormModel => ({
  ...form,
  fields: fields.map((field, order) => ({ ...field, order })),
});

export function replaceQuestion(form: FormModel, field: FieldDescriptor): FormModel {
  return { ...form, fields: form.fields.map((item) => (item.key === field.key ? field : item)) };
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

const words = (value: string | undefined) => (value?.trim() ? value : undefined);
/**
 * A form as it can be stored while it is still being written: unfinished parts (an empty title, a
 * blank choice, a lowest number above the highest) are left out rather than stopping the save.
 */
export function storable(form: FormModel): FormModel {
  const { label, description, ...rest } = form;
  return {
    ...rest,
    ...(words(label) ? { label: label as string } : {}),
    ...(words(description) ? { description: description as string } : {}),
    groups: form.groups.map(({ label: name, ...group }) => ({
      ...group,
      ...(words(name) ? { label: name as string } : {}),
    })),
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
      const seen = new Set<string>();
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
  for (const field of form.fields) {
    const say = (message: string) => issues.push({ key: field.key, message });
    if (!words(field.label)) say("Write the question.");
    const options = field.options?.map((option) => option.value.trim());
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
