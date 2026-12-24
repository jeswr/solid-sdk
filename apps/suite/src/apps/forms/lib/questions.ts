// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@jeswr/fetch-rdf";
import {
  compileForm,
  type FormModel as StoredForm,
  type FieldDescriptor as StoredQuestion,
} from "@jeswr/shacl-forms";

export type { FormValue, FormValues } from "@jeswr/shacl-forms";

/** A question. `other`: people can also write an answer of their own (see `withOthers`). */
export interface FieldDescriptor extends StoredQuestion {
  other?: true;
}
export interface FormModel extends Omit<StoredForm, "fields"> {
  fields: FieldDescriptor[];
}

type Options = NonNullable<FieldDescriptor["options"]>;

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

/** Where the questions made here have their addresses. */
const OWN = "https://jeswr.org/ns/forms/answer/";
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
    path: `${OWN}${id}`,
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

/** The choice that lets people write their own answer, as stored and as they see it. */
export const OTHER = "Other";
const OTHER_PART = "-other";
/** Where the words written beside "Other" are kept. */
export const otherKey = (field: FieldDescriptor) => `${field.key}${OTHER_PART}`;
export const otherPath = (path: string) => `${path}${OTHER_PART}`;

/**
 * The form as SHACL has it. A choice is a closed list there, so "Other" is one of its choices, and
 * what people write beside it answers a text question of its own, next to it. Any other tool can
 * then ask, check and read both.
 */
export function withOthers(form: FormModel): StoredForm {
  return {
    ...form,
    fields: form.fields.flatMap(({ other, ...field }) => {
      if (!other || !field.options) return [field];
      const { path, order, group, severity, datatype } = field;
      return [
        {
          ...field,
          options: [
            ...field.options.filter(({ value }) => value !== OTHER),
            { value: OTHER, termType: "Literal" as const },
          ],
        },
        {
          path: otherPath(path),
          key: otherKey(field),
          kind: "text" as const,
          label: `${field.label ?? "Question"} (other)`,
          minCount: 0,
          maxCount: 1,
          severity,
          ...(datatype === undefined ? {} : { datatype }),
          ...(order === undefined ? {} : { order: order + 0.5 }),
          ...(group === undefined ? {} : { group }),
        },
      ];
    }),
  };
}
/** The other way: a choice with an "Other" and a text beside it is one question here. */
function foldOthers(form: StoredForm): FormModel {
  const others = new Map(
    form.fields.flatMap((field) => {
      const text = form.fields.find(({ path }) => path === otherPath(field.path));
      const fits =
        text?.kind === "text" &&
        text.key === otherKey(field) &&
        text.maxCount === 1 &&
        !text.minCount &&
        text.group === field.group &&
        field.options &&
        field.options.length > 1 &&
        field.options.at(-1)?.value === OTHER &&
        field.options.every(({ termType }) => termType === "Literal");
      return fits ? [[field.path, text.path] as const] : [];
    }),
  );
  const texts = new Set(others.values());
  return {
    ...form,
    fields: form.fields
      .filter(({ path }) => !texts.has(path))
      .map((field) =>
        others.has(field.path)
          ? { ...field, options: (field.options as Options).slice(0, -1), other: true as const }
          : field,
      ),
  };
}

/** Whether a question can decide who is asked a section: its answers are known beforehand. */
export const decides = (field: FieldDescriptor) =>
  field.kind === "boolean" ||
  (field.options?.every(({ termType }) => termType === "Literal") ?? false);
/** The answers a deciding question can have, as stored and as shown. */
export function decisions(field: FieldDescriptor): { value: string; label: string }[] {
  if (field.kind === "boolean")
    return [
      { value: "true", label: "Yes" },
      { value: "false", label: "No" },
    ];
  const values = (field.options ?? []).map(({ value }) => value).filter((value) => value.trim());
  return [...values, ...(field.other ? [OTHER] : [])].map((value) => ({ value, label: value }));
}
/** The questions that can decide whether a section is asked: the choices before it. */
export function decidingQuestions(form: FormModel, iri: string): FieldDescriptor[] {
  const all = sections(form);
  return all
    .slice(
      0,
      Math.max(
        0,
        all.findIndex((section) => section.iri === iri),
      ),
    )
    .flatMap((section) => section.fields)
    .filter(decides);
}
/**
 * The sections that somebody with these answers is asked. `given` has the answers to a question as
 * they are stored. A question that wasn't asked has none, so what follows from it isn't asked either.
 */
export function askedSections(
  form: FormModel,
  given: (field: FieldDescriptor) => readonly string[],
): Section[] {
  const heard = new Map<string, readonly string[]>();
  return sections(form).filter(({ iri, askedIf, fields }) => {
    // One that follows a later question, or a question or choice that has gone, is asked rather
    // than lost, as it is once stored (`storable`).
    const answers = askedIf && iri && follows(form, iri) && heard.get(askedIf.path);
    const is = !answers || answers.some((answer) => askedIf.answers.includes(answer));
    for (const field of fields) heard.set(field.path, is ? given(field) : []);
    return is;
  });
}

/**
 * A form as stored. A question still without words is stored under its own id, and that id comes
 * back as its label: nobody should be shown it, and the question must still count as unfinished.
 */
export function formFrom(dataset: DatasetCore, shape: string): FormModel {
  const form = foldOthers(compileForm(dataset, shape));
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

/**
 * The answer a section follows, after one choice was reworded. Choices pass through each other's
 * words while they are typed ("No" by way of "Yes" to "Yes, late"). An answer never moves to words
 * that another choice has: it waits, matching nothing, and goes on once the two differ again.
 */
function followed(answer: string, old: Options, now: Options): string {
  const count = (options: Options, words: string) =>
    options.filter(({ value }) => value === words).length;
  const at = old.findIndex(({ value }, index) => {
    if (value === answer) return count(old, value) === 1;
    const waiting = !count(old, answer) && count(old, value) > 1 && value !== "";
    // Only for the choice being typed: one letter more or less than what the answer waited at.
    const typed = value.startsWith(answer) || answer.startsWith(value);
    return waiting && typed && now[index]?.value !== value;
  });
  const next = now[at]?.value;
  return next === undefined || count(now, next) > 1 ? answer : next;
}
/** Put a question's new version in. A choice that is reworded stays the one a section follows. */
export function replaceQuestion(form: FormModel, field: FieldDescriptor): FormModel {
  const old = form.fields.find((item) => item.key === field.key)?.options ?? [];
  const now = field.options ?? [];
  const follow = (answer: string) =>
    old.length === now.length && !(field.other && answer === OTHER)
      ? followed(answer, old, now)
      : answer;
  return {
    ...form,
    fields: form.fields.map((item) => (item.key === field.key ? field : item)),
    groups: form.groups.map((group) =>
      group.askedIf?.path === field.path
        ? {
            ...group,
            askedIf: { ...group.askedIf, answers: group.askedIf.answers.map(follow) },
          }
        : group,
    ),
  };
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
  /** Asked only of people who gave one of these answers to an earlier question. */
  askedIf?: { path: string; answers: string[] } | undefined;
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
      .map(({ iri, label, askedIf }) => ({ iri, label, askedIf, fields: inside(iri) })),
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

/** Who is asked a section: everyone, or people who gave one of `answers` to the question at `path`. */
export function askIf(
  form: FormModel,
  iri: string,
  condition: { path: string; answers: string[] } | undefined,
): FormModel {
  return {
    ...form,
    groups: form.groups.map((group) => {
      if (group.iri !== iri) return group;
      const { askedIf: _old, ...open } = group;
      return condition ? { ...open, askedIf: condition } : open;
    }),
  };
}
/** Put back a section that was deleted a moment ago, with the questions it had. */
export function restoreSection(form: FormModel, from: FormModel, iri: string): FormModel {
  const gone = from.groups.find((group) => group.iri === iri);
  if (!gone || form.groups.some((group) => group.iri === iri)) return form;
  const inIt = new Set(from.fields.filter(({ group }) => group === iri).map(({ key }) => key));
  return {
    ...form,
    groups: [...form.groups, gone],
    fields: form.fields.map((field) => (inIt.has(field.key) ? inSection(field, iri) : field)),
  };
}

const words = (value: string | undefined) => (value?.trim() ? value : undefined);
/**
 * A form as it can be stored while it is still being written: unfinished parts (an empty title, a
 * blank choice, a lowest number above the highest) are left out rather than stopping the save.
 */
export function storable(form: FormModel): StoredForm {
  const kept = withOthers(finished(form));
  const groups = kept.groups.map(({ askedIf, ...group }) => {
    const question = askedIf && form.fields.find(({ path }) => path === askedIf.path);
    if (!question || question.group === group.iri || !decides(question)) return group;
    const possible = decisions(question).map(({ value }) => value.trim());
    const answers = [...new Set(askedIf.answers.map((answer) => answer.trim()))].filter((answer) =>
      possible.includes(answer),
    );
    return answers.length ? { ...group, askedIf: { path: askedIf.path, answers } } : group;
  });
  const skippable = new Set(groups.flatMap((group) => ("askedIf" in group ? [group.iri] : [])));
  return {
    ...kept,
    groups,
    // Leaving out a section nobody asked you must not break the shape. So a question that needs an
    // answer there is a warning in SHACL, and `problems` insists on it when it is asked.
    fields: kept.fields.map((field) =>
      field.group !== undefined && skippable.has(field.group)
        ? field.minCount > 0
          ? { ...field, severity: "warning" as const }
          : field
        : field.severity === "warning" && field.path.startsWith(OWN)
          ? { ...field, severity: "violation" as const }
          : field,
    ),
  };
}
/** A form without its unfinished parts. */
function finished(form: FormModel): FormModel {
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

/** The question a section follows, while it can: asked before the section, with an answer chosen. */
export function follows(form: FormModel, iri: string): FieldDescriptor | undefined {
  const askedIf = form.groups.find((group) => group.iri === iri)?.askedIf;
  const question = decidingQuestions(form, iri).find(({ path }) => path === askedIf?.path);
  const possible = question ? decisions(question).map(({ value }) => value) : [];
  return askedIf?.answers.some((answer) => possible.includes(answer)) ? question : undefined;
}

/** What still needs doing before other people should see the form, by question where it applies. */
export function unfinished(form: FormModel): { key?: string; message: string }[] {
  const issues: { key?: string; message: string }[] = [];
  if (!words(form.label)) issues.push({ message: "Give the form a title." });
  if (!form.fields.length) issues.push({ message: "Add a question." });
  for (const { iri, label, askedIf } of form.groups)
    if (askedIf && !follows(form, iri))
      issues.push({ message: `Choose who is asked “${words(label) ?? "Untitled section"}”.` });
  for (const field of form.fields) {
    const say = (message: string) => issues.push({ key: field.key, message });
    if (!words(field.label)) say("Write the question.");
    const options = field.options?.map((option) => option.value.trim());
    if (options && field.other) options.push(OTHER);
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
