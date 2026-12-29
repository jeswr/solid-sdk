// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { RecurrenceRule, Weekday } from "./types";

const weekdays: Weekday[] = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const mondayFirst: Weekday[] = [...weekdays.slice(1), "Sunday"];
const dayPattern =
  "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const dayListPattern = `${dayPattern}(?:(?:\\s*(?:,\\s*(?:and\\s+)?|[&/]\\s*)|\\s+and\\s+)${dayPattern})*`;
// Mask invalid ordinals as a whole so they cannot become a partial rule/date.
export const recurrencePattern = new RegExp(
  `\\b(?:(?:monthly|every\\s+(?:\\d+\\s+|other\\s+)?months?)\\s+on\\s+(?:the\\s+)?(?:last\\s+${dayPattern}|\\d+(?:st|nd|rd|th)(?:\\s+${dayPattern})?)|daily|weekly|monthly|yearly|every\\s+(?:last\\s+${dayPattern}|\\d+(?:st|nd|rd|th)(?:\\s+${dayPattern})?|(?:\\d+\\s+|other\\s+)?weeks?\\s+on\\s+${dayListPattern}|(?:\\d+\\s+|other\\s+)?(?:days?|weeks?|months?|years?)|weekday|weekend|(?:other\\s+)?${dayListPattern}))(?![\\p{L}\\p{N}_])`,
  "giu",
);

const validInterval = (value: number) => Number.isSafeInteger(value) && value >= 1;

export function parseRecurrence(phrase: string): RecurrenceRule | undefined {
  const value = phrase.toLowerCase().replace(/\s+/g, " ");
  // "every 2 months on the 1st" is "every 1st" with an interval.
  const monthly = /^(?:monthly|every (?:(\d+|other) )?months?) on (?:the )?(.+)$/.exec(value);
  if (monthly) {
    const interval = monthly[1] === "other" ? 2 : Number(monthly[1] ?? 1);
    const rule = parseRecurrence(`every ${monthly[2]}`);
    return rule && validInterval(interval) ? { ...rule, interval } : undefined;
  }
  if (value === "every weekday") {
    return { freq: "WEEKLY", interval: 1, byDay: weekdays.slice(1, 6) };
  }
  if (value === "every weekend") {
    return { freq: "WEEKLY", interval: 1, byDay: ["Saturday", "Sunday"] };
  }
  const listed = new RegExp(
    `^every (?:(?:(other|\\d+) )?weeks? on |(other) )?(${dayListPattern})$`,
  ).exec(value);
  if (listed) {
    const every = listed[1] ?? listed[2];
    const interval = every === undefined ? 1 : every === "other" ? 2 : Number(every);
    if (!validInterval(interval)) return undefined;
    const names = (listed[3] as string).match(new RegExp(dayPattern, "g")) as string[];
    return {
      freq: "WEEKLY",
      interval,
      byDay: mondayFirst.filter((day) => names.some((name) => day.toLowerCase().startsWith(name))),
    };
  }
  const nth = new RegExp(`^every (1st|2nd|3rd|4th|5th|last) (${dayPattern})$`).exec(value);
  if (nth) {
    const day = weekdays.find((day) => day.toLowerCase().startsWith(nth[2] as string)) as Weekday;
    return {
      freq: "MONTHLY",
      interval: 1,
      byDay: [day],
      bySetPos: nth[1] === "last" ? -1 : Number((nth[1] as string)[0]),
    };
  }
  const ordinal = /^every (\d+)(st|nd|rd|th)$/.exec(value);
  if (ordinal) {
    const day = Number(ordinal[1]);
    const suffix =
      day % 100 >= 11 && day % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th");
    if (day < 1 || day > 31 || ordinal[2] !== suffix) return undefined;
    return { freq: "MONTHLY", interval: 1, byMonthDay: [day] };
  }
  const unit =
    /^(?:every (?:(\d+|other) )?(day|week|month|year)s?|(daily|weekly|monthly|yearly))$/.exec(
      value,
    );
  if (!unit) return undefined;
  const interval = unit[1] === "other" ? 2 : Number(unit[1] ?? 1);
  if (!validInterval(interval)) return undefined;
  const name = unit[2] ?? unit[3];
  const freq =
    name === "day" || name === "daily"
      ? "DAILY"
      : name === "week" || name === "weekly"
        ? "WEEKLY"
        : name === "month" || name === "monthly"
          ? "MONTHLY"
          : "YEARLY";
  return { freq, interval };
}

/** Only the initial due date; future expansion belongs to the recurrence library (TSK-02). */
export function recurrenceStart(rule: RecurrenceRule, today: Date): Date {
  const result = new Date(today);
  result.setUTCHours(0, 0, 0, 0);
  while (
    (rule.byDay && !rule.byDay.includes(weekdays[result.getUTCDay()] as Weekday)) ||
    (rule.bySetPos !== undefined &&
      (rule.bySetPos === -1
        ? new Date(result.getTime() + 7 * 86400000).getUTCMonth() === result.getUTCMonth()
        : Math.ceil(result.getUTCDate() / 7) !== rule.bySetPos)) ||
    (rule.byMonthDay && !rule.byMonthDay.includes(result.getUTCDate()))
  ) {
    result.setUTCDate(result.getUTCDate() + 1);
  }
  return result;
}
