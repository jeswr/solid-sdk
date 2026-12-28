// AUTHORED-BY Claude Opus 5.6
/** How a message says a day, a time or a price. */
import { Calendar } from "../calendar.js";
import type { Corpus, Entry } from "../corpus.js";
import { type Period, readPeriod } from "../period.js";
import { fold } from "../words.js";
import { inPeriod } from "./common.js";

const DAY =
  "(?:\\d{1,2}(?:st|nd|rd|th)|\\d{4}-\\d\\d-\\d\\d|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|\\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\\p{L}*|(?:mon|tue|wed|thu|fri|sat|sun)\\p{L}*|today|tomorrow|tonight|january|february|march|april|may|june|july|august|september|october|november|december|(?:next|this|every|in the) (?:week|weekend|month|year|day|morning|afternoon|evening|spring|summer|autumn|winter)|christmas|boxing day|new year['’]?s?|easter)";
const HOUR = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter)";
const TIME = `(?:\\d{1,2}(?::|\\.)\\d\\d|\\d{1,2} ?[ap]m|(?:past|to|at|about|by|around|from|until) (?:\\d{1,2}|${HOUR})|(?<![£$€] ?)(?!(?:19|20)\\d\\d)(?:[01]\\d|2[0-3])[0-5]\\d(?!,?\\d| ?(?:pounds?|quid|euros?|dollars?|pence|p|gbp|eur|usd|chf)\\b)|noon|midday|midnight)`;
export const MOMENT = new RegExp(`\\b(?:${DAY}|${TIME}|within \\d+)\\b`, "iu");
export const PRICE =
  /[£$€]\s?\d|\b\d[\d,.]*\s?(?:pounds?|quid|euros?|dollars?|pence|p(?!\.? ?m\b)|gbp|eur|usd|chf)\b|\b(?:gbp|eur|usd|chf)\s?\d|\b(?:tenner|fiver|free of charge|no charge|for free)\b/iu;

/** Whether what a message says is of the time that is asked about. */
function isWithin(meant: Period, asked: Period): boolean {
  if ((meant.to ?? "9999") < (asked.from ?? "") || (meant.from ?? "") > (asked.to ?? "9999"))
    return false;
  // "Tomorrow" says nothing about the morning.
  if (!asked.fromTime || !asked.toTime) return true;
  return (
    !!meant.fromTime &&
    meant.fromTime <= asked.toTime &&
    (meant.toTime ?? meant.fromTime) >= asked.fromTime
  );
}
/** Whether a message is about this time: the one that it names, or else when it was written. */
export function isOfTime(entry: Entry, text: string, period: Period, corpus: Corpus): boolean {
  // "Tomorrow" is the day after it was written, and not after it is read.
  const written = new Calendar(new Date(entry.date?.at ?? 0), corpus.calendar.zone);
  const meant = readPeriod(fold(text), written, false).period;
  return meant ? isWithin(meant, period) : inPeriod(entry.date, period);
}
