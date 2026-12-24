// AUTHORED-BY Claude Opus 5.6
/** Times of day and lengths of time in a request for an event: "from 9 to 5pm", "for 1.5 hours". */

export interface Clock {
  readonly hour: number;
  readonly minute: number;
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
  half: 0.5,
};
const COUNT = "\\d+(?:\\.\\d+)?|half an|half|an?|one|two|three|four|five|six";
const HOURS = "(?:hours?|hrs?|h)";
const MINUTES = "(?:minutes?|mins?|min)";
/** "for an hour and a half", "2 hour", "1 hour 30 minutes", "for half an hour". */
const DURATION = new RegExp(
  `(?:\\b(?:for|lasting)\\s+)?\\b(?:(${COUNT})[\\s-]*${HOURS}\\b(?:\\s*(?:and\\s+)?(?:(a half)|(\\d+)\\s*${MINUTES})\\b)?|(${COUNT})[\\s-]*(and a half )?(?:(${HOURS})|${MINUTES})\\b)(?:\\s+long\\b)?`,
  "gi",
);
const count = (word = "0") => NUMBERS[word.toLowerCase().split(" ")[0] as string] ?? Number(word);

export interface Duration {
  readonly minutes: number;
  readonly start: number;
  readonly end: number;
  readonly rest: string;
}
/** The first length of time. "In 2 hours" and "2 hours before" say when, and are none. */
export function durationIn(text: string, first = false): Duration | undefined {
  for (const match of text.matchAll(DURATION)) {
    const start = match.index;
    const end = start + match[0].length;
    if (/\b(?:in|within|after|every)\s+$/i.test(text.slice(0, start))) continue;
    if (/^\s+(?:before|after|from|ago|later|earlier)\b/i.test(text.slice(end))) continue;
    // Before the noun: "a 30 minute meeting".
    if (first && !/^(?:(?:an?|the|new|another)\s+)*$/i.test(text.slice(0, start))) return undefined;
    const [, hours, half, minutes, other, andHalf, unit] = match;
    const total = hours
      ? count(hours) * 60 + (half ? 30 : Number(minutes ?? 0))
      : (count(other) + (andHalf ? 0.5 : 0)) * (unit ? 60 : 1);
    return {
      minutes: total,
      start,
      end,
      rest: `${text.slice(0, start)}${text.slice(end)}`.replace(/\s{2,}/g, " ").trim(),
    };
  }
  return undefined;
}

type Part = "morning" | "afternoon" | "evening" | "night";
/** What people do in the evening: "dinner at 7". */
const LATE = /\b(?:dinner|supper|drinks|party|gig|concert|evening|night)\b/i;
/** "Tomorrow evening", "in the morning", "tonight": which half of the day a bare hour is in. */
export function dayPart(text: string): { name: Part; rest: string } | undefined {
  const tonight = /\btonight\b/i.exec(text);
  if (tonight) return { name: "evening", rest: text.replace(/\btonight\b/i, "today") };
  const match =
    /(\b(?:today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\s+|\bthis\s+|\bin\s+the\s+)(morning|afternoon|evening|night)\b/i.exec(
      text,
    );
  if (!match) return undefined;
  const before = (match[1] as string).trim();
  const day = /^this$/i.test(before) ? "today" : /^in/i.test(before) ? "" : before;
  return {
    name: (match[2] as string).toLowerCase() as Part,
    rest: text.replace(match[0], day),
  };
}

const TIME = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?(?![\\d%£$€]|[:./]\\d)";
/** A clock with its own half of the day, minutes, or a word before it that a time follows. */
const RANGE = new RegExp(
  `\\b(from\\s+|between\\s+|at\\s+)?${TIME}\\s*(?:to|until|till|and|-|–)\\s*${TIME}`,
  "i",
);
const UNTIL = new RegExp(
  `,?\\s*\\b(?:and\\s+)?(?:until|till|(?:ending|ends|finishing|finishes)(?:\\s+at)?)\\s+${TIME}`,
  "i",
);
const OPEN_END = /\b(?:until|till|ending|ends|finishing|finishes)\b/i;
const FOLLOWS =
  "(?=\\s*(?:$|[,;!?]|\\.(?:\\s|$)|(?:on|for|with|in|at|today|tomorrow|next|this|until|till|ending|ends|and|the)\\b|(?:mon|tues|wednes|thurs|fri|satur|sun)day\\b|\\d{1,2}\\s+[a-z]{3}|\\d{4}-))";
const LEAD = "\\b(?:at|by|around|about|from|starting(?:\\s+at)?)\\s+";
/** "At 9" is a time where nothing it could count follows. "At 9pm" and "at 9:30" always are. */
const AT = new RegExp(
  `${LEAD}(?:(?=\\d{1,2}(?:[:.]\\d{2}|\\s*[ap]\\.?m\\b))${TIME}|${TIME}${FOLLOWS})`,
  "i",
);
const PLAIN = new RegExp(
  `(?<![\\d:./-])\\b(?:${TIME.replace("?(?!", "(?!")}|(\\d{1,2}):(\\d{2})(?![\\d:]))`,
  "i",
);
/** Another place's clock, straight after a time. */
const ZONE =
  /^\s*(?:\(?(?:utc|gmt|bst|[ecmp][sd]?t|cest|[a-z]{2,4}st)\b|(?:in )?[a-z]+(?: [a-z]+)? time\b)/i;

/** An hour as people say it: "at 2" is in the afternoon and "at 9" in the morning. */
function clock(
  hours: string,
  minutes: string | undefined,
  half: string | undefined,
  part?: Part,
): Clock | undefined {
  let hour = Number(hours);
  const minute = Number(minutes ?? 0);
  if (hour > 23 || minute > 59) return undefined;
  const said = half?.toLowerCase().charAt(0);
  if (said) {
    // "15:00 pm" is odd but clear. "15:00 am" and "0 am" are not.
    if (hour > 12) return said === "p" ? { hour, minute } : undefined;
    if (hour === 0) return undefined;
    hour = (hour % 12) + (said === "p" ? 12 : 0);
  } else if (hour >= 1 && hour < 12 && !/^0/.test(hours)) {
    const late = part ? part !== "morning" : hour < 7;
    if (late) hour += 12;
    // "Tomorrow night at 12" could be the start of that day or its end.
  } else if (hour === 12 && (part === "night" || part === "evening")) return undefined;
  return { hour, minute };
}
const named = (text: string) =>
  text
    .replace(/\b(\d{1,2})\s*o['’]?clock\b/gi, "$1:00")
    .replace(/\bhalf\s+past\s+(\d{1,2})\b/gi, "$1:30")
    .replace(/\bquarter\s+past\s+(\d{1,2})\b/gi, "$1:15")
    .replace(
      /\bquarter\s+to\s+(\d{1,2})\b/gi,
      (_, hour: string) => `${((Number(hour) + 10) % 12) + 1}:45`,
    )
    .replace(/\b(at|from|until|till|to|by)\s+(?:noon|midday)\b/gi, "$1 12pm")
    .replace(/\b(until|till|to)\s+midnight\b/gi, "$1 12am");

export interface Times {
  readonly from?: Clock;
  readonly to?: Clock;
  readonly rest: string;
}
/**
 * The time of day and the end, and the text without them. "unread" when there are more, or what
 * is there is no time: the card must not leave out a part of what was asked.
 */
export function takeTimes(
  text: string,
  { event, part }: { event: boolean; part?: Part | undefined },
): Times | "unread" | undefined {
  const said = named(text);
  const half = part ?? (event && LATE.test(text) ? "evening" : undefined);
  if (/\bmidnight\b|\b(?:half|quarter) (?:past|to)\b/i.test(said)) return "unread";
  let rest = said;
  let from: Clock | undefined;
  let to: Clock | undefined;
  const cut = (match: RegExpExecArray) => {
    const after = rest.slice(match.index + match[0].length);
    if (ZONE.test(after)) return false;
    rest = `${rest.slice(0, match.index)} ${after}`;
    return true;
  };
  const range = RANGE.exec(rest);
  if (range) {
    const [all, lead, h1 = "", m1, half1, h2 = "", m2, half2] = range;
    const after = rest.slice(range.index + all.length);
    const clear = !!(lead || half1 || half2 || (m1 && m2));
    const hours = /[-–]/.test(all) && Number(h1) <= 24 && Number(h2) <= 24;
    // "Read pages 9-15" is no time, and neither is "9 to 12 January".
    const isDate = /^\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(after);
    if (event && (clear || hours) && !isDate) {
      to = clock(h2, m2, half2, half1 ? undefined : half);
      from = clock(h1, m1, half1, half);
      if (!from || !to) return "unread";
      if (!half1 && !half && Number(h1) <= 12 && half2) {
        // "From 1 to 2pm" starts in the half that it ends in, and "from 9 to 5pm" in the other.
        const late = to.hour >= 12;
        const same = Number(h1) % 12 <= Number(h2) % 12;
        from = { hour: (Number(h1) % 12) + (late === same ? 12 : 0), minute: from.minute };
      }
      if (!half2 && Number(h2) <= 12 && !/^0/.test(h2)) {
        // "From 9am to 5": the next time that the clock says five.
        const hour = Number(h2) % 12;
        const first = hour * 60 + to.minute > from.hour * 60 + from.minute;
        to = { hour: first ? hour : hour + 12, minute: to.minute };
        if (to.hour * 60 + to.minute <= from.hour * 60 + from.minute)
          to = { hour, minute: to.minute };
      }
      if (!cut(range)) return "unread";
    } else if (!event && (half1 || half2 || (m1 && m2))) return "unread";
  }
  if (event && !to) {
    const until = UNTIL.exec(rest);
    if (until) {
      to = clock(until[1] as string, until[2], until[3], half);
      if (!to || !cut(until)) return "unread";
    }
  }
  if (event && OPEN_END.test(rest)) return "unread";
  if (!from) {
    const at = AT.exec(rest);
    const plain = at ?? PLAIN.exec(rest);
    if (plain) {
      from = at
        ? clock((at[1] ?? at[4]) as string, at[2] ?? at[5], at[3] ?? at[6], half)
        : clock((plain[1] ?? plain[4]) as string, plain[2] ?? plain[5], plain[3], half);
      if (!from || !cut(plain)) return "unread";
    }
  }
  // "Until 5pm" has no start, and a second time has no meaning here.
  if ((to && !from) || (event && PLAIN.test(rest))) return "unread";
  return from ? { from, ...(to ? { to } : {}), rest: rest.replace(/\s{2,}/g, " ") } : undefined;
}
