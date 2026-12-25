// AUTHORED-BY Claude Opus 5.6
/** When, where, how long, how soon, what is next and what is on. */
import { addDays, clockText, daySpan, daysBetween, longDay, onDay, weekday } from "../calendar.js";
import { type Entry, fact, passages, type Span } from "../corpus.js";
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
  placeOf,
  quote,
  result,
  titleOf,
  whenOf,
} from "../phrases.js";
import { stem, stemmed, stems } from "../words.js";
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
import { lastTime } from "./days.js";
import { attending } from "./facts.js";
import { payments, spent } from "./money.js";
import { bestPassage, ended } from "./passage.js";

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
/** A call with Mum is not a visit from her. */
const isCallOnly = (full: string, { item }: Entry) =>
  /\b(?:coming(?! up)|visiting|staying|arriving)\b/u.test(full) &&
  /^(?:call|phone|ring|video|facetime|zoom)\b|\bcall$/iu.test(item.title);
function dated(
  context: Question,
  terms: readonly string[],
  past: boolean,
  suits: (span: Span, entry: Entry) => boolean = () => true,
  period: Period | undefined = context.reading.period,
): Hit[] {
  const { corpus, reading } = context;
  const wanted = reading.kind?.kinds;
  const place =
    /\b(?:to|(?:land|landing|lands|arrive|arrives|arriving|get|getting) (?:in|at|into)) (?:the )?([a-z]+)/u.exec(
      reading.text,
    )?.[1];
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
    if (isCallOnly(reading.full, entry)) return [];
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
      ? `${assignee(item, corpus) ?? "You"} finished ${quote(titleOf(item))} ${onDay(span.start.day, today)}.`
      : `${quote(titleOf(item))} is ${dueOf(entry, corpus)}${assignee(item, corpus) ? `, for ${assignee(item, corpus)}` : ""}.`;
  if (item.kind === "transaction") return spent(entry, corpus);
  if (item.kind === "journal")
    return `Your journal entry ${quote(titleOf(item))} is from ${longDay(span.start.day, today)}.`;
  return happening(entry, span, corpus);
}

const CLOCKED = /\b\d{1,2}[:.]\d{2}\b|\b\d{1,2} ?[ap]m\b/iu;
const ASKS_WHEN =
  /\bwhen\b|\bwhat (?:time|day|date)\b|\bwhich day\b|\bhow soon\b|\b(?:date|time) (?:of|for)\b|\bwhat is the (?:date|time)\b|\bwhat (?:was|is) (?:my|our|the) (?:last|previous|most recent)\b/gu;
/** Verbs for going somewhere, which the booking of it does not repeat. */
const GOING = stemmed("take catch travel visit go");
const WENT =
  /\b(?:been|gone|go|went|tak(?:e|en)|took|visit(?:ed)?|travel(?:led)?|fly|flew|flown|stay(?:ed)?|last|previous|most recent)\b/u;
/** "When are we going to France?" is not when something for it has to be bought. */
const TO_A_PLACE =
  /^when (?:am|are|do|will) (?:i|we) (?:going(?! to (?!(?:the|my|our|a|an)\b)\p{L}+ (?:the|my|our|a|an|some|it|this|that)\b)|go|flying|travelling|driving|off|leaving for|be in|in)\b/u;
const DUE = /\b(?:due|deadline|task|todo)\b/u;
const PAYING = stemmed("pay buy spend");

/** What is so because it is there. A task is only a plan, and a journal only mentions things. */
const HAPPENS = new Set(["event", "booking", "trip", "place", "transaction"]);

/** "Is the launch at Northbank Studio?" finds the launch by its name, and then looks where it is. */
export const venue: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { past, period } = reading;
  const [, name = "", place = ""] =
    /^(?:is|are|was|were) ((?:my|our|the|dinner|lunch|breakfast)\b.*?) (?:at|in) (.+)$/u.exec(
      reading.text,
    ) ?? [];
  const inside = (text: string) => {
    const parts = new Set(stems(text));
    return [...new Set([...reading.kindStems, ...reading.subject])].filter((term) =>
      parts.has(term),
    );
  };
  const where = inside(place);
  const terms = inside(name);
  if (!where.length || !terms.length) return undefined;
  // Only for words that are a place somewhere in this pod.
  const placeOfItem = ({ item }: Entry) =>
    new Set(
      stems(
        [item.location, item.kind === "place" ? item.title : "", fact(item, "to")?.value]
          .filter(Boolean)
          .join(" . "),
      ),
    );
  const isAt = (entry: Entry) => {
    const own = placeOfItem(entry);
    return where.every((term) => own.has(term));
  };
  if (!corpus.entries.some(isAt)) return undefined;
  const hits = dated(context, terms, past, (_, { item }) => item.kind !== "task", { label: "" });
  const first = hits.find(({ entry }) => terms.every((term) => entry.title.has(term)));
  if (!first || hits[0] !== first) return undefined;
  const { entry } = first;
  // "The book club at Alex's" has the place in its name.
  const there = isAt(entry) || where.every((term) => entry.title.has(term));
  const known = there || placeOfItem(entry).size > 0;
  // "On Thursday" can be meant of the Thursday after the coming one.
  const span = !period
    ? first.span
    : entry.spans.find(
        (one) =>
          overlaps(one, period) ||
          (period.weekday && weekday(period.from as string) === weekday(one.start.day)),
      );
  claims.terms([...terms, ...where]);
  claims.period();
  const lead = !known ? "" : there && span ? "Yes. " : "No. ";
  return result(
    "fact",
    `${lead}${sentence({ ...first, span: span ?? first.span }, context)}${known ? "" : " No place is saved with it."}`,
    [entry],
    `The place of ${quote(typed(reading, terms), 80)}${during(period)}`,
    [first],
  );
};

/** Check-in and check-out: the times at which a stay begins and ends. */
export const arrival: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, past, period } = reading;
  if (!/\bwhen\b|\btimes?\b|\bhow (?:late|early|soon)\b/u.test(full)) return undefined;
  const out = claims.says(
    /\bcheck(?:ing)?[- ]?out\b|\b(?:leave|vacate|be out of|get out of) (?:the|our|my) (?:flat|hotel|apartment|airbnb|hostel|rooms?|campsite|cottage|villa|cabin|lodge)\b/gu,
  );
  const into =
    !out &&
    claims.says(
      /\bcheck(?:ing)?[- ]?in(?:to)?\b|\b(?:get into|arrive at) (?:the|our|my) (?:flat|hotel|apartment|airbnb|hostel|rooms?|campsite|cottage|villa|cabin|lodge)\b/gu,
    );
  if (!out && !into) return undefined;
  claims.says(/\b(?:times?|late|early|soon|need|earliest|latest)\b/gu);
  const drop = stemmed(
    "check checkin checkout checking in out into stay leave vacate room time late early arrive earliest latest",
  );
  const terms = reading.subject.filter((term) => !drop.has(term));
  claims.terms([...terms, "stay", "room"]);
  claims.period();
  const [first] = having(corpus, terms, ["booking"])
    .filter(({ entry }) => bookingType(entry.item) === "stay")
    .flatMap(({ entry }) => {
      const span = occurrence(entry, corpus, past, period);
      return span ? [{ entry, span, score: 1 }] : [];
    })
    .sort((a, b) =>
      // The coming stay, or the one just gone.
      isOver(a.span, corpus) !== isOver(b.span, corpus)
        ? Number(isOver(a.span, corpus)) - Number(isOver(b.span, corpus))
        : (a.span.start.at - b.span.start.at) * (isOver(a.span, corpus) ? -1 : 1),
    );
  if (!first) return undefined;
  const { entry, span } = first;
  const moment = out ? span.end : span.start;
  const name = quote(titleOf(entry.item).replace(/\s*\([^)]*\)$/u, ""));
  const what = out ? "Check-out" : "Check-in";
  return result(
    "fact",
    moment?.time
      ? `${what} at ${name} ${isOver(span, corpus) ? "was" : "is"} at ${clockText(moment.time)}${moment.elsewhere ? " (your time)" : ""} ${onDay(moment.day, corpus.calendar.today)}.`
      : `No ${what.toLowerCase()} time is saved for ${name}. ${sentence(first, context)}`,
    [entry],
    `${what} at ${name}`,
    [first],
  );
};

/** "How many piano lessons do I have in January?", "How many times have I been to the library?" */
export const howOften: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, kind, past, period } = reading;
  if (kind || !/\bhow (?:many|often)\b/u.test(full)) return undefined;
  const drop = stemmed("time times often been visit go went visited");
  const terms = reading.subject.filter((term) => !drop.has(term));
  if (!terms.length) return undefined;
  claims.says(/\bhow (?:many(?: times)?|often)\b/gu);
  claims.terms([...terms, ...drop]);
  claims.period();
  const { now } = corpus.calendar;
  const named = (name: "event" | "place") =>
    corpus.entries.filter(
      ({ item, title }) => item.kind === name && terms.every((term) => title.has(term)),
    );
  const places = past ? named("place") : [];
  const found = places.length ? places : named("event");
  const [first] = found;
  // Without a period, a repeating event has no number of times.
  if (!first && past) return visitsPaid(context, terms);
  if (!first || new Set(found.map(({ item }) => titleOf(item).toLowerCase())).size > 1)
    return undefined;
  if (!period && found.some(({ item }) => item.repeats)) return undefined;
  // "How many books can I have?" does not count the evenings of the book club.
  if (!/\bhow (?:often|many times)\b/u.test(full) && !terms.includes([...first.title].at(-1) ?? ""))
    return undefined;
  const times = found
    .flatMap(({ spans }) => spans)
    .filter(
      (span) =>
        (!period || overlaps(span, period)) &&
        (past ? span.start.at <= now.at : !!period || !isOver(span, corpus)),
    );
  const name = quote(titleOf(first.item));
  const when = period ? ` ${period.label}` : past ? " so far" : "";
  const amount = ["", "once", "twice"][times.length] ?? amountOf(times.length, "time");
  if (!times.length)
    return result(
      "not-found",
      `${name} is not in your ${places.length ? "Places" : "calendar"}${when}.`,
      [],
      `Events called ${name}${during(period)}`,
    );
  return result(
    "total",
    places.length
      ? `You were at ${clean(first.item.title, 120)} ${amount}${when}.`
      : `${name} ${past ? "was" : "is"} in your calendar ${amount}${when}.`,
    found,
    `Events called ${name}${during(period)}`,
  );
};

/** Somewhere that is in no calendar, but was paid: "How many times did I go to the cafe?" */
function visitsPaid({ corpus, reading }: Context, terms: readonly string[]) {
  const { period } = reading;
  const paid = payments(
    corpus.entries.filter(
      ({ item, title, date }) =>
        item.kind === "transaction" &&
        (item.amount?.value ?? 0) < 0 &&
        terms.every((term) => title.has(term)) &&
        (!period || inPeriod(date, period)),
    ),
  );
  const names = new Set(paid.map(({ item }) => titleOf(item)));
  const [name] = names;
  if (!name || names.size > 1) return undefined;
  return result(
    "total",
    `You paid ${quote(name, 80)} ${["", "once", "twice"][paid.length] ?? amountOf(paid.length, "time")}${period ? ` ${period.label}` : " so far"}.`,
    paid,
    `Payments to ${quote(name, 80)}${during(period)}`,
  );
}

/** "What is my first meeting on Monday?" */
export const edge: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { period, kind, past, text } = reading;
  const [, word = ""] =
    /\b(first|earliest|last|latest|final) (?:(?:calendar )?(?:meeting|appointment|event|thing)|flight|train|booking)s?\b/u.exec(
      text,
    ) ?? [];
  if (!word || !period) return undefined;
  if (/\b(?:when|what time|what|which|where)\b/u.test(text) === false) return undefined;
  const last = !/^(?:first|earliest)$/u.test(word);
  claims.says(new RegExp(`\\b${word}\\b`, "gu"));
  claims.says(/\b(?:time|thing|day|start\w*|begin\w*)\b/gu);
  claims.period();
  const drop = stemmed("first earliest last latest final time thing start begin");
  const terms = reading.subject.filter((term) => !drop.has(term));
  claims.terms(terms);
  const hits = having(corpus, terms, kind?.kinds ?? ["event", "booking"])
    .flatMap(({ entry }) =>
      entry.spans
        .filter((span) => overlaps(span, period) && span.start.time)
        .map((span) => ({ entry, span, score: 1 })),
    )
    .sort((a, b) => (a.span.start.at - b.span.start.at) * (last ? -1 : 1));
  const [first] = hits;
  if (!first) return undefined;
  const over = past || isOver(first.span, corpus);
  const noun = kind?.one ?? "event";
  return result(
    "fact",
    `Your ${last ? "last" : "first"} ${noun}${about(reading, terms)} ${period.label}${period.label.includes(",") ? "," : ""} ${over ? "was" : "is"} ${quote(titleOf(first.entry.item))} ${
      period.from === period.to
        ? `at ${clockText(first.span.start.time as string)}`
        : whenOf(first.span, corpus)
    }${placeOf(first.entry.item)}.`,
    [first.entry],
    `${last ? "Last" : "First"} ${noun}${during(period)}`,
    [first],
  );
};

/** "Does Bob fly home with me?": who is on a booking is seldom saved, but who the trip is with is. */
export const company: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, mentions, past, period } = reading;
  const [mention] = mentions;
  if (!mention || period || !/^(?:is|does|will|did|was) .*\bwith (?:me|us)\b/u.test(full))
    return undefined;
  const terms = [...reading.kindStems, ...reading.terms];
  if (!terms.length) return undefined;
  const [first] = dated(context, terms, past, (_, { item }) => item.kind !== "task");
  if (!first) return undefined;
  const { span } = first;
  const names = new Set(mention.people.map(({ name }) => name));
  const shared = corpus.entries.find(
    (entry) =>
      ["event", "trip"].includes(entry.item.kind) &&
      entry.spans.some(
        ({ start, lastDay }) => start.day <= span.lastDay && lastDay >= span.start.day,
      ) &&
      attending(entry, corpus).some((name) => names.has(name)),
  );
  if (!shared) return undefined;
  claims.terms(terms);
  const name = clean(mention.people[0]?.name ?? "", 80);
  return result(
    "excerpt",
    `${sentence(first, context)} ${name} is in ${quote(titleOf(shared.item))} ${shared === first.entry ? "" : "at that time"}, but your pod doesn't say who travels with you.`.replace(
      " ,",
      ",",
    ),
    [first.entry, shared],
    `Whether ${name} is with you`,
  );
};

export const when: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, past } = reading;
  const asked = claims.says(ASKS_WHEN);
  if (
    !asked &&
    !/^(?:is|are|am|was|were|do|did|have|has|will) (?:not )?(?:there|i|we|my|our|the|dinner|lunch)\b/u.test(
      full,
    )
  )
    return undefined;
  // "When did I start at the cafe?" is not the day of a coffee there.
  if (/^when did (?:i|we) (?:start|begin|join|leave|finish) (?:at|with|working)\b/u.test(full))
    return undefined;
  const [, got] =
    /^when did (?:i|we) (?:last )?(?:get|renew) (?:my|our|the) (.+?)\W*$/u.exec(full) ?? [];
  const card =
    got &&
    // What was done or paid for on a day says more than the card.
    !corpus.entries.some(
      ({ item, title, date }) =>
        date &&
        (item.kind === "transaction" || (item.kind === "task" && item.done)) &&
        stems(got).every((term) => title.has(term)),
    ) &&
    having(corpus, stems(got)).find(
      ({ entry }) =>
        fact(entry.item, "valid from") && stems(got).every((term) => entry.title.has(term)),
    )?.entry;
  if (card) {
    const from = corpus.calendar.read(fact(card.item, "valid from")?.value);
    claims.terms([...stems(got), "renew"]);
    claims.says(/\blast\b/gu);
    if (from)
      return result(
        "fact",
        `${quote(titleOf(card.item))} is valid from ${longDay(from.day, corpus.calendar.today)}.`,
        [card],
        `When ${quote(titleOf(card.item))} began`,
      );
  }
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
      : (named && !DUE.test(full)) || TO_A_PLACE.test(full)
        ? item.kind !== "task"
        : // A task to take the books back does not say when the library closes.
          (item.kind !== "task" ||
            !/^(?:when|what time) (?:do|does) .+ (?:close|open|shut)\b/u.test(full)) &&
          (!(past && WENT.test(full)) ||
            // "When was the car last serviced?" is answered by the task that was done.
            (item.kind === "task" && item.done === true && /^when was\b/u.test(full)) ||
            !["task", "transaction", "journal"].includes(item.kind));
  // "Holiday" names a kind of thing, and it is also what people call a day off.
  const titled = having(corpus, [...terms, ...reading.kindStems], ["event"]).some(({ entry }) =>
    [...reading.kindStems].every((term) => entry.title.has(term)),
  );
  if (titled) terms = [...new Set([...terms, ...reading.kindStems])];
  if (!terms.length && !(asked && reading.kind && past)) return theDate(context);
  claims.period();
  claims.terms([...terms, ...GOING, ...PAYING]);
  if (asked)
    claims.says(
      /\b(?:start\w*|begin\w*|leav\w*|depart\w*|opens?|time|date|day|due|take off|scheduled)\b/gu,
    );
  claims.says(past ? /\b(?:last|previous|most recent|recently)\b/gu : /\b(?:next|soon)\b/gu);
  let hits = dated(context, terms, past, suits);
  // A call that mentions tax is not the day on which tax is due.
  if (/\bdue\b/u.test(full) && asked)
    hits = hits.filter(
      ({ entry }) =>
        !["event", "booking", "trip"].includes(entry.item.kind) ||
        terms.every((term) => entry.title.has(term) || entry.side.has(term)),
    );
  // Without a day: "Is the open day on Sunday?" is answered by the day that it is on.
  const { period } = reading;
  const elsewhere = period ? dated(context, terms, past, suits, { label: "" }) : [];
  // "Is the launch on Friday?" is about the launch, not about what mentions it on that Friday.
  const [meant] = hits;
  const other =
    named && !!meant && !elsewhere.some(({ entry }) => entry === meant.entry) && !DUE.test(full);
  if (elsewhere.length && (!meant || other)) return otherDay(context, terms, elsewhere);
  if (claims.says(/\b(?:land|lands|landing|arrive|arrives|arriving|arrived)\b/gu)) {
    // Only a journey lands: the last day of a trip is not its answer.
    hits = hits.filter(({ entry: { item } }) => fact(item, "to"));
    if (!hits.length && !back) return undefined;
  }
  let ending = claims.says(
    /\b(?:end|ends|ending|finish|finishes|finished|over|land|lands|arrive|arrives|landing|close|closes)\b/gu,
  );
  // "When did I last go to the grocer?": a payment there is the nearest thing to a visit.
  if (!hits.length && past && asked && WENT.test(full))
    hits = dated(context, terms, past, (_, { item, title }) => {
      const paid = item.kind === "transaction" && (item.amount?.value ?? 0) < 0;
      return paid && terms.every((term) => title.has(term));
    });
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
  // "When did my train leave Ghent?" is the one that starts there.
  const [, origin = ""] =
    /\b(?:leaves?|left|depart(?:s|ed)?(?: from)?|from) (?:the )?(\p{L}+)/u.exec(full) ?? [];
  const starting = hits.filter(({ entry }) =>
    stems(fact(entry.item, "from")?.value ?? "").includes(stem(origin)),
  );
  if (origin && starting.length) hits = starting;
  else if (origin) {
    const left = corpus.entries
      .filter(
        ({ item }) =>
          item.kind === "booking" &&
          stems(fact(item, "from")?.value ?? "").includes(stem(origin)) &&
          terms.every((term) => term === stem(origin) || bookingType(item) === term),
      )
      .flatMap((entry) => {
        const span = occurrence(entry, corpus, past, period);
        return span && span.start.at <= corpus.calendar.now.at === past
          ? [{ entry, span, score: 1 }]
          : [];
      })
      .sort((a, b) => (a.span.start.at - b.span.start.at) * (past ? -1 : 1));
    if (left.length) hits = left;
  }
  const [first] = hits;
  if (!first) return undefined;
  if (past && first.span.start.at > corpus.calendar.now.at && /\blast\b/u.test(full)) {
    const seen = lastTime(context);
    if (seen) return seen;
  }
  const { item } = first.entry;
  // The entry fee for a marathon is not the marathon, when that is still to come.
  if (past && ["transaction", "task"].includes(item.kind)) {
    const [ahead] = dated(
      context,
      terms,
      false,
      (span, { item, title }) =>
        ["event", "booking", "trip"].includes(item.kind) &&
        span.start.at > corpus.calendar.now.at &&
        terms.every((term) => title.has(term)),
    );
    if (ahead && !paying)
      return result(
        "fact",
        `That is still to come: ${sentence(ahead, context)}${item.kind === "transaction" ? ` ${sentence(first, context)}` : ""}`,
        [ahead.entry, ...(item.kind === "transaction" ? [first.entry] : [])],
        `The time of ${quote(typed(reading, terms), 80)}${during(period)}`,
        [ahead],
      );
  }
  // "When does our fixed rate end?" is not the day that somebody has to ring about it.
  if (
    asked &&
    item.kind === "task" &&
    !item.done &&
    !DUE.test(full) &&
    !called(first.entry, terms)
  ) {
    const says = bestPassage(first.entry, terms, corpus);
    if (!says) return undefined;
    return result(
      "fact",
      ended(`The task ${quote(titleOf(item), 80)} says: ${quote(says, 300)}`),
      [first.entry],
      `What is written about ${quote(typed(reading, terms), 80)}`,
    );
  }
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
    const time = end?.time
      ? end.day > lastDay
        ? " at midnight"
        : ` at ${clockText(end.time)}`
      : "";
    const arrives = ["flight", "train"].includes(bookingType(item));
    const text = arrives
      ? `Your ${bookingType(item)}${fact(item, "to") ? ` to ${clean(fact(item, "to")?.value ?? "", 80)}` : ""} ${over ? "arrived" : "arrives"} ${onDay(end?.day ?? lastDay, today)}${time}${end?.elsewhere ? " (your time)" : ""}.`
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
        `${appName(entry.item.app)} says ${clockText(span.start.time)} for ${quote(titleOf(entry.item))}, so check which is right.`,
      );
  }
  const shown = new Set(sources);
  const others = hits.filter(({ entry }) => !shown.has(entry) && entry.item.kind === item.kind);
  const clash = others.find(
    ({ entry }) =>
      titleOf(entry.item).toLowerCase() === titleOf(item).toLowerCase() &&
      !["booking", "transaction"].includes(item.kind),
  );
  // "Parents' evening, Ella" and "Parents' evening, Jack" are one evening to the parents.
  const nameParts = (entry: Entry) =>
    titleOf(entry.item)
      .toLowerCase()
      .split(/, | [-–:] |: /u);
  const alike = others.filter(
    ({ entry, span }) =>
      item.kind === "event" &&
      span.start.day === first.span.start.day &&
      nameParts(entry).length > 1 &&
      nameParts(entry)[0] === nameParts(first.entry)[0],
  );
  if (alike.length && alike.length < 5) {
    for (const other of alike) {
      text.push(sentence(other, context));
      sources.push(other.entry);
    }
  } else if (clash) {
    text.push(`There is also one of the same name ${whenOf(clash.span, corpus)}.`);
    sources.push(clash.entry);
  } else if (
    !asked ||
    /\bmeetings\b|\bappointments\b|\bflights\b|\bevents\b|^when are (?:all )?(?:my|our|the) (?:\p{L}+ )?\p{L}+s\W*$/u.test(
      full,
    )
  ) {
    for (const other of others.slice(0, asked ? 5 : 2)) {
      text.push(sentence(other, context));
      sources.push(other.entry);
    }
  } else {
    const next = first.entry.spans.find((span) => span.start.at > first.span.start.at);
    if (!past && next && first.entry.item.occurrences)
      text.push(`After that it is ${onDay(next.start.day, today)}.`);
  }
  // The day is known, and the time may be in what somebody wrote with it.
  if (
    asked &&
    !past &&
    /\bwhat time\b|\btime (?:is|does|do)\b/u.test(full) &&
    !first.span.start.time &&
    ["event", "trip"].includes(item.kind)
  ) {
    const line = passages(item.text ?? "").find((one) => CLOCKED.test(one));
    text.push(line ? ended(`It says: ${quote(line, 200)}`) : "No time is saved with it.");
  }
  const over = isOver(first.span, corpus);
  const { now } = corpus.calendar;
  const firm = called(first.entry, terms);
  // "Is the map live yet?" asks if it has happened, not if it is planned.
  const state =
    !asked &&
    !period &&
    (claims.says(/\b(?:yet|already)\b/gu) ||
      /^(?:is|are|has|have) (?:my|our|the)\b.* (?:launch(?:ed)?|happened|started|begun|been|open)\W*$/u.test(
        full,
      ));
  if (state && firm && HAPPENS.has(item.kind) && !item.occurrences)
    text.unshift(first.span.start.at > now.at ? "Not yet." : "Yes.");
  else if (past && first.span.start.at > now.at)
    text.unshift("I found nothing like that before now. Coming up:");
  else if (!past && over && (!asked || /\bnext\b/u.test(full)))
    text.unshift("I found nothing like that coming up. The last one:");
  // A task that is open, or a day in the journal, does not say that something is so.
  else if (!asked && firm && HAPPENS.has(item.kind)) text.unshift("Yes.");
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

const FIRST =
  /^(?:which|what) (?:happens|comes|is|one is) (first|earlier|sooner|last|later) (.+?) or (.+)$/u;
/** "Is the launch or the open day first?" in the same order of parts. */
const FIRST_LAST = /^(?:is|are) (.+?) or (.+?) (first|earlier|sooner|last|later)\W*$/u;
const ORDER =
  /^(?:is|are|was|were|does|do|did|will) (.+?) (before|after|(?:earlier|later|sooner) than) (.+)$/u;
/** "Is the launch before the open day?" compares the times of two things. */
export const order: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const plain = reading.full.replace(/[,:]/gu, "");
  const either = FIRST.exec(plain.replace(FIRST_LAST, "which is $3 $1 or $2"));
  const match = ORDER.exec(reading.full);
  const [, one = "", word = "", two = ""] = either
    ? ["", either[2], either[1], either[3]]
    : (match ?? []);
  if (!word || reading.period) return undefined;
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
  if (either) {
    claims.says(/\b(?:happens|comes|one|or|first|earlier|sooner|last|later)\b/gu);
    const sorted = [first, second].sort((a, b) => a.span.start.at - b.span.start.at);
    const end = /^la/u.test(word);
    const [chosen, other] = (end ? sorted.reverse() : sorted) as [Hit, Hit];
    return result(
      "fact",
      `${quote(titleOf(chosen.entry.item))} is ${end ? "last" : "first"}, ${whenOf(chosen.span, corpus)}. ${sentence(other, context)}`,
      [chosen.entry, other.entry],
      `Which is ${end ? "last" : "first"}`,
      [chosen, other],
    );
  }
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
  // One event's length is not how much somebody worked.
  if (
    /\bhow many hours (?:have|had|did|do) (?:i|we) (?:worked|work|put in)\b/u.test(full) &&
    (!period?.from || period.from !== period.to)
  )
    return undefined;
  claims.says(
    /\bhow (?:long|many \w+|soon)\b|\b(?:until|till|before|ago|since|countdown|to go|last|lasts?|time|take|takes|took)\b/gu,
  );
  claims.period();
  const drop = stemmed(
    "long day week sleep night hour month until till before countdown since last take",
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
  // The ship that goes there says nothing of how long we stay.
  if (
    /\bhow (?:long|many days) (?:are|am|were|was|will) (?:we|i)\b.* (?:in|at)\b/u.test(full) &&
    entry.item.kind === "booking" &&
    bookingType(entry.item) !== "stay"
  )
    return undefined;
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
    // Asked in weeks, it is told in weeks too.
    const [weeks, rest] = [Math.floor(Math.abs(away) / 7), Math.abs(away) % 7];
    const inWeeks =
      weeks && /\bweeks?\b/u.test(full)
        ? ` (${amountOf(weeks, "week")}${rest ? ` and ${amountOf(rest, "day")}` : ""})`
        : "";
    const day = away === 0 || away === 1 ? "" : `${inWeeks}, ${onDay(span.start.day, today)}`;
    return result(
      "fact",
      `${name} ${away < 0 ? "was" : "is"} ${gap}${day}${span.start.time ? ` at ${clockText(span.start.time)}` : ""}.`,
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
      short && start.time && end?.time && end.day !== start.day
        ? `from ${longDay(start.day, today)} at ${clockText(start.time)} to ${longDay(end.day, today)} at ${clockText(end.time)}`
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

const WORKPLACE =
  /^where (?:do|does|did) (?:i|we) work\W*$|^where is (?:my|our|the) (?:work|workplace|office)\W*$/u;
const stemmedWorkplace = (full: string) => stems(/(\w+)\W*$/u.exec(full)?.[1] ?? "");
/** No field holds this, but the calendar says where most of the work is. */
function workplace({ corpus, claims }: Context) {
  const places = new Map<string, Entry[]>();
  let all = 0;
  for (const entry of corpus.entries) {
    const { item } = entry;
    if (item.kind !== "event" || !item.location || !stems(item.group ?? "").includes("work"))
      continue;
    all++;
    const name = clean(item.location, 160);
    places.set(name, [...(places.get(name) ?? []), entry]);
  }
  const [first, second] = [...places].sort((a, b) => b[1].length - a[1].length);
  if (!first || first[1].length < 3 || first[1].length < 2 * (second?.[1].length ?? 0))
    return undefined;
  claims.terms(["work", "workplac", "offic"]);
  return result(
    "fact",
    `The work in your calendar is most often at ${quote(first[0], 160)}: ${first[1].length} of ${all} events with a place.`,
    first[1],
    "Where most of your work events are",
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
  if (WORKPLACE.test(reading.full)) {
    // An office that is saved as a place has the better answer below.
    const saved = having(corpus, stemmedWorkplace(reading.full)).some(
      ({ entry: { item, title } }) =>
        (item.kind === "place" || item.kind === "contact") &&
        stemmedWorkplace(reading.full).every((term) => title.has(term)),
    );
    if (!saved) return workplace(context);
  }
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
    // "Where is practice?" when there is football and the band: both, or the wrong one looks sure.
    const rivals = placed.filter(
      ({ entry }) =>
        entry.item.kind === "event" &&
        entry.item.occurrences &&
        item.occurrences &&
        titleOf(entry.item) !== titleOf(item) &&
        entry.item.location !== item.location,
    );
    if (rivals.length && !period)
      return result(
        "list",
        [first, ...rivals.slice(0, 2)]
          .map(
            ({ entry, span }) =>
              `${quote(titleOf(entry.item))} is at ${clean(entry.item.location ?? "", 160)}, next ${whenOf(span, corpus)}.`,
          )
          .join(" "),
        [first, ...rivals].map(({ entry }) => entry),
        understood,
        [first, ...rivals],
      );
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
      if (isCallOnly(full, entry)) return [];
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
        .filter((span) => overlaps(span, period) && entry.item !== period.leaving)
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
  const parts = shown.map(({ entry, span }) =>
    dayName(briefly(entry, span, single, today, period.from)),
  );
  if (shown.length) {
    const was = past || (period.to !== undefined && period.to < today);
    const lead = free ? "Not completely free: you have " : was ? "You had " : "You have ";
    text.push(
      `${lead}${amountOf(shown.length, meetings ? "event" : "thing")}${about(reading, terms)} ${day}: ${listed(parts, single ? 6 : 5)}.`,
    );
  } else if (free) text.push(`You have nothing in your calendar ${day}.`);
  // "Am I doing pick-up on Friday?" is a no when somebody else is down for it.
  const [only] = shown;
  if (
    only &&
    shown.length === 1 &&
    terms.length &&
    !reading.mentions.length &&
    /^(?:am|are) (?:i|we)\b/u.test(full)
  ) {
    const names = attending(only.entry, corpus);
    const mine = only.entry.item.people?.some((name) => corpus.isOwner(name));
    if (names.length || mine)
      text.push(`It is down for ${listed([...(mine ? ["you"] : []), ...names])}.`);
  }
  if (tasks.length)
    text.push(
      `${tasks.length === 1 ? "One task is" : `${capital(amountOf(tasks.length, "task"))} are`} due${shown.length ? " too" : ` ${day}`}: ${listed(tasks.map((entry) => dayName(`${quote(titleOf(entry.item), 80)}${single ? (entry.due?.time ? ` at ${clockText(entry.due.time)}` : "") : ` (${longDay(entry.due?.day ?? today, today)})`}`)))}.`,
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
export function around(context: Question): (Period & { entry: Entry; word: string }) | undefined {
  const { corpus, reading } = context;
  const match =
    /\b(before|after|since|until|till|by|during|while (?:i am|we are) (?:in|at))\b (?:the |my |our |we (?:go to|fly to|leave for) )?(.+)$/u.exec(
      reading.text,
    );
  if (!match) return undefined;
  const { today } = corpus.calendar;
  const terms = reading.subject.filter((term) => inPhrase(term, match[2] as string));
  if (!terms.length) return undefined;
  if (reading.period) return besides(context, reading.period, terms, match[1] as string);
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
/** "After the dentist on Wednesday": the rest of that day. */
function besides({ corpus }: Question, period: Period, terms: readonly string[], word: string) {
  const { from, to, fromTime, label } = period;
  if (!from || from !== to || fromTime || !/^(?:before|after)$/u.test(word)) return undefined;
  const [first] = having(corpus, terms, ["event", "booking"]).flatMap(({ entry }) => {
    const span = entry.spans.find(({ start }) => start.day === from && start.time);
    return span && called(entry, terms) ? [{ entry, span }] : [];
  });
  if (!first) return undefined;
  const { entry, span } = first;
  const start = span.start.time as string;
  const end = span.end && span.end.at > span.start.at ? span.end : undefined;
  // Something that ends on another day leaves nothing of this one.
  const over = !end ? minutesOn(start, 1) : end.day === from ? (end.time as string) : "23:59";
  const name = quote(titleOf(entry.item), 60);
  return {
    from,
    to,
    entry,
    word,
    leaving: entry.item,
    ...(word === "after"
      ? { fromTime: over, toTime: "23:59", label: `${label}, after ${name} (${clockText(start)})` }
      : {
          fromTime: "00:00",
          toTime: minutesOn(start, -1),
          label: `${label}, before ${name} (${clockText(start)})`,
        }),
  };
}
const minutesOn = (time: string, minutes: number) => {
  const at = Math.min(
    Math.max(Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + minutes, 0),
    23 * 60 + 59,
  );
  return `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
};
function inPhrase(term: string, phrase: string): boolean {
  return phrase
    .split(/[^a-z0-9]+/u)
    .some((word) => word && (word === term || word.startsWith(term.slice(0, 4))));
}
