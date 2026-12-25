// AUTHORED-BY Claude Opus 5.6
/** The spaces in a calendar: when there is time, what is in the way, and where to be. */
import { addDays, clockText, daySpan, daysBetween, longDay, onDay } from "../calendar.js";
import type { Corpus, Entry, Span } from "../corpus.js";
import type { Period } from "../period.js";
import {
  amountOf,
  assignee,
  capital,
  clean,
  happening,
  isOver,
  isOvernight,
  join,
  listed,
  placeOf,
  quote,
  result,
  titleOf,
} from "../phrases.js";
import { stemmed } from "../words.js";
import { type Answerer, asks, having, occurrence, overlaps } from "./common.js";
import { attending } from "./facts.js";

interface Held {
  readonly entry: Entry;
  readonly span: Span;
}
const TIMED = ["event", "booking", "trip"] as const;
const order: Record<string, number> = { event: 0, trip: 1, booking: 2 };
const minutesAt = (span: Span) => span.end?.at ?? span.start.at;

/** What is in the calendar in a period, soonest first, with one of each pair kept in two apps. */
function held(corpus: Corpus, period: Period): Held[] {
  const all = corpus.entries
    .filter(({ item }) => (TIMED as readonly string[]).includes(item.kind))
    .flatMap((entry) =>
      entry.spans.filter((span) => overlaps(span, period)).map((span) => ({ entry, span })),
    )
    .sort(
      (a, b) =>
        a.span.start.at - b.span.start.at ||
        (order[a.entry.item.kind] ?? 3) - (order[b.entry.item.kind] ?? 3),
    );
  return all.filter(
    (hit, at) => !all.slice(0, at).some((other) => other.entry !== hit.entry && isCopy(other, hit)),
  );
}
/** One thing in Trips and in Calendar: another kind, on the same day, with a word in common. */
function isCopy(a: Held, b: Held): boolean {
  return (
    a.entry.item.kind !== b.entry.item.kind &&
    a.span.start.day === b.span.start.day &&
    !!a.span.start.time === !!b.span.start.time &&
    [...a.entry.title].some((term) => b.entry.title.has(term))
  );
}

const day = (period: Period, today: string): string =>
  period.from ? (period.from < today ? today : period.from) : today;
const time = ({ start, end }: Span) =>
  end?.time && end.day === start.day
    ? `${clockText(start.time ?? "00:00")} to ${clockText(end.time)}`
    : clockText(start.time ?? "00:00");

/** The part of a span that is on a day: a party until 01:30 takes little of the next one. */
function clipped(span: Span, on: string): { from: string; to: string } | undefined {
  const { start, end, lastDay } = span;
  if (!start.time || (lastDay !== start.day && !isOvernight(span))) return undefined;
  const from = start.day < on ? "00:00" : start.time;
  return { from, to: !end?.time ? from : end.day > on ? "23:59" : end.time };
}
const timeOn = (span: Span, on: string) => {
  const { start, end } = span;
  if (start.day < on && end?.time) return `until ${clockText(end.time)}`;
  return end && end.day > on ? `from ${clockText(start.time ?? "00:00")}` : time(span);
};

const FREE =
  /^(?:when(?:abouts)?|(?:what|which) (?:times?|days?|evenings?|nights?|afternoons?|mornings?)) (?:am|are|will) (?:i|we) (?:be )?(?:next |all )?(?:free|available|not busy|not doing anything)(?: (?:at|on|in|for)(?: the)?)?(?: (?:day|evenings?|nights?|afternoons?|mornings?|weekend))?$|^when (?:do|will) (?:i|we) (?:next )?have (?:any |some |a )?(?:free |spare )(?:time|moment|day|evening|afternoon|morning|hour)$|^when is my next free (?:day|evening|night|afternoon|morning|time|slot)$|^(?:do (?:i|we) have|have (?:i|we) got|is there|are there) (?:any |a |some )?(?:(?:free|spare) (?:time|days?|evenings?|nights?|slots?|hours?)|gaps?(?: in my (?:calendar|day|diary|schedule))?)$|^how much free time do (?:i|we) have$/u;

/** "When am I free this week?" */
export const gaps: Answerer = (context) => {
  const { corpus, reading } = context;
  const [asked] = asks(context, FREE) ?? [];
  if (!asked || reading.past) return undefined;
  const { today, now } = corpus.calendar;
  const evenings = /\b(?:evening|night)s?\b/u.test(reading.full);
  const mornings = /\bmornings?\b/u.test(reading.full);
  const afternoons = /\bafternoons?\b/u.test(reading.full);
  const { period } = reading;
  const from = day(period ?? { label: "" }, today);
  const last = period?.to ?? addDays(from, 6);
  if (last < from) return undefined;
  const to = daysBetween(from, last) > 13 ? addDays(from, 13) : last;
  const [start, end] = evenings
    ? ["17:00", "23:59"]
    : mornings
      ? ["00:00", "12:00"]
      : afternoons
        ? ["12:00", "18:00"]
        : [period?.fromTime ?? "00:00", period?.toTime ?? "23:59"];
  const part = evenings ? "evening" : mornings ? "morning" : afternoons ? "afternoon" : "day";
  const window = (on: string): Period => ({
    from: on,
    to: on,
    fromTime: start as string,
    toTime: end as string,
    label: "",
  });
  if (from === to) {
    const busy = held(corpus, window(from)).filter(({ span }) => !isOver(span, corpus));
    const when = onDay(from, today);
    const understood = `The free time ${when}`;
    if (!busy.length)
      return result(
        "fact",
        `You're free ${part === "day" && !period?.fromTime ? "" : `in that part of the day `}${when}: nothing${from === today ? " else" : ""} is in your calendar.`,
        [],
        understood,
      );
    const whole = busy.filter(({ span }) => !clipped(span, from));
    const timed = busy.filter(({ span }) => clipped(span, from));
    if (whole[0] && !timed.length)
      return result(
        "fact",
        `You have ${quote(titleOf(whole[0].entry.item), 100)} all day ${when}.`,
        busy.map(({ entry }) => entry),
        understood,
      );
    const open: string[] = [];
    // The end of what came before, as a time of the day.
    let until = from === today && (now.time ?? "") > (start as string) ? now.time : start;
    let first = true;
    for (const { span } of timed) {
      const { from: begins, to: ends } = clipped(span, from) as { from: string; to: string };
      if (begins > (until as string))
        open.push(
          first
            ? `${from === today ? "until" : "before"} ${clockText(begins)}`
            : `from ${clockText(until as string)} to ${clockText(begins)}`,
        );
      first = false;
      if (ends > (until as string)) until = ends;
    }
    if ((until as string) < (end as string)) open.push(`after ${clockText(until as string)}`);
    return result(
      "list",
      `${capital(when)}, ${open.length ? `you're free ${join(open)}` : `you have no free time${part === "day" && !period?.fromTime ? "" : " in that part of the day"}`}. Your calendar has ${listed(
        timed.map(({ entry, span }) => `${quote(titleOf(entry.item), 80)}, ${timeOn(span, from)}`),
        6,
      )}.${whole.length ? ` ${listed(whole.map(({ entry }) => quote(titleOf(entry.item), 80)))} ${whole.length === 1 ? "is" : "are"} there for the whole day.` : ""}`,
      busy.map(({ entry }) => entry),
      understood,
    );
  }
  const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, at) => addDays(from, at));
  // A day that had something this morning is not a free day.
  const each = days.map((on) => ({ on, busy: held(corpus, window(on)) }));
  const free = each.filter(({ busy }) => !busy.length);
  const taken = each.filter(({ busy }) => busy.length);
  const name = (on: string) =>
    on === today ? "today" : on === addDays(today, 1) ? "tomorrow" : longDay(on, today);
  const span = daySpan(from, to, today);
  const [next] = free;
  if (next && /\bnext free\b/u.test(reading.full))
    return result(
      "fact",
      `Your next ${part} with nothing in your calendar is ${name(next.on)}.`,
      [],
      `The next free ${part}`,
    );
  const what = part === "day" ? "" : ` in the ${part}`;
  // The times say more than the names: "tomorrow, 09:30 to 09:45 and 14:00 to 15:00".
  const taking = ({ on, busy }: (typeof each)[number]) =>
    `${name(on)}, ${join(
      busy.map(({ entry, span }) =>
        clipped(span, on) ? timeOn(span, on) : `all day for ${quote(titleOf(entry.item), 60)}`,
      ),
    )}`;
  const rest = taken.length
    ? ` Taken: ${(taken.length > 7 ? taken.slice(0, 7) : taken).map(taking).join("; ")}${taken.length > 7 ? `; and ${amountOf(taken.length - 7, "more day")}` : ""}.`
    : "";
  return result(
    "list",
    `${
      free.length
        ? `Nothing is in your calendar${what} on ${join(free.map(({ on }) => name(on)))}.`.replace(
            /on (?=today|tomorrow)/u,
            "",
          )
        : `Every ${part} has something in your calendar, from ${span}.`
    }${rest}`,
    [...new Set(taken.flatMap(({ busy }) => busy.map(({ entry }) => entry)))],
    `Free ${part}s, ${span}`,
  );
};

const CLASH =
  /^(?:(?:do|does|are|is|have|am) )?(?:(?:any of )?(?:my|our|the) )?(?:there )?(?:i |we )?(?:have |got )?(?:any )?(?:(?:calendar |events?|meetings?|appointments?|things|plans) ?)*(?:clash(?:es|ing)?|overlap(?:s|ping)?|conflicts?|conflicting|double[- ]book(?:ed|ings?))(?: (?:events?|meetings?|appointments?|bookings|plans|with each other|each other))?(?: (?:in|on) my (?:calendar|diary))?$|^(?:what|which) (?:events?|meetings?|appointments?|things)? ?(?:clash|overlap|conflict)(?:es|s)?$/u;
/** "Do any of my events clash?" */
export const clashes: Answerer = (context) => {
  const { corpus, reading } = context;
  if (!asks(context, CLASH) || reading.past) return undefined;
  const { today } = corpus.calendar;
  const { period } = reading;
  const from = day(period ?? { label: "" }, today);
  const to = period?.to ?? addDays(from, 30);
  if (to < from) return undefined;
  const range = `from ${daySpan(from, to, today)}`.replace(/^from (?!.* to )/u, "on ");
  const all = held(corpus, { from, to, label: "" }).filter(({ span }) => !isOver(span, corpus));
  const timed = all.filter(({ span }) => span.start.time && span.end?.time);
  const pairs: [Held, Held][] = [];
  for (const [at, one] of timed.entries())
    for (const two of timed.slice(at + 1)) {
      if (two.span.start.at >= minutesAt(one.span)) break;
      if (one.entry !== two.entry && !isStay(one) && !isStay(two)) pairs.push([one, two]);
    }
  // A stay or a trip covers whole days, and what else is on then may have to be missed.
  const away = all
    .filter(
      ({ entry, span }) =>
        entry.item.kind === "trip" || (!span.start.time && span.lastDay > span.start.day),
    )
    .flatMap((trip) => {
      const during = timed.filter(
        (other) =>
          other.entry.item.kind === "event" &&
          overlaps(other.span, { from: trip.span.start.day, to: trip.span.lastDay, label: "" }) &&
          ![...other.entry.title].some((term) => trip.entry.title.has(term)),
      );
      return during.length ? [{ trip, during }] : [];
    })
    .filter(
      (one, at, list) =>
        list.findIndex(({ trip }) => trip.span.start.day === one.trip.span.start.day) === at,
    );
  const understood = `Events that overlap ${range}`;
  if (!pairs.length && !away.length)
    return result("not-found", `Nothing in your calendar overlaps ${range}.`, [], understood);
  const paired = new Set(pairs.flat().map(({ span }) => span));
  const left = away.flatMap(({ trip, during }) => {
    const others = during.filter(({ span }) => !paired.has(span));
    return others.length ? [{ trip, during: others }] : [];
  });
  const parts = pairs.map(
    ([one, two]) =>
      `${quote(titleOf(one.entry.item), 80)} (${time(one.span)}) and ${quote(titleOf(two.entry.item), 80)} (${time(two.span)}) ${onDay(two.span.start.day, today)}`,
  );
  const trips = left.map(
    ({ trip, during }) =>
      `While you're on ${quote(titleOf(trip.entry.item), 80)}, your calendar also has ${listed(
        during.map(
          ({ entry, span }) =>
            `${quote(titleOf(entry.item), 80)} ${onDay(span.start.day, today)} at ${clockText(span.start.time as string)}`,
        ),
      )}.`,
  );
  return result(
    "list",
    `${pairs.length ? `${pairs.length === 1 ? "One pair overlaps" : `${capital(amountOf(pairs.length, "pair"))} overlap`}: ${listed(parts)}.` : `No two events overlap ${range}.`}${trips.length ? ` ${trips.join(" ")}` : ""}`,
    [...pairs.flat(), ...left.flatMap(({ trip, during }) => [trip, ...during])].map(
      ({ entry }) => entry,
    ),
    understood,
  );
};
const isStay = ({ span }: Held) => span.lastDay !== span.start.day;

/** "Does anything clash with parents' evening?" */
export const clashing: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(
    context,
    /^(?:does|do|is|are|will|would) (?:anything|something|any(?: of my)? \w+)(?: else)? (?:clash|overlap|conflict)(?:es|s|ing)? with (?:the |my |our )?(.+)$|^what(?: else)? (?:clash|overlap|conflict)(?:es|s)? with (?:the |my |our )?(.+)$/u,
  );
  const terms = corpus.stemsOf(match?.[1] ?? match?.[2] ?? "");
  if (!match || !terms.length || reading.past) return undefined;
  const { today } = corpus.calendar;
  const [first] = having(corpus, terms, [...TIMED])
    .filter(({ entry }) => terms.every((term) => entry.title.has(term)))
    .flatMap(({ entry }) => {
      const span = occurrence(entry, corpus, false, reading.period);
      return span && !isOver(span, corpus) ? [{ entry, span }] : [];
    })
    .sort((a, b) => a.span.start.at - b.span.start.at);
  if (!first) return undefined;
  const { entry, span } = first;
  const range = { from: span.start.day, to: span.lastDay, label: "" };
  const others = held(corpus, range).filter(
    (other) => other.entry !== entry && !isCopy(other, first) && !isCopy(first, other),
  );
  const all = others.filter(
    ({ span: other }) =>
      !other.start.time ||
      !span.start.time ||
      (other.start.at < minutesAt(span) && minutesAt(other) > span.start.at),
  );
  const near = others.filter((other) => !all.includes(other));
  const say = ({ entry, span }: Held) =>
    `${quote(titleOf(entry.item), 80)} (${span.start.time ? time(span) : "all day"})`;
  return result(
    all.length ? "list" : "fact",
    `${all.length ? `Yes: ${listed(all.map(say))}.` : "No, nothing in your calendar overlaps it."} ${happening(entry, span, corpus)}${
      !all.length && near.length && span.lastDay === span.start.day
        ? ` The same day also has ${listed(near.map(say))}.`
        : ""
    }`,
    [entry, ...all.map(({ entry }) => entry)],
    `What overlaps ${quote(titleOf(entry.item), 80)} ${onDay(span.start.day, today)}`,
    [first],
  );
};

/** "Where do I need to be at 3pm on Wednesday?" */
export const whereabouts: Answerer = (context) => {
  const { corpus, reading } = context;
  const { period } = reading;
  if (
    !period ||
    reading.past ||
    !asks(
      context,
      /^where (?:do|will|should|am|must|are) (?:i|we) (?:need to |have to |supposed to |meant to |going to )?(?:be|going)$/u,
    )
  )
    return undefined;
  const { today } = corpus.calendar;
  const from = day(period, today);
  const here = held(corpus, { ...period, from }).filter(({ span }) => !isOver(span, corpus));
  const understood = `Where to be ${period.label}`;
  if (here.length) {
    const placed = here.filter(({ entry }) => entry.item.location);
    return result(
      "list",
      listedSentences(here.slice(0, 4).map(({ entry, span }) => happening(entry, span, corpus))) +
        (placed.length < Math.min(here.length, 4)
          ? ` No place is saved for ${listed(
              here
                .slice(0, 4)
                .filter(({ entry }) => !entry.item.location)
                .map(({ entry }) => quote(titleOf(entry.item), 60)),
            )}.`
          : ""),
      here.map(({ entry }) => entry),
      understood,
      here,
    );
  }
  const later = held(corpus, { from, to: period.to ?? from, label: "" }).filter(
    ({ span }) => !isOver(span, corpus),
  );
  return result(
    later.length ? "fact" : "not-found",
    `Nothing in your calendar is ${period.label}.${
      later.length
        ? ` That day has ${listed(later.map(({ entry, span }) => `${quote(titleOf(entry.item), 80)}, ${span.start.time ? time(span) : "all day"}${placeOf(entry.item)}`))}.`
        : ""
    }`,
    later.map(({ entry }) => entry),
    understood,
  );
};
const listedSentences = (sentences: readonly string[]) => sentences.join(" ");

/** "What time do I need to leave for the dentist?": the way there is in no pod. */
export const leaving: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(
    context,
    /^(?:what time|when) (?:do|should|must|shall) (?:i|we) (?:need to |have to |ought to )?(leave(?: the house| home| work)?|set off|head out|get up|wake up|set my alarm(?: for)?)(?: (?:for|to get to|to go to|to catch|to be at) (?:the |my |our )?(.+))?$/u,
  );
  if (!match || reading.past) return undefined;
  const { today } = corpus.calendar;
  const { period } = reading;
  const up = /^(?:get|wake|set my)/u.test(match[1] ?? "");
  const cannot = up
    ? "Your pod doesn't say when you should get up."
    : "Your pod doesn't say how long the way takes, so I can't tell when to leave.";
  const words = match[2];
  const airport = !!words && /^airport$/u.test(words);
  const skip = stemmed("leave set head house home work alarm wake");
  const terms = airport
    ? ["flight"]
    : words
      ? reading.subject.filter((term) => !skip.has(term))
      : [];
  if (words && !terms.length) return undefined;
  const from = period ? day(period, today) : up ? addDays(today, 1) : today;
  const first = having(corpus, terms, [...TIMED])
    .flatMap(({ entry }) =>
      entry.spans
        .filter(
          (span) =>
            span.start.time &&
            !isOver(span, corpus) &&
            overlaps(span, { ...period, from, label: "" }) &&
            span.start.at > corpus.calendar.now.at,
        )
        .map((span) => ({ entry, span })),
    )
    .sort((a, b) => a.span.start.at - b.span.start.at)[0];
  if (!first)
    return words
      ? undefined
      : result(
          "not-found",
          `${cannot} Nothing with a time is in your calendar ${period?.label ?? onDay(from, today)}.`,
          [],
          "The first thing with a time",
        );
  return result(
    "fact",
    `${cannot} ${words ? "" : "First: "}${happening(first.entry, first.span, corpus)}`,
    [first.entry],
    words ? `The start of ${quote(titleOf(first.entry.item), 80)}` : "The first thing with a time",
    [first],
  );
};

/** "Who am I having lunch with on Sunday?" */
export const companions: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(
    context,
    /^who (?:am|are|will|do) (?:i|we) (?:be )?(?:having |going (?:out )?(?:to |for )|eating |meeting for |have |got )?(?:a )?(.+) with$/u,
  );
  if (!match || reading.past) return undefined;
  const drop = stemmed("have eat meet go going");
  const terms = reading.terms.filter((term) => !drop.has(term));
  if (!terms.length) return undefined;
  const { period } = reading;
  // "Dinner with Maya: bring the Lisbon list" is not the way to Lisbon.
  const coming = having(corpus, terms, ["event", "trip"])
    .filter(({ entry }) => terms.every((term) => entry.title.has(term) || entry.side.has(term)))
    .flatMap(({ entry }) => {
      const span = occurrence(entry, corpus, false, period);
      return span && !isOver(span, corpus) ? [{ entry, span }] : [];
    })
    .sort((a, b) => a.span.start.at - b.span.start.at);
  const [first] = coming;
  if (!first) return undefined;
  // "Lunch at Carol's" names somebody, though nobody is invited to it.
  const titledIn = ({ item }: Entry) =>
    corpus
      .mentions(`x ${item.title}`)
      .flatMap(({ people }) => (people.length === 1 ? [clean(people[0]?.name ?? "", 80)] : []));
  // A trip, its flight and its days in the calendar are one thing. Any of them can say who.
  const next =
    coming.find(
      ({ entry, span }) =>
        span.start.day <= first.span.lastDay &&
        (attending(entry, corpus).length || titledIn(entry).length),
    ) ?? first;
  const { item } = next.entry;
  const names = attending(next.entry, corpus);
  const titled = titledIn(next.entry);
  const people = [...new Set(names.length ? names : titled)];
  return result(
    people.length ? "fact" : "not-found",
    `${people.length ? `With ${join(people)}${names.length ? "" : ", going by its name"}. ` : "Your pod doesn't say who with. "}${happening(next.entry, next.span, corpus)}`,
    [next.entry],
    `Who is at ${quote(titleOf(item), 80)}`,
    [next],
  );
};

export const isOwn = (entry: Entry, corpus: Corpus): boolean =>
  entry.item.kind === "task" && !entry.item.done && !assignee(entry.item, corpus);
