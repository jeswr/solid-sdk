// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { ValidationResult } from "@jeswr/shacl-forms";
import { formatDateTime, formatDay } from "@/lib/dates";
import {
  asked,
  cellsOf,
  conditionFor,
  type FieldDescriptor,
  type FormModel,
  type FormValue,
  type FormValues,
  fromLocal,
  OTHER,
  offered,
  otherKey,
  questionType,
  scaleSteps,
  sections,
} from "./questions";

/** What is typed or ticked in a form, before it is checked: one text, or the choices ticked. */
export type Inputs = Record<string, string | string[]>;

type Validate = (form: FormModel, values: FormValues) => ValidationResult;
const listed = (input: string | string[] | undefined) =>
  Array.isArray(input) ? input : input ? [input] : [];
const inputOf = (inputs: Inputs, key: string) =>
  Object.hasOwn(inputs, key) ? inputs[key] : undefined;
/** Whether someone chose to write an answer of their own. */
export const choseOther = (field: FieldDescriptor, inputs: Inputs) =>
  field.other === true && listed(inputOf(inputs, field.key)).includes(OTHER);

/**
 * The form as this person has to answer it: without the sections that their answers so far leave
 * out. A condition counts only while an earlier question offers its answer (`conditionFor`); an
 * answer to a question that was itself left out decides nothing.
 */
export function formFor(form: FormModel, inputs: Inputs): FormModel {
  if (!form.groups.some((group) => group.when)) return form;
  const earlier = new Map<string, FieldDescriptor>();
  const hidden = new Set<string>();
  for (const { iri, fields } of sections(form)) {
    const when = iri === undefined ? undefined : conditionFor(form, iri);
    if (iri !== undefined && when) {
      const question = earlier.get(when.question);
      const given = question ? listed(inputOf(inputs, question.key)) : [];
      if (!given.some((answer) => when.answers.includes(answer.trim()))) {
        hidden.add(iri);
        continue;
      }
    }
    for (const field of fields) earlier.set(field.path, field);
  }
  return {
    ...form,
    groups: form.groups.filter(({ iri }) => !hidden.has(iri)),
    fields: form.fields.filter(({ group }) => group === undefined || !hidden.has(group)),
  };
}

/**
 * The keys of what somebody was asked, worked out from the answers they sent. What they answered
 * they were asked, even if the form has changed since.
 */
export function askedOf(form: FormModel, values: FormValues): Set<string> {
  const inputs = Object.entries(values).map(([key, value]) => [key, [value].flat().map(String)]);
  const { fields } = formFor(form, Object.fromEntries(inputs));
  return new Set([...fields.map(({ key }) => key), ...Object.keys(values)]);
}

const NUMBERS = /#(integer|decimal|double|float|long|int|short|byte|.*Integer|unsigned.*)$/;
/** The value the form stores for one typed text, or the text itself when it is not one. */
function typed(field: FieldDescriptor, text: string): FormValue {
  const datatype = field.datatype ?? "";
  if (NUMBERS.test(datatype)) return Number(text);
  if (datatype.endsWith("#boolean"))
    return text === "true" ? true : text === "false" ? false : text;
  if (datatype.endsWith("#dateTime")) return fromLocal(text);
  if (datatype.endsWith("#date")) return new Date(text);
  // People leave out the start of a web address.
  if (field.kind === "iri" && !/^[a-z][a-z\d+.-]*:/i.test(text)) return `https://${text}`;
  return text;
}

/** The answers to store. Questions left blank are left out. */
export function toValues(form: FormModel, inputs: Inputs): FormValues {
  const values: FormValues = {};
  for (const field of form.fields.flatMap(cellsOf)) {
    const texts = listed(inputOf(inputs, field.key))
      .map((text) => text.trim())
      .filter(Boolean);
    const own = inputOf(inputs, otherKey(field));
    // Words typed for "Other" stay in view when another choice is made, but are not sent.
    if (choseOther(field, inputs) && typeof own === "string" && own.trim())
      values[otherKey(field)] = own.trim();
    const entries = texts.map((text) => typed(field, text));
    if (entries.length)
      values[field.key] =
        field.maxCount === 1 && entries.length === 1 ? (entries[0] as FormValue) : entries;
  }
  return values;
}

function advice(field: FieldDescriptor): string {
  const { minInclusive: low, maxInclusive: high } = field;
  switch (field.kind) {
    case "integer":
    case "decimal": {
      const number = field.kind === "integer" ? "a whole number" : "a number";
      if (low !== undefined && high !== undefined) return `Enter ${number} from ${low} to ${high}.`;
      if (low !== undefined) return `Enter ${number} of ${low} or more.`;
      if (high !== undefined) return `Enter ${number} of ${high} or less.`;
      return `Enter ${number}.`;
    }
    case "date":
      return "Enter a date.";
    case "dateTime":
      return "Enter a date and time.";
    case "iri":
      return "Enter a web address, such as example.org.";
    case "text":
    case "multiline":
      return field.minLength
        ? `Write at least ${field.minLength} characters.`
        : "This answer can't be used here. Try shorter, plain text.";
    default:
      return "Choose from the answers given.";
  }
}

/** What to fix before sending, by question, in words for the person answering. */
export function problems(
  form: FormModel,
  inputs: Inputs,
  validate: Validate,
): Record<string, string> {
  const values = toValues(form, inputs);
  const found: Record<string, string> = {};
  for (const issue of validate(form, values).issues) {
    const field = form.fields.find(
      (item) =>
        cellsOf(item).some(({ key }) => key === issue.key) ||
        (item.other && otherKey(item) === issue.key),
    );
    if (issue.severity !== "violation" || !field || found[field.key]) continue;
    found[field.key] =
      field.message ??
      (issue.key !== undefined && values[issue.key] !== undefined
        ? advice(field)
        : field.rows
          ? "Please answer every row."
          : field.files
            ? "Please choose a file."
            : "Please answer this question.");
  }
  for (const field of form.fields)
    if (choseOther(field, inputs) && !values[otherKey(field)])
      found[field.key] ??= "Write your own answer beside “Other”, or choose another.";
  return found;
}

/** One answer a form has received. Everything here except `sent` was written by whoever sent it. */
export interface Answer {
  /** Every stored copy of it; sending again after a lost reply can leave more than one. */
  urls: string[];
  /** When the storage received it, by the storage's own clock. */
  sent: Date | undefined;
  /** Who they say they are. The storage does not record who sent an answer, so nobody checked. */
  sender: string | undefined;
  values: FormValues;
  /** The files that came with it, by address, with the name the sender gave each. */
  files?: ReadonlyMap<string, string>;
}

const MAX_TEXT = 5_000;
const MAX_VALUES = 50;
export const sentText = (sent: Date | undefined) =>
  sent ? formatDateTime(sent) : "Time not known";

function oneText(field: FieldDescriptor, value: FormValue, full: boolean): string {
  if (value instanceof Date)
    return field.kind === "date"
      ? formatDay(value.toISOString().slice(0, 10))
      : formatDateTime(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return "";
  const text = String(value);
  const label = field.options?.find((option) => option.value === text)?.label ?? text;
  return !full && label.length > MAX_TEXT ? `${label.slice(0, MAX_TEXT)}…` : label;
}
/** The texts of one question's answer; empty when it was skipped. */
export function answerTexts(
  field: FieldDescriptor,
  values: FormValues,
  files?: Answer["files"],
  /** Show the full text when reading one answer or exporting it. */
  full = false,
): string[] {
  if (field.rows)
    return cellsOf(field).flatMap((cell, at) => {
      const texts = answerTexts(cell, values);
      return texts.length ? [`${field.rows?.[at]?.label}: ${texts.join(", ")}`] : [];
    });
  if (field.files)
    return given(field, values).map(
      (value) => files?.get(String(value)) ?? "A file that isn't here any more",
    );
  const own = ownWords(field, values, full);
  return given(field, values).map((item) =>
    own && item === OTHER ? own : oneText(field, item, full),
  );
}
function given(field: FieldDescriptor, values: FormValues): FormValue[] {
  const value = Object.hasOwn(values, field.key) ? values[field.key] : undefined;
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).slice(0, MAX_VALUES);
}
/** What someone wrote beside "Other", also when the question no longer offers that. */
function ownWords(field: FieldDescriptor, values: FormValues, full = false): string | undefined {
  const key = otherKey(field);
  const chosen = given(field, values).includes(OTHER);
  const own = chosen && Object.hasOwn(values, key) ? values[key] : undefined;
  const text = Array.isArray(own) ? own[0] : own;
  return typeof text === "string" && text.trim()
    ? full
      ? text
      : text.slice(0, MAX_TEXT)
    : undefined;
}

export interface Bar {
  label: string;
  count: number;
}
export type Summary = { field: FieldDescriptor; answered: number } & (
  | {
      kind: "bars";
      bars: Bar[];
      average?: number;
      /** What people wrote beside "Other", newest first. */
      own?: { text: string; sent: Date | undefined }[];
    }
  /** A grid: how many people chose each of `choices`, row by row. */
  | { kind: "grid"; choices: string[]; rows: { label: string; counts: number[] }[] }
  | { kind: "numbers"; average: number; low: number; high: number }
  | { kind: "texts"; texts: { text: string; sent: Date | undefined }[] }
);
const LATEST = 5;
/** The most answers of people's own that a summary lists below its bars. */
export const MAX_OWN = 20;

/** What people said, question by question. `answers` are newest first. */
export function summarise(form: FormModel, answers: readonly Answer[]): Summary[] {
  return asked(form).map((field): Summary => {
    const answered = answers
      .map((answer) => ({
        sent: answer.sent,
        texts: answerTexts(field, answer.values, answer.files),
        answer,
      }))
      .filter(({ texts }) => texts.length);
    const base = { field, answered: answered.length };
    if (field.rows) {
      const choices = offered(field);
      return {
        ...base,
        kind: "grid",
        choices: choices.map(({ label }) => label),
        rows: cellsOf(field).map((cell, at) => {
          const chosen = answered.map(({ answer }) => given(cell, answer.values));
          return {
            label: field.rows?.[at]?.label as string,
            counts: choices.map(({ value }) => chosen.filter((all) => all.includes(value)).length),
          };
        }),
      };
    }
    const numbers = answered
      .flatMap(({ answer }) => answer.values[field.key])
      .filter((value): value is number => typeof value === "number");
    const average = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
    const labels =
      field.kind === "boolean"
        ? ["Yes", "No"]
        : field.kind === "choice"
          ? [
              ...(field.options ?? []).map((option) => option.label ?? option.value),
              ...(field.other ? [OTHER] : []),
            ]
          : scaleSteps(field)?.map(String);
    if (labels) {
      const counts = new Map(labels.map((label) => [label, 0]));
      let other = 0;
      const own = answered
        .flatMap(({ sent, answer }) => {
          const text = ownWords(field, answer.values);
          return text ? [{ text, sent }] : [];
        })
        .slice(0, MAX_OWN);
      // The choices themselves, not the words written beside "Other".
      for (const { answer } of answered)
        for (const text of new Set(
          given(field, answer.values).map((item) => oneText(field, item, false)),
        )) {
          const count = counts.get(text);
          if (count === undefined) other++;
          else counts.set(text, count + 1);
        }
      const bars = [...counts].map(([label, count]) => ({ label, count }));
      // Answers to a choice since removed or reworded still count.
      if (other) bars.push({ label: "Something else", count: other });
      return {
        ...base,
        kind: "bars",
        bars,
        ...(numbers.length ? { average } : {}),
        ...(own.length ? { own } : {}),
      };
    }
    if (numbers.length)
      return {
        ...base,
        kind: "numbers",
        average,
        low: numbers.reduce((a, b) => Math.min(a, b)),
        high: numbers.reduce((a, b) => Math.max(a, b)),
      };
    return {
      ...base,
      kind: "texts",
      texts: answered.slice(0, LATEST).map(({ sent, texts }) => ({ sent, text: texts.join(", ") })),
    };
  });
}

export const shortNumber = (value: number) =>
  value.toLocaleString(undefined, { maximumFractionDigits: 1 });

/** Whether this app can offer a control for every question. */
export const answerable = (form: FormModel) =>
  form.fields.length > 0 && form.fields.every((field) => questionType(field) !== undefined);
