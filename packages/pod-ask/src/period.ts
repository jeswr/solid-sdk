// AUTHORED-BY Claude Opus 5.6
/** Finds the time that a question is about and takes its words out of the question. */
import {
  addDays,
  type Calendar,
  daySpan,
  daysBetween,
  endOfMonth,
  isDay,
  longDay,
  MONTHS,
  monthName,
  startOfMonth,
  startOfWeek,
  WEEKDAYS,
  weekday,
} from "./calendar.js";

export interface Period {
  /** Inclusive ISO days. A missing side is open. */
  from?: string;
  to?: string;
  /** Local "HH:MM" bounds within a single day, for "this evening". */
  fromTime?: string;
  toTime?: string;
  /** With its preposition: "today, Wednesday 23 December", "in December", "since 1 December". */
  label: string;
}

const NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fourteen: 14,
  few: 4,
  couple: 2,
  "couple of": 2,
  "a few": 4,
  "a couple of": 2,
};
const COUNT = `(\\d{1,3}|a few|a couple of|couple of|${Object.keys(NUMBERS)
  .filter((word) => !word.includes(" "))
  .join("|")})`;
const count = (word: string) => NUMBERS[word] ?? Number(word);
const DAY_WORDS = `${WEEKDAYS.join("|")}|mon|tues?|weds?|thurs?|thu|fri|sat|sun`;
const MONTH_WORDS = `${MONTHS.join("|")}|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec`;
const monthIndex = (word: string) => MONTHS.findIndex((name) => name.startsWith(word.slice(0, 3)));
const dayIndex = (word: string) => WEEKDAYS.findIndex((name) => name.startsWith(word.slice(0, 3)));
const PART: Record<string, [from: string, to: string]> = {
  morning: ["00:00", "11:59"],
  afternoon: ["12:00", "17:59"],
  evening: ["17:00", "23:59"],
  night: ["17:00", "23:59"],
};

interface Found extends Period {
  start: number;
  end: number;
}
type Rule = readonly [
  RegExp,
  (match: RegExpExecArray) => Omit<Period, "label"> & { label?: string },
];

/** Named days and spans, longest wording first. `past` decides an unqualified weekday or month. */
function rules(calendar: Calendar, past: boolean): Rule[] {
  const { today } = calendar;
  const day = (value: string) => ({ from: value, to: value });
  const week = (offset: number) => {
    const from = addDays(startOfWeek(today), offset * 7);
    return { from, to: addDays(from, 6) };
  };
  const month = (offset: number) => {
    const from = startOfMonth(today, offset);
    return { from, to: endOfMonth(from) };
  };
  const weekend = (offset: number) => {
    // On a Sunday, "this weekend" is still the one that Saturday began.
    const saturday = addDays(startOfWeek(today), 5 + offset * 7);
    return { from: saturday, to: addDays(saturday, 1) };
  };
  const inMonth = (index: number, year?: string, which = "") => {
    const current = Number(today.slice(5, 7)) - 1;
    let target = year ? Number(year) : Number(today.slice(0, 4));
    if (!year) {
      const passed = past || which === "last";
      if (passed && (index > current || (which === "last" && index === current))) target -= 1;
      if (!passed && (index < current || (which === "next" && index === current))) target += 1;
    }
    const from = `${target}-${String(index + 1).padStart(2, "0")}-01`;
    return { from, to: endOfMonth(from) };
  };
  const dated = (
    dayOfMonth: string,
    index: number,
    year?: string,
  ): { from?: string; to?: string } => {
    const make = (target: number) =>
      `${target}-${String(index + 1).padStart(2, "0")}-${dayOfMonth.padStart(2, "0")}`;
    const thisYear = Number(today.slice(0, 4));
    if (year) return isDay(make(Number(year))) ? day(make(Number(year))) : {};
    const options = [thisYear - 1, thisYear, thisYear + 1].map(make).filter(isDay);
    // Without a year: the coming one, or the one just gone when the question is about the past.
    const pick = past
      ? options.findLast((option) => option <= today)
      : (options.find((option) => option >= today) ?? options.at(-1));
    return pick ? day(pick) : {};
  };
  const named = (word: string, which = "") => {
    const target = dayIndex(word);
    const ahead = (target - weekday(today) + 7) % 7;
    if (which === "last" || (past && which !== "next" && which !== "this"))
      return day(addDays(today, ahead === 0 ? (which === "last" ? -7 : 0) : ahead - 7));
    // "Next Friday" is the one in next week; a plain "Friday" is the coming one.
    if (which === "next") return day(addDays(startOfWeek(today), 7 + target));
    return day(addDays(today, ahead));
  };
  return [
    [
      new RegExp(
        `\\b(?:between |from )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: and | to | until |-)(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTH_WORDS})\\b(?:,? (\\d{4})\\b)?`,
        "gu",
      ),
      ([, first, last, name, year]) => {
        const to = dated(last as string, monthIndex(name as string), year).to;
        const from = `${to?.slice(0, 8)}${(first as string).padStart(2, "0")}`;
        return to && isDay(from) && from < to ? { from, to } : {};
      },
    ],
    [/\bthe day after tomorrow\b|\bday after tomorrow\b/gu, () => day(addDays(today, 2))],
    [/\bthe day before yesterday\b|\bday before yesterday\b/gu, () => day(addDays(today, -2))],
    [
      /\b(today|tomorrow|yesterday)(?: (morning|afternoon|evening|night))?\b/gu,
      ([, name, part]) => {
        const at = addDays(today, name === "today" ? 0 : name === "tomorrow" ? 1 : -1);
        const [fromTime, toTime] = PART[part ?? ""] ?? [];
        return {
          ...day(at),
          ...(fromTime && toTime ? { fromTime, toTime, label: `${name} ${part}` } : {}),
          ...(part ? {} : { label: `${name}, ${longDay(at, today)}` }),
        };
      },
    ],
    [
      /\btonight\b|\bthis (morning|afternoon|evening)\b/gu,
      ([, part]) => {
        const [fromTime, toTime] = PART[part ?? "evening"] as [string, string];
        return { ...day(today), fromTime, toTime, label: part ? `this ${part}` : "this evening" };
      },
    ],
    [
      new RegExp(
        `\\b(?:in |over |within |during |for )?(?:the )?(?:next|coming|following) ${COUNT} (days?|weeks?|months?)\\b`,
        "gu",
      ),
      ([, amount, unit]) => ahead(today, count(amount as string), unit as string),
    ],
    [
      new RegExp(
        `\\b(?:in |over |within |during |for )?(?:the )?(?:last|past|previous) ${COUNT} (days?|weeks?|months?)\\b`,
        "gu",
      ),
      ([, amount, unit]) => behind(today, count(amount as string), unit as string),
    ],
    [
      new RegExp(`\\bin ${COUNT} (days?|weeks?)(?: time)?\\b`, "gu"),
      ([, amount, unit]) =>
        day(addDays(today, count(amount as string) * (unit?.startsWith("week") ? 7 : 1))),
    ],
    [
      new RegExp(`\\b${COUNT} (days?|weeks?) ago\\b`, "gu"),
      ([, amount, unit]) =>
        day(addDays(today, -count(amount as string) * (unit?.startsWith("week") ? 7 : 1))),
    ],
    [/\b(?:over|in) the (?:coming|next) week\b/gu, () => ahead(today, 7, "days")],
    [/\b(?:over|in) the past week\b/gu, () => behind(today, 7, "days")],
    [/\b(?:over|in) the past month\b/gu, () => behind(today, 1, "month")],
    [
      /\b(?:in the |in |over |on |at |during |for )?(this|next|last|the) (week|weekend|month|year)\b/gu,
      ([, which, unit]) => {
        const offset =
          which === "next" ? 1 : which === "last" ? -1 : which === "the" && past ? -1 : 0;
        const name = which === "the" ? (offset ? "last" : "this") : which;
        if (unit === "week") {
          const span = week(offset);
          return { ...span, label: `${name} week (${daySpan(span.from, span.to, today)})` };
        }
        if (unit === "weekend") {
          const span = weekend(offset);
          return { ...span, label: `${name} weekend (${daySpan(span.from, span.to, today)})` };
        }
        if (unit === "month") {
          const span = month(offset);
          return { ...span, label: `in ${monthName(span.from)}` };
        }
        const year = Number(today.slice(0, 4)) + offset;
        return { from: `${year}-01-01`, to: `${year}-12-31`, label: `in ${year}` };
      },
    ],
    [
      /\b(\d{4}-\d{2}-\d{2})\b/gu,
      ([, value]) => (isDay(value as string) ? day(value as string) : {}),
    ],
    [
      new RegExp(
        `\\b(?:on )?(?:(?:${DAY_WORDS}),? )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTH_WORDS})\\b(?:,? (\\d{4})\\b)?`,
        "gu",
      ),
      ([, date, name, year]) => dated(date as string, monthIndex(name as string), year),
    ],
    [
      new RegExp(
        `\\b(?:on )?(${MONTH_WORDS}) (?:the )?(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (\\d{4})\\b)?`,
        "gu",
      ),
      ([, name, date, year]) => dated(date as string, monthIndex(name as string), year),
    ],
    [
      /\b(?:on )?(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?\b/gu,
      ([, date, index, year]) =>
        dated(
          date as string,
          Number(index) - 1,
          year ? (year.length === 2 ? `20${year}` : year) : undefined,
        ),
    ],
    [
      /\b(?:on )?the (\d{1,2})(?:st|nd|rd|th)\b/gu,
      ([, date]) => {
        const at = (offset: number) =>
          `${startOfMonth(today, offset).slice(0, 8)}${(date as string).padStart(2, "0")}`;
        const options = [-1, 0, 1].map(at).filter(isDay);
        const pick = past
          ? options.findLast((option) => option <= today)
          : options.find((option) => option >= today);
        return pick ? day(pick) : {};
      },
    ],
    [
      new RegExp(
        `\\b(?:in |during |for )?(this |next |last )?(${MONTHS.filter((name) => name !== "may" && name !== "march").join("|")})\\b(?: (\\d{4})\\b)?`,
        "gu",
      ),
      ([, which, name, year]) => {
        const span = inMonth(monthIndex(name as string), year, which?.trim());
        return { ...span, label: monthLabel(span.from, today) };
      },
    ],
    [
      // "May" and "march" are also a verb, so they need a word that a month follows.
      /\b(in|during|for|since|before|until|this|next|last|of) (may|march)\b(?: (\d{4})\b)?/gu,
      ([, which, name, year]) => {
        const span = inMonth(monthIndex(name as string), year, which);
        return { ...span, label: monthLabel(span.from, today) };
      },
    ],
    [
      /\b(?:in|during|for) (20\d{2})\b/gu,
      ([, year]) => ({ from: `${year}-01-01`, to: `${year}-12-31`, label: `in ${year}` }),
    ],
    [/\b(?:on |over |at )?christmas(?: day)?\b/gu, () => dated("25", 11)],
    [/\b(?:on )?boxing day\b/gu, () => dated("26", 11)],
    [/\b(?:on )?new year'?s eve\b/gu, () => dated("31", 11)],
    [/\b(?:on )?new year'?s day\b/gu, () => dated("1", 0)],
    [
      new RegExp(
        `\\b(?:on )?(this |next |last )?(${WEEKDAYS.join("|")})s?(?: (morning|afternoon|evening|night))?\\b`,
        "gu",
      ),
      ([, which, name, part]) => {
        const found = named(name as string, which?.trim());
        const [fromTime, toTime] = PART[part ?? ""] ?? [];
        return {
          ...found,
          ...(fromTime && toTime
            ? { fromTime, toTime, label: `on ${longDay(found.from, today)}, in the ${part}` }
            : {}),
        };
      },
    ],
  ];
}

const monthLabel = (from: string, today: string) =>
  `in ${monthName(from)}${from.slice(0, 4) === today.slice(0, 4) ? "" : ` ${from.slice(0, 4)}`}`;

function ahead(today: string, amount: number, unit: string) {
  if (!amount) return {};
  const days = unit.startsWith("day") ? amount : amount * (unit.startsWith("week") ? 7 : 30);
  const to = addDays(today, days);
  return { from: today, to, label: `from today to ${longDay(to, today)}` };
}
function behind(today: string, amount: number, unit: string) {
  if (!amount) return {};
  const days = unit.startsWith("day") ? amount : amount * (unit.startsWith("week") ? 7 : 30);
  const from = addDays(today, -days);
  return { from, to: today, label: `from ${longDay(from, today)} to today` };
}

function find(text: string, calendar: Calendar, past: boolean): Found | undefined {
  let best: Found | undefined;
  for (const [pattern, read] of rules(calendar, past)) {
    for (const match of text.matchAll(pattern)) {
      const span = read(match);
      if (!span.from || !span.to) continue;
      const start = match.index;
      const end = start + match[0].length;
      const label =
        span.label ??
        (span.from === span.to
          ? `on ${longDay(span.from, calendar.today)}`
          : daySpan(span.from, span.to, calendar.today));
      // Earliest wording wins, and the longest of those that start together.
      if (!best || start < best.start || (start === best.start && end > best.end))
        best = { ...span, label, start, end };
      break;
    }
  }
  return best;
}
const bare = (label: string) => label.replace(/^(?:on|in|from) /u, "");

/**
 * The first period named in normalised text, with "since", "before", "between" and the like
 * applied to it, and the text without those words.
 */
export function readPeriod(
  text: string,
  calendar: Calendar,
  past: boolean,
): { period?: Period; rest: string } {
  const first = find(text, calendar, past);
  if (!first) return { rest: text };
  const { start, end, ...period } = first;
  const before = text.slice(0, start);
  const after = text.slice(end);
  const lead = /\b(since|before|after|until|till|by|up to|between|from)(?: the)?\s*$/u.exec(before);
  // A rule may have taken the word itself ("since march").
  const word = lead?.[1] ?? /^(since|before|until)\b/u.exec(text.slice(start, end))?.[1];
  const head = lead ? before.slice(0, lead.index) : before;
  const { today } = calendar;
  if (word === "between" || word === "from") {
    const second = find(after, calendar, past);
    if (second && /^\s*(?:and|to|until|till|through|-)\s*$/u.test(after.slice(0, second.start))) {
      // "From Monday to Wednesday", asked on a Wednesday, ends in the week that it starts in.
      const gap = daysBetween(second.to as string, period.from as string);
      if (gap > 0 && gap < 7) second.to = addDays(second.to as string, 7);
      const [low, high] =
        (period.from as string) <= (second.to as string)
          ? [period.from as string, second.to as string]
          : [second.from as string, period.to as string];
      return {
        period: { from: low, to: high, label: daySpan(low, high, today) },
        rest: `${head} ${after.slice(second.end)}`,
      };
    }
  }
  const rest = `${head} ${after}`.replace(/\s+/gu, " ").trim();
  if (word === "since")
    return {
      period: {
        from: period.from as string,
        to: today,
        label: `since ${longDay(period.from as string, today)}`,
      },
      rest,
    };
  if (word === "after")
    return {
      period: { from: addDays(period.to as string, 1), label: `after ${bare(period.label)}` },
      rest,
    };
  if (word === "before")
    return {
      period: { to: addDays(period.from as string, -1), label: `before ${bare(period.label)}` },
      rest,
    };
  if (word === "until" || word === "till" || word === "by" || word === "up to")
    return {
      period: {
        ...(past ? {} : { from: today }),
        to: period.to as string,
        label: `up to ${bare(period.label)}`,
      },
      rest,
    };
  return { period, rest: `${lead ? before : head} ${after}`.replace(/\s+/gu, " ").trim() };
}
