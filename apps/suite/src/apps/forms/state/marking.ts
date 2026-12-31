// AUTHORED-BY GPT-6.3 Astra
import type { Answer } from "../lib/answers";
import { sameAward } from "../lib/data/reviews";
import type { FormModel } from "../lib/questions";
import { type Award, assessment, type Marked, withAwards } from "../lib/quiz";

export type Entries = ReadonlyMap<string, string>;
export interface MarkInput {
  question: Marked;
  automatic: Marked;
  value: string;
  invalid: boolean;
}

/** An empty box means no hand mark. A zero is a decision in its own right. */
export function recorded({ award, of }: Marked) {
  return award?.of === of ? String(award.got) : "";
}

/** Recalculate from the key and the author's entries every time, so clearing
 * a mark restores the current automatic result. Only send changed questions. */
export function planMarks(form: FormModel, answer: Answer, entries: Entries) {
  const original = assessment(form, answer.values);
  const key = assessment(form, withAwards(answer.values, new Map()));
  if (!original || !key) throw new Error("Choose a marked question.");
  const changes = new Map<string, number | null>();
  const undo = new Map<string, string>();
  const inputs = new Map<string, MarkInput>();
  const awards = new Map<string, Award>();
  let invalid = false;
  for (const [at, question] of original.questions.entries()) {
    const {
      field: { path },
      award,
      of,
    } = question;
    const text = recorded(question);
    const value = entries.get(path) ?? text;
    const bad = !!value && (!/^\d{1,3}$/.test(value) || Number(value) > of);
    invalid ||= bad;
    inputs.set(path, { question, automatic: key.questions[at] as Marked, value, invalid: bad });
    if (award) awards.set(path, award);
    if (bad || !entries.has(path)) continue;
    const desired = value ? { got: Number(value), of } : undefined;
    if (sameAward(award, desired)) continue;
    changes.set(path, desired?.got ?? null);
    undo.set(path, text);
    if (desired) awards.set(path, desired);
    else awards.delete(path);
  }
  return {
    changes,
    inputs,
    invalid,
    undo,
    result: assessment(form, withAwards(answer.values, awards)) as NonNullable<typeof original>,
  };
}

/** A conflicting save still incorporates the other reviewer's work on
 * untouched questions. Only overlapping decisions need a choice. */
export function disputed(plan: ReturnType<typeof planMarks>, form: FormModel, latest: Answer) {
  const conflicts = new Set<string>();
  const theirs = assessment(form, latest.values);
  if (!theirs) throw new Error("These marks are no longer available.");
  for (const {
    field: { path },
    award,
    of,
  } of theirs.questions) {
    const got = plan.changes.get(path);
    if (got === undefined || sameAward(award, plan.inputs.get(path)?.question.award)) continue;
    if (!sameAward(award, got === null ? undefined : { got, of })) conflicts.add(path);
  }
  return conflicts;
}
