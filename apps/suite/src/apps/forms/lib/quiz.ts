// AUTHORED-BY Claude Opus 5.6
import { type Answer, askedOf } from "./answers";
import {
  asked,
  type FieldDescriptor,
  type FormModel,
  type FormValue,
  type FormValues,
  rightAnswers,
  worthOf,
} from "./questions";

/** Capital letters, accents typed in another way and extra spaces don't make an answer wrong. */
const plain = (text: string) =>
  text.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en");

function same(field: FieldDescriptor, value: FormValue, right: string): boolean {
  if (typeof value === "number") return value === Number(right);
  if (value instanceof Date) return value.toISOString().slice(0, 10) === right;
  if (field.kind === "text") return typeof value === "string" && plain(value) === plain(right);
  return String(value) === right;
}

export interface Marked {
  field: FieldDescriptor;
  right: boolean;
  got: number;
  of: number;
}
/** Whether a question was answered right. Someone who ticks several has to tick every right one. */
function mark(field: FieldDescriptor, values: FormValues): Marked {
  const value = Object.hasOwn(values, field.key) ? values[field.key] : undefined;
  const given = value === undefined ? [] : Array.isArray(value) ? value : [value];
  const answers = rightAnswers(field);
  const isRight = (one: FormValue) => answers.some((answer) => same(field, one, answer));
  const several = field.kind === "choice" && field.maxCount !== 1;
  const right =
    given.length > 0 &&
    given.every(isRight) &&
    (!several || answers.every((answer) => given.some((one) => same(field, one, answer))));
  const of = worthOf(field);
  return { field, right, got: right ? of : 0, of };
}

export interface Score {
  got: number;
  of: number;
  questions: Marked[];
}
/**
 * The marks for one set of answers, or undefined when nothing in them is marked. Sections that the
 * person was never shown don't count against them.
 */
export function score(form: FormModel, values: FormValues): Score | undefined {
  if (!form.quiz) return undefined;
  const shown = askedOf(form, values);
  const questions = asked(form)
    .filter((field) => shown.has(field.key) && worthOf(field))
    .map((field) => mark(field, values));
  if (!questions.length) return undefined;
  const sum = (all: number[]) => all.reduce((a, b) => a + b, 0);
  return {
    got: sum(questions.map(({ got }) => got)),
    of: sum(questions.map(({ of }) => of)),
    questions,
  };
}

export interface Scores {
  /** The most that anyone could get: people can be asked different questions. */
  of: number;
  average: number;
  low: number;
  high: number;
  /** How many people answered each question right, by its key. */
  right: Map<string, number>;
}
export function scores(form: FormModel, answers: readonly Answer[]): Scores | undefined {
  const all = answers.flatMap(({ values }) => score(form, values) ?? []);
  if (!all.length) return undefined;
  const right = new Map<string, number>();
  for (const { field, right: is } of all.flatMap(({ questions }) => questions))
    right.set(field.key, (right.get(field.key) ?? 0) + (is ? 1 : 0));
  const got = all.map((one) => one.got);
  return {
    of: all.reduce((most, one) => Math.max(most, one.of), 0),
    average: got.reduce((a, b) => a + b, 0) / got.length,
    low: got.reduce((a, b) => Math.min(a, b)),
    high: got.reduce((a, b) => Math.max(a, b)),
    right,
  };
}
export const marksText = (marks: number) => `${marks} ${marks === 1 ? "mark" : "marks"}`;
