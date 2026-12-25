// AUTHORED-BY Claude Opus 5.6
/** Working hours, for people whose shifts are in their calendar, and what can be said for others. */
import { addDays, clockText, dateText, longDay, onDay } from "../calendar.js";
import type { Corpus, Entry, Span } from "../corpus.js";
import type { Period } from "../period.js";
import {
  amountOf,
  capital,
  isOver,
  listed,
  placeOf,
  quote,
  result,
  titleOf,
  whenOf,
} from "../phrases.js";
import { fold } from "../words.js";
import { type Answerer, asks, during, inPeriod, overlaps } from "./common.js";

interface Shift {
  readonly entry: Entry;
  readonly span: Span;
}
const SHIFT = /\bshifts?\b/iu;
/** "Shift the sofa" and "Swap shift with Jo?" are things to do, unless they take all day. */
const TO_DO =
  /^shift (?!(?:at|in|on|with|for|work|lead|one|two)\b)\p{L}|^swap\b|^(?:ask|request|change|book|check|plan|sort|discuss|arrange|email|e-mail|call|ring|text|message|tell|remind)\b(?! (?!(?:my|the|a|our)\b)\p{L}+ shifts?$)|\?\s*$/iu;
/** "Am I on nights?" asks for one kind of shift: by its name, or by its hours. */
const KINDS: readonly (readonly [RegExp, RegExp, (from: string, over: boolean) => boolean])[] = [
  [/\bon nights$/u, /\bnights?\b/iu, (from, over) => from >= "18:00" && over],
  [/\bon earlies$/u, /\b(?:early|earlies)\b/iu, (from) => from < "08:00"],
  [/\bon lates$/u, /\b(?:late|lates)\b/iu, (from, over) => from >= "12:00" && !over],
  [/\bon days$/u, /\bdays?\b/iu, (from, over) => from >= "06:00" && from < "12:00" && !over],
  [/\bon call$/u, /\bon[ -]?call\b/iu, () => false],
];
/** A meeting at work is no shift, and a study day is a day at work. */
const LONG = 4 * 60 * 60_000;
/**
 * Everything called a shift, and what else takes hours in the same calendar, such as "Long day".
 * Without one thing that is called a shift, nothing here says what are working hours.
 */
export function shiftsOf(corpus: Corpus): Shift[] {
  const events = corpus.entries.filter(
    ({ item }) =>
      item.kind === "event" && !CANCELLED.test(item.title) && !isOfOthers(item.title, corpus),
  );
  const groups = new Set(
    events.flatMap(({ item }) => (SHIFT.test(item.title) && item.group ? [item.group] : [])),
  );
  return events
    .flatMap((entry) =>
      entry.spans.flatMap((span) => {
        const long = !!span.start.time && !!span.end && span.end.at - span.start.at >= LONG;
        return (SHIFT.test(entry.item.title) && (long || !TO_DO.test(entry.item.title))) ||
          (long && groups.has(entry.item.group ?? ""))
          ? [{ entry, span }]
          : [];
      }),
    )
    .sort((a, b) => a.span.start.at - b.span.start.at);
}
/** "Bob's late shift" is not the owner's. */
export function isOfOthers(title: string, corpus: Corpus): boolean {
  const [, name = ""] = /^(\p{L}+)['’]s?\s/u.exec(title) ?? [];
  // "Children's ward shift" and "Saturday's shift" are nobody's in particular.
  return (
    !!name &&
    !/^(?:today|tomorrow|tonight|children|women|men|people|patient|visitor|mother|father|year|christmas|easter|\p{L}+day|january|february|march|april|may|june|july|august|september|october|november|december)$/iu.test(
      name,
    ) &&
    fold(name) !== fold(corpus.owner?.split(" ")[0] ?? "")
  );
}
/** "Cancelled: yoga" and "Yoga (postponed)", and not "Cancelled flight refund call". */
export const CANCELLED =
  /^\W*(?:CANCELL?ED|POSTPONED)\b|^\W*[Cc]ancell?ed \S+$|(?<!\b(?:not|never|longer|isn['’]t))\s(?:[Cc]ancell?ed|CANCELL?ED|[Pp]ostponed|POSTPONED)\W*$|[-–—:]\s*(?:[Cc]ancell?ed|[Pp]ostponed) by\b.*$|^\W*(?:[Cc]ancell?ed|[Pp]ostponed)\s*(?:[-–—:)\]]|$)|[([]\s*(?:[Cc]ancell?ed|CANCELL?ED|[Pp]ostponed|POSTPONED)\s*[)\]]|[-–—:]\s*(?:[Cc]ancell?ed|CANCELL?ED|[Pp]ostponed|POSTPONED)\W*$/u;

const YES =
  /^(?:am|are) (?:i|we) (?:working|(?:back )?(?:at|in) work|on (?:shift|duty|call|nights|days|earlies|lates|a shift))$|^(?:do|will) (?:i|we) (?:have to |need to |have |got )?(?:work|(?:a |any )?shifts?)$|^have (?:i|we) got (?:a |any )?shifts?$/u;
const OFF =
  /^(?:am|are) (?:i|we) (?:off(?: work)?|not working)$|^(?:do|have) (?:i|we) (?:have |got )?(?:the day off|a day off)$/u;
const WHICH =
  /^(?:what|which) (?:shifts?|days?|hours) (?:(?:have|do|am|are|will) (?:i|we)(?: (?:got|have|on|doing|working|work|be working|do))*|are (?:mine|my shifts))$|^(?:what (?:is|are) |show me )?my (?:next )?(?:shifts?|rota|working hours|work schedule|shift pattern)$|^when (?:am|do|are) (?:i|we) (?:next )?(?:working|work|on shift|back at work|in work)(?: next)?$|^when is my next shift$|^when (?:am|are) (?:i|we) (?:next )?(?:at|in) work(?: next)?$|^how many shifts (?:have i got|do i have|am i (?:doing|working))$/u;
const EDGE =
  /^(?:what time|when) (?:do|am|will) i (start|finish|starting|finishing|get off|done|clock (?:on|off|in|out)|knock off)(?: (?:work|my shift))?$|^what time (?:is|does) (?:my )?(?:work|shift) (start|finish|end|over)$/u;
const REST =
  /^when is my next (?:day|weekend) off$|^when (?:am|do) i (?:next )?(?:off|have a day off|get a day off)(?: next)?$|^(?:what|which) days (?:am i off|do i have off|have i got off)$/u;

export const shifts: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.mentions.length || reading.past) return undefined;
  const { today, now } = corpus.calendar;
  const { full } = reading;
  const text = reading.text.trim().replace(/[\s?.!,]+$/u, "");
  // "Am I working?" is about now.
  const period =
    reading.period ??
    (/^(?:am|are) (?:i|we) (?:working|not working|(?:back )?(?:at|in) work|on (?:shift|duty|call|a shift)|off(?: work)?)$/u.test(
      text,
    )
      ? { from: today, to: today, label: "today" }
      : undefined);
  const which = [YES, OFF, WHICH, EDGE, REST].find((pattern) => asks(context, pattern));
  if (!which) return undefined;
  const all = shiftsOf(corpus);
  if (which === YES && !period && !all.length) return undefined;
  const from = !period?.from || period.from < today ? today : period.from;
  const span: Period = period ?? { from: today, label: "from today" };
  const understood = `Your shifts${during(period) || ", from today"}`;
  if (!all.length) return withoutShifts(context, which === EDGE ? EDGE.exec(full) : null);
  const ahead = all.filter(({ span }) => !isOver(span, corpus));
  const last = all.at(-1)?.span.lastDay ?? today;
  const known = ` Your calendar has shifts up to ${longDay(last, today)}.`;

  if (which === EDGE) {
    const starts = /\b(?:start\w*|clock (?:on|in))\b/u.test(full);
    const days = { from, to: period?.to ?? (period ? from : today), label: "" };
    const within = { ...span, from, ...(period?.to ? { to: period.to } : { to: today }) };
    // "On Saturday morning" a night that began on Friday is over, and "tonight" today's shift is.
    const found = starts
      ? all.find((shift) => inPeriod(shift.span.start, within))
      : (ahead.find(({ span }) => span.end && inPeriod(span.end, within)) ??
        ahead.find(({ span }) => inPeriod(span.start, within)) ??
        ahead.find(({ span }) => overlaps(span, days)));
    if (!found)
      return result(
        "not-found",
        `Your calendar has no shift ${period?.label ?? onDay(today, today)}.${nextOf(ahead, corpus)}`,
        ahead.slice(0, 1).map(({ entry }) => entry),
        understood,
      );
    const moment = starts ? found.span.start : (found.span.end ?? found.span.start);
    return result(
      "fact",
      `You ${starts ? "start" : "finish"} at ${clockText(moment.time ?? "00:00")} ${onDay(moment.day, today)}: ${describe(found, corpus)}.`,
      [found.entry],
      `The ${starts ? "start" : "end"} of your shift${during(period)}`,
      [found],
    );
  }

  if (which === REST) {
    const weekend = /\bweekend\b/u.test(full);
    const until = period?.to ?? last;
    const free: string[] = [];
    for (let day = from; day <= until && day <= last && free.length < 40; day = addDays(day, 1)) {
      const range = { from: day, to: weekend ? addDays(day, 1) : day, label: "" };
      if (weekend && new Date(`${day}T12:00:00Z`).getUTCDay() !== 6) continue;
      if (!all.some(({ span }) => overlaps(span, range))) free.push(day);
    }
    const [first] = free;
    if (!first)
      return result(
        "not-found",
        `You have a shift on every ${weekend ? "weekend" : "day"} ${period?.label ?? "that is in your calendar"}.${known}`,
        [],
        "Days without a shift",
      );
    const many = /\bdays\b/u.test(full);
    return result(
      many ? "list" : "fact",
      many
        ? `You have no shift on ${listed(
            free.map((day) => longDay(day, today)),
            8,
          )}.${known}`
        : `Your next ${weekend ? "weekend" : "day"} without a shift is ${first === today ? "today, " : ""}${longDay(first, today)}.${known}`,
      [],
      "Days without a shift",
    );
  }

  const starting = ahead.filter(({ span: { start } }) =>
    period
      ? inPeriod(start, { ...span, from }) ||
        (!!period.fromTime && inPeriod(start, { from, to: period.to ?? from, label: "" }))
      : true,
  );
  // One that began the night before is still work that morning.
  const running = period
    ? ahead.filter((shift) => !starting.includes(shift) && overlaps(shift.span, { ...span, from }))
    : [];
  if (which === WHICH) {
    const next = !period && /\bnext\b|^when\b/u.test(full);
    const shown = next ? starting.slice(0, 1) : starting;
    if (!shown.length && !running.length)
      return result(
        "not-found",
        `Your calendar has no shifts ${span.label}.${nextOf(ahead, corpus)}`,
        ahead.slice(0, 1).map(({ entry }) => entry),
        understood,
      );
    if (next && shown[0])
      return result(
        "fact",
        `Your next shift is ${describe(shown[0], corpus)}.${starting[1] ? ` After that: ${describe(starting[1], corpus)}.` : ""}`,
        starting.slice(0, 2).map(({ entry }) => entry),
        "Your next shift",
        shown,
      );
    return result(
      "list",
      `${
        shown.length
          ? `You have ${amountOf(shown.length, "shift")} ${span.label}: ${listed(
              shown.map(
                ({ entry, span }) =>
                  // One day is named once: "one shift on Wednesday 26 May: “Late shift”, 13:00 to 21:00".
                  `${quote(titleOf(entry.item), 60)}${period?.from && period.from === period.to ? short(span, today).replace(/^on [^,]+/u, "") : ` ${short(span, today)}`}`,
              ),
              10,
            )}.`
          : `No shift starts ${span.label}.`
      }${running.length ? ` ${stillOn(running, corpus)}` : ""}${last < (period?.to ?? "") ? known : ""}`,
      [...shown, ...running].map(({ entry }) => entry),
      understood,
      shown,
    );
  }

  const off = which === OFF;
  const kind = KINDS.find(([asked]) => which === YES && asked.test(text));
  if (kind) {
    const [, called, fits] = kind;
    const isKind = ({ entry, span: { start, end } }: Shift) =>
      called.test(entry.item.title) ||
      (!KINDS.some(([, other]) => other.test(entry.item.title)) &&
        fits(start.time ?? "00:00", !!end && end.day > start.day));
    const all = [...running, ...starting];
    const shown = all.filter(isKind);
    const others = all.filter((one) => !isKind(one));
    const list = (some: readonly Shift[]) =>
      listed(
        some.map((shift) => describe(shift, corpus)),
        8,
      );
    return result(
      "fact",
      shown.length
        ? `Yes. You have ${list(shown)}.`
        : `${others.length ? `Your calendar has nothing that looks like that ${span.label}. It has ${list(others)}` : `No, your calendar has no shift ${span.label}`}.`,
      (shown.length ? shown : others).map(({ entry }) => entry),
      understood,
      shown,
    );
  }
  if (starting.length || running.length) {
    const [first] = starting;
    return result(
      "fact",
      first
        ? `${off ? "No" : "Yes"}. You have ${listed(starting.map((shift) => describe(shift, corpus)))}.${running.length ? ` ${stillOn(running, corpus)}` : ""}`
        : `No shift starts ${span.label}. ${stillOn(running, corpus)}`,
      [...starting, ...running].map(({ entry }) => entry),
      understood,
      starting,
    );
  }
  const said = period?.from && period.from === period.to ? mentioning(period.from, corpus) : [];
  return result(
    "fact",
    `${off ? "Yes" : "No"}, your calendar has no shift ${span.label}.${
      said.length
        ? ` But ${listed(said.map(({ item }) => quote(titleOf(item), 80)))} ${said.length === 1 ? "mentions" : "mention"} a shift on that date, so check.`
        : ""
    }${(period?.from ?? now.day) > last ? known : ""}`,
    said,
    understood,
  );
};

/** A task or a message about a shift on this date, which the calendar may not have. */
function mentioning(day: string, corpus: Corpus): Entry[] {
  const date = dateText(day, day);
  return corpus.entries.filter(
    ({ item }) =>
      ["task", "email", "note", "chat"].includes(item.kind) &&
      !item.done &&
      SHIFT.test(`${item.title} ${item.text ?? ""}`) &&
      new RegExp(`(?<!\\d)${date}\\b`, "u").test(`${item.title} ${item.text ?? ""}`),
  );
}
const describe = ({ entry, span }: Shift, corpus: Corpus) =>
  `${quote(titleOf(entry.item), 80)} ${whenOf(span, corpus)}${placeOf(entry.item)}`;
const short = ({ start, end }: Span, today: string) =>
  `on ${longDay(start.day, today)}${start.time && end?.time ? `, ${clockText(start.time)} to ${clockText(end.time)}` : ""}`;
const stillOn = (running: readonly Shift[], corpus: Corpus) =>
  running
    .map(
      ({ entry, span }) =>
        `${quote(titleOf(entry.item), 80)}, which starts ${onDay(span.start.day, corpus.calendar.today)}, ends at ${clockText(span.end?.time ?? "00:00")} ${onDay(span.end?.day ?? span.lastDay, corpus.calendar.today)}.`,
    )
    .join(" ");
const nextOf = ([next]: readonly Shift[], corpus: Corpus) =>
  next ? ` The next is ${describe(next, corpus)}.` : "";

/** For somebody who keeps no shifts: what the day has, without a yes or a no. */
function withoutShifts(
  { corpus, reading: { period } }: Parameters<Answerer>[0],
  edge: RegExpExecArray | null,
) {
  const { today } = corpus.calendar;
  const day: Period = period ?? { from: today, to: today, label: onDay(today, today) };
  const held = corpus.entries
    .filter(({ item }) => item.kind === "event" && !CANCELLED.test(item.title))
    .flatMap((entry) =>
      entry.spans
        .filter((span) => span.start.time && overlaps(span, day))
        .map((span) => ({ entry, span })),
    )
    .sort((a, b) => a.span.start.at - b.span.start.at);
  const cannot = "Your calendar has no shifts or working hours, so I can't tell.";
  const understood = `${capital("your working hours")}${during(period)}`;
  if (!held.length || !day.to)
    return result(
      "not-found",
      `${cannot} Nothing with a time is in it ${day.label}.`,
      [],
      understood,
    );
  const start = /start|clock (?:on|in)/u.test(edge?.[1] ?? edge?.[2] ?? "");
  const one = edge && (start ? held[0] : held.at(-1));
  return result(
    "fact",
    one
      ? `${cannot} The ${start ? "first" : "last"} thing in it ${day.label} is ${quote(titleOf(one.entry.item), 80)}, ${whenOf(one.span, corpus)}.`
      : `${cannot} It has ${listed(held.map(({ entry, span }) => `${quote(titleOf(entry.item), 80)} ${short(span, today)}`))}.`,
    (one ? [one] : held).map(({ entry }) => entry),
    understood,
  );
}
