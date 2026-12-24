// AUTHORED-BY Claude Opus 5.6
import type { validate as Validate } from "@jeswr/shacl-forms";
import { formatDay } from "@/lib/dates";
import {
  asked,
  askedSections,
  type FieldDescriptor,
  type FormModel,
  type FormValue,
  type FormValues,
  OTHER,
  otherKey,
  questionType,
  type Section,
  scaleSteps,
  storable,
} from "./questions";

/** What is typed or ticked in a form, before it is checked: one text, or the choices ticked. */
export type Inputs = Record<string, string | string[]>;

const NUMBERS = /#(integer|decimal|double|float|long|int|short|byte|.*Integer|unsigned.*)$/;
/** The value the form stores for one typed text, or the text itself when it is not one. */
function typed(field: FieldDescriptor, text: string): FormValue {
  const datatype = field.datatype ?? "";
  if (NUMBERS.test(datatype)) return Number(text);
  if (datatype.endsWith("#boolean"))
    return text === "true" ? true : text === "false" ? false : text;
  if (datatype.endsWith("#date") || datatype.endsWith("#dateTime")) return new Date(text);
  // People leave out the start of a web address.
  if (field.kind === "iri" && !/^[a-z][a-z\d+.-]*:/i.test(text)) return `https://${text}`;
  return text;
}

const given = (inputs: Inputs, key: string): string[] => {
  const value = Object.hasOwn(inputs, key) ? inputs[key] : undefined;
  return (Array.isArray(value) ? value : [value ?? ""]).map((text) => text.trim()).filter(Boolean);
};
/** The sections to show somebody who has answered this much. */
export const sectionsFor = (form: FormModel, inputs: Inputs): Section[] =>
  askedSections(form, ({ key }) => given(inputs, key));

/** The answers to store. Questions left blank, and questions that weren't asked, are left out. */
export function toValues(form: FormModel, inputs: Inputs): FormValues {
  const values: FormValues = {};
  for (const field of sectionsFor(form, inputs).flatMap((section) => section.fields)) {
    const texts = given(inputs, field.key);
    const entries = texts.map((text) => typed(field, text));
    if (entries.length)
      values[field.key] =
        field.maxCount === 1 && entries.length === 1 ? (entries[0] as FormValue) : entries;
    const [own] = given(inputs, otherKey(field));
    if (field.other && own && texts.includes(OTHER)) values[otherKey(field)] = own;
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
  validate: typeof Validate,
): Record<string, string> {
  const values = toValues(form, inputs);
  const found: Record<string, string> = {};
  const shown = sectionsFor(form, inputs);
  const { issues } = validate(storable(form), values);
  for (const { askedIf, fields } of shown)
    for (const field of fields)
      if (field.other && given(inputs, field.key).includes(OTHER) && !values[otherKey(field)])
        found[field.key] = `Write your answer beside “${OTHER}”.`;
      else if (askedIf)
        // Needing an answer in a section that can be skipped is a warning in SHACL (`storable`).
        for (const issue of issues) if (issue.key === field.key) issue.severity = "violation";
  for (const issue of issues) {
    const field = shown
      .flatMap((section) => section.fields)
      .find((item) => item.key === issue.key || (item.other && otherKey(item) === issue.key));
    if (issue.severity !== "violation" || !field || found[field.key]) continue;
    found[field.key] =
      field.message ??
      (values[field.key] === undefined ? "Please answer this question." : advice(field));
  }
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
}

const MAX_TEXT = 5_000;
const MAX_VALUES = 50;
const moment = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
export const sentText = (sent: Date | undefined) => (sent ? moment.format(sent) : "Time not known");

function oneText(field: FieldDescriptor, value: FormValue): string {
  if (value instanceof Date)
    return field.kind === "date"
      ? formatDay(value.toISOString().slice(0, 10))
      : moment.format(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return "";
  const text = String(value);
  return short(field.options?.find((option) => option.value === text)?.label ?? text);
}
const short = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);
/** What somebody wrote beside "Other", also once the question no longer offers it. */
function ownWords(field: FieldDescriptor, values: FormValues): string | undefined {
  const own = Object.hasOwn(values, otherKey(field)) && values[otherKey(field)];
  const [first] = Array.isArray(own) ? own : [own];
  return typeof first === "string" && first.trim() ? short(first) : undefined;
}
/** The questions that somebody who sent these answers was asked. */
export function askedOf(form: FormModel, values: FormValues): Set<string> {
  const was = askedSections(form, ({ key }) => {
    const value = Object.hasOwn(values, key) ? values[key] : undefined;
    return value === undefined ? [] : (Array.isArray(value) ? value : [value]).map(String);
  });
  return new Set(was.flatMap(({ fields }) => fields.map(({ key }) => key)));
}
/** The texts of one question's answer; empty when it was skipped. */
export function answerTexts(field: FieldDescriptor, values: FormValues): string[] {
  const value = Object.hasOwn(values, field.key) ? values[field.key] : undefined;
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value])
    .slice(0, MAX_VALUES)
    .map((item) => (item === OTHER ? (ownWords(field, values) ?? OTHER) : oneText(field, item)));
}

export interface Bar {
  label: string;
  count: number;
}
export type Summary = { field: FieldDescriptor; answered: number } & (
  | { kind: "bars"; bars: Bar[]; average?: number; others: string[] }
  | { kind: "numbers"; average: number; low: number; high: number }
  | { kind: "texts"; texts: { text: string; sent: Date | undefined }[] }
);
const LATEST = 5;

/** What people said, question by question. `answers` are newest first. */
export function summarise(form: FormModel, answers: readonly Answer[]): Summary[] {
  return asked(form).map((field): Summary => {
    const received = answers
      .map((answer) => ({ sent: answer.sent, texts: answerTexts(field, answer.values), answer }))
      .filter(({ texts }) => texts.length);
    const base = { field, answered: received.length };
    const numbers = received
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
      const others: string[] = [];
      for (const { texts, answer } of received) {
        const own = ownWords(field, answer.values);
        if (own) others.push(own);
        for (const text of new Set(texts.map((said) => (said === own ? OTHER : said)))) {
          const count = counts.get(text);
          if (count === undefined) other++;
          else counts.set(text, count + 1);
        }
      }
      const bars = [...counts].map(([label, count]) => ({ label, count }));
      // Answers to a choice since removed or reworded still count.
      if (other) bars.push({ label: "Something else", count: other });
      return { ...base, kind: "bars", bars, others, ...(numbers.length ? { average } : {}) };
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
      texts: received.slice(0, LATEST).map(({ sent, texts }) => ({ sent, text: texts.join(", ") })),
    };
  });
}

export const shortNumber = (value: number) =>
  value.toLocaleString(undefined, { maximumFractionDigits: 1 });

/** Whether this app can offer a control for every question. */
export const answerable = (form: FormModel) =>
  form.fields.length > 0 && form.fields.every((field) => questionType(field) !== undefined);
