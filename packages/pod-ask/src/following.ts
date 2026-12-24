// AUTHORED-BY Claude Opus 5.6
/**
 * A question that leans on the one before it: "And the month before?", "What about transport?",
 * "How about Bob?". It is written out as a whole question, which is then answered like any other
 * and is shown to the reader, so a wrong guess at what was meant can be seen.
 */
import {
  addDays,
  type Calendar,
  dateText,
  daysBetween,
  MONTHS,
  monthName,
  startOfMonth,
  startOfWeek,
  WEEKDAYS,
} from "./calendar.js";
import { capital } from "./phrases.js";
import type { Reading } from "./reading.js";
import { stemmed } from "./words.js";

const LEAD = /^(?:(?:and|but|ok|okay|so|then|now)\b[, ]*)+/iu;
const ABOUT =
  /^(?:(?:and )?(?:what|how) about|same (?:question )?(?:for|but)|what if it(?:['’]s| is))\b[, ]*/iu;
const ASKING =
  /^(?:what|when|where|who|whose|which|why|how|did|do|does|have|has|is|are|am|was|were|can|could|will|should|show|list|find|tell|give)\b/iu;
const STEP =
  /^(?:(?:in|for|on|during) )?(?:the )?(?:(day|week|month|year|one) (before|after)(?: that)?|(previous|next|following|prior) (day|week|month|year|one))$|^(before|after) that$/iu;
const PREPOSITION = /^(?:on|in|at|for|to|from|with|about|by|of)\s+/iu;
/** Names of days and months, which a reading has in small letters. */
const NAMED = new RegExp(`\\b(?:${[...MONTHS, ...WEEKDAYS].join("|")})\\b`, "gu");
/** What is asked of a thing, which is not the thing: "expire" in "When does my passport expire?" */
export const DOES = stemmed(
  "expire expires due start starts end ends begin finish land arrive arrives leave open opens close closes cost costs say said last next overdue happen",
);
const MOST =
  /\b(biggest|smallest|largest|highest|lowest|longest|shortest|cheapest|dearest|busiest|quietest|first|last|next|latest|earliest|newest|oldest|most|least)\b/iu;
const PRONOUN = /\b(?:it|that|they|them|he|she|him|her|his|their|there)\b/iu;

export interface FollowingShape {
  /** What is left of "And what about ...?". */
  readonly rest: string;
  /** Only a time, a person or a thing: the question before is asked again of it. */
  readonly swaps: boolean;
  /** It may mean something in the last answer: "Where is it?" */
  readonly points: boolean;
}
/** How a question leans on the one before, or `undefined` when it stands by itself. */
export function followingShape(question: string, own: Reading): FollowingShape | undefined {
  const text = question.replace(/[?.!\s]+$/u, "").trim();
  const bare = text.replace(LEAD, "");
  const about = ABOUT.test(bare);
  const rest = bare.replace(ABOUT, "").trim();
  if (!rest) return undefined;
  const asks = ASKING.test(rest);
  const empty = !own.terms.length && !own.mentions.length;
  const short = rest.split(/\s+/u).length <= 6;
  if (!asks && (about || bare !== text || (short && (STEP.test(rest) || (empty && own.period)))))
    return { rest, swaps: true, points: false };
  const points =
    (!own.mentions.length && PRONOUN.test(rest.replace(/\b(?:is|are|was|were) there\b/giu, " "))) ||
    (empty && !own.period);
  return points ? { rest, swaps: false, points } : undefined;
}

/** A question that was put together, as somebody would write it. */
export const written = (question: string): string =>
  capital(question.replace(/\s+/gu, " ").replace(NAMED, capital));

/** The time that "the month before" steps to, in words that a question can have. */
function stepped(rest: string, { period }: Reading, { today }: Calendar): string | undefined {
  const [, unitA, wayA, wayB, unitB, wayC] = STEP.exec(rest) ?? [];
  const way = (wayA ?? wayB ?? wayC)?.toLowerCase();
  if (!way) return undefined;
  const from = period?.from ?? today;
  const length = daysBetween(from, period?.to ?? from) + 1;
  const said = (unitA ?? unitB)?.toLowerCase();
  const unit =
    said && said !== "one"
      ? said
      : length === 1
        ? "day"
        : length === 7
          ? "week"
          : length > 27 && length < 32
            ? "month"
            : length > 364
              ? "year"
              : "";
  const step = way === "after" || way === "next" || way === "following" ? 1 : -1;
  const year = (day: string) =>
    day.slice(0, 4) === today.slice(0, 4) ? "" : ` ${day.slice(0, 4)}`;
  if (unit === "day") return `on ${dateText(addDays(from, step), today)}`;
  if (unit === "week") {
    const start = addDays(startOfWeek(from), 7 * step);
    return `from ${dateText(start, today)} to ${dateText(addDays(start, 6), today)}`;
  }
  if (unit === "month") {
    const month = startOfMonth(from, step);
    return `in ${monthName(month)}${year(month)}`;
  }
  return unit === "year" ? `in ${Number(from.slice(0, 4)) + step}` : undefined;
}

const escaped = (text: string) => text.replace(/[^\p{L}\p{N}\s]/gu, ".").replace(/\s+/gu, "\\s+");
/** `question` with some of its words changed. The words come from its lower-case reading. */
function swap(question: string, words: string, by: string, isTime = false): string | undefined {
  const found = new RegExp(`(?<![\\p{L}\\p{N}])${escaped(words)}(?![\\p{L}\\p{N}])`, "iu").exec(
    question,
  );
  if (!found) return undefined;
  const before = question.slice(0, found.index);
  // "What is on tomorrow?" becomes "What is on Friday?", with one "on".
  if (isTime && /\bon $/iu.test(before) && /^on /u.test(by))
    return `${before}${by.slice(3)}${question.slice(found.index + found[0].length)}`;
  // "What is on Saturday?" becomes "What is on next week?", which still needs its "on".
  if (isTime && /^what(?:['’]s| (?:is|was)) $/iu.test(before) && !/^on /u.test(by))
    return `${before}on ${by}${question.slice(found.index + found[0].length)}`;
  // "The most on last month" becomes "the most on in October".
  if (isTime) return `${before}${by}${question.slice(found.index + found[0].length)}`;
  const bare = /\b(?:on|in|at|for|to|from|with|about|by|of) $/iu.test(before)
    ? by.replace(PREPOSITION, "")
    : by;
  // "My passport" and "my driving licence" have one "my" between them.
  const put = /(?:\b(?:my|the|our)|['’]s) $/iu.test(before)
    ? bare.replace(/^(?:my|the|our|his|her|their|its)\s+/iu, "")
    : bare;
  return `${before}${put}${question.slice(found.index + found[0].length)}`;
}

/**
 * The question before, asked of another time, person or thing. `ignored` are words of it that say
 * what is asked, such as "spend", and not what about.
 */
export function swapped(
  { rest }: FollowingShape,
  own: Reading,
  question: string,
  before: Reading,
  calendar: Calendar,
  ignored: ReadonlySet<string>,
): string[] {
  const asked = question.replace(/[?.!\s]+$/u, "");
  // "Next week" is counted from today, and "the next week" from the one that was asked about.
  const counted = own.period && /^(?:(?:in|for|on) )?(?:next|previous|last|this)\b/iu.test(rest);
  const year = /^(?:(?:in|for) )?((?:19|20)\d{2})$/u.exec(rest)?.[1];
  const step = year ? `in ${year}` : counted ? undefined : stepped(rest, before, calendar);
  const times = own.taken
    .map(([start, end]) => own.full.slice(start, end).trim())
    .join(" ")
    .replace(NAMED, capital);
  const month =
    own.period &&
    /^(?:\p{L}+)(?: \d{4})?$/u.test(times) &&
    !/^(?:today|tomorrow|yesterday|tonight)/u.test(times);
  const single = own.period?.from === own.period?.to;
  const time =
    step ?? (times && (month || /^\d/u.test(times)) ? `${single ? "on" : "in"} ${times}` : times);
  const [mention] = own.mentions;
  // What is left when the time is taken out of it: "transport" of "transport in October".
  const thing = step
    ? ""
    : own.taken
        .reduce((text, [start, end]) => swap(text, own.full.slice(start, end), "") ?? text, rest)
        .replace(/\s+/gu, " ")
        .trim();
  let result = asked;
  if (time) {
    const spans = before.taken.map(([start, end]) => before.full.slice(start, end).trim());
    // The "on" of "the most on last month" is not part of the time.
    const [first, ...others] = spans.map((span) =>
      span.replace(/^on (?=(?:this|last|next|today|yesterday)\b)/u, ""),
    );
    result = (first && swap(result, first, time, true)) ?? `${result} ${time}`;
    for (const other of others) result = swap(result, other, "") ?? result;
  }
  // "And the smallest?", after "What was my biggest payment?".
  const most = MOST.exec(rest)?.[1];
  const than = MOST.exec(before.full)?.[1];
  if (most && than && own.terms.length < 2) {
    const other = swap(result, than, most);
    if (other) return [other];
  }
  if (!thing) return time ? [result.replace(/\s+/gu, " ")] : [];
  const tries: (string | undefined)[] = [];
  // "And tasks?", after a question about notes.
  const [kind] = before.kind ? before.said : [];
  const other =
    kind && own.kind && own.terms.length <= 1 && !mention && swap(result, kind.word, thing);
  if (other) return [other];
  const [person] = before.mentions;
  if (mention && person) {
    const owns = new RegExp(`${escaped(person.said)}['’]s\\b`, "iu").test(result);
    const named = thing.replace(PREPOSITION, "");
    tries.push(
      swap(
        result,
        owns ? `${person.said.replace(/['’]s$/u, "")}'s` : person.said,
        owns && !/['’]s$/u.test(named) ? `${named}'s` : named,
      ),
    );
    if (!own.terms.length) return tries.flatMap((one) => one ?? []);
  }
  const names = new Set(before.mentions.flatMap(({ stems }) => stems));
  const things = before.said.filter(
    ({ term }) =>
      before.subject.includes(term) && !ignored.has(term) && !DOES.has(term) && !names.has(term),
  );
  // The words together where they stand together, and then only the last of them.
  if (things.length) {
    tries.push(swap(result, things.map(({ word }) => word).join(" "), thing));
    tries.push(swap(result, things.at(-1)?.word as string, thing));
  } else if (kind && person)
    tries.push(swap(result, kind.word, thing.replace(/^(?:his|her|their)\s+/iu, "")));
  else tries.push(`${result} ${PREPOSITION.test(thing) ? thing : `on ${thing}`}`);
  return [...new Set(tries.flatMap((one) => (one ? [one.replace(/\s+/gu, " ").trim()] : [])))];
}
