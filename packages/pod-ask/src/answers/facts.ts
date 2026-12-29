// AUTHORED-BY Claude Opus 5.6
/** Single values: an email address, a booking reference, an expiry date. And who people are. */
import { dateText, daysBetween, isDay, longDay } from "../calendar.js";
import { type Corpus, type Entry, fact, type Mention } from "../corpus.js";
import type { PodFact } from "../items.js";
import {
  amountOf,
  appName,
  assignee,
  bookingType,
  capital,
  clean,
  either,
  happening,
  isOver,
  join,
  listed,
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
  typed,
} from "./common.js";

interface Attribute {
  labels: readonly string[];
  /** "email address", as in "Dana's email address". */
  noun: string;
  /** Question words that name the attribute, not its owner. */
  words: readonly string[];
  person?: boolean;
  /** Words for the kind of paper it is on, which the thing itself may not say. */
  generic?: readonly string[];
}
const ATTRIBUTES: readonly (readonly [RegExp, Attribute])[] = [
  [
    /\b(?:booking|reservation|confirmation|flight|train|hotel|stay|ticket)?\s*(?:reference|confirmation) ?(?:number|code)?\b|\b(?:booking|reservation|confirmation) (?:number|code|ref)\b/u,
    {
      labels: ["booking reference"],
      noun: "booking reference",
      words: ["book", "reservation", "confirmation", "referenc", "ref", "number", "cod", "ticket"],
    },
  ],
  [/\bflight number\b/u, { labels: ["flight number"], noun: "flight number", words: ["number"] }],
  [
    /\bexpir\w*\b|\brun(?:s|ning)? out\b|\bvalid (?:until|till|for)\b|\b(?:still|is|be) valid\b|\bvalid\W*$|\bneed (?:to )?renew(?:ing)?\b/u,
    {
      labels: ["expires"],
      noun: "expiry date",
      words: [
        "expir",
        "expiry",
        "expiration",
        "run",
        "out",
        "valid",
        "until",
        "till",
        "renew",
        "date",
      ],
      generic: ["trip", "travel", "holiday", "journey"],
    },
  ],
  [
    /\bemail address(?:es)?\b|'s? email\b|\bwhat is \p{L}+s email\b|\bemail (?:for|of)\b/u,
    {
      labels: ["email"],
      noun: "email address",
      words: ["email", "address", "addres", "contact"],
      person: true,
    },
  ],
  [
    /\bphone\b|\btelephone\b|\bmobile\b|\bcell\b|\bcontact number\b|'s number\b|\bnumber for\b/u,
    {
      labels: ["phone"],
      noun: "phone number",
      words: ["phon", "phone", "number", "contact", "call"],
      person: true,
    },
  ],
  [
    /\bbirthdays?\b|\bhow old\b|\bborn\b/u,
    { labels: ["birthday"], noun: "birthday", words: ["birthday", "old"], person: true },
  ],
  [
    /\b(?:home |postal |street )?address\b|\bwhere (?:do|does) .+ live\b|\bpostcode\b/u,
    {
      labels: ["address"],
      noun: "address",
      words: ["address", "addres", "hom", "postal", "street", "liv", "live", "postcod"],
      person: true,
    },
  ],
  [
    /\bwhere (?:do|does) .+ work\b|\bwho (?:do|does) .+ work (?:for|with)\b|\b(?:what|which) (?:company|organi[sz]ation|firm|employer|business)\b|\bemployer\b|'s (?:job|occupation|profession)\b/u,
    {
      labels: ["organisation"],
      noun: "organisation",
      words: [
        "work",
        "company",
        "organisation",
        "organization",
        "firm",
        "employer",
        "business",
        "job",
        "occupation",
        "profession",
      ],
      person: true,
    },
  ],
  [
    /\bwho issued\b|\bissued by\b|\b(?:insured|insurance) (?:with|by|provider|company)\b/u,
    { labels: ["issued by"], noun: "issuer", words: ["issu", "provider", "company"] },
  ],
  [
    /\b(?:passport|policy|membership|licen[cs]e|document|card|account|insurance)(?: \w+)? number\b/u,
    {
      labels: ["number"],
      noun: "number",
      words: ["number"],
      generic: ["policy", "membership", "document", "card", "account"],
    },
  ],
];

/** What to give someone for a birthday is not when it is. */
/** What a contact can have, by the words for it: "a phone number", "no birthday". */
export const detailOf = (full: string): Pick<Attribute, "labels" | "noun"> | undefined =>
  ATTRIBUTES.find(([pattern, { person }]) => person && pattern.test(full))?.[1];

const PRESENT = /\b(?:presents?|gifts?|buy|bought|getting|get|give)\b/u;

function written({ kind, label, value }: PodFact, corpus: Corpus): string {
  const date = kind === "date" ? corpus.calendar.read(value) : undefined;
  if (!date) return clean(value, 200);
  const { today } = corpus.calendar;
  // Nobody asks which weekday someone was born on.
  return date.day.slice(0, 4) < "2000" || label.toLowerCase() === "birthday"
    ? dateText(date.day, today)
    : longDay(date.day, today);
}

/** Labels that describe an item but are too common as words to be what a question asks for. */
const UNASKED = new Set(
  "type from to status part of label labels tag tags section priority sender holder category account by booked for with valid photos budget left".split(
    " ",
  ),
);
UNASKED.add("part of");
/** A label that this pod uses and the question names: "balance", "servings", "seat". */
function namedLabel({ corpus, reading }: Context): Attribute | undefined {
  if (
    !/\bwhat(?: is| are)?\b|\bhow (?:much|many)\b|\bwhich\b/u.test(reading.full) ||
    /\b(?:say|said|tell|told|write|wrote|mention|mentioned|ask|asked)\b/u.test(reading.full)
  )
    return undefined;
  const labels = new Set(
    corpus.entries.flatMap(({ item }) => item.facts?.map(({ label }) => label) ?? []),
  );
  for (const label of [...labels].sort((a, b) => b.length - a.length)) {
    const parts = stems(label);
    if (
      parts.length &&
      !UNASKED.has(label.toLowerCase()) &&
      parts.every((part) => reading.terms.includes(part))
    )
      return { labels: [label.toLowerCase()], noun: label.toLowerCase(), words: parts };
  }
  return undefined;
}

/** People that a name can mean, as contacts where they are saved. */
function contacts(mention: Mention, corpus: Corpus): Entry[] {
  const names = new Set(mention.people.map(({ tokens }) => tokens.join(" ")));
  return corpus.entries.filter(
    ({ item }) =>
      item.kind === "contact" && names.has(corpus.person(item.title)?.tokens.join(" ") ?? ""),
  );
}

export const attribute: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, mentions, period } = reading;
  const known = ATTRIBUTES.find(([pattern]) => pattern.test(full))?.[1];
  // "Emails from Dana" asks for messages, "Dana's email" for an address.
  if (known?.labels[0] === "email" && /\bemails\b|\bemail (?:from|about|to|with)\b/u.test(full))
    return undefined;
  if (known?.labels[0] === "birthday" && PRESENT.test(full)) return undefined;
  const wanted = known ?? namedLabel(context);
  if (!wanted) return undefined;
  const { labels, noun, words } = wanted;
  const own = new Set(words.map(stem));
  claims.terms([...own, ...words]);
  if (labels[0] === "weather") claims.says(/\blike\b/gu);
  claims.says(
    /\bstill(?= valid)|\b(?:now|currently|renew|need|or|and|soon|due|issued|insured|insurance)\b/gu,
  );
  // "First aid" is a name, and "what expires first" is an order.
  const soonest =
    labels[0] === "expires" &&
    !nameWords(corpus, reading).has("first") &&
    claims.says(/\b(?:first|next|soonest)\b/gu);
  const terms = reading.terms.filter(
    (term) => !own.has(term) && !words.includes(term) && !(soonest && term === "first"),
  );
  const holds = (entry: Entry) => fact(entry.item, ...labels) !== undefined;
  const understood = `${capital(noun)}${
    mentions.length && wanted.person
      ? ` of ${join(mentions.map(({ people }) => people.map(({ name }) => clean(name, 60)).join(" or ")))}`
      : about(reading, [...terms, ...mentions.flatMap(({ stems }) => stems)])
  }${during(period)}`;

  if (wanted.person) {
    const [mention] = mentions;
    const people = mention
      ? [...new Set(mentions.flatMap((each) => contacts(each, corpus)))]
      : terms.length
        ? having(corpus, terms, ["contact"]).map(({ entry }) => entry)
        : [];
    if (!people.length) {
      if (labels[0] === "birthday" && (period || !terms.length)) {
        claims.period();
        claims.says(/\b(?:coming up|next|soon)\b/gu);
        const none =
          !terms.length &&
          !corpus.entries.some(({ item }) => fact(item, "birthday")) &&
          !having(corpus, ["birthday"], ["event"]).length;
        return none
          ? result("not-found", "No birthday is saved in your pod.", [], understood)
          : dateList(context, wanted, understood);
      }
      return labels[0] === "address" && !mention ? addressOf(terms, corpus, understood) : undefined;
    }
    const found = people.filter(holds);
    if (!found.length) return undefined;
    // Those without a value are named below, so everybody in the question is covered.
    claims.terms(mentions.flatMap(({ stems }) => stems));
    const text = found.slice(0, 4).map(({ item }) => {
      const values = [
        ...new Set(
          (item.facts ?? [])
            .filter(({ label }) => labels.includes(label.toLowerCase()))
            .map((value) => written(value, corpus)),
        ),
      ];
      const name = clean(item.title, 100);
      if (labels[0] === "organisation") return `${name} is with ${join(values)}.`;
      if (labels[0] === "address") return `${name}'s address is ${values[0]}.`;
      return values.length > 1
        ? `${name} has ${amountOf(values.length, noun, noun === "email address" ? "email addresses" : `${noun}s`)}: ${join(values)}.`
        : `${name}'s ${noun} is ${values[0]}.`;
    });
    const same = new Set(found.map(({ item }) => item.title.toLowerCase())).size < found.length;
    if (same)
      text.unshift(
        `Your contacts have more than one entry for ${clean(found[0]?.item.title ?? "", 100)}.`,
      );
    else if (found.length > 1 && mention && mentions.length === 1)
      text.unshift(
        `${capital(amountOf(people.length, "contact"))} could be “${clean(mention.said, 60)}”.`,
      );
    // One of two people with this name has it: say that the other has not.
    const without = people.filter((entry) => !holds(entry));
    if (without.length)
      text.push(
        `No ${noun} is saved for ${either(without.slice(0, 4).map(({ item }) => clean(item.title, 100)))}.`,
      );
    return result(found.length > 1 ? "list" : "fact", text.join(" "), found, understood);
  }

  const subject = [...terms, ...mentions.flatMap(({ stems }) => stems)];
  if (!subject.length) {
    claims.period();
    return labels[0] === "expires"
      ? dateList(context, wanted, understood)
      : period && ofDay(context, wanted, understood);
  }
  const generic = new Set(wanted.generic?.map(stem));
  claims.terms(generic);
  let hits = having(corpus, subject).filter(({ entry }) => holds(entry));
  const specific = subject.filter((term) => !generic.has(term));
  if (!hits.length && specific.length && specific.length < subject.length) {
    hits = having(corpus, specific).filter(({ entry }) => holds(entry));
  }
  if (labels[0] === "weather") {
    // The journal says how it was, and not how it is there now.
    if (!reading.past && !period) return undefined;
    // The weather of a place is in what was written there, not in what only mentions it.
    const there = corpus.entries.filter(
      (entry) =>
        holds(entry) &&
        subject.every((term) => stems(entry.item.location ?? "").includes(term)) &&
        (!period || inPeriod(entry.date, period)),
    );
    if (there.length || /\b(?:in|at) (?:\p{L}+\W*)$/u.test(full))
      hits = there.map((entry) => ({ entry, score: 1 }));
  }
  if (!hits.length && labels[0] === "number" && subject.join() === "policy")
    hits = having(corpus, ["insuranc"]).filter(
      // A National Insurance number is not a policy.
      ({ entry }) => holds(entry) && !entry.title.has("national"),
    );
  if (!hits.length) return undefined;
  // "Which passports run out this year?" leaves out the others.
  if (
    labels[0] === "expires" &&
    period &&
    /^(?:which|what|do any|does any|are any|is any|will any)\b/u.test(full)
  ) {
    claims.period();
    claims.says(/\bany\b/gu);
    const day = (entry: Entry) =>
      corpus.calendar.read(fact(entry.item, "expires")?.value)?.day ?? "";
    const { today } = corpus.calendar;
    const say = ({ entry }: { entry: Entry }) =>
      `${quote(titleOf(entry.item))} ${day(entry) < today ? "expired" : "expires"} on ${longDay(day(entry), today)}`;
    hits.sort((a, b) => day(a.entry).localeCompare(day(b.entry)));
    const within = hits.filter(
      ({ entry }) => day(entry) >= (period.from ?? "") && day(entry) <= (period.to ?? "9999"),
    );
    const shown = within.length ? within : hits;
    return result(
      "list",
      `${within.length ? "" : `None ${period.label}. `}${listed(shown.map(say), 8)}.`,
      shown.map(({ entry }) => entry),
      understood,
    );
  }
  if (labels[0] === "booking reference" || labels[0] === "flight number") {
    const spans = hits
      .flatMap(({ entry }) => {
        const span = occurrence(entry, corpus, reading.past, period);
        return span ? [{ entry, span }] : [];
      })
      .sort((a, b) => a.span.start.at - b.span.start.at);
    const ahead = spans.filter(({ span }) => !isOver(span, corpus));
    const pool = ahead.length && !reading.past ? ahead : spans;
    if (pool.length) {
      const shown = pool.slice(0, 3);
      const first = shown[0]?.entry as Entry;
      const reference = clean(fact(first.item, ...labels)?.value ?? "", 80);
      const one =
        shown.length === 1
          ? happening(first, (shown[0] as (typeof shown)[number]).span, corpus)
          : "";
      const type = bookingType(first.item);
      const text = one
        ? [`Your ${noun} is ${reference}.`, one.replace(`, booking ${reference}`, "")]
        : [
            `Your ${noun}${type ? ` for the ${type}` : ""}${fact(first.item, "to") ? ` to ${clean(fact(first.item, "to")?.value ?? "", 80)}` : ""} is ${reference}.`,
            ...shown.slice(1).map(({ entry: { item } }) => {
              const to = fact(item, "to")?.value;
              return `For ${to ? `the ${bookingType(item) || "journey"} to ${clean(to, 80)}` : quote(titleOf(item))} it is ${clean(fact(item, ...labels)?.value ?? "", 80)}.`;
            }),
          ];
      return result(
        "fact",
        text.join(" "),
        shown.map(({ entry }) => entry),
        understood,
      );
    }
  }
  const best = Math.max(...hits.map(({ score }) => score));
  const expiry = (entry: Entry) =>
    corpus.calendar.read(fact(entry.item, ...labels)?.value)?.at ?? 0;
  const near = hits
    .filter(({ score }) => score >= best - 0.1)
    .map(({ entry }) => entry)
    .sort((a, b) => (soonest ? expiry(a) - expiry(b) : 0))
    .slice(0, soonest ? 1 : undefined);
  const values = near.map((entry) => ({
    entry,
    value: written(fact(entry.item, ...labels) as PodFact, corpus),
  }));
  const [first] = values as [(typeof values)[number]];
  const disagree = values.filter(
    ({ entry, value }) =>
      value !== first.value &&
      titleOf(entry.item).toLowerCase() === titleOf(first.entry.item).toLowerCase(),
  );
  const text = values
    .slice(0, 4)
    .map(({ entry, value }) => statement(entry, value, wanted, corpus));
  // "Is my passport still valid?" is a question about today.
  if (values.length === 1 && /^(?:is|are) .*\bvalid\W*$/u.test(full) && !period) {
    const day = corpus.calendar.read(fact(first.entry.item, "expires")?.value)?.day ?? "";
    const valid = day >= corpus.calendar.today;
    text.unshift(valid ? "Yes." : "No.");
    // Good today, and not on the journey that is booked.
    const trip = valid ? tripsAfter(day, corpus)[0] : undefined;
    if (trip)
      text.push(
        `That is before the end of ${quote(titleOf(trip.entry.item), 80)}, ${whenOf(trip.span, corpus)}.`,
      );
  }
  if (disagree.length)
    text.unshift(`Your pod gives different answers for ${quote(titleOf(first.entry.item))}.`);
  return result(near.length > 1 ? "list" : "fact", text.join(" "), near, understood);
};

/** The trips that are not over when something expires. */
const tripsAfter = (day: string, corpus: Corpus) =>
  corpus.entries
    .filter(({ item }) => item.kind === "trip")
    .flatMap((entry) => {
      const span = occurrence(entry, corpus, false);
      return span && !isOver(span, corpus) && span.lastDay > day ? [{ entry, span }] : [];
    })
    .sort((a, b) => a.span.start.at - b.span.start.at);

const JOURNEY =
  /\b(?:trips?|holidays?|travel(?:ling)?|fly|flying|flights?|(?:get|come|are|be) (?:back|home)|away)\b/u;
/** "Is my insurance still valid when we fly home?" compares two dates, and says both. */
export const covered: Answerer = ({ corpus, reading, claims }) => {
  const { full, period } = reading;
  const [said, before = ""] =
    /^(.*?)\b(?:valid|expires?|run out|last|cover(?:ed|s)?)\b(?= (?:for|when|while|during|until|till|before|after|on|by|the)\b)/u.exec(
      full,
    ) ?? [];
  if (said === undefined) {
    // "Is my licence valid next summer?" has the time itself.
    const [short, start = ""] = /^(.*?)\b(?:valid|cover(?:ed|s)?)\b/u.exec(full) ?? [];
    const until = period?.to ?? period?.from;
    const terms = reading.subject.filter((term) => stems(start).includes(term));
    const [paper, ...more] = having(corpus, terms).filter(({ entry }) =>
      fact(entry.item, "expires"),
    );
    const day = corpus.calendar.read(paper && fact(paper.entry.item, "expires")?.value)?.day;
    if (!short || !until || !terms.length || !paper || more.length || !day) return undefined;
    claims.period();
    claims.terms(terms);
    claims.says(/\b(?:still|valid|last|until|till|cover(?:ed|s)?)\b/gu);
    const verdict =
      day >= until
        ? "Yes"
        : period?.from && day >= period.from
          ? "Only for part of that time"
          : "No";
    return result(
      "fact",
      `${verdict}. ${quote(titleOf(paper.entry.item))} ${day < corpus.calendar.today ? "expired" : "expires"} on ${longDay(day, corpus.calendar.today)}.`,
      [paper.entry],
      `Whether ${quote(typed(reading, terms), 80)} is valid${during(period)}`,
    );
  }
  if (period) return undefined;
  const own = new Set(stems(before));
  const names = nameWords(corpus, reading);
  const terms = reading.subject.filter((term) => own.has(term));
  // "Will my insurance last for the trip?" names the paper first, and then the journey.
  const every = having(corpus, terms).filter(
    ({ entry }) => fact(entry.item, "expires") && terms.some((term) => entry.title.has(term)),
  );
  // "My passport" is the owner's, where the one of somebody else is kept too.
  const mine = every.filter(({ entry }) => corpus.isOwner(fact(entry.item, "holder")?.value));
  const papers = every.length > 1 && /\bmy\b/u.test(before) && mine.length ? mine : every;
  const tail = stems(full.slice(said.length)).filter(
    (term) =>
      reading.subject.includes(term) && !own.has(term) && !WAY.has(term) && !names.has(term),
  );
  const trips = having(corpus, tail, ["trip"]).flatMap(({ entry }) => {
    const span = occurrence(entry, corpus, false);
    return span && !isOver(span, corpus) ? [{ entry, span }] : [];
  });
  // "For Ghent" is about a journey when a trip there is coming, and nothing else says so.
  if (!JOURNEY.test(full.slice(said.length)) && (!tail.length || !trips.length)) return undefined;
  const [trip] = trips.sort((a, b) => a.span.start.at - b.span.start.at);
  const [paper] = papers;
  const day = paper && corpus.calendar.read(fact(paper.entry.item, "expires")?.value)?.day;
  // "The summer holiday" is what no trip is called, and there may be only one that it can be.
  if (
    terms.length &&
    papers.length === 1 &&
    paper &&
    !trip &&
    day &&
    /\b(?:holiday|trip)\b/u.test(full)
  ) {
    const coming = corpus.entries
      .filter(({ item }) => item.kind === "trip")
      .flatMap((entry) => {
        const span = occurrence(entry, corpus, false);
        return span && !isOver(span, corpus) ? [{ entry, span }] : [];
      })
      .sort((a, b) => a.span.start.at - b.span.start.at);
    if (!coming.length) return undefined;
    claims.all();
    return result(
      "fact",
      `${quote(titleOf(paper.entry.item))} ${day < corpus.calendar.today ? "expired" : "expires"} on ${longDay(day, corpus.calendar.today)}. ${listed(
        coming.map(
          ({ entry, span }) =>
            `${quote(titleOf(entry.item))} is ${whenOf(span, corpus)}, ${day >= span.lastDay ? "before that" : day >= span.start.day ? "and goes on after that" : "which is after that"}`,
        ),
        3,
      )}.`,
      [paper.entry, ...coming.map(({ entry }) => entry)],
      `The expiry date of ${quote(typed(reading, terms), 80)} and your coming trips`,
    );
  }
  if (!terms.length || papers.length !== 1 || !paper || !trip || !day) return undefined;
  claims.says(
    /\b(?:still|valid|expires?|run out|last|cover(?:ed|s)?|before|after|until|till|during|while|for|when)\b/gu,
  );
  claims.terms([...terms, ...tail, ...WAY, ...reading.kindStems]);
  // "The summer holiday" is the one in July.
  const season = [/winter/u, /spring/u, /summer/u, /autumn/u][
    Math.floor((Number(trip.span.start.day.slice(5, 7)) % 12) / 3)
  ];
  if (season) claims.says(new RegExp(`\\b${season.source}\\b`, "gu"));
  const { today } = corpus.calendar;
  const asks = /\b(?:valid|last|cover(?:ed|s)?)\b/u.test(said) && !/\bnot\b/u.test(full);
  const lasts = day >= trip.span.lastDay;
  return result(
    "fact",
    `${asks ? (lasts ? "Yes. " : "No. ") : ""}${quote(titleOf(paper.entry.item))} ${day < today ? "expired" : "expires"} on ${longDay(day, today)}, and ${quote(titleOf(trip.entry.item))} ends on ${longDay(trip.span.lastDay, today)}.${lasts && /passport/iu.test(paper.entry.item.title) ? " Many countries want a passport to last for months after the trip, so check their rule." : ""}`,
    [paper.entry, trip.entry],
    `The expiry date of ${quote(typed(reading, terms), 80)} and the end of your next trip`,
  );
};
const WAY = stemmed(
  "trip holiday travel travelling fly flying flight home back away return get come",
);

/** "What was the weather on 5 December?": the value on the one thing of that day that has it. */
function ofDay({ corpus, reading }: Context, { labels }: Attribute, understood: string) {
  const { period } = reading;
  const found = corpus.entries.filter(
    ({ item, date }) => period && fact(item, ...labels) && inPeriod(date, period),
  );
  if (!found.length || found.length > 8) return undefined;
  const parts = found.map(
    ({ item, date }) =>
      `${clean(fact(item, ...labels)?.value ?? "", 120)}, in ${quote(titleOf(item), 80)} on ${longDay(date?.day ?? "", corpus.calendar.today)}`,
  );
  return result(
    found.length > 1 ? "list" : "fact",
    `${capital(labels[0] as string)}: ${parts.join("; ")}.`,
    found,
    understood,
  );
}

function statement(
  entry: Entry,
  value: string,
  { labels, noun }: Pick<Attribute, "labels" | "noun">,
  corpus: Corpus,
): string {
  const title = quote(titleOf(entry.item));
  if (labels[0] === "expires") {
    const day = corpus.calendar.read(fact(entry.item, "expires")?.value)?.day;
    const { today } = corpus.calendar;
    if (!day) return `${title} expires on ${value}.`;
    const away = daysBetween(today, day);
    const gap = away > 0 && away <= 60 ? `, in ${amountOf(away, "day")}` : "";
    return `${title} ${away < 0 ? "expired" : "expires"} ${away === 0 ? "today" : `on ${value}`}${gap}.`;
  }
  if (labels[0] === "issued by") return `${title} was issued by ${value}.`;
  return `The ${noun} of ${title} is ${value}.`;
}

/** "Have I got travel insurance?" is about the thing itself, not about a task to renew it. */
export const owned: Answerer = ({ corpus, reading, claims }) => {
  const { full, subject, period, kind } = reading;
  if (
    !/^(?:have (?:i|we) (?:still )?got|do (?:i|we) (?:still )?(?:have|own)|have (?:i|we)|is there) (?:an?|any|my|the|some)?\b/u.test(
      full,
    ) ||
    !subject.length ||
    period ||
    kind
  )
    return undefined;
  const found = corpus.entries
    .filter(
      ({ item, title }) =>
        fact(item, "expires", "number") &&
        subject.every((term) => title.has(term)) &&
        // "Alice's passport" is a passport, and "Flight to Lisbon" is not a Lisbon.
        title.size <= subject.length + 1,
    )
    .sort((a, b) => a.title.size - b.title.size);
  const [first] = found;
  if (!first) return undefined;
  claims.says(/\b(?:got|own|still)\b/gu);
  const { item } = first;
  const day = corpus.calendar.read(fact(item, "expires")?.value)?.day;
  const over = day !== undefined && day < corpus.calendar.today;
  const until = fact(item, "expires");
  const title = quote(titleOf(item));
  const rest = until
    ? statement(first, written(until, corpus), { labels: ["expires"], noun: "" }, corpus).slice(
        title.length,
      )
    : ".";
  return result(
    "fact",
    `${over ? "" : "Yes. "}${title} is in ${appName(item.app)}${until ? `${over ? ", but it" : ". It"}${rest}` : rest}`,
    found,
    `Whether you have ${quote(typed(reading, subject), 80)}`,
  );
};

/** The place saved with something, when no person is meant: "the address of The Blue Door". */
function addressOf(terms: readonly string[], corpus: Corpus, understood: string) {
  if (!terms.length) return undefined;
  const placed = corpus.entries
    .filter(({ item, title }) => {
      // Where a journal entry was written is not the address of what it is about.
      if (item.kind === "journal") return false;
      const own = new Set(stems(item.location ?? ""));
      // "The Lisbon flat" is a stay, whatever the place that was booked is called.
      const type = stem(fact(item, "type")?.value ?? "");
      return (
        own.size > 0 && terms.every((term) => own.has(term) || title.has(term) || term === type)
      );
    })
    // The flat that is still to come, before the one of last month.
    .map((entry) => ({ entry, span: occurrence(entry, corpus, false) }))
    .sort(
      (a, b) =>
        Number(b.entry.item.kind === "place") - Number(a.entry.item.kind === "place") ||
        Number(!!a.span && isOver(a.span, corpus)) - Number(!!b.span && isOver(b.span, corpus)) ||
        (a.span?.start.at ?? 0) - (b.span?.start.at ?? 0),
    )
    .map(({ entry }) => entry);
  const [first] = placed;
  if (!first) return undefined;
  return result(
    "fact",
    `The place saved with ${quote(titleOf(first.item), 80)} is ${clean(first.item.location ?? "", 160)}.`,
    [first],
    understood,
  );
}

/** "What expires this year?" and "Whose birthday is next month?" */
function dateList({ corpus, reading }: Context, { labels, noun }: Attribute, understood: string) {
  const { today } = corpus.calendar;
  const birthday = labels[0] === "birthday";
  const soon = /\bsoon\b/u.test(reading.full);
  const gone = !birthday && /\b(?:expired|ran out|run out|lapsed)\b/u.test(reading.full);
  const found = corpus.entries
    .flatMap((entry) => {
      const day = corpus.calendar.read(fact(entry.item, ...labels)?.value)?.day;
      if (!day) return [];
      if (!birthday) return [{ entry, day, leap: false }];
      // A birthday comes round every year.
      const from = reading.period?.from ?? today;
      const year = Number(from.slice(0, 4));
      // Most years have no 29 February: it is then listed with the last day of the month.
      const inYear = (at: number) =>
        isDay(`${at}${day.slice(4)}`) ? `${at}${day.slice(4)}` : `${at}-02-28`;
      const at = inYear(year) < from ? inYear(year + 1) : inYear(year);
      return [{ entry, day: at, leap: !at.endsWith(day.slice(4)) }];
    })
    .filter(({ day }) =>
      reading.period
        ? (!reading.period.from || day >= reading.period.from) &&
          (!reading.period.to || day <= reading.period.to)
        : gone
          ? day < today
          : day >= today && (!soon || daysBetween(today, day) <= 90),
    )
    .sort((a, b) => a.day.localeCompare(b.day));
  if (!found.length)
    return corpus.entries.some(({ item }) => fact(item, ...labels))
      ? result(
          "not-found",
          `No ${noun} saved in your pod falls ${reading.period?.label ?? (gone ? "before today" : soon ? "in the next three months" : "after today")}.`,
          [],
          understood,
        )
      : undefined;
  return result(
    "list",
    `${listed(found.map(({ entry, day, leap }) => (birthday ? `${clean(entry.item.title, 80)}'s birthday is on ${leap ? `29 February, a day that ${day.slice(0, 4)} does not have` : longDay(day, today)}` : `${quote(titleOf(entry.item))} ${day < today ? "expired" : "expires"} on ${longDay(day, today)}`)))}.`,
    found.map(({ entry }) => entry),
    understood,
  );
}

/** A person is in the contacts, but what was asked about them is not. */
export const missingAttribute: Answerer = ({ corpus, reading, claims }) => {
  const wanted = ATTRIBUTES.find(
    ([pattern, { person }]) => person && pattern.test(reading.full),
  )?.[1];
  const [mention] = reading.mentions;
  if (wanted?.labels[0] === "birthday" && PRESENT.test(reading.full)) return undefined;
  if (!wanted || !mention || /\bemails\b|\bemail (?:from|about|to|with)\b/u.test(reading.full))
    return undefined;
  const own = new Set(wanted.words.map(stem));
  // More than a name and a detail: another answer may know what it is about.
  if (reading.terms.some((term) => !own.has(term) && !wanted.words.includes(term)))
    return undefined;
  claims.terms([...own, ...wanted.words, ...mention.stems]);
  const saved = contacts(mention, corpus);
  const [first] = saved;
  return result(
    "not-found",
    first
      ? `${join(saved.map(({ item }) => clean(item.title, 100)))} ${saved.length > 1 ? "are" : "is"} in your contacts, but no ${wanted.noun} is saved there.`
      : `${clean(mention.people[0]?.name ?? mention.said, 100)} appears in your pod but is not in your contacts, so no ${wanted.noun} is saved.`,
    saved,
    `${capital(wanted.noun)} of ${join(mention.people.map(({ name }) => clean(name, 60)))}`,
  );
};

/** "How do I get hold of Theodore?" wants every way there is. */
export const reachable: Answerer = ({ corpus, reading, claims }) => {
  const [mention] = reading.mentions;
  if (
    !mention ||
    !/\bhow (?:do|can|could|should) i (?:contact|reach|call|phone|get hold of|get in touch with)\b|\bcontact details\b|\bget (?:hold of|in touch with)\b/u.test(
      reading.full,
    )
  )
    return undefined;
  claims.says(/\b(?:contact|reach|call|phone|hold|touch|details)\b/gu);
  const found = contacts(mention, corpus);
  const [first] = found;
  if (!first) return undefined;
  return result(
    found.length > 1 ? "list" : "fact",
    found
      .slice(0, 4)
      .map((entry) => {
        const ways = waysToReach(entry);
        const name = clean(entry.item.title, 100);
        return ways
          ? `${name}: ${ways}.`
          : `${name} is in your contacts, with no way to reach them.`;
      })
      .join(" "),
    found,
    `Contact details of ${clean(found.length > 1 ? mention.said : first.item.title, 80)}`,
  );
};
function waysToReach({ item }: Entry): string {
  const all = (label: string) =>
    (item.facts ?? [])
      .filter((entry) => entry.label.toLowerCase() === label)
      .map(({ value }) => clean(value, 100));
  const emails = all("email");
  const phones = all("phone");
  return [
    emails.length ? `email ${join(emails)}` : "",
    phones.length ? `phone ${join(phones)}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** What a contact says about someone, in one or two sentences. */
export function introduce(entry: Entry, corpus: Corpus): string {
  const { item } = entry;
  const name = clean(item.title, 100);
  const organisation = fact(item, "organisation")?.value;
  const ways = waysToReach(entry);
  const birthday = fact(item, "birthday");
  const parts = [
    `${name} is in your contacts${organisation ? `, with ${clean(organisation, 100)}` : ""}.`,
    ...(item.text ? [`Your note says ${quote(item.text, 200)}`] : []),
    ...(ways ? [`${capital(ways)}.`] : []),
    ...(birthday ? [`Birthday: ${written(birthday, corpus)}.`] : []),
  ];
  return parts.map((part) => (/[.”]$/u.test(part) ? part : `${part}.`)).join(" ");
}

export const who: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, mentions, past } = reading;
  const [mention] = mentions;
  if (
    mention &&
    (/\bwho (?:is|are|was)\b|\btell me about\b|\bhow do i know\b/u.test(full) ||
      !/\b(?:what|when|where|which|how|do|did|does|is|are|have|has|list|show|find)\b/u.test(
        full,
      )) &&
    !reading.terms.length &&
    !reading.period
  ) {
    claims.says(/\bknow\b/gu);
    const found = contacts(mention, corpus);
    const [first] = found;
    if (!first) return undefined;
    return result(
      found.length > 1 ? "list" : "fact",
      found.length > 1
        ? `${capital(amountOf(found.length, "contact"))} could be “${clean(mention.said, 60)}”: ${listed(
            found.map(({ item }) => clean(item.title, 80)),
            6,
          )}.`
        : introduce(first, corpus),
      found,
      `Who ${clean(found.length > 1 ? mention.said : first.item.title, 80)} is`,
    );
  }
  if (!/\bwho\b|\bwhose\b|\bwith whom\b/u.test(full) || /\b(?:wrote|written|write)\b/u.test(full))
    return undefined;
  const { terms } = reading;
  if (!terms.length) return undefined;
  // "Who is my sister?" is answered by the contact whose note says so.
  if (/\bwho (?:is|are|was) (?:my|our)\b/u.test(full)) {
    const [match, ...rest] = having(corpus, terms, ["contact"]).sort((a, b) => b.score - a.score);
    if (match && !rest.length)
      return result(
        "fact",
        introduce(match.entry, corpus),
        [match.entry],
        `Who ${quote(typed(reading, terms), 80)} is`,
      );
  }
  if (claims.says(/\bwho works? (?:at|for|with|in)\b/gu)) {
    const employer = terms.filter((term) => term !== "work");
    const found = corpus.entries.filter(({ item }) => {
      const at = new Set(stems(fact(item, "organisation")?.value ?? ""));
      return (
        item.kind === "contact" && employer.length > 0 && employer.every((term) => at.has(term))
      );
    });
    if (found.length)
      return result(
        "list",
        `${listed(
          found.map(({ item }) => clean(item.title, 80)),
          8,
        )}.`,
        found,
        `Contacts at ${quote(typed(reading, employer), 80)}`,
      );
    return undefined;
  }
  // "Who is in the book club?" is a label that some contacts have.
  if (/\bwho is in\b/u.test(full) && !mentions.length) {
    const members = corpus.entries.filter(
      ({ item }) =>
        item.kind === "contact" &&
        item.facts?.some(({ label, value }) => {
          const parts = stems(value);
          return (
            /^(?:label|group|tag)s?$/iu.test(label) && terms.every((term) => parts.includes(term))
          );
        }),
    );
    if (members.length)
      return result(
        "list",
        `${capital(amountOf(members.length, "contact"))} ${members.length === 1 ? "has" : "have"} that label: ${listed(
          members.map(({ item }) => clean(item.title, 80)),
          12,
        )}.`,
        members,
        `Contacts with the label ${quote(typed(reading, terms), 80)}`,
      );
  }
  // Who a task is for.
  const verbs = stemmed("do bring tak take look after care suppos responsibl charg assign handl");
  const work = terms.filter((term) => !verbs.has(term));
  const travel =
    /\b(?:coming|going|goes|come|go|travell?ing|with me|with us|invited|attending|attend|there|in)\b/u.test(
      full,
    );
  const tasks = having(corpus, work, ["task"]).filter(({ entry }) =>
    work.every((term) => entry.title.has(term)),
  );
  // "Who is my mortgage with?" is not about who has to ring the bank.
  if (work.length && tasks.length === 1 && !travel && !/\bwith\W*$/u.test(full)) {
    const [{ entry }] = tasks as [(typeof tasks)[number]];
    claims.terms(verbs);
    const name = assignee(entry.item, corpus);
    return result(
      "fact",
      name
        ? `${name}. The task ${quote(titleOf(entry.item))} is ${entry.item.done ? "done and was" : ""} assigned to them.`.replace(
            "  ",
            " ",
          )
        : `You. The task ${quote(titleOf(entry.item))} is on your own list.`,
      [entry],
      `Who a task${about(reading, work)} is for`,
    );
  }
  const drop = stemmed("travel invit attend there join");
  claims.terms(drop);
  claims.period();
  const subject = terms.filter((term) => !drop.has(term));
  if (!subject.length || !travel) return undefined;
  const hits = having(corpus, subject, ["event", "trip", "booking"])
    .flatMap(({ entry, score }) => {
      const span = occurrence(entry, corpus, past, reading.period);
      const named = span ? attending(entry, corpus) : [];
      return span && named.length ? [{ entry, span, named, score }] : [];
    })
    .filter(({ span }) => past || !isOver(span, corpus))
    .sort((a, b) => b.score - a.score || a.span.start.at - b.span.start.at);
  const [first] = hits;
  if (!first) return undefined;
  const same = hits.filter(
    (hit) => hit.span.start.day <= first.span.lastDay && hit.span.lastDay >= first.span.start.day,
  );
  const names = [...new Set(same.flatMap(({ named }) => named))];
  return result(
    "fact",
    `${listed(names, 8)}. ${happening(first.entry, first.span, corpus)}`,
    same.map(({ entry }) => entry),
    `The people in ${quote(typed(reading, subject), 80)}`,
  );
};

/** People listed on an item, or named in its title or text and known to this pod. */
export function attending(entry: Entry, corpus: Corpus): string[] {
  const { item } = entry;
  const listedPeople = (item.people ?? []).filter((name) => !corpus.isOwner(name));
  if (listedPeople.length)
    return [...new Set(listedPeople.map((name) => corpus.person(name)?.name ?? clean(name, 80)))];
  const text = `${item.title}. ${(item.text ?? "").slice(0, 2000)}`;
  // Only names after "with", so that a place or an airline called after someone is not a guest.
  const named = [...text.matchAll(/\bwith ((?:\p{Lu}[\p{L}'’-]+(?:,? and |, | )?)+)/gu)].flatMap(
    (match) =>
      corpus
        .mentions(`with ${match[1]}`)
        .flatMap(({ people }) => (people.length === 1 ? people : [])),
  );
  return [...new Set(named.map(({ name }) => clean(name, 80)))];
}
