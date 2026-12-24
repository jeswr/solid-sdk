// AUTHORED-BY Claude Opus 5.6
/** When, where, how long, how soon, what is next and what is on. */
import { addDays, daySpan, daysBetween, longDay, onDay, weekday } from "../calendar.js";
import { type Entry, fact, type Span } from "../corpus.js";
import type { PodAnswer } from "../items.js";
import type { Period } from "../period.js";
import {
  amountOf,
  appName,
  assignee,
  bookingType,
  briefly,
  capital,
  clean,
  dueOf,
  happening,
  isOver,
  listed,
  quote,
  result,
  titleOf,
  whenOf,
} from "../phrases.js";
import { stemmed, stems } from "../words.js";
import {
  type Answerer,
  about,
  type Context,
  during,
  having,
  inPeriod,
  nameWords,
  occurrence,
  overlaps,
  type Question,
  typed,
} from "./common.js";
import { spent } from "./money.js";

interface Hit {
  entry: Entry;
  span: Span;
  score: number;
}
/** Words that say which end of something is meant, not what it is. */
const ENDS = stemmed("arriv land end finish over close stop");
const STARTS = stemmed("start begin leav depart open time date day due take off place");

/** The ones that are never part of a name, unlike the two words of "open day". */
const NEVER_NAMES = stemmed(
  "time date arriv land end finish over close stop start begin leav depart due take off place venue location live",
);

function subjectOf({ corpus, reading }: Question, drop: ReadonlySet<string>): string[] {
  const { subject } = reading;
  const names = nameWords(corpus, reading);
  const kept = subject.filter((term) => !drop.has(term) || names.has(term));
  const isTitle = (terms: readonly string[]) =>
    terms.length > 1 &&
    terms.length > kept.length &&
    corpus.entries.some(({ title }) => terms.every((term) => title.has(term)));
  if (isTitle(subject)) return [...subject];
  const name = subject.filter((term) => !NEVER_NAMES.has(term));
  return isTitle(name) ? name : kept;
}

/** The words are what it is called or where it is, not somewhere in its text. */
const called = ({ title, side }: Entry, terms: readonly string[]) =>
  terms.every((term) => title.has(term) || side.has(term));

/** Items with a time that match, best first. Those that fit equally well are ordered by time. */
function dated(
  context: Question,
  terms: readonly string[],
  past: boolean,
  suits: (span: Span, entry: Entry) => boolean = () => true,
  period: Period | undefined = context.reading.period,
): Hit[] {
  const { corpus, reading } = context;
  const wanted = reading.kind?.kinds;
  const place = /\bto (?:the )?([a-z]+)/u.exec(reading.text)?.[1];
  const towards = reading.corrected.find(([from]) => from === place)?.[1] ?? place;
  const hits = having(corpus, terms).flatMap(({ entry, score }): Hit[] => {
    const { item } = entry;
    let span: Span | undefined;
    let fit = score;
    if (item.kind === "event" || item.kind === "booking" || item.kind === "trip")
      span = occurrence(entry, corpus, past, period);
    // A place where someone is only named in the notes says nothing about them.
    else if (item.kind === "place" && past && called(entry, terms))
      span = occurrence(entry, corpus, past, period);
    else if (
      item.kind === "task" &&
      !item.done &&
      entry.due &&
      (!period || inPeriod(entry.due, period))
    ) {
      span = { start: entry.due, lastDay: entry.due.day };
      if (!/\b(?:due|deadline|need|have to|must|should)\b/u.test(reading.text)) fit -= 0.3;
    } else if (
      past &&
      entry.date &&
      (item.kind === "transaction" ||
        item.kind === "journal" ||
        (item.kind === "task" && item.done)) &&
      (!period || inPeriod(entry.date, period))
    ) {
      span = { start: entry.date, lastDay: entry.date.day };
      fit -= 0.35;
    }
    if (!span || !suits(span, entry)) return [];
    if (wanted?.includes(item.kind)) fit += 0.3;
    // "The launch" is the thing that ends in that word, not a rehearsal for it.
    if (item.kind !== "task" && [...entry.title].at(-1) === terms.at(-1)) fit += 0.2;
    if (towards && item.kind === "booking") {
      const to = fact(item, "to")?.value.toLowerCase();
      if (to) fit += to.includes(towards) ? 0.15 : -0.15;
    }
    return [{ entry, span, score: fit }];
  });
  if (!hits.length) return [];
  // A question about the future prefers what is still to come, whatever its wording.
  const { now } = corpus.calendar;
  const right = hits.filter(({ span }) => (past ? span.start.at <= now.at : !isOver(span, corpus)));
  const pool = right.length ? right : hits;
  const best = Math.max(...pool.map(({ score }) => score));
  const near = pool.filter(({ score }) => score >= best - 0.13);
  const later = right.length ? past : !past;
  const order: Record<string, number> = { trip: 0, booking: 1, event: 2 };
  return near.sort((a, b) =>
    a.span.start.day === b.span.start.day
      ? // On one day: the trip before its journeys, and a booking before a calendar's copy of it.
        (order[a.entry.item.kind] ?? 3) - (order[b.entry.item.kind] ?? 3) ||
        a.span.start.at - b.span.start.at
      : (a.span.start.at - b.span.start.at) * (later ? -1 : 1),
  );
}

/** Entries for the same thing in two apps, such as a flight in Trips and in Calendar. */
function twins(first: Hit, hits: readonly Hit[]): Hit[] {
  return hits.filter(
    (other) =>
      other !== first &&
      other.entry.item.kind !== first.entry.item.kind &&
      ["event", "booking", "trip"].includes(other.entry.item.kind) &&
      other.span.start.day === first.span.start.day &&
      (other.entry.item.kind === "event"
        ? [...first.entry.title].some((term) => other.entry.title.has(term))
        : true),
  );
}

/** The same thing kept in another app, found by its day and by what the two titles share. */
function copiesOf({ entry, span }: Hit, context: Context): Hit[] {
  return context.corpus.entries.flatMap((other) => {
    if (other.item.kind === entry.item.kind || !["event", "booking"].includes(other.item.kind))
      return [];
    if ([...other.title].filter((term) => entry.title.has(term)).length < 2) return [];
    const at = other.spans.find(({ start }) => start.day === span.start.day);
    return at ? [{ entry: other, span: at, score: 0 }] : [];
  });
}

function sentence({ entry, span }: Hit, context: Context): string {
  const { corpus } = context;
  const { item } = entry;
  const { today } = corpus.calendar;
  if (item.kind === "task")
    return item.done
      ? `You finished ${quote(titleOf(item))} ${onDay(span.start.day, today)}.`
      : `${quote(titleOf(item))} is ${dueOf(entry, corpus)}${assignee(item, corpus) ? `, for ${assignee(item, corpus)}` : ""}.`;
  if (item.kind === "transaction") return spent(entry, corpus);
  if (item.kind === "journal")
    return `Your journal entry ${quote(titleOf(item))} is from ${longDay(span.start.day, today)}.`;
  return happening(entry, span, corpus);
}

const ASKS_WHEN =
  /\bwhen\b|\bwhat (?:time|day|date)\b|\bwhich day\b|\bhow soon\b|\b(?:date|time) (?:of|for)\b|\bwhat is the (?:date|time)\b|\bwhat (?:was|is) (?:my|our|the) (?:last|previous|most recent)\b/gu;
/** Verbs for going somewhere, which the booking of it does not repeat. */
const GOING = stemmed("take catch travel visit go");
const WENT =
  /\b(?:been|gone|go|went|tak(?:e|en)|took|visit(?:ed)?|travel(?:led)?|fly|flew|flown|stay(?:ed)?|last|previous|most recent)\b/u;
const DUE = /\b(?:due|deadline|task|todo)\b/u;
const PAYING = stemmed("pay buy spend");

export const when: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, past } = reading;
  const asked = claims.says(ASKS_WHEN);
  if (
    !asked &&
    !/^(?:is|are|am|was|were|do|did|have|will) (?:not )?(?:there|i|we|my|our|the|dinner|lunch)\b/u.test(
      full,
    )
  )
    return undefined;
  const back =
    /\b(?:get|come|coming|fly|go|be|are|arrive|return) (?:back|home)\b|\breturn(?:ing)?\b/u.test(
      full,
    );
  let terms = subjectOf(context, new Set([...ENDS, ...STARTS])).filter(
    (term) => !GOING.has(term) && !PAYING.has(term),
  );
  // "Is the open day on Sunday?" is not about the poster for it that is due then.
  const named = /^(?:is|are|was|were) /u.test(full);
  const paying = reading.terms.some((term) => PAYING.has(term));
  const suits = (_span: Span, { item }: Entry) =>
    paying
      ? item.kind === "transaction" && (item.amount?.value ?? 0) < 0
      : named && !DUE.test(full)
        ? item.kind !== "task"
        : !(past && WENT.test(full)) || !["task", "transaction", "journal"].includes(item.kind);
  // "Holiday" names a kind of thing, and it is also what people call a day off.
  const titled = having(corpus, [...terms, ...reading.kindStems], ["event"]).some(({ entry }) =>
    [...reading.kindStems].every((term) => entry.title.has(term)),
  );
  if (titled && !terms.length) terms = [...reading.kindStems];
  if (!terms.length && !(asked && reading.kind && past)) return theDate(context);
  claims.period();
  claims.terms([...terms, ...GOING, ...PAYING]);
  if (asked)
    claims.says(
      /\b(?:start\w*|begin\w*|leav\w*|depart\w*|opens?|time|date|day|due|take off|scheduled)\b/gu,
    );
  claims.says(past ? /\b(?:last|previous|most recent|recently)\b/gu : /\b(?:next|soon)\b/gu);
  let hits = dated(context, terms, past, suits);
  // Without a day: "Is the open day on Sunday?" is answered by the day that it is on.
  const { period } = reading;
  const elsewhere = !hits.length && period ? dated(context, terms, past, suits, { label: "" }) : [];
  if (elsewhere.length) return otherDay(context, terms, elsewhere);
  if (claims.says(/\b(?:land|lands|landing|arrive|arrives|arriving|arrived)\b/gu)) {
    // Only a journey lands: the last day of a trip is not its answer.
    hits = hits.filter(({ entry: { item } }) => fact(item, "to"));
    if (!hits.length && !back) return undefined;
  }
  let ending = claims.says(
    /\b(?:end|ends|ending|finish|finishes|finished|over|land|lands|arrive|arrives|landing|close|closes)\b/gu,
  );
  if (!hits.length && back) {
    // Coming home: the last day of the trip, when no journey back is booked.
    hits = dated(
      context,
      terms.filter((term) => !["back", "home", "return"].includes(term)),
      past,
    ).filter(({ entry }) => entry.item.kind !== "booking");
    ending = true;
  }
  if (back) claims.says(/\b(?:back|home|return(?:ing)?)\b/gu);
  const [first] = hits;
  if (!first) return undefined;
  const { item } = first.entry;
  const twinned = twins(first, hits);
  const same = [
    ...twinned,
    ...copiesOf(first, context).filter(
      (copy) => !twinned.some(({ entry }) => entry === copy.entry),
    ),
  ];
  const understood = `${ending ? "The end" : "The time"} of ${quote(typed(reading, terms), 80)}${during(reading.period)}`;
  const { today } = corpus.calendar;
  if (ending && !asked && !/\bover\b/u.test(full)) ending = false;
  if (ending && (first.span.end || first.span.lastDay !== first.span.start.day)) {
    const { end, lastDay } = first.span;
    const over = isOver(first.span, corpus);
    const time = end?.time ? (end.day > lastDay ? " at midnight" : ` at ${end.time}`) : "";
    const arrives = ["flight", "train"].includes(bookingType(item));
    const text = arrives
      ? `Your ${bookingType(item)}${fact(item, "to") ? ` to ${clean(fact(item, "to")?.value ?? "", 80)}` : ""} ${over ? "arrived" : "arrives"} ${onDay(end?.day ?? lastDay, today)}${time}.`
      : `${item.kind === "trip" ? "Your trip " : ""}${quote(titleOf(item))} ${over ? "ended" : "ends"} ${onDay(lastDay, today)}${time}.`;
    return result("fact", text, [first.entry, ...same.map(({ entry }) => entry)], understood, [
      first,
    ]);
  }
  const text = [sentence(first, context)];
  const sources = [first.entry, ...same.map(({ entry }) => entry)];
  for (const { entry, span } of same) {
    // Two copies of one thing that disagree: say so, because one of them is wrong.
    if (
      span.start.time &&
      first.span.start.time &&
      span.start.time !== first.span.start.time &&
      [...entry.title].filter((term) => first.entry.title.has(term)).length >= 2
    )
      text.push(
        `${appName(entry.item.app)} says ${span.start.time} for ${quote(titleOf(entry.item))}, so check which is right.`,
      );
  }
  const shown = new Set(sources);
  const others = hits.filter(({ entry }) => !shown.has(entry) && entry.item.kind === item.kind);
  const clash = others.find(
    ({ entry }) =>
      titleOf(entry.item).toLowerCase() === titleOf(item).toLowerCase() &&
      item.kind !== "booking" &&
      !paying,
  );
  if (clash) {
    text.push(`There is also one of the same name ${whenOf(clash.span, corpus)}.`);
    sources.push(clash.entry);
  } else if (!asked || /\bmeetings\b|\bappointments\b|\bflights\b|\bevents\b/u.test(full)) {
    for (const other of others.slice(0, 2)) {
      text.push(sentence(other, context));
      sources.push(other.entry);
    }
  } else {
    const next = first.entry.spans.find((span) => span.start.at > first.span.start.at);
    if (!past && next && first.entry.item.occurrences)
      text.push(`After that it is ${onDay(next.start.day, today)}.`);
  }
  const over = isOver(first.span, corpus);
  const { now } = corpus.calendar;
  const firm = called(first.entry, terms);
  if (past && first.span.start.at > now.at)
    text.unshift("I found nothing like that before now. Coming up:");
  else if (!asked && !past && over)
    text.unshift("I found nothing like that coming up. The last one:");
  else if (!asked && firm) text.unshift("Yes.");
  return result("fact", text.join(" "), sources, understood, [first]);
};

/** "Is the open day on Sunday?", when it is on another day than that. */
function otherDay(context: Context, terms: readonly string[], hits: readonly Hit[]) {
  const { corpus, reading } = context;
  const { full, period, past } = reading;
  const [first] = hits as [Hit];
  const { entry, span } = first;
  const others = hits.filter((hit) => hit !== first && !twins(first, hits).includes(hit));
  // "On Thursday" can be meant of the Thursday after the coming one.
  const sameWeekday =
    !!period?.weekday && !!period.from && weekday(period.from) === weekday(span.start.day);
  const named = /^(?:is|are|was|were) (?:not )?(?:my|our|the|dinner|lunch)\b/u.test(full);
  const certain =
    named && !others.length && !entry.item.occurrences && !past === !isOver(span, corpus);
  const lead =
    certain && sameWeekday
      ? "Yes. "
      : certain
        ? "No. "
        : `I found nothing like that${during(period).replace(/^, /u, " ")}. The closest: `;
  return result(
    "fact",
    `${lead}${sentence(first, context)}`,
    [entry],
    `The time of ${quote(typed(reading, terms), 80)}${during(period)}`,
    [first],
  );
}

const ORDER =
  /^(?:is|are|was|were|does|do|did|will) (.+?) (before|after|(?:earlier|later|sooner) than) (.+)$/u;
/** "Is the launch before the open day?" compares the times of two things. */
export const order: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const match = ORDER.exec(reading.full);
  if (!match || reading.period) return undefined;
  const [, one = "", word = "", two = ""] = match;
  const find = (part: string): Hit | undefined => {
    const parts = new Set(stems(part));
    const drop = new Set([...ENDS, ...STARTS]);
    const all = [...reading.subject, ...reading.kindStems].filter((term) => parts.has(term));
    const terms = subjectOf({ corpus, reading: { ...reading, subject: all } }, drop);
    if (!terms.length) return undefined;
    claims.terms(terms);
    const hits = dated(context, terms, reading.past).filter(
      ({ entry }) => entry.item.kind !== "task",
    );
    const [first] = hits;
    return first && called(first.entry, terms) ? first : undefined;
  };
  const first = find(one);
  const second = find(two);
  if (!first || !second || first.entry === second.entry) return undefined;
  claims.says(/\b(?:before|after|earlier than|later than|sooner than)\b/gu);
  const earlier = /^(?:before|earlier|sooner)/u.test(word);
  const [low, high] = earlier ? [first, second] : [second, first];
  // Things that share a day are only in order when both have a time.
  const apart = low.span.lastDay < high.span.start.day;
  const timed = low.span.start.time && high.span.start.time;
  const right = apart || (!!timed && (low.span.end ?? low.span.start).at <= high.span.start.at);
  const wrong =
    high.span.start.day < low.span.start.day ||
    (!!timed && high.span.start.at <= low.span.start.at);
  const lead = right ? "Yes. " : wrong ? "No. " : "They overlap, or no time is saved. ";
  return result(
    "fact",
    `${lead}${sentence(first, context)} ${sentence(second, context)}`,
    [first.entry, second.entry],
    `Whether ${quote(titleOf(first.entry.item), 60)} is ${earlier ? "before" : "after"} ${quote(titleOf(second.entry.item), 60)}`,
    [first, second],
  );
};

/** Says so when a repeating event may be missing on the days that were asked about. */
export function whole(answer: PodAnswer, { corpus, reading }: Question): PodAnswer {
  const { period, kind } = reading;
  const calendar = !kind || kind.kinds.includes("event");
  const agenda =
    answer.understood?.startsWith("Events") || answer.text.startsWith("I found nothing like that");
  if (!period || !calendar || !agenda) return answer;
  const { today } = corpus.calendar;
  const repeats = corpus.entries.flatMap(({ item }) => item.repeats ?? []);
  const to = repeats.flatMap((range) => range.to ?? []).sort()[0];
  const from = repeats
    .flatMap((range) => range.from ?? [])
    .sort()
    .at(-1);
  const beyond = to && (period.to ?? "9999") > to && !reading.past;
  const before = from && (period.from ?? (reading.past ? "" : today)) < from;
  if (!beyond && !before) return answer;
  const written = (day: string) => {
    const long = longDay(day, today);
    return /\d{4}$/u.test(long) ? long : `${long} ${day.slice(0, 4)}`;
  };
  return {
    ...answer,
    text: `${answer.text} Repeating events were only read ${beyond ? `up to ${written(to)}` : `from ${written(from as string)}`}, so some may be missing.`,
  };
}

/** "What day is Christmas?", "What is the date today?" */
function theDate({ corpus, reading, claims }: Context) {
  const { period, full } = reading;
  claims.period();
  claims.says(/\b(?:date|day|now)\b/gu);
  const { today } = corpus.calendar;
  if (!/\bwhat (?:day|date)\b|\b(?:the )?date\b/u.test(full)) return undefined;
  const day = period ? period.from : today;
  if (!day || (period && period.to !== day)) return undefined;
  return result(
    "fact",
    `${day === today ? "Today is" : "That is"} ${longDay(day, today)}.`,
    [],
    "The date",
  );
}

export const howLong: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  // "How long is the flight to Lisbon" asks for its length.
  const until =
    /\bhow (?:long|many (?:days|weeks|sleeps)|soon)\b.*\b(?:until|till|before|to go)\b|\bhow many (?:days|weeks|sleeps) to\b|\bcountdown\b/u.test(
      full,
    );
  const since =
    /\bhow (?:long|many (?:days|weeks|months)) (?:ago|since|is it since|has it been since)\b/u.test(
      full,
    );
  const length = /\bhow (?:long|many (?:days|nights|hours))\b/u.test(full);
  if (!until && !since && !length) return undefined;
  claims.says(
    /\bhow (?:long|many \w+|soon)\b|\b(?:until|till|before|ago|since|countdown|to go|last|lasts?|time)\b/gu,
  );
  claims.period();
  const drop = stemmed(
    "long day week sleep night hour month until till before countdown since last",
  );
  let terms = subjectOf(context, drop);
  if (!terms.length) terms = [...reading.kindStems];
  if (!terms.length) return period && (until || since) ? daysTo(context, period) : undefined;
  claims.terms(terms);
  const back = since || (length && reading.past);
  // "How many nights" and "how long are we" are about the stay, not the journey there.
  const stays = /\bnights?\b|\bhow (?:long|many days) (?:are|am|were|was) (?:we|i)\b/u.test(full)
    ? dated(context, terms, back, (span) => span.lastDay !== span.start.day)
    : [];
  const [first] = stays.length ? stays : dated(context, terms, back);
  if (!first) return undefined;
  const { entry, span } = first;
  const { today } = corpus.calendar;
  const name = quote(titleOf(entry.item));
  if (until || since) {
    const away = daysBetween(today, span.start.day);
    const gap =
      away === 0
        ? "today"
        : away === 1
          ? "tomorrow"
          : `${amountOf(Math.abs(away), "day")} ${away > 0 ? "away" : "ago"}`;
    const day = away === 0 || away === 1 ? "" : `, ${onDay(span.start.day, today)}`;
    return result(
      "fact",
      `${name} ${away < 0 ? "was" : "is"} ${gap}${day}${span.start.time ? ` at ${span.start.time}` : ""}.`,
      [entry],
      `How long ${away < 0 ? "since" : "until"} ${quote(typed(reading, terms), 80)}`,
    );
  }
  if (!span.end && span.lastDay === span.start.day) return undefined;
  const { end, start } = span;
  const elapsed = end?.time && start.time ? Math.round((end.at - start.at) / 60_000) : 0;
  // A night train is hours long, although it ends on another day.
  const short = elapsed > 0 && elapsed < 24 * 60 && !/\bnights\b/u.test(full);
  const nights = short ? 0 : daysBetween(start.day, span.lastDay);
  const minutes = nights ? 0 : elapsed;
  const hours = Math.floor(minutes / 60);
  const size = nights
    ? `${amountOf(nights + 1, "day")} and ${amountOf(nights, "night")}`
    : minutes
      ? [hours ? amountOf(hours, "hour") : "", minutes % 60 ? `${minutes % 60} minutes` : ""]
          .filter(Boolean)
          .join(" and ")
      : "one day";
  return result(
    "fact",
    `${name} ${isOver(span, corpus) ? "lasted" : "lasts"} ${size}, ${
      short && end && end.day !== start.day
        ? `from ${longDay(start.day, today)} at ${start.time} to ${longDay(end.day, today)} at ${end.time}`
        : whenOf(span, corpus)
    }.`,
    [entry],
    `How long ${quote(typed(reading, terms), 80)} lasts`,
  );
};

/** "How many days until Christmas?" */
function daysTo({ corpus }: Context, { from, to }: Period) {
  const { today } = corpus.calendar;
  const day = from && from !== today ? from : to;
  if (!day) return undefined;
  const away = daysBetween(today, day);
  const long = longDay(day, today);
  return result(
    "fact",
    `${long} ${away === 0 ? "is today" : away > 0 ? `is ${amountOf(away, "day")} away` : `was ${amountOf(-away, "day")} ago`}.`,
    [],
    "The date",
  );
}

export const where: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  if (
    !/\bwhere\b|\bwhat (?:is the )?(?:place|venue|location)\b|\b(?:venue|location) (?:of|for)\b/u.test(
      reading.full,
    )
  )
    return undefined;
  const { past, period } = reading;
  const terms = subjectOf(context, stemmed("place venue location live take meet held stay eat"));
  const staying = reading.terms.includes("stay");
  claims.terms([...terms, ...stemmed("place venue location take meet held stay eat")]);
  claims.says(past ? /\blast\b/gu : /\bnext\b/gu);
  claims.period();
  const understood = `The place of ${quote(typed(reading, terms) || "stay", 80)}${during(period)}`;
  if (!terms.length && !staying) {
    if (!period || !past) return undefined;
    // "Where was I on Friday?"
    const visits = corpus.entries
      .filter(({ item }) => item.kind === "place")
      .flatMap((entry) =>
        entry.spans.filter((span) => overlaps(span, period)).map((span) => ({ entry, span })),
      )
      .sort((a, b) => a.span.start.at - b.span.start.at);
    if (!visits.length) return undefined;
    const names = [...new Set(visits.map(({ entry }) => clean(entry.item.title, 100)))];
    return result(
      "list",
      `You were at ${listed(names)} ${period.label.replace(/^(?=today|yesterday|last|this)/u, "")}.`.replace(
        /\s+/gu,
        " ",
      ),
      visits.map(({ entry }) => entry),
      `Places you went${during(period)}`,
    );
  }
  const hits = dated(context, staying ? [...terms, "stay"] : terms, past);
  const placed = hits.filter(
    ({ entry: { item } }) => item.location || fact(item, "to") || item.kind === "place",
  );
  const [first] = placed;
  if (first) {
    const { item } = first.entry;
    const sources = [first.entry, ...twins(first, placed).map(({ entry }) => entry)];
    if (item.kind === "booking" || item.kind === "trip" || item.kind === "place")
      return result("fact", happening(first.entry, first.span, corpus), sources, understood, [
        first,
      ]);
    return result(
      "fact",
      `${quote(titleOf(item))} ${isOver(first.span, corpus) ? "was" : "is"} at ${clean(item.location ?? "", 160)}, ${whenOf(first.span, corpus)}.`,
      sources,
      understood,
      [first],
    );
  }
  // A saved place, a person's address or a file by name.
  const named = having(corpus, terms)
    .filter(({ entry }) => terms.every((term) => entry.title.has(term)))
    .sort((a, b) => a.entry.title.size - b.entry.title.size);
  const place = named.find(({ entry: { item } }) => item.kind === "place" && item.location)?.entry;
  if (place)
    return result(
      "fact",
      `${clean(place.item.title, 120)} is at ${clean(place.item.location ?? "", 160)}.`,
      [place],
      understood,
    );
  const file = named.find(({ entry: { item } }) =>
    ["note", "document", "sheet", "slides", "recipe", "bookmark"].includes(item.kind),
  )?.entry;
  if (file && !hits.length)
    return result(
      "fact",
      `${quote(titleOf(file.item))} is in ${appName(file.item.app)}.`,
      [file],
      understood,
    );
  const [unplaced] = hits;
  if (
    unplaced &&
    terms.every((term) => unplaced.entry.title.has(term)) &&
    unplaced.entry.item.kind === "event"
  )
    return result(
      "fact",
      `${quote(titleOf(unplaced.entry.item))} ${isOver(unplaced.span, corpus) ? "was" : "is"} ${whenOf(unplaced.span, corpus)}, but no place is saved with it.`,
      [unplaced.entry],
      understood,
    );
  return undefined;
};

export const next: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, kind, subject } = reading;
  if (
    !/\bnext\b|\bcoming up\b|\bupcoming\b|\bsoonest\b|\bplans\b|\bplanned\b/u.test(full) ||
    reading.period ||
    reading.past
  )
    return undefined;
  if (kind && !kind.kinds.some((name) => ["event", "booking", "trip", "task"].includes(name)))
    return undefined;
  const terms = subject.filter((term) => !["upcom", "soonest"].includes(term));
  const kinds = kind?.kinds ?? ["event", "booking"];
  claims.terms(terms);
  claims.says(/\b(?:next|coming up|upcoming|soonest|soon|plans|planned|calendar)\b/gu);
  const { now } = corpus.calendar;
  const hits = having(corpus, terms, kinds)
    .flatMap(({ entry }): Hit[] => {
      if (entry.item.kind === "task")
        return entry.due && !entry.item.done && entry.due.day >= now.day
          ? [{ entry, span: { start: entry.due, lastDay: entry.due.day }, score: 1 }]
          : [];
      const span = entry.spans.find(({ start }) =>
        start.time ? start.at > now.at : start.day > now.day,
      );
      return span ? [{ entry, span, score: 1 }] : [];
    })
    .sort(
      (a, b) => a.span.start.at - b.span.start.at || (a.entry.item.kind === "booking" ? -1 : 1),
    );
  const [first] = hits;
  const understood = `The next ${kind?.one ?? "thing in your calendar"}${about(reading, terms)}`;
  if (!first)
    return terms.length
      ? undefined
      : result("not-found", `Your pod has no ${kind?.one ?? "event"} coming up.`, [], understood);
  const same = twins(first, hits);
  const after = hits.find((hit) => hit !== first && !same.includes(hit));
  const text = [sentence(first, context)];
  if (after)
    text.push(`After that: ${briefly(after.entry, after.span, false, corpus.calendar.today)}.`);
  return result(
    "fact",
    text.join(" "),
    [first.entry, ...same.map(({ entry }) => entry), ...(after ? [after.entry] : [])],
    understood,
  );
};

const FREE = stemmed("free busy availabl");
/** Everything in the calendar, Trips and Tasks for a time. */
export const agenda: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, kind, past } = reading;
  const named = reading.period;
  const free = /\b(?:free|busy|available)\b/u.test(full);
  const filler = stemmed(
    "free busy availabl calendar agenda schedul diary look week day start fit enough",
  );
  const terms = reading.subject.filter((term) => !filler.has(term));
  const asks =
    free ||
    /\b(?:on|doing|do|up to|happening|happen|planned|plans|booked|schedule|agenda|calendar|look like|got)\b/u.test(
      full,
    ) ||
    !reading.subject.length;
  if (
    !named ||
    !asks ||
    (kind && kind.one !== "event") ||
    // "Is the launch on Friday?" asks for yes or no.
    (!free && /^(?:is|are|was|were) (?:not )?(?:my|our|the)\b/u.test(full)) ||
    /\bhow (?:much|many)\b|\bwho\b|\bwhere\b/u.test(full)
  )
    return undefined;
  const { today } = corpus.calendar;
  // "Before Friday" starts now, unless the question is about the past.
  const period = named.from || past ? named : { ...named, from: today };
  claims.period();
  // Only the owner's own calendar is here: nobody else is free or busy by it.
  const own = !reading.mentions.length;
  claims.terms([...filler].filter((term) => !terms.includes(term) && (own || !FREE.has(term))));
  claims.says(/\b(?:plans?|planned|need|now)\b/gu);
  const single = period.from === period.to;
  const meetings = kind?.one === "event";
  const hits = having(corpus, terms, meetings ? ["event"] : ["event", "booking", "trip"])
    .flatMap(({ entry }) =>
      entry.spans
        .filter((span) => overlaps(span, period))
        .map((span) => ({ entry, span, score: 1 })),
    )
    .sort(
      (a, b) => a.span.start.at - b.span.start.at || (a.entry.item.kind === "booking" ? -1 : 1),
    );
  // A flight in Trips and the same flight in Calendar are one thing to do.
  const shown: Hit[] = [];
  const copies: Hit[] = [];
  for (const hit of hits) {
    const twin = shown.some(
      (other) =>
        other.entry.item.kind !== hit.entry.item.kind &&
        other.span.start.day === hit.span.start.day &&
        (other.span.start.time === hit.span.start.time ||
          (!other.span.start.time && !hit.span.start.time)) &&
        [...hit.entry.title].some((term) => other.entry.title.has(term)),
    );
    (twin ? copies : shown).push(hit);
  }
  const tasks =
    meetings || past
      ? []
      : having(corpus, terms, ["task"])
          .map(({ entry }) => entry)
          .filter(
            ({ due, item }) =>
              !item.done &&
              !assignee(item, corpus) &&
              inPeriod(due, period) &&
              (!period.fromTime || due?.time),
          )
          .sort((a, b) => (a.due?.at ?? 0) - (b.due?.at ?? 0));
  const day = /^[A-Z]/u.test(period.label) ? `from ${period.label}` : period.label;
  const understood = `${meetings ? "Events" : "Events and tasks"}${about(reading, terms)}, ${day}`;
  const sources = [...shown, ...copies].map(({ entry }) => entry);
  // For a day that is over: where the owner was, and what the journal says of it.
  const been = (name: string) =>
    past && !meetings
      ? having(corpus, terms, [name as "place"])
          .map(({ entry }) => entry)
          .filter(({ spans, date }) =>
            name === "place"
              ? spans.some((span) => overlaps(span, period))
              : inPeriod(date, period),
          )
      : [];
  const places = been("place");
  const entries = been("journal");
  if (!shown.length && !tasks.length && !places.length && !entries.length) {
    if (terms.length) return undefined;
    return result(
      "not-found",
      free
        ? `You have nothing in your calendar ${day}.`
        : `Your pod has nothing ${past ? "" : "planned "}${day}.`,
      [],
      understood,
    );
  }
  const text: string[] = [];
  // Within one week the weekday is enough: the dates of the week are in the sentence already.
  const week = !!period.from && !!period.to && daysBetween(period.from, period.to) < 7;
  const dayName = (text: string) =>
    week ? text.replace(/\((\w+day) \d{1,2} \p{L}+(, [\d:]{5})?\)$/u, "($1$2)") : text;
  const parts = shown.map(({ entry, span }) => dayName(briefly(entry, span, single, today)));
  if (shown.length) {
    const was = past || (period.to !== undefined && period.to < today);
    const lead = free ? "Not completely free: you have " : was ? "You had " : "You have ";
    text.push(
      `${lead}${amountOf(shown.length, meetings ? "event" : "thing")} ${day}: ${listed(parts, single ? 6 : 5)}.`,
    );
  } else if (free) text.push(`You have nothing in your calendar ${day}.`);
  if (tasks.length)
    text.push(
      `${tasks.length === 1 ? "One task is" : `${capital(amountOf(tasks.length, "task"))} are`} due${shown.length ? " too" : ` ${day}`}: ${listed(tasks.map((entry) => dayName(`${quote(titleOf(entry.item), 80)}${single ? (entry.due?.time ? ` at ${entry.due.time}` : "") : ` (${longDay(entry.due?.day ?? today, today)})`}`)))}.`,
    );
  if (places.length)
    text.push(`You were at ${listed(places.map(({ item }) => clean(item.title, 80)))}.`);
  if (entries.length)
    text.push(
      `Your journal has ${listed(entries.map(({ item }) => quote(titleOf(item), 80)))}${shown.length || places.length ? "" : ` ${day}`}.`,
    );
  return result(
    "list",
    text.join(" "),
    [...sources, ...tasks, ...places, ...entries],
    understood,
    hits,
  );
};

/** The period up to, during or after something in the calendar: "before the launch". */
export function around(
  context: Question,
): { from?: string; to?: string; label: string; entry: Entry; word: string } | undefined {
  const { corpus, reading } = context;
  const match =
    /\b(before|after|since|until|till|by|during|while (?:i am|we are) (?:in|at))\b (?:the |my |our |we (?:go to|fly to|leave for) )?(.+)$/u.exec(
      reading.text,
    );
  if (!match || reading.period) return undefined;
  const { today } = corpus.calendar;
  const terms = reading.subject.filter(
    (term) => context.reading.text.length && match[2] !== undefined && inPhrase(term, match[2]),
  );
  if (!terms.length) return undefined;
  const past = match[1] === "since";
  const best = dated(context, terms, past || reading.past).filter(
    ({ entry }) => entry.item.kind !== "task",
  )[0];
  if (!best) return undefined;
  // A trip is more than its first train: take the longest thing of that name on those days.
  const days = ({ span }: Hit) => daysBetween(span.start.day, span.lastDay);
  const first = having(corpus, terms, ["event", "booking", "trip"])
    .flatMap(({ entry, score }) =>
      entry.spans
        .filter(
          ({ start, lastDay }) => start.day <= best.span.start.day && lastDay >= best.span.lastDay,
        )
        .map((span) => ({ entry, span, score })),
    )
    .reduce((longest, hit) => (days(hit) > days(longest) ? hit : longest), best);
  const { start, lastDay } = first.span;
  const [word = ""] = (match[1] as string).split(" ");
  const name = `${quote(titleOf(first.entry.item), 60)} (${daySpan(start.day, lastDay, today)})`;
  const { entry } = first;
  if (match[1] === "after" || match[1] === "since")
    return {
      from: addDays(lastDay, match[1] === "after" ? 1 : 0),
      label: `${match[1]} ${name}`,
      entry,
      word,
    };
  if (match[1] === "during" || match[1]?.startsWith("while"))
    return { from: start.day, to: lastDay, label: `during ${name}`, entry, word };
  return {
    to: addDays(start.day, match[1] === "by" ? 0 : -1),
    label: `before ${name}`,
    entry,
    word,
  };
}
function inPhrase(term: string, phrase: string): boolean {
  return phrase
    .split(/[^a-z0-9]+/u)
    .some((word) => word && (word === term || word.startsWith(term.slice(0, 4))));
}
