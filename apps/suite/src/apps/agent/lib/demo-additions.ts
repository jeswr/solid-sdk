// AUTHORED-BY Claude Opus 5.6
/**
 * "Add a task to buy milk tomorrow": a task or an event that the owner asked the demo agent for.
 * The agent has no permission to write either, so it only reads the words. The conversation then
 * shows what they come to, and the owner adds it with a button.
 *
 * The card must say what was asked. Words that name a day, a time or a length that can't be read
 * are reported as such: they are never dropped, and nothing is guessed in their place.
 */
import { parseQuickAdd } from "../../tasks/lib/quickadd";
import { localCalendar, toInstant } from "../../tasks/lib/quickadd/time";
import { priorityValue } from "../../tasks/lib/views/types";
import {
  type Clock,
  dayPart,
  durationIn,
  LENGTH_LEFT,
  plainLengths,
  takeTimes,
} from "./demo-times";
import { firstWhen, lastWhen, MONTH, WEEKDAY } from "./demo-when";

export interface Addition {
  readonly kind: "task" | "event";
  readonly title: string;
  /** An ISO day, or an instant for a time of day. */
  readonly start?: string;
  /** The end of an event at a time of day: an hour long unless the owner said otherwise. */
  readonly end?: string;
  readonly priority?: "high" | "medium" | "low" | undefined;
}
/** What is missing from a request that names a task or an event, or could not be read in it. */
export type Unclear = "title" | "date" | "month" | "time" | "days" | "repeats" | "several";

/** A longer message is a story, not a request for one task. */
const LONGEST = 500;
const ASKING =
  /^(?:(?:hi|hello|hey|ok|okay|please|can you|could you|would you|will you|i need(?: you)? to|i want(?: you)? to|i'd like(?: you)? to|let's)(?:\s+agent\b)?[,!.]?\s+)*/i;
const COMMAND =
  /^(?:add|create|make|set up|schedule|put|enter|new(?!\s+\w+s\b)|note down|pencil in|book in)\b\s*(?:(?:me|for me|us)\s+)?/i;
const REMIND =
  /^(?:remind me|(?:set|give) (?:me )?a reminder)\b(?!\s+(?:what|when|where|who|which|how|why|if|of|again)\b)\s*(?:to\s+|about\s+|for\s+)?/i;
/** "... and an event for lunch": a second thing in one message. */
const ANOTHER =
  /\band\s+(?:also\s+)?(?:(?:add|create|make|schedule)\s+)?(?:an?|another)\s+(?:new\s+)?(?:task|to-?do|reminder|event|appointment|meeting)\b/i;
const TASK = "(?:task|to-?do(?: item)?|reminder|chore)";
const EVENT = "(?:event|calendar (?:event|entry)|appointment|meeting)";
/** What is made for a meeting or out of tasks is neither: "meeting notes", "a task list". */
const OF_IT =
  "(?!\\s+(?:lists?|boards?|templates?|planners?|managers?|apps?|category|projects?|notes?|agendas?|minutes|invitations?|invites?|rooms?|links?|requests?|summary|reports?|series|cards?|calendars?)\\b)";
/** "a task to", "an event called", "a new task:". */
const NOUN = new RegExp(
  `^(?:(?:an?|the|another|this|new)\\s+)*(${TASK}|${EVENT})(s?)\\b${OF_IT}\\s*(?:(?:to|for|called|named|about|titled|with the title)\\b|[:,-])?\\s*`,
  "i",
);
/** "a dentist appointment", "a team meeting": all of it is what the event is called. */
const NAMED = new RegExp(
  `^(?:(?:an?|another|my|our)\\s+)?(?:(?!(?:to|for|in|on|at|from|with|about|of|the|my|and)\\b)[\\p{L}\\p{N}'’-]+\\s+){1,3}(?:appointment|meeting|event)\\b${OF_IT}`,
  "iu",
);
const URGENCY =
  /^((?:(?:an?|the|new)\s+)*)(?:(high|low|medium)[- ]priority|(urgent|important))\s+(?=\S)/i;
const LISTS = "tasks|tasks? list|to-?dos|to-?do list|calendar|diary|agenda";
/** "... to my tasks for tomorrow", "... in my calendar". Not "to my calendar app". */
const PLACE = new RegExp(
  `\\s*\\b(?:to|in|into|on|onto)\\s+(?:(?:my|the)\\s+(${LISTS})\\b(?=\\s*(?:[.,:;!?-]|$|(?:for|on|at|from|by|in|today|tonight|tomorrow|next|this|please|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\b))|(${LISTS})(?=\\W*$))|^(?:to|in|into|on|onto)\\s+(?:my|the)\\s+(${LISTS})\\b`,
  "i",
);
/** These ask about, or change, what is already there. */
const ELSE =
  /^(?:(?:an?|the|some)\s+)?(?:comment|description|note|link|file|tag|label|due date|date|deadline|sub-?task|attachment|title|priority|location|guest)s?\b.*\b(?:to|on|for)\s+(?:my|the|this|that)\b|^(?:an?\s+)?reminder to (?:my|this|that)\b|\b(?:back|forward|off)\s+(?:to|by|until|till)\b|^(?:my|the|these|those|this|next)\s+(?:day|week|weekend|month|morning|afternoon|evening|year)\b|^(?:the|my|these|those|all)(?: \w+)? (?:tasks|to-?dos|events|appointments|meetings)\b/i;
/** Days that people name and a date parser does not. */
const FEASTS: readonly (readonly [RegExp, string])[] = [
  [/\bchristmas eve\b/gi, "24 December"],
  [/\bchristmas day\b|\b(?<=\bon )christmas\b/gi, "25 December"],
  [/\bboxing day\b/gi, "26 December"],
  [/\bnew year'?s eve\b/gi, "31 December"],
  [/\bnew year'?s day\b/gi, "1 January"],
];
const DAY = `(?:${WEEKDAY}|today|tomorrow|\\d{1,2}(?:st|nd|rd|th)(?: ${MONTH})?|\\d{1,2} ${MONTH}|${MONTH} \\d{1,2})`;
/** "From Monday to Wednesday", "28 to 30 December", "for three days". */
const DAYS = new RegExp(
  `\\b(?:(?:${WEEKDAY}|today|tomorrow)\\s*(?:to|until|till|through|-|–)\\s*${DAY}|\\d{1,2}(?:st|nd|rd|th)?(?: ${MONTH})?\\s*(?:to|until|till|through|-|–)\\s*\\d{1,2}(?:st|nd|rd|th)? ${MONTH}|(?:this|next|the|at the) weekend|for\\s+(?:\\d+|an?|two|three|four|five|six|seven|the)\\s+(?:days?|weeks?|nights?|weekend)|${WEEKDAY} (?:and|or) ${WEEKDAY})\\b`,
  "i",
);
/** Days that a parser would take for the nearest one it knows, or for a single day. */
const REPEATED = new RegExp(
  `\\b(?:${WEEKDAY}s|weekdays|weekends|(?:every|each) (?:day|week|month|year|morning|evening|other|\\w+day|\\d+)|(?:once|twice|\\d+ times|three times) (?:a|per|each|every) (?:day|week|month|year))\\b`,
  "i",
);
const TWO_DAYS = new RegExp(
  `\\b\\d{1,2}(?:st|nd|rd|th)?(?: ${MONTH})?\\s*(?:,|and|or|&)\\s*\\d{1,2}(?:st|nd|rd|th)? ${MONTH}\\b|\\b(?:until|till|through|to)\\s+(?:the\\s+)?${DAY}\\b`,
  "i",
);
const RELATIVE = new RegExp(
  `\\bday (?:after|before)\\b|\\bfortnight\\b|\\b(?:days?|weeks?|months?) (?:from|after|before|on)\\b|\\b(?:${WEEKDAY}|today|tomorrow) week\\b|\\b(?:last|first|second|third|fourth|final|other) (?:${WEEKDAY}|day|week|weekend|month)\\b|\\b(?:next|this) (?:week|month|year)\\b`,
  "i",
);
const MEAL = new RegExp(
  `\\b${WEEKDAY}(?=\\s+(?:lunch|roast|dinner|brunch|league|club|school|service|papers)\\b)`,
  "gi",
);
/** "Tommorow", "on Valentine's Day", "28.12": something names the day, and it isn't one of the above. */
const NAMELESS =
  /\bon\s+\S|\bto?m+o+r+o+w+\b|\b(?:tmr|tmrw|2moro)\b|\b(?!(?:birth|holi|pay|every|mid|work|some)day)\w{2,7}day\b|\b\d{1,2}[./-]\d{1,2}\b/i;
/** Words of a day that nothing above could read. */
const UNREAD = new RegExp(
  `\\b(?:${WEEKDAY}|today|tonight|tomorrow|yesterday|weekend|christmas|easter|new year|\\d{1,2}(?:st|nd|rd|th)|(?:next|this|the|every) (?:week|month|year)|(?:in|by|at|before|after) (?:${MONTH})|\\d{1,2} ${MONTH}|${MONTH} \\d{1,2})\\b`,
  "i",
);
/** "Add milk to my shopping list": the agent can't open the list, so a task holds what to buy. */
const SHOPPING = new RegExp(
  `^(?:add|put)\\s+(\\S.*?)\\s+(?:to|on|onto|in|into)\\s+(?:my|the|our)\\s+(?:shopping list|grocery list|groceries)((?:\\s+(?:(?:for|on|by)\\s+)?${DAY})?)[\\s.!?]*$`,
  "i",
);
/** "A note", "it", a day of its own, or a second request: none of them is just a thing to buy. */
const NOT_GOODS = new RegExp(
  `^(?:an?\\s+(?:comment|description|note|link|tag|title|due date)\\b|(?:an?\\s+)?(?:file|photo|picture|label)$|(?:me|us|him|her|them|it|this|that|these|those|something|everything)\\b)|\\b(?:to|on|onto|into|at|${DAY})\\b|\\bback$|\\band\\s+(?:then\\s+)?(?:add|put|call|ring|book|remind|email|text|tell|make|create|set)\\b`,
  "i",
);
/** "Book lunch with Bob on Tuesday at 1". A table or a taxi is somebody else's to book. */
const TOGETHER =
  /^(?:book|arrange|organi[sz]e)\s+(?!.*(?:day|\d|\d\s*[ap]m|tomorrow)[\s,]+(?:and|then)\s+(?!\d))(?=(?:an?\s+)?(?:(?:\d+|one|two|half(?:[- ]an)?)[- ]?(?:minutes?|mins?|hours?)\s+)?(?:(?:quick|short|team|phone|video)\s+)?(?:breakfast|brunch|lunch|dinner|tea|coffee|drinks?|supper|call|catch-?up|walk|chat|meeting)\s+with\s)/i;
const HOUR = 3_600_000;

/** The words that led to a day or a time, once that is taken out. */
const unled = (text: string) => {
  let title = text.replace(/\(\s*\)/g, "").trimEnd();
  for (let last = ""; last !== title; ) {
    last = title;
    title = title.replace(/(?:(?:^|\s)(?:on|at|by|for|from|in|due|to)|[\s,;:.!?-])$/i, "");
  }
  return title;
};
const tidy = (text: string) => {
  const title = text
    .replace(/\s+/g, " ")
    .replace(/[\s,;:.!?-]+$/, "")
    .replace(/^(?:[\s:,-]|(?:for|to|about|called)\s)+/i, "")
    .replace(/^["'“‘]([^"“”]*)["'”’]$/, "$1");
  return title.charAt(0).toUpperCase() + title.slice(1);
};
const begin = (text: string) =>
  text
    .trim()
    .replace(ASKING, "")
    .replace(/[\s,]*\b(?:please|thanks|thank you)[\s.!]*$/i, "");

/** The task that stands in for a line on the shopping list. */
function toBuy(asked: string): string | undefined {
  const [, goods = "", day = ""] = SHOPPING.exec(asked) ?? [];
  const named = goods.replace(URGENCY, "$1");
  if (!goods || NOT_GOODS.test(goods) || NOUN.test(named) || NAMED.test(named)) return undefined;
  return `add a task to ${/^(?:buy|get|order|collect|fetch|pick up)\s/i.test(goods) ? "" : "buy "}${goods}${day}`;
}
/** Whether a message asks for something on the shopping list, which a task stands in for. */
export const asksShopping = (text: string) => toBuy(begin(text)) !== undefined;
/** Whether a message asks to be reminded, which a task does not do. */
export function asksReminder(text: string): boolean {
  const asked = begin(text);
  return (
    REMIND.test(asked) || /^reminder\b/i.test(NOUN.exec(asked.replace(COMMAND, ""))?.[1] as string)
  );
}

/** What the owner asked to have added, or what is missing. Undefined for any other message. */
export function additionIn(
  text: string,
  now: Date,
  tz = Intl.DateTimeFormat().resolvedOptions().timeZone,
): Addition | Unclear | undefined {
  if (text.length > LONGEST) return undefined;
  const first = begin(text);
  const asked = toBuy(first) ?? first.replace(TOGETHER, "schedule ");
  const remind = REMIND.test(asked);
  if (!remind && !COMMAND.test(asked)) return undefined;
  // "New appointment on Friday?" asks whether there is one.
  if (/^new\b.*\?$/i.test(asked)) return undefined;
  const scheduling = /^(?:schedule|pencil in|book in)\b/i.test(asked);
  let rest = asked.replace(remind ? REMIND : COMMAND, "");
  if (!remind && ELSE.test(rest)) return undefined;
  let priority: Addition["priority"];
  let allDay = false;
  if (!remind) {
    const urgency = URGENCY.exec(rest);
    if (urgency) {
      priority = (urgency[2]?.toLowerCase() ?? "high") as "high";
      rest = `${urgency[1]}${rest.slice(urgency[0].length)}`;
    }
    rest = rest.replace(/\b(?:an? )?all[- ]day\b\s*/i, () => {
      allDay = true;
      return "";
    });
  }
  // "Create a 30 minute meeting with Dana": the length stands before the noun.
  rest = remind ? rest : plainLengths(rest);
  const early = remind ? undefined : durationIn(rest, true);
  const bare = early ? early.rest : rest;
  const noun = remind ? null : NOUN.exec(bare);
  const name = remind || noun ? null : NAMED.exec(bare);
  const place = remind ? null : PLACE.exec(bare);
  const isTask = !!noun && new RegExp(`^${TASK}$`, "i").test(noun[1] as string);
  if (!remind && !noun && !name && !place && !scheduling) return undefined;
  if (ANOTHER.test(rest)) return "several";
  const inTasks = !!place && !/calendar|diary|agenda/i.test(place[0]);
  const event = remind ? false : noun ? !isTask : name ? true : place ? !inTasks : true;
  // "Add a task to copy the dates to my calendar" is about the calendar.
  rest = place && (!noun || isTask === inTasks) ? bare.replace(PLACE, "") : bare;
  // "A meeting with Bob" is what the event is called.
  if (noun)
    rest = /^(?:appointment|meeting)$/i.test(noun[1] as string)
      ? rest
          .replace(/^(?:(?:an?|the|another|this|new)\s+)+/i, "")
          .replace(/^(\w+)\s+(?:called|named|titled)\s+/i, "")
      : rest.replace(NOUN, "");
  else if (event) rest = rest.replace(/^(?:an?|another|my|our)\s+/i, "");

  // A task has no length of its own, so it goes in the title.
  if (!event && early) rest = `${rest} for ${early.minutes} minutes`;

  const read = words(rest, {
    event,
    now,
    tz,
    ...(event && early ? { length: early.minutes } : {}),
  });
  if (typeof read === "string") {
    // "Schedule for tomorrow" asks what is on.
    if (read === "title") return remind || noun || name || place ? "title" : undefined;
    return read;
  }
  const { title, start, end } = read;
  if (!event) {
    const level = priority ?? read.priority;
    return { kind: "task", title, ...(start ? { start } : {}), priority: level };
  }
  if (!start) return "date";
  if (allDay) return end ? "time" : { kind: "event", title, start };
  return { kind: "event", title, start, ...(end ? { end } : {}) };
}

interface Asked {
  readonly event: boolean;
  readonly now: Date;
  readonly tz: string;
  /** Minutes, when the length was already read. */
  readonly length?: number;
}
type Read = Pick<Addition, "title" | "start" | "end" | "priority">;
/** The title, and when it is. */
function words(text: string, { event, now, tz, length }: Asked): Read | Unclear {
  const kept: string[] = [];
  /** Text that is a part of the title, whatever it looks like to a parser of dates. */
  const keep = (part: string) => `\uE000${String.fromCharCode(0xe100 + kept.push(part) - 1)}`;
  const restore = (part: string): string =>
    part.replace(/\uE000([\uE100-\uF8FF])/g, (_, at: string) =>
      // A kept part can hold others.
      restore(kept[at.charCodeAt(0) - 0xe100] as string),
    );
  let rest = text
    .replace(/[\uE000-\uF8FF]/g, "")
    .replace(/[#@]/g, keep)
    .replace(/\b24\/7\b|\ba day (?:trip|out|off)\b/gi, keep)
    // "Friday's meeting" and "by the end of the month" name no day to put it on.
    .replace(new RegExp(`\\b(?:${WEEKDAY}|today|tomorrow)['’]s\\b`, "gi"), keep)
    .replace(
      /\b(?:by |at |before )?(?:the )?(?:end|start|beginning) of (?:(?:the|this|next) )?(?:day|week|month|year)\b/gi,
      keep,
    );
  // "The 5th of January" and "Feb 14".
  rest = rest
    .replace(
      new RegExp(`\\b(?:the )?(\\d{1,2})(?:st|nd|rd|th) (?:of )?(${MONTH})\\b`, "gi"),
      "$1 $2",
    )
    .replace(
      new RegExp(
        `(?<!\\d )\\b(?!may\\b)(${MONTH}) (\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*[ap]\\.?m\\b|[:./-]?\\d)`,
        "gi",
      ),
      "$2 $1",
    )
    // The parser of dates takes seconds over these.
    .replace(/(?:\band\s+){3,}/gi, keep);
  // "The New Year's Eve party on 31 December" has its day already.
  const dated = new RegExp(`\\b${DAY}\\b`, "i").test(rest);
  for (const [name, date] of FEASTS) rest = rest.replace(name, (all) => (dated ? keep(all) : date));
  if (event) {
    // "Bob's 40th".
    rest = rest
      .replace(/(?<=['’]s )\d{1,3}(?:st|nd|rd|th)\b/gi, keep)
      // "Check in on Monday".
      .replace(/\b(?:in|on|off|up)(?=\s+(?:on|at|by|from)\s)/gi, keep)
      .replace(/\b(?:first|second|third|final)\b(?=\s+(?!of\b)\p{L}+(?<!day))/giu, keep);
    // "Sunday lunch on 3 January".
    const named = rest.replace(MEAL, keep);
    if (new RegExp(`\\b${DAY}\\b`, "i").test(named)) rest = named;
    if (REPEATED.test(rest)) return "repeats";
    if (DAYS.test(rest) || TWO_DAYS.test(rest)) return "days";
    if (RELATIVE.test(rest)) return "date";
  } else {
    rest = firstWhen(rest).replace(/\b(?:at|over) the weekend\b/gi, "this weekend");
    const { head, when } = lastWhen(rest);
    if (REPEATED.test(when)) return "repeats";
    if (TWO_DAYS.test(when)) return "days";
    // "Next week" is no day. What "before Friday" or "after 5pm" says is more than one, and
    // "Matthew 5:12" is no time.
    const more =
      /(?<!\bin (?:an?|\w+) )\b(?:week|month|year)\b/i.test(when) ||
      /^\s*\d+[:.]\d+\W*$/.test(when) ||
      /\b(?:before|after|since|than)$/i.test(head);
    rest = more || !when ? keep(rest) : `${head && keep(head)} ${when}`;
  }
  if (!event)
    rest = rest
      .replace(new RegExp(DAYS.source.replace("|(?:this|next|the|at the) weekend", ""), "gi"), keep)
      // "Read pages 9-15".
      .replace(/\b\d+\s*[-–]\s*\d+\b(?!\s*[ap]m\b)/gi, keep);

  let minutes = length;
  if (event) {
    const found = durationIn(rest);
    if (found && minutes !== undefined) return "time";
    if (found) {
      minutes = found.minutes;
      rest = found.rest;
    }
    if (minutes !== undefined && (minutes <= 0 || durationIn(rest))) return "time";
    if (LENGTH_LEFT.test(rest)) return "time";
  }
  const early = /\b(?:wake|get) up\b/i.test(text) ? "morning" : undefined;
  const part = dayPart(rest);
  if (part) rest = part.rest;
  const times = takeTimes(rest, { event, part: part?.name ?? early });
  if (times === "unread") return "time";
  let from: Clock | undefined;
  let to: Clock | undefined;
  if (times) {
    ({ from, to } = times);
    rest = times.rest;
  }
  // "The quiz night on Friday".
  rest = rest.replace(/\b(?:morning|afternoon|evening|night)\b/gi, keep);
  // "At 1pm" has a time, "this evening" only a part of a day.
  if (event && part && !from) return "time";

  // "1/2" is another day in London than in New York, and the reader's settings may change.
  const [, one, two] = /\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/.exec(rest) ?? [];
  if (one !== two && Number(one) <= 12 && Number(two) <= 12) return "month";
  rest = rest.replace(
    new RegExp(`\\bthe (\\d{1,2})(?:st|nd|rd|th)\\b(?! (?:of\\b|${MONTH}\\b))`, "i"),
    (all, day: string) => dayAhead(Number(day), localCalendar(now, tz)) ?? all,
  );
  let found: ReturnType<typeof parseQuickAdd>;
  try {
    found = parseQuickAdd(rest, { now, tz, locale: Number(two) > 12 ? "en-US" : "en-GB" });
  } catch {
    // Words that name no one day, or a message whose own date can't be read.
    return "date";
  }
  const title = tidy(restore(unled(found.title)));
  if (!/[\p{L}\p{N}]/u.test(title)) return "title";
  if (found.recurrence) return "repeats";
  const { due } = found;
  const priority = priorityValue(found.priority);
  // "The Christmas party tomorrow" has its day.
  const unread = UNREAD.test(
    due ? found.title.replace(/\b(?:christmas|easter|new year)\b/gi, "") : found.title,
  );
  // A second day in the title of a task is about something else. An event is on one of them.
  if (event && unread) return due ? "days" : "date";
  // "Tuesday 28 December", when that is a Monday.
  const weekdays = rest.match(new RegExp(`\\b${WEEKDAY}\\b`, "gi")) ?? [];
  const on = found.due && weekdayOf(found.due, tz);
  if (on && weekdays.length && !weekdays.some((name) => name.toLowerCase() === on)) return "date";
  const untilThen = (start: Date) => {
    if (!event) return {};
    return {
      end: new Date(+start + (minutes === undefined ? HOUR : minutes * 60_000)).toISOString(),
    };
  };
  if (due?.kind === "dateTime") {
    // "In two hours" is the only time left to read here.
    if (from || !/\b(?:in|from now|now)\b/i.test(rest)) return "time";
    return { title, start: due.dateTime, priority, ...untilThen(new Date(due.dateTime)) };
  }
  if (!from) {
    if (minutes !== undefined && due) return "time";
    // "Concert Friday 7".
    if (event && /\s\d{1,2}$/.test(found.title.trim())) return "time";
    // A task has a day or a time, so "this evening" stays in its title.
    const during = part ? ` (${part.name})` : "";
    return { title: `${title}${during}`, priority, ...(due ? { start: due.date } : {}) };
  }
  if (!due && (unread || (event && NAMELESS.test(found.title)))) return "date";
  const wall = (clock: Clock, later: number) => {
    const day = due ? new Date(`${due.date}T00:00:00Z`) : localCalendar(now, tz);
    day.setUTCDate(day.getUTCDate() + later);
    day.setUTCHours(clock.hour, clock.minute, 0, 0);
    return toInstant(day, tz);
  };
  let ahead = 0;
  let start = wall(from, 0);
  // With no day, it is the next time that the clock says so.
  if (!due && start && start < now) {
    ahead = 1;
    start = wall(from, ahead);
  }
  // "On Thursday at 7", said on a Thursday at 10.
  if (weekdays.length && start && start < now) return "date";
  // An hour that the clocks skip.
  if (!start) return "time";
  if (!to) return { title, priority, start: start.toISOString(), ...untilThen(start) };
  if (minutes !== undefined) return "time";
  const next = to.hour * 60 + to.minute <= from.hour * 60 + from.minute ? 1 : 0;
  const end = wall(to, ahead + next);
  return end && end > start
    ? { title, priority, start: start.toISOString(), end: end.toISOString() }
    : "time";
}
const weekdayOf = (due: { kind: string; date?: string; dateTime?: string }, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: due.date ? "UTC" : timeZone })
    .format(new Date((due.date ?? due.dateTime) as string))
    .toLowerCase();
/** The next day with this number: "the 28th". */
function dayAhead(day: number, today: Date): string | undefined {
  for (let month = 0; month < 3; month++) {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + month, day));
    if (date.getUTCDate() === day && +date + 24 * HOUR > +today)
      return date.toISOString().slice(0, 10);
  }
  return undefined;
}
