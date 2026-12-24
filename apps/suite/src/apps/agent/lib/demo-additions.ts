// AUTHORED-BY Claude Opus 5.6
/**
 * "Add a task to buy milk tomorrow": a task or an event that the owner asked the demo agent for.
 * The agent has no permission to write either, so it only reads the words. The conversation then
 * shows what they come to, and the owner adds it with a button.
 */
import { wordsLocale } from "@jeswr/pod-ask";
import { dateLocale } from "../../../lib/dates";
import { parseQuickAdd } from "../../tasks/lib/quickadd";
import { priorityValue } from "../../tasks/lib/views/types";

export interface Addition {
  readonly kind: "task" | "event";
  readonly title: string;
  /** An ISO day, or an instant for a time of day. */
  readonly start?: string;
  /** The end of an event at a time of day: an hour long unless the owner said otherwise. */
  readonly end?: string;
  readonly priority?: "high" | "medium" | "low" | undefined;
}
/** What is missing from a request that names a task or an event. */
export type Unclear = "title" | "date" | "repeats" | "several";

const ASKING =
  /^(?:(?:please|can you|could you|would you|will you|i need(?: you)? to|i want(?: you)? to|i'd like(?: you)? to|let's)\s+)*/i;
const COMMAND =
  /^(?:add|create|make|set up|schedule|put|enter|new(?!\s+\w+s\b)|note down|pencil in|book in)\b\s*(?:(?:me|for me|us)\s+)?/i;
const REMIND =
  /^(?:remind me|(?:set|give) (?:me )?a reminder)\b(?!\s+(?:what|when|where|who|which|how|why)\b)\s*(?:to\s+|about\s+|for\s+)?/i;
/** "... and an event for lunch": a second thing in one message. */
const ANOTHER =
  /\band\s+(?:also\s+)?(?:(?:add|create|make|schedule)\s+)?(?:an?|another)\s+(?:new\s+)?(?:task|to-?do|reminder|event|appointment|meeting)\b/i;
const TASK = "(?:task|to-?do(?: item)?|reminder|chore)";
const EVENT = "(?:event|calendar (?:event|entry)|appointment|meeting)";
/** "a task to", "an event called", "a new task:". */
const NOUN = new RegExp(
  `^(?:(?:an?|the|another|this|new)\\s+)*(${TASK}|${EVENT})s?\\b\\s*(?:(?:to|for|called|named|about|titled|with the title)\\b|[:,-])?\\s*`,
  "i",
);
/** "... to my tasks", "... in my calendar". Without "my" it has to be the end: "a task to calendar the visits". */
const LISTS = "tasks?(?: list)?|to-?dos?(?: list)?|to-?do list|calendar|diary|agenda";
const PLACE = new RegExp(
  `\\s*\\b(?:to|in|into|on|onto)\\s+(?:(?:my|the)\\s+(${LISTS})\\b|(${LISTS})(?=\\W*$))`,
  "i",
);
const LENGTH = /\s*\bfor\s+(\d{1,3}|an?|half an)\s*(hours?|hrs?|minutes?|mins?)\b/i;
const UNTIL =
  /\b(?:from\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:to|until|till|-|–)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2})\b/i;
const HOUR = 3_600_000;

const minutesOf = (count: string, unit: string) =>
  (/^half/i.test(count) ? 0.5 : /^an?$/i.test(count) ? 1 : Number(count)) *
  (/^h/i.test(unit) ? 60 : 1);
const tidy = (text: string) => {
  const title = text
    .replace(/\s+/g, " ")
    .replace(/(?:(?:^|\s+)(?:on|at|by|for|from|in|due|to)|[\s,;:.!?-])+$/i, "")
    .replace(/^(?:[\s:,-]|(?:for|to|about|called)\s)+/i, "")
    .replace(/^["'“‘]([^"“”]*)["'”’]$/, "$1");
  return title.charAt(0).toUpperCase() + title.slice(1);
};

/** What the owner asked to have added, or what is missing. Undefined for any other message. */
export function additionIn(
  text: string,
  now: Date,
  tz = Intl.DateTimeFormat().resolvedOptions().timeZone,
): Addition | Unclear | undefined {
  const asked = text.trim().replace(ASKING, "");
  const remind = REMIND.test(asked);
  if (!remind && !COMMAND.test(asked)) return undefined;
  const scheduling = /^(?:schedule|pencil in|book in)\b/i.test(asked);
  let rest = asked.replace(remind ? REMIND : COMMAND, "");
  const place = remind ? undefined : PLACE.exec(rest);
  if (place) rest = rest.replace(PLACE, "");
  const noun = remind ? undefined : NOUN.exec(rest);
  if (!remind && !noun && !place && !scheduling) return undefined;
  if (ANOTHER.test(rest)) return "several";
  const event = remind
    ? false
    : noun
      ? new RegExp(`^${EVENT}$`, "i").test(noun[1] as string)
      : place
        ? /calendar|diary|agenda/i.test(place[0])
        : true;
  // "A meeting with Bob" is what the event is called.
  if (noun)
    rest = /^(?:appointment|meeting)$/i.test(noun[1] as string)
      ? rest
          .replace(/^(?:(?:an?|the|another|this|new)\s+)+/i, "")
          .replace(/^(\w+)\s+(?:called|named|titled)\s+/i, "")
      : rest.slice(noun[0].length);

  const length = event ? LENGTH.exec(rest) : null;
  if (length) rest = rest.replace(LENGTH, "");
  const range = event ? UNTIL.exec(rest) : null;
  if (range) {
    const [, from = "", to = ""] = range;
    // "From 1 to 2pm" starts in the half of the day that it ends in, and "from 9 to 5pm" in the other.
    let half = /[ap]m$/i.exec(to)?.[0].toLowerCase() ?? "";
    if (half && Number.parseInt(from, 10) % 12 > Number.parseInt(to, 10) % 12)
      half = half === "pm" ? "am" : "pm";
    rest = rest.replace(UNTIL, `at ${/[ap]m$|:/i.test(from) ? from : `${from}${half}`}`);
  }
  const locale = wordsLocale(dateLocale()) === "en-US" ? "en-US" : "en-GB";
  const read = (words: string) => parseQuickAdd(words.replace(/[#@]/g, ""), { now, tz, locale });
  let found: ReturnType<typeof read>;
  try {
    found = read(rest);
  } catch {
    // Words such as "this week next Friday", which name no one day.
    return "date";
  }
  const title = tidy(found.title);
  // "Schedule for tomorrow" asks what is on.
  if (!/[\p{L}\p{N}]/u.test(title)) return remind || noun || place ? "title" : undefined;
  if (found.recurrence) return "repeats";
  const { due, priority } = found;
  if (!event)
    return {
      kind: "task",
      title,
      ...(due ? { start: due.kind === "date" ? due.date : due.dateTime } : {}),
      priority: priorityValue(priority),
    };
  if (!due) return "date";
  if (due.kind === "date") return { kind: "event", title, start: due.date };
  const begin = Date.parse(due.dateTime);
  let end = begin + HOUR;
  if (length) end = begin + minutesOf(length[1] as string, length[2] as string) * 60_000;
  else if (range) {
    const day = new Date(begin).toLocaleDateString("en-CA", { timeZone: tz });
    const until = read(`Until ${day} at ${range[2]}`).due;
    if (until?.kind === "dateTime") {
      end = Date.parse(until.dateTime);
      // "From 10pm to 1am" ends the next day.
      if (end <= begin) end += 24 * HOUR;
    }
  }
  return { kind: "event", title, start: due.dateTime, end: new Date(end).toISOString() };
}
