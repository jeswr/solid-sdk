// AUTHORED-BY Claude Opus 5.6
/** When, where, how long, how soon, what is next and what is on. */
import { addDays, daysBetween, longDay, onDay } from "../calendar.js";
import { type Entry, fact, type Span } from "../corpus.js";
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
import {
  type Answerer,
  about,
  type Context,
  during,
  having,
  inPeriod,
  occurrence,
  overlaps,
} from "./common.js";
import { spent } from "./money.js";

interface Hit {
  entry: Entry;
  span: Span;
  score: number;
}
/** Words that say which end of something is meant, not what it is. */
const ENDS = new Set(["arriv", "land", "end", "finish", "over", "close", "stop"]);
const STARTS = new Set([
  "start",
  "begin",
  "leav",
  "depart",
  "open",
  "time",
  "date",
  "day",
  "due",
  "take",
  "off",
  "place",
]);

function subjectOf({ corpus, reading }: Context, drop: ReadonlySet<string>): string[] {
  const kept = reading.subject.filter((term) => !drop.has(term));
  // "Open day" is a name as well as two common words: keep them when an item is called that.
  const dropped = reading.subject.filter((term) => drop.has(term));
  if (
    dropped.length &&
    corpus.entries.some(({ title }) => reading.subject.every((t) => title.has(t)))
  )
    return [...reading.subject];
  return kept;
}

/** Items with a time that match, best first. Those that fit equally well are ordered by time. */
function dated(context: Context, terms: readonly string[], past: boolean): Hit[] {
  const { corpus, reading } = context;
  const { period } = reading;
  const wanted = reading.kind?.kinds;
  const towards = /\bto (?:the )?([a-z]+)/u.exec(reading.text)?.[1];
  const hits = having(corpus, terms).flatMap(({ entry, score }): Hit[] => {
    const { item } = entry;
    let span: Span | undefined;
    let fit = score;
    if (item.kind === "event" || item.kind === "booking" || item.kind === "trip")
      span = occurrence(entry, corpus, past, period);
    else if (item.kind === "place" && past) span = occurrence(entry, corpus, past, period);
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
    if (!span) return [];
    if (wanted?.includes(item.kind)) fit += 0.3;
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
  const later = right.length ? past : true;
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

export const when: Answerer = (context) => {
  const { corpus, reading } = context;
  const { full, past } = reading;
  if (
    !/\bwhen\b|\bwhat (?:time|day|date)\b|\bwhich day\b|\bhow soon\b|\b(?:date|time) (?:of|for)\b/u.test(
      full,
    ) &&
    !/^(?:is|are|am|do|have|will) (?:there|i|we|my|our|the)\b/u.test(full)
  )
    return undefined;
  const asked =
    /\bwhen\b|\bwhat (?:time|day|date)\b|\bwhich day\b|\bhow soon\b|\b(?:date|time) (?:of|for)\b/u.test(
      full,
    );
  const back =
    /\b(?:get|come|coming|fly|go|be|are|arrive|return) (?:back|home)\b|\breturn(?:ing)?\b/u.test(
      full,
    );
  const terms = subjectOf(context, new Set([...ENDS, ...STARTS]));
  if (!terms.length) return undefined;
  let hits = dated(context, terms, past);
  let ending =
    /\b(?:end|ends|ending|finish|finishes|finished|over|land|lands|arrive|arrives|landing|close|closes)\b/u.test(
      full,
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
  const [first] = hits;
  if (!first) return undefined;
  const { item } = first.entry;
  const same = twins(first, hits);
  const understood = `${ending ? "When something ends" : past ? "When something happened" : "When something is"}${about(reading)}${during(reading.period)}`;
  const { today } = corpus.calendar;
  if (ending && (first.span.end || first.span.lastDay !== first.span.start.day)) {
    const { end, lastDay } = first.span;
    const over = isOver(first.span, corpus);
    const time = end?.time ? ` at ${end.time}` : "";
    const arrives = ["flight", "train"].includes(bookingType(item));
    const text = arrives
      ? `Your ${bookingType(item)}${fact(item, "to") ? ` to ${clean(fact(item, "to")?.value ?? "", 80)}` : ""} ${over ? "arrived" : "arrives"} ${onDay(end?.day ?? lastDay, today)}${time}.`
      : `${item.kind === "trip" ? "Your trip " : ""}${quote(titleOf(item))} ${over ? "ended" : "ends"} ${onDay(lastDay, today)}${time}.`;
    return result("fact", text, [first.entry, ...same.map(({ entry }) => entry)], understood);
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
      titleOf(entry.item).toLowerCase() === titleOf(item).toLowerCase() && item.kind !== "booking",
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
  if (!asked) text.unshift(past ? "Yes." : isOver(first.span, corpus) ? "Not any more." : "Yes.");
  return result("fact", text.join(" "), sources, understood);
};

export const howLong: Answerer = (context) => {
  const { corpus, reading } = context;
  const { full } = reading;
  const until =
    /\bhow (?:long|many (?:days|weeks|sleeps)|soon)\b.*\b(?:until|till|before|to go|to)\b|\bcountdown\b/u.test(
      full,
    );
  const since =
    /\bhow (?:long|many (?:days|weeks|months)) (?:ago|since|is it since|has it been since)\b/u.test(
      full,
    );
  const length = /\bhow (?:long|many (?:days|nights|hours))\b/u.test(full);
  if (!until && !since && !length) return undefined;
  const drop = new Set([
    "long",
    "day",
    "week",
    "sleep",
    "night",
    "hour",
    "month",
    "until",
    "till",
    "before",
    "countdown",
    "since",
    "last",
  ]);
  const terms = reading.subject.filter((term) => !drop.has(term));
  if (!terms.length) return undefined;
  const [first] = dated(context, terms, since);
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
      `How long ${away < 0 ? "since" : "until"} something${about(reading)}`,
    );
  }
  if (!span.end && span.lastDay === span.start.day) return undefined;
  const nights = daysBetween(span.start.day, span.lastDay);
  const minutes =
    span.end?.time && !nights ? Math.round((span.end.at - span.start.at) / 60_000) : 0;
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
    `${name} ${isOver(span, corpus) ? "lasted" : "lasts"} ${size}, ${whenOf(span, corpus)}.`,
    [entry],
    `How long something lasts${about(reading)}`,
  );
};

export const where: Answerer = (context) => {
  const { corpus, reading } = context;
  if (
    !/\bwhere\b|\bwhat (?:is the )?(?:place|venue|location)\b|\b(?:venue|location) (?:of|for)\b/u.test(
      reading.full,
    )
  )
    return undefined;
  const { past, period } = reading;
  const terms = subjectOf(
    context,
    new Set(["place", "venue", "location", "live", "take", "meet", "held", "stay", "eat"]),
  );
  const staying = reading.terms.includes("stay");
  const understood = `Where something is${about(reading)}${during(period)}`;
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
      return result("fact", happening(first.entry, first.span, corpus), sources, understood);
    return result(
      "fact",
      `${quote(titleOf(item))} ${isOver(first.span, corpus) ? "was" : "is"} at ${clean(item.location ?? "", 160)}, ${whenOf(first.span, corpus)}.`,
      sources,
      understood,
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
      `${quote(titleOf(unplaced.entry.item))} is ${whenOf(unplaced.span, corpus)}, but no place is saved with it.`,
      [unplaced.entry],
      understood,
    );
  return undefined;
};

export const next: Answerer = (context) => {
  const { corpus, reading } = context;
  const { full, kind, subject } = reading;
  if (!/\bnext\b|\bcoming up\b|\bupcoming\b|\bsoonest\b/u.test(full) || reading.period)
    return undefined;
  if (kind && !kind.kinds.some((name) => ["event", "booking", "trip", "task"].includes(name)))
    return undefined;
  const terms = subject.filter((term) => !["upcom", "soonest"].includes(term));
  const kinds = kind?.kinds ?? ["event", "booking"];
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
  const understood = `The next ${kind?.one ?? "thing in your calendar"}${about(reading)}`;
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

/** Everything in the calendar, Trips and Tasks for a time. */
export const agenda: Answerer = (context) => {
  const { corpus, reading } = context;
  const { full, period, kind, past } = reading;
  const free = /\b(?:free|busy|available)\b/u.test(full);
  const filler = new Set([
    "free",
    "busy",
    "availabl",
    "calendar",
    "agenda",
    "schedul",
    "diary",
    "look",
    "week",
    "day",
    "start",
    "fit",
    "enough",
  ]);
  const terms = reading.subject.filter((term) => !filler.has(term));
  const asks =
    free ||
    /\b(?:on|doing|do|up to|happening|happen|planned|plans|booked|schedule|agenda|calendar|look like|got)\b/u.test(
      full,
    ) ||
    !reading.subject.length;
  if (
    !period ||
    !asks ||
    (kind && kind.one !== "event") ||
    /\bhow (?:much|many)\b|\bwho\b|\bwhere\b/u.test(full)
  )
    return undefined;
  const { today } = corpus.calendar;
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
  const day = period.label;
  const understood = `${meetings ? "Events" : "Events and tasks"}${terms.length ? about(reading) : ""}, ${day}`;
  const sources = [...shown, ...copies].map(({ entry }) => entry);
  if (!shown.length && !tasks.length) {
    if (terms.length) return undefined;
    return result(
      "not-found",
      free
        ? `Your calendar is empty ${day}, so you look free.`
        : `Your pod has nothing ${past ? "" : "planned "}${/^[A-Z]/u.test(day) ? `for ${day}` : day}.`,
      [],
      understood,
    );
  }
  const text: string[] = [];
  const parts = shown.map(({ entry, span }) => briefly(entry, span, single, today));
  if (shown.length) {
    const was = past || (period.to !== undefined && period.to < today);
    const lead = free ? "Not completely free: you have " : was ? "You had " : "You have ";
    text.push(
      `${lead}${amountOf(shown.length, meetings ? "event" : "thing")} ${day}: ${listed(parts, single ? 6 : 5)}.`,
    );
  } else if (free) text.push(`Your calendar is empty ${day}, so you look free.`);
  if (tasks.length)
    text.push(
      `${tasks.length === 1 ? "One task is" : `${capital(amountOf(tasks.length, "task"))} are`} due${shown.length ? " too" : ` ${day}`}: ${listed(tasks.map((entry) => `${quote(titleOf(entry.item), 80)}${single ? (entry.due?.time ? ` at ${entry.due.time}` : "") : ` (${longDay(entry.due?.day ?? today, today)})`}`))}.`,
    );
  return result("list", text.join(" "), [...sources, ...tasks], understood);
};

/** The period up to, during or after something in the calendar: "before the launch". */
export function around(
  context: Context,
): { from?: string; to?: string; label: string; entry: Entry } | undefined {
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
  const [first] = dated(context, terms, past).filter(({ entry }) => entry.item.kind !== "task");
  if (!first) return undefined;
  const { start, lastDay } = first.span;
  const name = `${quote(titleOf(first.entry.item), 60)} (${longDay(start.day, today)})`;
  const { entry } = first;
  if (match[1] === "after" || match[1] === "since")
    return {
      from: addDays(lastDay, match[1] === "after" ? 1 : 0),
      label: `${match[1]} ${name}`,
      entry,
    };
  if (match[1] === "during" || match[1]?.startsWith("while"))
    return { from: start.day, to: lastDay, label: `during ${name}`, entry };
  return { to: addDays(start.day, match[1] === "by" ? 0 : -1), label: `before ${name}`, entry };
}
function inPhrase(term: string, phrase: string): boolean {
  return phrase
    .split(/[^a-z0-9]+/u)
    .some((word) => word && (word === term || word.startsWith(term.slice(0, 4))));
}
