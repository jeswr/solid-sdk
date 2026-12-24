// AUTHORED-BY Claude Opus 5.6
/** Times of day and lengths of time in a request for an event: "from 9 to 5pm", "for 1.5 hours". */

export interface Clock {
  readonly hour: number;
  readonly minute: number;
}
const UNITS = "one two three four five six seven eight nine ten eleven twelve".split(" ");
const TENS = "twenty thirty forty fifty sixty ninety".split(" ");
const NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  fifteen: 15,
  ...Object.fromEntries(UNITS.map((word, at) => [word, at + 1])),
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  ninety: 90,
};
const COUNT = `\\d+(?:\\.\\d+)?|half an|half|a couple of|an?|(?:${TENS.join("|")})(?:[\\s-]+(?:${UNITS.slice(0, 9).join("|")}))?|fifteen|${UNITS.join("|")}`;
const HOURS = "(?:hours?|hrs?|h)";
const MINUTES = "(?:minutes?|mins?|min)";
/** "for an hour and a half", "2 hour", "1 hour 30 minutes", "for half an hour". */
const DURATION = new RegExp(
  `(?:\\b(?:for|lasting)\\s+)?\\b(?:(${COUNT})[\\s-]*${HOURS}\\b(?:\\s*(?:and\\s+)?(?:(a half)|(\\d+)\\s*${MINUTES})\\b)?|(${COUNT})[\\s-]*(and a half )?(?:(${HOURS})|${MINUTES})\\b)(?:\\s+long\\b)?`,
  "gi",
);
/** "45", "forty five", "a couple of". */
const count = (said = "0") => {
  const word = said.toLowerCase();
  if (/couple/.test(word)) return 2;
  if (/^half/.test(word)) return 0.5;
  return word.split(/[\s-]+/).reduce((sum, part) => sum + (NUMBERS[part] ?? Number(part)), 0);
};
/** Lengths that are written in another way: "1h30", "three quarters of an hour". */
export const plainLengths = (text: string) =>
  text
    .replace(
      /\b(\d{1,2})\s*(?:h|hrs?|hours?)\s*(\d{1,2})(?:\s*m(?:in(?:ute)?s?)?)?\b(?![:.]\d)/gi,
      (all, hours: string, minutes: string, at: number) =>
        /\b(?:at|by|from|to|until|till)\s+$/i.test(text.slice(0, at))
          ? all
          : `${hours} hours ${minutes} minutes`,
    )
    .replace(/\b(\d+)(?:\s+1\/2|\s*½)(?=\s*h)/gi, "$1.5")
    .replace(/½(?=\s*(?:an\s+)?h)/gi, "half ")
    .replace(/\b(\d+),(\d)(?=\s*(?:hours?|hrs?|h)\b)/gi, "$1.$2")
    .replace(/\ban hour and a quarter\b/gi, "1 hour 15 minutes")
    .replace(/\b(for\s+\d{1,3})\s*m\b/gi, "$1 minutes")
    .replace(/\bthree[\s-]quarters of an hour\b/gi, "45 minutes")
    .replace(/\b(?:a )?quarter of an hour\b/gi, "15 minutes");
/** A length that `durationIn` leaves behind: "a few hours", "half-day", "30 to 45 minutes". */
export const LENGTH_LEFT =
  /\b(?:few|some|several|many|couple|\p{L}+teen|of an?|(?<!\b(?:in|within|after)\s+)\b\d+)[\s-]+(?:of\s+)?(?:hours?|hrs?|minutes?|mins?)\b|\bhalf[\s-](?:a[\s-])?day\b|\bfor (?:\p{L}+ )?(?:hours|minutes)\b|\b\d+h(?:\d+)?\b/iu;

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
    // "A 30-45 minute meeting" has two lengths. It is left for `LENGTH_LEFT` to find.
    if (/\d\s*(?:-|–|to|or)\s*$/i.test(text.slice(0, start))) continue;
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
const EARLY = /\b(?:breakfast|morning|sunrise|dawn)\b/i;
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
  `(?<![\\d-])\\b(from\\s+|between\\s+|at\\s+)?${TIME}\\s*(?:to|until|till|and|-|–)\\s*${TIME}`,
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
  /^\s*(?:\(?(?:utc|gmt|bst|[ecmp][sd]?t|ces?t|eet|msk|hkt|sgt|pkt|nzdt|aedt|[a-z]{2,4}st)\b|(?:in )?[a-z]+(?: [a-z]+)? time\b)/i;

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
    // "Friday night at 1" could be the start of that day or its end.
    if (part === "night" && hour < 6) return undefined;
    const late = part ? part !== "morning" : hour < 7;
    if (late) hour += 12;
    // So could "tomorrow night at 12".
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

const HOUR_WORD = UNITS.join("|");
/** Words of a time that nothing here can read. */
const TIME_LEFT = new RegExp(
  `\\b(?:(?:at|by|around|about|from|until|till)\\s+(?:half\\b|(?:${HOUR_WORD})(?=\\s*(?:$|[,.;!?]|o['’]?clock|on|for|with|in|today|tomorrow|next|thirty|fifteen|forty|\\p{L}+day\\b))|\\d{3,4}(?=\\s*(?:$|[,.;!?]|hours|hrs|on|for|with|today|tomorrow|next|\\p{L}+day\\b))|\\d{1,2}h|(?:breakfast|lunch|tea|dinner|bed)[ -]?time|dawn|dusk|sunset|sunrise|noon|midday)|(?:${HOUR_WORD}|thirty|fifteen)\\s*(?:[ap]m\\b|[ap]\\.m\\.|o['’]?clock))`,
  "iu",
);

/** "From 9am to 5": the next time that the clock says five. */
function nextClock(hour: number, minute: number, from: Clock): Clock {
  const after = (at: number) => at * 60 + minute > from.hour * 60 + from.minute;
  return { hour: after(hour) || !after(hour + 12) ? hour : hour + 12, minute };
}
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
  const half =
    part ??
    (event && EARLY.test(text) ? "morning" : event && LATE.test(text) ? "evening" : undefined);
  if (/\bmidnight\b|\b(?:half|quarter) (?:past|to)\b/i.test(said)) return "unread";
  let rest = said;
  let from: Clock | undefined;
  let to: Clock | undefined;
  /** "Until 9", which could be either half of the day. */
  let bare: string | undefined;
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
        to = nextClock(Number(h2) % 12, to.minute, from);
      }
      if (!cut(range)) return "unread";
    } else if (!event && (half1 || half2 || (m1 && m2))) return "unread";
  }
  if (event && !to) {
    const until = UNTIL.exec(rest);
    if (until) {
      to = clock(until[1] as string, until[2], until[3], half);
      if (!to || !cut(until)) return "unread";
      if (!until[3] && Number(until[1]) <= 12 && !/^0/.test(until[1] as string)) bare = until[1];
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
  if (bare && from && to) to = nextClock(Number(bare) % 12, to.minute, from);
  // "Until 5pm" has no start, and a second time has no meaning here.
  if ((to && !from) || (event && PLAIN.test(rest))) return "unread";
  // "At three", "at 1500", "at 15h30", "around lunchtime".
  if (TIME_LEFT.test(rest)) return "unread";
  return from ? { from, ...(to ? { to } : {}), rest: rest.replace(/\s{2,}/g, " ") } : undefined;
}
