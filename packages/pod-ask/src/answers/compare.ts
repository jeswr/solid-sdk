// AUTHORED-BY Claude Opus 5.6
/** "Did I spend more than £500 on groceries?" is "How much did I spend on groceries?" and a sum. */
import type { PodAnswer } from "../items.js";
import { amountIn, type Measure, measureOf } from "../measures.js";
import { capital, money } from "../phrases.js";

const NUMBERS =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(
    " ",
  );
const NUMBER = `[£$€]?\\d[\\d,]*(?:\\.\\d+)?(?: (?:pounds|quid|euros|dollars|gbp|eur|usd)\\b)?|(?:${NUMBERS.join("|")})\\b`;
const BOUND =
  "more than|over|above|less than|fewer than|under|below|at least|at most|no more than|exactly";
const ASKED = new RegExp(
  `^(did|do|does|have|has) (?!.*\\bnot\\b)(.+?) (?:(${BOUND}) )?(${NUMBER})(?=\\W|$)(.*)$`,
  "iu",
);
const PRICED = new RegExp(`^(is|are|was|were) (.+?) (?:(${BOUND}) )?(${NUMBER})\\W*$`, "iu");
const PAYING = /\b(?:spen[dt]|pay|paid|costs?|earn(?:ed)?|receive[d]?|got|have|saved?)$/iu;

interface Comparison {
  /** The question for the number itself. */
  readonly question: string;
  readonly bound: string;
  readonly amount: number;
  readonly currency?: string;
}
export function comparison(question: string): Comparison | undefined {
  const written = question.replace(/n['’]t\b/giu, " not");
  const [, , , , price] = PRICED.exec(written) ?? [];
  const match = (price && amountIn(price) ? PRICED : ASKED).exec(written);
  if (!match) return undefined;
  const [, verb = "", subject = "", bound = "", number = "", rest = ""] = match;
  const priced = amountIn(number);
  const word = NUMBERS.indexOf(number.toLowerCase());
  const amount = priced?.amount ?? (word < 0 ? Number(number.replaceAll(",", "")) : word);
  const base = { bound: bound.toLowerCase(), amount, ...(priced ?? {}) };
  if (match.length === 5) return { ...base, question: `How much ${verb} ${subject}?` };
  // "More than 500 on groceries" is money, and "more than ten tasks" is a number of them.
  if (priced || (bound && /\b(?:spen[dt]|pay|paid|costs?|earn(?:ed)?)$/iu.test(subject)))
    return PAYING.test(subject)
      ? { ...base, question: `How much ${verb} ${subject}${rest}` }
      : undefined;
  const [, things, others = ""] = /^ ((?:[\w-]+ ){0,2}?[\w-]+s)\b(.*)$/iu.exec(rest) ?? [];
  if (bound && amount === 1 && !things) {
    const [, thing, more = ""] = /^ ([a-z]+)\b(.*)$/iu.exec(rest) ?? [];
    return thing
      ? { ...base, question: `How many ${thing}s ${verb} ${subject}${more}` }
      : undefined;
  }
  return bound && things
    ? { ...base, question: `How many ${things} ${verb} ${subject}${others}` }
    : undefined;
}

function holds(bound: string, amount: number, limit: number): boolean {
  if (/^(?:more|over|above)/u.test(bound)) return amount > limit;
  if (/^(?:less|fewer|under|below)/u.test(bound)) return amount < limit;
  if (bound === "at least") return amount >= limit;
  if (bound === "at most" || bound === "no more than") return amount <= limit;
  return amount === limit;
}

/** The answer to the question for the number, with what the comparison comes to. */
export function compared(
  { bound, amount: limit, currency }: Comparison,
  answer: PodAnswer,
): PodAnswer | undefined {
  if (answer.unchecked) return undefined;
  if (answer.kind === "not-found") return answer;
  const measure: Measure | undefined = measureOf(answer);
  if (!measure || (currency && measure.currency !== currency)) return undefined;
  const { amount, exact } = measure;
  const written = measure.currency ? money(limit, measure.currency) : String(limit);
  const relation = amount > limit ? "more than" : amount < limit ? "less than" : "exactly";
  const right = holds(bound, amount, limit);
  const text = /[.!?…]$/u.test(answer.text) ? answer.text : `${answer.text}.`;
  return {
    ...answer,
    kind: exact ? "fact" : answer.kind,
    text:
      exact && (bound || right)
        ? `${right ? "Yes" : "No"}. ${text}`
        : `${text} That is ${relation} ${written}.`,
    understood: `${capital(answer.understood ?? "The number")}, compared with ${written}`,
  };
}
