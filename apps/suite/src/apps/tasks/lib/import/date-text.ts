// AUTHORED-BY Claude Opus 5.6

import { parseQuickAdd } from "../compose/quick-add";
import type { RecurrenceRule } from "../model/recurrence";
import type { TodoistDue } from "../todoist";

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const CALENDAR_DATE = new RegExp(
  `^(?:\\d{1,2}(?:st|nd|rd|th)? ${MONTH}|${MONTH} \\d{1,2}(?:st|nd|rd|th)?)(,? \\d{4})?(?:,? (?:at )?\\d{1,2}(?::\\d{2})?(?: ?[ap]m)?)?$`,
  "i",
);
const DAY_OF_YEAR = new RegExp(
  `\\d{1,2}(?:st|nd|rd|th)? ${MONTH}|${MONTH} \\d{1,2}(?:st|nd|rd|th)?`,
);
const YEARLY = new RegExp(
  `^every (\\d{1,2}(?:st|nd|rd|th)? ${MONTH}|${MONTH} \\d{1,2}(?:st|nd|rd|th)?)$`,
  "i",
);

const ordinal = (day: number) =>
  day > 10 && day < 14 ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th");

export interface DateText {
  due: TodoistDue;
  recurrence?: RecurrenceRule;
  /** Todoist's "every!" counts from the day a task is completed; here it counts from its date. */
  fromCompletion?: true;
}

/**
 * The dates a Todoist export writes in words: "27 Dec", "Jan 3 2027 14:00", "every weekday at
 * 9am". Undefined for anything else, which keeps its words. "tomorrow" is one of those: the file
 * does not say when it was written.
 */
export function readDateText(
  value: string,
  language: string,
  { now, timeZone }: { now: Date; timeZone: string },
): DateText | undefined {
  if (language && !/^en\b/i.test(language)) return undefined;
  const words = value.trim().replace(/\s+/g, " ").toLowerCase();
  const read = (text: string) => {
    // Months are named, so this only decides that "Dec 27" is read as well as "27 Dec".
    const { title, due, recurrence } = parseQuickAdd(text, {
      now,
      tz: timeZone,
      locale: "en-US",
      projects: [],
      labels: [],
    });
    if (title || !due) return undefined;
    const at = { dateTime: due.date.toISOString(), timeZone };
    const read: TodoistDue = due.allDay
      ? { ...at, kind: "date", date: due.allDay }
      : { ...at, kind: "dateTime" };
    return { due: read, recurrence };
  };
  const calendar = CALENDAR_DATE.exec(words);
  if (calendar) {
    // Todoist leaves out the year of a date in the current one, past days included.
    const year = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric" }).format(now);
    const date = read(calendar[1] ? words : words.replace(DAY_OF_YEAR, `$& ${year}`));
    return date && { due: date.due };
  }
  if (!/^(?:every!?|ev!?|each|daily|weekly|monthly|yearly)\b/.test(words)) return undefined;
  const fromCompletion = /^(?:every|ev)!/.test(words) ? { fromCompletion: true as const } : {};
  const phrase = words
    .replace(/^(?:every|ev|each)!?(?= )/, "every")
    .replace(/\bworkday\b/, "weekday")
    .replace(/^every quarter\b/, "every 3 months")
    .replace(/^every (\d{1,2})$/, (_, day: string) => `every ${day}${ordinal(Number(day))}`);
  const yearly = YEARLY.exec(phrase);
  if (yearly) {
    const date = read(yearly[1] as string);
    return date && { due: date.due, recurrence: { frequency: "YEARLY", interval: 1 } };
  }
  const repeat = read(phrase);
  return repeat?.recurrence
    ? { due: repeat.due, recurrence: repeat.recurrence, ...fromCompletion }
    : undefined;
}
