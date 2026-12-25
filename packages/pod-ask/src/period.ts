// AUTHORED-BY Claude Opus 5.6
/** Finds the time that a question is about and takes its words out of the question. */

import {
  addDays,
  addMonths,
  type Calendar,
  clockText,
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
import type { PodItem } from "./items.js";

export interface Period {
  /** Inclusive ISO days. A missing side is open. */
  from?: string;
  to?: string;
  /** Local "HH:MM" bounds within a single day, for "this evening". */
  fromTime?: string;
  toTime?: string;
  /** The days are the coming ones of this name: "on Thursday". */
  weekday?: boolean;
  /** What the time is counted from, which is not itself part of the answer. */
  leaving?: PodItem;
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
/** Where summer is in December. */
const SOUTH =
  /^(?:Australia|Antarctica)\/|Auckland|Johannesburg|Sao_Paulo|Buenos_Aires|Argentina|Santiago|Punta_Arenas|Coyhaique|Montevideo|Asuncion|La_Paz|Lima|Harare|Maputo|Lusaka|Blantyre|Windhoek|Gaborone|Maseru|Mbabane|Antananarivo|Mauritius|Reunion|Chatham|Noumea|Fiji|Tongatapu|Rarotonga|Tahiti|Pacific\/Easter|Stanley|South_Georgia|Bahia|Campo_Grande|Cuiaba|Porto_Velho|Rio_Branco|Araguaina|Recife|Maceio/u;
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
  (
    match: RegExpExecArray,
    before: string,
    after: string,
  ) => Omit<Period, "label"> & { label?: string },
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
    // 29 February can be eight years away.
    const options = Array.from({ length: 17 }, (_, at) => make(thisYear - 8 + at)).filter(isDay);
    // Without a year: the coming one, or the one just gone when the question is about the past.
    const pick = past
      ? options.findLast((option) => option <= today)
      : options.find((option) => option >= today);
    return pick ? day(pick) : {};
  };
  /** A holiday with a name: this year's, last year's or next year's. */
  const feast = (dayOfMonth: string, index: number, which?: string) => {
    const wanted = which?.trim();
    if (wanted !== "last" && wanted !== "next") return dated(dayOfMonth, index);
    const year = Number(today.slice(0, 4));
    const passed = (dated(dayOfMonth, index, String(year)).from as string) < today;
    const offset = wanted === "last" ? (passed ? 0 : -1) : passed ? 1 : 0;
    return dated(dayOfMonth, index, String(year + offset));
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
  const inPart = (found: { from: string; to: string }, part?: string) => {
    const [fromTime, toTime] = PART[part ?? ""] ?? [];
    return fromTime && toTime
      ? { ...found, fromTime, toTime, label: `on ${longDay(found.from, today)}, in the ${part}` }
      : found;
  };
  return [
    [
      new RegExp(
        `\\b(?:on )?(${WEEKDAYS.join("|")})(?: (morning|afternoon|evening|night))? (this|next|last) week\\b`,
        "gu",
      ),
      ([, name, part, which]) => {
        const week = which === "next" ? 7 : which === "last" ? -7 : 0;
        const at = addDays(startOfWeek(today), week + dayIndex(name as string));
        return inPart(day(at), part);
      },
    ],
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
    // "The weekend of the 22nd" and "the week beginning 24 May" have one day in them.
    [
      new RegExp(
        `\\b(?:in |on |over |for |during )?(?:the )?(week|weekend) (?:of|beginning|starting|commencing|with) (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?:(?: of)? (${MONTH_WORDS}))?\\b(?!:)`,
        "gu",
      ),
      ([, unit, date, name]) => {
        const at = name
          ? dated(date as string, monthIndex(name)).from
          : [-2, -1, 0, 1, 2]
              .map(
                (offset) =>
                  `${startOfMonth(today, offset).slice(0, 8)}${(date as string).padStart(2, "0")}`,
              )
              .filter(isDay)
              [past ? "findLast" : "find"]((day) => (past ? day <= today : day >= today));
        if (!at) return {};
        const monday = startOfWeek(at);
        const [from, to] =
          unit === "week" ? [monday, addDays(monday, 6)] : [addDays(monday, 5), addDays(monday, 6)];
        return { from, to, label: `in the ${unit} of ${daySpan(from, to, today)}` };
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
    [
      new RegExp(`\\b(?:(in) )?${COUNT} (month|year)s?(?: time| (ago))?\\b`, "gu"),
      ([, ahead, amount, unit, ago]) =>
        ahead || ago
          ? day(
              addMonths(
                today,
                count(amount as string) * (unit === "year" ? 12 : 1) * (ago ? -1 : 1),
              ),
            )
          : {},
    ],
    [
      /(?<!\b(?:than|with|to|by|versus|vs|as|from) )\b(?:(?:at|around|about) )?this time last (week|month|year)\b/gu,
      ([, unit]) => {
        const at =
          unit === "week" ? addDays(today, -7) : addMonths(today, unit === "month" ? -1 : -12);
        return unit === "week"
          ? day(at)
          : { from: addDays(at, -3), to: addDays(at, 3), label: `around ${longDay(at, today)}` };
      },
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
        const options = [-2, -1, 0, 1, 2].map(at).filter(isDay);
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
    [
      /\b(?:on |over |at )?(this |next |last )?christmas(?: day)?(?! \p{L}*eve)\b/gu,
      ([, which]) => feast("25", 11, which),
    ],
    [/\b(?:on )?(this |next |last )?christmas eve\b/gu, ([, which]) => feast("24", 11, which)],
    [/\b(?:on )?(this |next |last )?boxing day\b/gu, ([, which]) => feast("26", 11, which)],
    [/\b(?:on )?(this |next |last )?new year'?s eve\b/gu, ([, which]) => feast("31", 11, which)],
    [/\b(?:on )?(this |next |last )?new year'?s day\b/gu, ([, which]) => feast("1", 0, which)],
    [
      /\b(?:in |over |during )?(?:the days )?between christmas and (?:the )?new year(?:'?s(?: day| eve)?)?\b/gu,
      () => {
        const from = feast("26", 11).from as string;
        return { from, to: `${from.slice(0, 5)}12-31` };
      },
    ],
    ...(SOUTH.test(calendar.zone)
      ? []
      : [
          [
            /\b(?:(in|over|during) )?(?:the )?(?:(this|next|last) )?(summer|autumn|winter)\b(?: (?:of )?(20\d{2}|(last|this|next) year)\b)?/gu,
            (
              [, prefix, which, season, year, yearly]: RegExpExecArray,
              before: string,
              after: string,
            ) => {
              // "My winter reading note" and "the summer house" are names of things.
              if (
                !(
                  prefix ||
                  which ||
                  year ||
                  /\b(?:since|until|till|before|after|by|from|and|or|than|to|with) (?:the )?$/u.test(
                    before,
                  )
                ) ||
                !/^(?:\W*$|[,;]| (?:on|at|for|from|to|with|and|or|than|compared|versus|did|do|have|was|were|is|are|i|we|by)\b)/u.test(
                  after,
                )
              )
                return {};
              const first = { summer: "06", autumn: "09", winter: "12" }[season as "summer"];
              const begin = (offset: number) => `${Number(today.slice(0, 4)) + offset}-${first}-01`;
              const last = (from: string) => endOfMonth(startOfMonth(from, 2));
              const years = [-2, -1, 0, 1, 2].map(begin);
              const now = years.find((from) => from <= today && last(from) >= today);
              const said = yearly
                ? begin(yearly === "last" ? -1 : yearly === "next" ? 1 : 0)
                : year && `${year}-${first}-01`;
              const from =
                said ||
                (which !== "last" && which !== "next" && now
                  ? now
                  : past || which === "last"
                    ? years.findLast((from) => last(from) < today)
                    : years.find((from) => from > today));
              // "Until summer" ends where summer begins.
              if (from && /\b(?:until|till|by|up to) (?:the )?$/u.test(before))
                return { from, to: from };
              return from
                ? { from, to: last(from), label: `from ${daySpan(from, last(from), today)}` }
                : {};
            },
          ] as Rule,
        ]),
    [
      /\b(?:at|over|for) (?:the )?new year\b(?!'?s)/gu,
      () => {
        // The night before belongs to it.
        const to = feast("1", 0).from as string;
        return { from: `${Number(to.slice(0, 4)) - 1}-12-31`, to };
      },
    ],
    [
      new RegExp(
        `\\b(?:on )?(this |next |last )?(${WEEKDAYS.join("|")})s?(?: (morning|afternoon|evening|night))?\\b`,
        "gu",
      ),
      ([, which, name, part]) => {
        const found = named(name as string, which?.trim());
        return { ...inPart(found, part), ...(which ? {} : { weekday: true }) };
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
      const span = read(
        match,
        text.slice(0, match.index),
        text.slice(match.index + match[0].length),
      );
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

/** A part of the text, as the places where it starts and ends. */
type Range = readonly [start: number, end: number];
export interface PeriodReading {
  period?: Period;
  rest: string;
  /** The parts of the text that the period was read from. */
  taken: readonly Range[];
  /** A date that no year has: "31 April". */
  impossible?: string;
}

const CLOCK =
  /\b(?:(at|after|before|from|by|until|till|since|around) )?(?:(\d{1,2})(?:[:.](\d{2}))? ?(am|pm)\b|(\d{1,2}):(\d{2})\b|(noon|midday)\b)/u;
/** "Before 9 on Wednesday": an hour, because no month or thing follows the number. */
const HOUR = new RegExp(
  `\\b(at|after|before|from|by|until|till|since) (\\d{1,2})(?=\\s*(?:[?.!,]|$|(?:on|today|tomorrow|tonight|this|in the|${DAY_WORDS})\\b))`,
  "u",
);
const TIME = "(?:(\\d{1,2})(?:[:.](\\d{2}))? ?(am|pm)?|(noon|midday))";
/** "From 1pm to 4pm", "between 9 and 11". */
const HOURS = new RegExp(
  `(?<![\\d:.])\\b(?:(?:from|between) )?${TIME} ?(?:to|and|until|till|-) ?${TIME}(?![\\w:/])(?! (?:${MONTH_WORDS})\\b)`,
  "u",
);
const minutesOf = (hour: string, minute = "0", half?: string) =>
  (half ? (Number(hour) % 12) + (half === "pm" ? 12 : 0) : Number(hour)) * 60 + Number(minute);
/** The minutes of the day that a time can mean: "9" is in the morning or in the evening. */
function readings(hour = "12", minute = "0", half?: string): number[] {
  if (Number(hour) > 24 || Number(minute) > 59) return [];
  if (half === "am" || half === "pm") return [minutesOf(hour, minute, half)];
  const written = minutesOf(hour, minute);
  return half || Number(hour) > 12 || hour.startsWith("0")
    ? [written]
    : [written, written + 12 * 60];
}
/** Nobody asks about four in the morning without saying so. */
const likely = (hour: string) => (Number(hour) > 0 && Number(hour) < 7 ? "pm" : undefined);

interface Clock {
  readonly start: number;
  readonly length: number;
  readonly word: string;
  readonly at: number;
  readonly until?: number;
}
/** `sure` is when a number without "am" or a colon can only be an hour. */
function clockIn(text: string, sure: boolean): Clock | undefined {
  const range = HOURS.exec(text);
  if (range) {
    const [all, one, past, half, noon, two, late, other, midday] = range;
    const pairs = readings(one, past, half ?? noon).flatMap((at) =>
      readings(two, late, other ?? midday).flatMap((until) =>
        until > at ? [{ at, until, odd: Number(at < 7 * 60 || at >= 19 * 60) }] : [],
      ),
    );
    // "9 to 5" is a working day, and "1 to 4" is in the afternoon.
    const [best] = pairs.sort((a, b) => a.until - a.at - (b.until - b.at) || a.odd - b.odd);
    if (best && (sure || past || half || noon || late || other || midday))
      return { start: range.index, length: all.length, word: "from", ...best };
  }
  const match = CLOCK.exec(text);
  if (match) {
    const [all, word = "at", twelve, past, half, hour, minute, noon] = match;
    const at = noon
      ? 12 * 60
      : half
        ? minutesOf(twelve as string, past, half)
        : minutesOf(hour as string, minute);
    if (at >= 24 * 60 || Number(past ?? minute ?? 0) > 59 || Number(twelve ?? 0) > 12)
      return undefined;
    return { start: match.index, length: all.length, word, at };
  }
  const bare = sure ? HOUR.exec(text) : null;
  if (!bare || Number(bare[2]) > 23) return undefined;
  const [all, word, hour] = bare as unknown as [string, string, string];
  return { start: bare.index, length: all.length, word, at: minutesOf(hour, "0", likely(hour)) };
}
/** A time of day limits a single day, and means today when no day is named. */
function atTime(text: string, today: string, found: PeriodReading): PeriodReading {
  if (found.period && found.period.from !== found.period.to) return found;
  // "On 10 January in the morning", where only a weekday has its own rule for it.
  const part =
    found.period && !found.period.fromTime
      ? /\b(?:(?:in|during) the (morning|afternoon|evening)|at (night))\b/u.exec(text)
      : null;
  const [fromTime, toTime] = PART[part?.[1] ?? part?.[2] ?? ""] ?? [];
  if (part && found.period && fromTime && toTime)
    return {
      period: { ...found.period, fromTime, toTime, label: `${found.period.label}, ${part[0]}` },
      rest: found.rest.replace(part[0], " ").replace(/\s+/gu, " ").trim(),
      taken: [...found.taken, [part.index, part.index + part[0].length]],
    };
  // The "12-20" of a date in figures is no pair of hours.
  const undated = text.replace(/\b\d{4}-\d{2}-\d{2}\b/gu, "          ");
  const match = clockIn(undated, !!found.period || /\b(?:free|busy|available)\b/u.test(text));
  if (!match) return found;
  const { start, length, word, at, until } = match;
  const clock = (total: number) =>
    `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  const day = found.period?.from ?? today;
  const label = found.period?.label ?? `today, ${longDay(today, today)}`;
  const early = /^(?:before|by|until|till)$/u.test(word);
  const late = /^(?:after|from|since)$/u.test(word);
  const said =
    until === undefined
      ? clockText(clock(at))
      : `${clockText(clock(at))} to ${clockText(clock(until % (24 * 60)))}`;
  return {
    period: {
      from: day,
      to: day,
      fromTime: early ? "00:00" : clock(at),
      toTime: early
        ? clock(Math.max(at - 1, 0))
        : until !== undefined
          ? clock(until - 1)
          : late
            ? "23:59"
            : clock(at),
      label: `${label}, ${early || late ? word : "at"} ${said}`,
    },
    rest: found.rest
      .replace(text.slice(start, start + length), " ")
      .replace(/\s+/gu, " ")
      .trim(),
    taken: [...found.taken, [start, start + length]],
  };
}

const DATE = new RegExp(
  `\\b(?:(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTH_WORDS})|(${MONTH_WORDS}) (?:the )?(\\d{1,2})(?:st|nd|rd|th)?)\\b(?:,? (\\d{4})\\b)?`,
  "u",
);
/**
 * The first period named in normalised text, with "since", "before", "between" and the like
 * applied to it, and the text without those words.
 */
export function readPeriod(text: string, calendar: Calendar, past: boolean): PeriodReading {
  const [date, dayOfMonth, month, other, second, year = "2028"] = DATE.exec(text) ?? [];
  if (date) {
    const index = String(monthIndex((month ?? other) as string) + 1).padStart(2, "0");
    // 2028 has a 29 February.
    if (!isDay(`${year}-${index}-${((dayOfMonth ?? second) as string).padStart(2, "0")}`))
      return {
        rest: text,
        taken: [],
        impossible: date.replace(
          /\b[a-z]{3,}/gu,
          (name) => `${name.charAt(0).toUpperCase()}${name.slice(1)}`,
        ),
      };
  }
  const written = /\b\d{4}-\d{2}-\d{2}\b/u.exec(text)?.[0];
  if (written && !isDay(written)) return { rest: text, taken: [], impossible: written };
  const found = readDays(text, calendar, past);
  // A second date is not a part of the subject, and no answer takes it into account.
  const another = found.period && find(found.rest, calendar, past);
  if (found.period && another) found.period = narrowed(found, another, text, calendar.today);
  if (another)
    found.rest = `${found.rest.slice(0, another.start)} ${found.rest.slice(another.end)}`.trim();
  return atTime(text, calendar.today, found);
}
/** "After Christmas this week" is the part of the week that comes after it. */
function narrowed(found: PeriodReading, other: Found, text: string, today: string): Period {
  const period = found.period as Period;
  const said = found.rest
    .slice(other.start, other.end)
    .trim()
    .replace(/^(?:on|in|at|over|during|for) /u, "");
  const at = text.lastIndexOf(said);
  const from = [period.from ?? "", other.from ?? ""].sort().at(-1) as string;
  const to = [period.to ?? "9999", other.to ?? "9999"].sort()[0] as string;
  if (
    at < 0 ||
    from > to ||
    period.fromTime ||
    other.fromTime ||
    /\b(?:than|and|or|to|compared|versus|vs|not|except)\b/u.test(text)
  )
    return period;
  found.taken = [...found.taken, [at, at + said.length]];
  return { from, to, label: from === to ? `on ${longDay(from, today)}` : daySpan(from, to, today) };
}
function readDays(text: string, calendar: Calendar, past: boolean): PeriodReading {
  const first = find(text, calendar, past);
  if (!first) return { rest: text, taken: [] };
  const { start, end, ...period } = first;
  const before = text.slice(0, start);
  const after = text.slice(end);
  const lead = /\b(since|before|after|until|till|by|up to|between|from)(?: the)?\s*$/u.exec(before);
  // A rule may have taken the word itself ("since march").
  const word = lead?.[1] ?? /^(since|before|until)\b/u.exec(text.slice(start, end))?.[1];
  const head = lead ? before.slice(0, lead.index) : before;
  const begin = lead ? lead.index : start;
  const taken: Range[] = [[begin, end]];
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
        taken: [[begin, end + second.end]],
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
      taken,
    };
  if (word === "after")
    return {
      period: { from: addDays(period.to as string, 1), label: `after ${bare(period.label)}` },
      rest,
      taken,
    };
  if (word === "before")
    return {
      period: { to: addDays(period.from as string, -1), label: `before ${bare(period.label)}` },
      rest,
      taken,
    };
  if (word === "until" || word === "till" || word === "by" || word === "up to")
    return {
      period: {
        ...(past ? {} : { from: today }),
        to: period.to as string,
        label: `up to ${bare(period.label)}`,
      },
      rest,
      taken,
    };
  return {
    period,
    rest: `${lead ? before : head} ${after}`.replace(/\s+/gu, " ").trim(),
    taken: [[start, end]],
  };
}
