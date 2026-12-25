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
import type { Period } from "./period.js";
import { capital } from "./phrases.js";
import type { Reading } from "./reading.js";
import { stemmed } from "./words.js";

const LEAD =
  /^(?:(?:and|but|ok|okay|so|then|now|no|sorry|actually|well|rather|instead|or|i mean|i meant)\b[, ]*)+/iu;
const ABOUT =
  /^(?:(?:and )?(?:what|how) about|same (?:question )?(?:for|but)|what if it(?:['’]s| is))\b[, ]*/iu;
const ASKING =
  /^(?:what|when|where|who|whose|which|why|how|did|do|does|have|has|is|are|am|was|were|can|could|will|should|show|list|find|tell|give)\b/iu;
const STEP =
  /^(?:(?:in|for|on|during) )?(?:the )?(?:(day|night|week|month|year|one) (before|after)(?: that)?|(previous|next|following|prior) (day|week|month|year|one))$|^(before|after) that$/iu;
/** "On groceries?", after "How much did I spend last month?" */
const ADDS =
  /^(?:on|for|with|from|at|in|to) (?!(?:it|that|this|what|which|whom?)\b)\S+(?: \S+){0,3}$/iu;
/** "Since the start of December?" */
const SINCE = /^(?:since|until|from|before|after) /iu;
const PREPOSITION = /^(?:on|in|at|for|to|from|with|about|by|of)\s+/iu;
/** Names of days and months, which a reading has in small letters. */
const NAMED = new RegExp(`\\b(?:${[...MONTHS, ...WEEKDAYS].join("|")})\\b`, "gu");
/** What is asked of a thing, which is not the thing: "expire" in "When does my passport expire?" */
export const DOES = stemmed(
  "expire expires due start starts end ends begin finish land arrive arrives leave open opens close closes cost costs say said last next overdue happen",
);
const MOST =
  /\b(biggest|smallest|largest|highest|lowest|longest|shortest|cheapest|dearest|busiest|quietest|first|last|next|latest|earliest|newest|oldest|most|least)\b/iu;
/** "That" and "there" only where they stand for something: not in "the tasks that are overdue". */
const PRONOUN =
  /\b(?:it|they|them|he|she|him|her|his|their)\b|\b(?:is|was|did|does|about|after|before|for|to|of|with|on|like) that\b|\b(?:that|there)$/iu;
/** "When is the review and where is it?" has what its "it" stands for. */
const WHOLE = /\S+ \S+ .*\band\b.*\b(?:it|that|they|them|he|she|him|her|his|their|there)\b/iu;
/** A time of day alone keeps the day that was asked about. */
const CLOCK =
  /^(?:(?:at|from|after|before|by|until|around|about) \d{1,2}(?:[:.]\d\d)?(?: ?[ap]m)?|\d{1,2}(?:[:.]\d\d(?: ?[ap]m)?| ?[ap]m)|(?:at |around )?(?:noon|midday|midnight))$/iu;
const AT =
  /\b(?:at|from|after|before|by|until|around|about) (?:\d{1,2}(?:[:.]\d\d)?(?: ?[ap]m)?|noon|midday|midnight)(?![\p{L}\p{N}:])/iu;
/** A part of the day, too. */
const PART = /^(?:(?:in|during) )?(?:the |that )?(morning|afternoon|evening)$/iu;
const PARTS = /\b(?:morning|afternoon|evening)\b/iu;
/** Neither a time, a person nor a thing that the question before could be asked of instead. */
const NOTHING =
  /^(?:(?:to|for|with|from) )?(?:me|mine|us|ours|you|yours|i|back|again|more|less|else|why|how|yes|no|not)$|\b(?:per|each|every|ever|average|usual|usually|altogether|total|half|ones?)\b|\bback$/iu;
/** "Phone?", after somebody's email address. */
const DETAIL =
  /^(?:(?:e-?mail|phone|mobile|home|postal)(?: (?:address|number))?|address|number|birthday|job)$/iu;
/** The word after "did I" is what was done, and no thing. */
const DONE = /\b(?:did|do|does|have|has|can|could|should|will|would) (?:\p{L}+) (\p{L}+)/gu;

export interface FollowingShape {
  /** What is left of "And what about ...?". */
  readonly rest: string;
  /** Only a time, a person or a thing: the question before is asked again of it. */
  readonly swaps: boolean;
  /** It began with "and" or "what about", so it means nothing by itself. */
  readonly leans: boolean;
  /** It may mean something in the last answer: "Where is it?" */
  readonly points: boolean;
}
/** How a question leans on the one before, or `undefined` when it stands by itself. */
export function followingShape(question: string, own: Reading): FollowingShape | undefined {
  const text = question.replace(/[?.!\s]+$/u, "").trim();
  const bare = text.replace(LEAD, "");
  const about = ABOUT.test(bare);
  const rest = bare.replace(ABOUT, "").trim();
  if (!rest || WHOLE.test(rest)) return undefined;
  const asks = ASKING.test(rest);
  const empty = !own.terms.length && !own.mentions.length;
  const short = rest.split(/\s+/u).length <= 6;
  if (
    !asks &&
    (about || bare !== text || (short && (STEP.test(rest) || (empty && !own.kind && own.period))))
  )
    return {
      rest,
      swaps: true,
      leans: about || bare !== text || SINCE.test(rest),
      points: false,
    };
  if (!asks && short && ADDS.test(rest)) return { rest, swaps: true, leans: true, points: false };
  if (DETAIL.test(rest)) return { rest, swaps: true, leans: false, points: false };
  const points =
    (!own.mentions.length && PRONOUN.test(rest.replace(/\b(?:is|are|was|were) there\b/giu, " "))) ||
    (empty && !own.kind && !own.period);
  return points ? { rest, swaps: false, leans: false, points } : undefined;
}

/** A question that was put together, as somebody would write it. */
export const written = (question: string): string =>
  capital(question.replace(/\s+/gu, " ").replace(NAMED, capital));

interface Step {
  /** The first day of the time that was meant. */
  readonly from: string;
  /** It in words that a question can have: as people say it, and with its year. */
  readonly said: readonly [string, string];
}
/** Far from every date, so that a date is written with its year. */
const LONG_AGO = "1000-01-01";
/** The time that "the month before" steps to. */
function stepped(rest: string, { period }: Reading, { today }: Calendar): Step | undefined {
  const [, unitA, wayA, wayB, unitB, wayC] = STEP.exec(rest) ?? [];
  const way = (wayA ?? wayB ?? wayC)?.toLowerCase();
  const from = period?.from;
  if (!way || !from) return undefined;
  const length = daysBetween(from, period.to ?? from) + 1;
  const said = (unitA ?? unitB)?.toLowerCase();
  const unit =
    said && said !== "one"
      ? said.replace("night", "day")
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
  const both = (start: string, write: (from: string) => string): Step => ({
    from: start,
    said: [write(today), write(LONG_AGO)],
  });
  if (unit === "day") {
    const day = addDays(from, step);
    return both(day, (near) => `on ${dateText(day, near)}`);
  }
  if (unit === "week") {
    const start = addDays(startOfWeek(from), 7 * step);
    return both(
      start,
      (near) => `from ${dateText(start, near)} to ${dateText(addDays(start, 6), near)}`,
    );
  }
  if (unit === "month") {
    const month = startOfMonth(from, step);
    const year = month.slice(0, 4);
    return both(
      month,
      (near) => `in ${monthName(month)}${near.startsWith(year) ? "" : ` ${year}`}`,
    );
  }
  const year = Number(from.slice(0, 4)) + step;
  return unit === "year" ? both(`${year}-01-01`, () => `in ${year}`) : undefined;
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

const withoutTimes = ({ taken, full }: Reading) =>
  taken.reduceRight((text, [start, end]) => text.slice(0, start) + text.slice(end), full);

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
  periodOf: (question: string) => Period | undefined,
): string[] {
  const asked = question.replace(/[?.!\s]+$/u, "");
  if (NOTHING.test(rest) && !STEP.test(rest)) return [];
  if (CLOCK.test(rest)) {
    const at = /^\d/u.test(rest) ? `at ${rest}` : rest;
    if (AT.test(asked)) return [asked.replace(AT, at)];
    return before.period ? [`${asked} ${at}`] : [];
  }
  // "Next week" is counted from today, and "the next week" from the one that was asked about.
  const counted = own.period && /^(?:(?:in|for|on) )?(?:next|previous|last|this)\b/iu.test(rest);
  const year = /^(?:(?:in|for) )?((?:19|20)\d{2})$/u.exec(rest)?.[1];
  const part = PART.exec(rest)?.[1];
  if (part) {
    if (PARTS.test(asked)) return [asked.replace(PARTS, part)];
    return before.period && before.period.from === before.period.to ? [`${asked} ${part}`] : [];
  }
  const move = counted ? undefined : stepped(rest, before, calendar);
  // "The next one" of something that has no time to step from.
  if (!move && !counted && STEP.test(rest)) return [];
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
    (year ? `in ${year}` : move?.said[0]) ??
    (times && (month || /^\d/u.test(times)) ? `${single ? "on" : "in"} ${times}` : times);
  const [mention] = own.mentions;
  // What is left when the time is taken out of it: "transport" of "transport in October".
  const thing =
    year || move
      ? ""
      : own.taken
          .reduce((text, [start, end]) => swap(text, own.full.slice(start, end), "") ?? text, rest)
          .replace(/\s+/gu, " ")
          .trim();
  const timed = (time: string): string | undefined => {
    const spans = before.taken.map(([start, end]) => before.full.slice(start, end).trim());
    // The "on" of "the most on last month" is not part of the time.
    const [first, ...others] = spans.map((span) =>
      span.replace(/^on (?=(?:this|last|next|today|yesterday)\b)/u, ""),
    );
    // "How did I sleep last night?" has a time that is no period of the calendar.
    const there = first ?? (/\blast night\b(?! shift)/iu.test(asked) ? "last night" : undefined);
    const changed = there && swap(asked, there, time, true);
    // Never ask of two times at once.
    if (!changed && before.period) return undefined;
    let result = changed || `${asked} ${time}`;
    for (const other of others) result = swap(result, other, "") ?? result;
    return result.replace(/\s+/gu, " ").trim();
  };
  let result = time ? timed(time) : asked;
  if (!result) return [];
  if (move) {
    // "In October" is the last one after "did I spend", and may be the next one elsewhere.
    const sure = move.said.map(timed).find((whole) => whole && periodOf(whole)?.from === move.from);
    return sure ? [sure] : [];
  }
  // It has to be read as the time that was said, and no longer as the one before.
  const is = time ? periodOf(result) : undefined;
  if (time && (!is || (is.from === before.period?.from && is.from !== own.period?.from))) return [];
  // "And the smallest?", after "What was my biggest payment?".
  const most = MOST.exec(thing)?.[1];
  const than = MOST.exec(withoutTimes(before))?.[1];
  if (most && than && own.terms.length < 2) {
    const other = swap(result, than, most);
    if (other) return [other];
  }
  if (!thing) return time ? [result] : [];
  // "And spent?" is another thing to ask, and not another thing to ask it of.
  if (
    !mention &&
    own.terms.length &&
    own.terms.every((term) => ignored.has(term) || DOES.has(term))
  )
    return [];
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
  // A name takes the place of a name, also of somebody who is in no address book.
  if (/^(?:\p{L}+ )?\p{Lu}/u.test(thing.replace(PREPOSITION, "")) && !mention) {
    const named = [...result.matchAll(/(?<=\s)\p{Lu}[\p{L}\p{N}-]+(?: \p{Lu}[\p{L}\p{N}-]+)*/gu)]
      .map(([name]) => name)
      .filter((name) => name.toLowerCase().search(NAMED) < 0 && name !== "I");
    if (named.length > 1) return [];
    const whole =
      named[0] && swap(result, named[0], thing.replace(PREPOSITION, "").replace(/['’]s$/u, ""));
    if (whole) return [whole];
  }
  const done = new Set([...before.full.matchAll(DONE)].map(([, word]) => word));
  const names = new Set(before.mentions.flatMap(({ stems }) => stems));
  // Two words, and the second says nothing by itself.
  result = result.replace(/\beating out\b/iu, "eating");
  const things = before.said.filter(
    ({ term, word }) =>
      !done.has(word.toLowerCase()) &&
      before.subject.includes(term) &&
      !ignored.has(term) &&
      !DOES.has(term) &&
      !names.has(term),
  );
  // The words together where they stand together, and then only the last of them.
  if (things.length) {
    const whole = swap(result, things.map(({ word }) => word).join(" "), thing);
    // After "Is swimming cancelled?", "And the MOT?" is no "Is the MOT?".
    const last = things.at(-1)?.word ?? "";
    const bare =
      things.length > 1 &&
      ((/^(?:is|are|was|were|has|have)\b/iu.test(result) &&
        /^(?:cancell?ed|moved|postponed|rescheduled|booked|fixed|done|paid|finished|sorted|off|full|busy|free|open|closed|broken|late|ready)$/iu.test(
          last,
        )) ||
        /^(?:is|are|was|were|has|have|did|will) (.+)$/iu
          .exec(whole?.replace(/[\s?.!,]+$/u, "") ?? "")?.[1]
          ?.replace(/^(?:the|my|our|an?) /iu, "") === thing.replace(/^(?:the|my|our|an?) /iu, ""));
    if (bare) {
      const before = things.slice(0, -1).map(({ word }) => word);
      const kept = swap(result, before.join(" "), thing);
      return kept ? [kept] : [];
    }
    tries.push(whole);
    tries.push(swap(result, things.at(-1)?.word as string, thing));
  } else if (kind && person)
    tries.push(swap(result, kind.word, thing.replace(/^(?:his|her|their)\s+/iu, "")));
  else tries.push(`${result} ${PREPOSITION.test(thing) ? thing : `on ${thing}`}`);
  return [...new Set(tries.flatMap((one) => (one ? [one.replace(/\s+/gu, " ").trim()] : [])))];
}
