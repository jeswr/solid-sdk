// AUTHORED-BY Claude Opus 5.6
/** "Did I spend more than £500 on groceries?" is "How much did I spend on groceries?" and a sum. */
import { MONTHS, WEEKDAYS } from "../calendar.js";
import type { PodAnswer } from "../items.js";
import { amountIn, type Measure, measureOf } from "../measures.js";
import { capital, clean, money } from "../phrases.js";
import { REPEATED } from "./common.js";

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
  const written = question
    .replace(/n['’]t\b/giu, " not")
    .replace(/\b(?:hit|reach(?:ed)?|managed?|made?|got|get) (?=\d[\d,]* steps\b)/iu, "do ");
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
  // Nobody counts out 10,000 steps: it is a number to reach.
  const reached = !bound && things === "steps";
  return (bound || reached) && things
    ? {
        ...base,
        ...(reached ? { bound: "at least" } : {}),
        question: `How many ${things} ${verb} ${subject}${others}`,
      }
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

interface Versus {
  readonly questions: readonly [string, string];
  /** What each side is called: "in November", "on coffee". */
  readonly names: readonly [string, string];
  /** "Did I spend more" is a question for yes or no. */
  readonly more?: boolean;
}
const TIME = `(?:(?:in|on|during|over|at|since) )?(?:the )?(?:this|last|next|yesterday|today|${MONTHS.join("|")}|${WEEKDAYS.join("|")}|week|month|year|\\d{4})\\b`;
const TIME_AT = new RegExp(`(?:^| )(?=${TIME})`, "iu");
const NAMED = new RegExp(`\\b(?:${[...MONTHS, ...WEEKDAYS].join("|")})\\b`, "gu");
const ACT = "(spend|pay|earn|receive)";
const VERSUS = [
  // "Did I spend more on groceries in November than in October?"
  new RegExp(`^(did) i ${ACT} (more|less) (?:money )?(.*?) ?than (?:i did )?(.+?)\\W*$`, "iu"),
  // "How much more did I spend in November than in October?"
  new RegExp(`^how much (more|less) did i ${ACT} (.*?) ?than (?:i did )?(.+?)\\W*$`, "iu"),
  // "Did I spend more in November or October?"
  new RegExp(`^did i ${ACT} (?:more|less) (?:money )?(.+?) or (.+?)\\W*$`, "iu"),
  // "What did I spend this month compared to last month?"
  new RegExp(
    `^(?:what|how much) did i ${ACT} (.*?),? (?:compared (?:to|with)|versus|vs\\.?|against) (.+?)\\W*$`,
    "iu",
  ),
  // "Compare my coffee spending in October and November"
  new RegExp(
    `^compare my (.*?) ?(spending|payments) (${TIME}.*?) (?:and|with|to) (.+?)\\W*$`,
    "iu",
  ),
] as const;

/** "on groceries in November" as what and when. */
function split(part: string): [thing: string, time: string] {
  const at = part.search(TIME_AT);
  // "november" is typed often enough, and its name is said back.
  const time = (at < 0 ? "" : part.slice(at).trim()).replace(NAMED, (name) => capital(name));
  const month = MONTHS.some((name) => time.toLowerCase().startsWith(name));
  return [(at < 0 ? part : part.slice(0, at)).trim(), month ? `in ${time}` : time];
}
/** "More on groceries in November than in October" is one question asked of two months. */
export function versus(question: string, today: string): Versus | undefined {
  // "More on Fridays than on Mondays" is about all of them, and each side would be one day.
  if (REPEATED.test(question)) return undefined;
  const either =
    /^(?:do|did|have|am) (?:i|we) (?:spend|spent|spending) more on (.{2,40}?),? or (?:on )?(.{2,40}?)((?: (?:this|last) (?:week|month|year))?)$|^what (?:do|did) (?:i|we) spend more on,? (.{2,40}?),? or (?:on )?(.{2,40}?)((?: (?:this|last) (?:week|month|year))?)$/iu.exec(
      question.replace(/[\s?.!]+$/u, ""),
    );
  const [one = "", two = "", during = ""] = (either ?? [])
    .slice(1)
    .filter((part) => part !== undefined);
  // "In November or October" is two times, and no two things to pay for.
  const timed = new RegExp(
    `\\b(?:in|${MONTHS.join("|")}|\\w+days?|weeks?|months?|years?)\\b`,
    "iu",
  );
  if (one && two && ![one, two].some((part) => timed.test(part))) {
    return {
      questions: [
        `How much did I spend on ${one}${during}`,
        `How much did I spend on ${two}${during}`,
      ],
      names: [`on ${one}`, `on ${two}`],
    };
  }
  const at = VERSUS.findIndex((pattern) => pattern.test(question));
  const [, ...parts] = VERSUS[at]?.exec(question) ?? [];
  if (!parts.length) return undefined;
  const [left = "", right = ""] =
    at === 4 ? [`${parts[0] ? `on ${parts[0]} ` : ""}${parts[2]}`, parts[3]] : parts.slice(-2);
  const act = at === 4 ? "spend" : at < 2 ? parts[1] : parts[0];
  const [thing, time] = split(left);
  const [other, otherTime] = split(right);
  const on = other && !/^(?:on|for|at) /iu.test(other) ? `on ${other}` : other;
  // "Than in the summer" is a time that is not read here, and no thing to pay for.
  if (/^(?:in|during|over|since|before) /iu.test(other)) return undefined;
  // "Than usual" is for the trends.
  if (/\b(?:usual|usually|normal|normally|average)\b/iu.test(right)) return undefined;
  // What only one side says goes for both.
  // In "more in January than in December", December is the one before.
  const [first, second] = [time, otherTime].map((named) =>
    MONTHS.findIndex((name) => named.toLowerCase() === `in ${name}`),
  ) as [number, number];
  const month = Number(today.slice(5, 7)) - 1;
  const ago = (named: number) => (month - named + 12) % 12;
  const earlier =
    first >= 0 && second >= 0 && ago(first) - ago(second) > 6
      ? ` ${Number(today.slice(0, 4)) - (first > month ? 1 : 0) - (second > first ? 1 : 0)}`
      : "";
  const a = [thing || on, time || otherTime] as const;
  const b = [on || thing, `${otherTime || time}${earlier}`] as const;
  const name = ([what, when]: readonly [string, string]) =>
    [...(a[0] === b[0] ? [] : [what]), ...(a[1] === b[1] ? [] : [when])].join(" ");
  const ask = ([what, when]: readonly [string, string]) =>
    `How much did I ${act} ${what} ${when}`.trim();
  return {
    questions: [ask(a), ask(b)],
    names: [name(a), name(b)],
    ...(at === 0 ? { more: parts[2]?.toLowerCase() === "more" } : {}),
  };
}

/** Both answers, with what the difference between them comes to. */
export function difference(
  { more, names }: Versus,
  ...answers: PodAnswer[]
): PodAnswer | undefined {
  const [one, two] = answers as [PodAnswer, PodAnswer];
  const [a, b] = [measureOf(one), measureOf(two)];
  if (one.unchecked || two.unchecked || !a?.exact || !b?.exact || a.currency !== b.currency)
    return undefined;
  const [first, second] = names.map((name) => clean(name, 80)) as [string, string];
  if (!first || !second) return undefined;
  const gap = Math.round((a.amount - b.amount) * 100) / 100;
  const sum = money(Math.abs(gap), a.currency ?? "");
  const verdict = more === undefined ? "" : gap && more === gap > 0 ? "Yes. " : "No. ";
  const lead = gap
    ? `${capital(first)} it was ${sum} ${gap > 0 ? "more" : "less"} than ${second}.`
    : `It was the same ${first} and ${second}.`;
  const running = /\bthis (week|month|year)\b/iu.exec(`${first} ${second}`)?.[1];
  return {
    kind: "fact",
    text: `${verdict}${lead} ${one.text} ${two.text}${running ? ` This ${running.toLowerCase()} is not over yet.` : ""}`,
    sources: [...new Set([...one.sources, ...two.sources])],
    understood: [one, two].map(({ understood }) => understood).join("; "),
  };
}

/** "Which tasks are due except the ones for the launch?" as the question and what to leave out. */
export function without(question: string): { question: string; rest: string } | undefined {
  const [, asked, rest] =
    /^(.+?),? (?:except(?: for)?|besides|apart from|aside from|other than|not counting|not including|excluding|ignoring|but not) (.+?)\W*$/iu.exec(
      question,
    ) ?? [];
  return asked && rest
    ? {
        question: `${asked}?`,
        rest: rest
          .replace(
            /^(?:(?:the )?(?:ones?|those|things?) )?(?:for|about|with|in|on|from|at|to) /iu,
            "",
          )
          .replace(/^(?:the |my )?(.+) (?:ones?|things?)$/iu, "$1"),
      }
    : undefined;
}
