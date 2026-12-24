// AUTHORED-BY Claude Opus 5.6
/** Things people ask about their own days, money and lists, where another reading would mislead. */
import { clockText, onDay } from "../calendar.js";
import { type Corpus, type Entry, fact, type Mention, passages } from "../corpus.js";
import {
  amountOf,
  capital,
  clean,
  dueOf,
  isOver,
  listed,
  quote,
  result,
  titleOf,
  whenOf,
} from "../phrases.js";
import { stemmed, stems } from "../words.js";
import { type Answerer, asks, during, having, inPeriod, occurrence } from "./common.js";
import { isOwn } from "./gaps.js";
import { isTransfer, totals, value, written } from "./money.js";
import { ended, linesOf } from "./passage.js";
import { CANCELLED, shiftsOf } from "./shifts.js";
import { relationIn, relative } from "./state.js";

const newest = (a: Entry, b: Entry) => (b.date?.at ?? 0) - (a.date?.at ?? 0);
const has = (text: string, terms: readonly string[]) => {
  const found = new Set(stems(text));
  return terms.length > 0 && terms.every((term) => found.has(term));
};

const HOURS =
  /^how (?:many (hours|shifts)|much) (?:do|did|have|had|am|are|will|was) (?:i|we)(?: (?:have|got|to|be|been|work|working|worked|do|doing|done|at work))*( left| to go| coming up| remaining)?$/u;
/** "How many hours did I work last week?" adds up the shifts in the calendar. */
export const hoursWorked: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = HOURS.exec(reading.text.trim().replace(/[\s?.!,]+$/u, ""));
  if (!match || !/\bwork|\bshifts\b/u.test(match[0]) || !reading.text.trim()) return undefined;
  const all = shiftsOf(corpus);
  const { period, past } = reading;
  const left = !!match[2];
  if (!all.length || (!period && !left)) return undefined;
  if (!asks(context, HOURS)) return undefined;
  const now = corpus.calendar.now.at;
  const found = all.filter(
    ({ span }) =>
      (!period || inPeriod(span.start, period)) &&
      (left ? span.start.at > now : !past || span.start.at <= now),
  );
  const when = period ? ` ${period.label}` : "";
  const understood = `${match[1] === "shifts" ? "Shifts" : "Hours of the shifts"} in your calendar${left ? " that are still to come" : ""}${during(period)}`;
  if (!found.length)
    return result(
      "not-found",
      `Your calendar has no ${left ? "more shifts" : "shifts"}${when}.`,
      [],
      understood,
    );
  const minutes = found.reduce(
    (sum, { span }) => sum + (span.end ? Math.round((span.end.at - span.start.at) / 60_000) : 0),
    0,
  );
  const hours = Math.floor(minutes / 60);
  const size = [
    hours || !minutes ? amountOf(hours, "hour") : "",
    minutes % 60 ? amountOf(minutes % 60, "minute") : "",
  ]
    .filter(Boolean)
    .join(" and ");
  const each = listed(
    found.map(({ entry, span }) => `${quote(titleOf(entry.item), 60)} ${whenOf(span, corpus)}`),
    6,
  );
  const lead =
    match[1] === "shifts"
      ? `You ${past && !left ? "had" : "have"} ${amountOf(found.length, "shift")}${left ? " left" : ""}${when}, ${size} in all`
      : `Your shifts${when}${left ? " that are left" : ""} come to ${size}`;
  return result(
    "total",
    `${lead}: ${each}. That goes by the times in your calendar.`,
    found.map(({ entry }) => entry),
    understood,
  );
};

/** The one person whom the words mean: a contact by name, or "mum". */
function personIn(said: string, corpus: Corpus, mentions: readonly Mention[]) {
  const [mention, another] = mentions;
  if (another) return undefined;
  const relation = mention ? undefined : relationIn(said);
  const name = mention
    ? corpus.person(mention.people[0]?.name ?? "")?.name
    : relation && relative(relation, corpus);
  if (!name || (mention && mention.people.length !== 1)) return undefined;
  const parts = new Set([...(mention?.stems ?? []), ...stems(relation ?? "")]);
  // "Mum's book club" is not Mum.
  return stems(said).every((term) => parts.has(term) || /^(?:my|our|dr|mr|mrs|ms)$/u.test(term))
    ? { name, shown: capital(mention ? clean(name, 60) : (relation as string)) }
    : undefined;
}
/** Whether a payment names this person: "Rosa Fernandes", or "K Osei" for Kwame Osei. */
function isWith(title: string, name: string): boolean {
  const said: string[] = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const parts: string[] = name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const last = parts.at(-1) ?? "";
  const at = said.indexOf(last);
  if (at < 0) return false;
  const [first = ""] = parts.filter((part) => !/^(?:dr|mr|mrs|ms|miss|prof)$/u.test(part));
  const before = said[at - 1];
  return first === last || (!!before && (before === first || before === first[0]));
}

const SENT =
  /^how much (?:money )?(?:has|have|did|does) (.{2,40}?) (?:sent|send|given|give|transferred|transfer|paid|pay|lent|lend) (?:me|us)(?: (?:back|in total|altogether|in all|so far))*$/u;
/** "How much has Mum sent me?" is about money, and not her messages. */
export const moneyFrom: Answerer = (context) => {
  const { corpus, reading } = context;
  const [, said] = SENT.exec(reading.text.trim().replace(/[\s?.!,]+$/u, "")) ?? [];
  const person = said && personIn(said, corpus, reading.mentions);
  if (!person || !corpus.entries.some(({ item }) => item.amount)) return undefined;
  if (!asks(context, SENT)) return undefined;
  const { period } = reading;
  const found = corpus.entries
    .filter(
      (entry) =>
        entry.item.kind === "transaction" &&
        value(entry) > 0 &&
        !isTransfer(entry) &&
        isWith(entry.item.title, person.name) &&
        (!period || inPeriod(entry.date, period)),
    )
    .sort(newest);
  const understood = `Payments from ${person.shown}${during(period)}`;
  const { today } = corpus.calendar;
  if (!found.length)
    return result(
      "not-found",
      `I found no payment from ${person.shown}${period ? ` ${period.label}` : ""}.`,
      [],
      understood,
    );
  return result(
    "total",
    `You received ${written(totals(found))} from ${person.shown}${period ? ` ${period.label}` : ""}: ${listed(
      found.map(
        (entry) =>
          `${written(totals([entry]))}${entry.date ? ` ${onDay(entry.date.day, today)}` : ""} (${quote(titleOf(entry.item), 60)})`,
      ),
      5,
    )}.`,
    found,
    understood,
  );
};

const OWE =
  /^(?:do|did) (?:i|we) (?:still )?owe (.{2,40}?)(?: (?:any money|anything|any|money|something))?$|^(?:who|what|how much)(?: money)? do (?:i|we) (?:still )?owe(?: (?:any )?money)?(?: to)?(?: (?:people|anyone|anybody|everyone|everybody|.{2,40}?))??$/u;
const EVERYBODY = /^(?:any(?:one|body)|people|every(?:one|body)|somebody|someone)$/u;
const TO_PAY = /^(?:pay|repay|settle|transfer|reimburse)\b|\bowe\b|\bpay .{2,40} back\b/iu;
/** "Do I owe Josh anything?": the tasks to pay somebody, and what people wrote. */
export const owed: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.period) return undefined;
  const text = reading.text.trim().replace(/[\s?.!,]+$/u, "");
  const match = OWE.exec(text);
  if (!match) return undefined;
  const said =
    match[1] ?? /\bowe(?: money)?(?: to)? (?!money\b|to$)(.{2,40})$/u.exec(text)?.[1] ?? "";
  const anybody = !said || EVERYBODY.test(said);
  const person = anybody ? undefined : personIn(said, corpus, reading.mentions);
  if (!anybody && !person && reading.mentions.length !== 1) return undefined;
  const names = reading.mentions[0]?.people.map(({ name }) => name) ?? [];
  const wanted = person ? [person.name] : names;
  const first = (name: string) => name.split(" ")[0]?.toLowerCase() ?? "";
  // "Pay Josh" can be any Josh, and "Pay Josh Whitby" only that one.
  const isNamed = (title: string) =>
    wanted.some((name) => {
      const low = title.toLowerCase();
      return (
        low.includes(name.toLowerCase()) ||
        (new RegExp(`\\b${first(name).replace(/[^\p{L}]/gu, ".")}\\b(?! \\p{Lu})`, "iu").test(
          title,
        ) &&
          !corpus.people.some(
            (other) => !wanted.includes(other.name) && low.includes(other.name.toLowerCase()),
          ))
      );
    });
  const tasks = corpus.entries.filter(
    (entry) =>
      isOwn(entry, corpus) &&
      !entry.item.done &&
      TO_PAY.test(entry.item.title) &&
      (anybody || isNamed(entry.item.title)),
  );
  const lines = corpus.entries
    .filter(
      ({ item }) =>
        (item.kind === "chat" || item.kind === "email") &&
        !!item.from &&
        !corpus.isOwner(item.from) &&
        (anybody || wanted.includes(corpus.person(item.from)?.name ?? item.from)),
    )
    .sort(newest)
    .flatMap((entry) => {
      const line = passages(entry.item.text ?? "").find((one) =>
        /\bowes? me\b|\byou (?:still )?owe\b|\bowing\b/iu.test(one),
      );
      return line &&
        corpus.people.some(({ name }) => name === corpus.person(entry.item.from ?? "")?.name)
        ? [{ entry, line }]
        : [];
    })
    .slice(0, 3);
  if (anybody && !tasks.length && !lines.length) return undefined;
  if (!asks(context, OWE)) return undefined;
  const who = person?.shown ?? clean(reading.mentions[0]?.said ?? "", 40);
  const understood = anybody ? "What you still have to pay people" : `What you owe ${who}`;
  if (!tasks.length && !lines.length)
    return result(
      "not-found",
      `I found no open task to pay ${who}, and no message in which they say that you owe them.`,
      [],
      understood,
    );
  const { today } = corpus.calendar;
  const answer = [
    tasks.length
      ? `Still open in your tasks: ${listed(
          tasks.map((entry) => {
            const [line] = linesOf(entry);
            return `${quote(titleOf(entry.item), 80)}${entry.due ? ` (${dueOf(entry, corpus)})` : ""}${line ? `, which says ${quote(line.replace(/[.]$/u, ""), 120)}` : ""}`;
          }),
          5,
        )}.`
      : `You have no open task to pay ${anybody ? "anybody" : who}.`,
    ...lines.map(({ entry, line }) =>
      ended(
        `${clean(entry.item.from ?? "", 60)} wrote${entry.date ? ` ${onDay(entry.date.day, today)}` : ""}: ${quote(line, 200)}`,
      ),
    ),
  ].join(" ");
  return result(
    tasks.length ? "list" : "excerpt",
    answer,
    [...tasks, ...lines.map(({ entry }) => entry)],
    understood,
  );
};

const MY_PEOPLE = /^who are (?:all )?(?:my|our) (.{3,40})$/u;
/** "Who are my clients?" is the contacts with that label. */
export const myPeople: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.period || reading.mentions.length) return undefined;
  const [, said = ""] = MY_PEOPLE.exec(reading.text.trim().replace(/[\s?.!,]+$/u, "")) ?? [];
  const terms = corpus.stemsOf(said);
  if (!terms.length) return undefined;
  const found = corpus.entries.filter(
    ({ item }) =>
      item.kind === "contact" &&
      item.facts?.some(({ label, value }) => label === "label" && has(value, terms)),
  );
  if (!found.length || !asks(context, MY_PEOPLE)) return undefined;
  return result(
    "list",
    `Your contacts have ${amountOf(found.length, "person", "people")} under ${quote(said, 40)}: ${listed(
      found.map(({ item }) => clean(item.title, 80)),
      12,
    )}.`,
    found,
    `Contacts with the label ${quote(said, 40)}`,
  );
};

const LEADS =
  /^who (?:is |are )?(?:running|runs?|leading|leads?|in charge of|organi[sz]ing|organi[sz]es?|heading|heads?|directing|directs?|conducting|conducts?|managing|manages?|chairing|chairs?|coaching|coaches) (?:the |my |our )?(.{2,60})$/u;
const LEADER =
  /\b(?:runs?|leads?|leader|directors?|chair(?:s|man|woman|person)?|secretary|president|organi[sz]\w+|manag\w+|heads?|captain|coach\w*|conduct\w+|treasurer|in charge)\b/iu;
/** "Who is running the choir?", from what the contacts say. */
export const leaders: Answerer = (context) => {
  const { corpus, reading } = context;
  const [, said = ""] = LEADS.exec(reading.text.trim().replace(/[\s?.!,]+$/u, "")) ?? [];
  const terms = corpus.stemsOf(said);
  if (!terms.length || reading.mentions.length || reading.period) return undefined;
  const found = corpus.entries.filter(
    ({ item }) =>
      item.kind === "contact" &&
      LEADER.test(`${item.text ?? ""} ${fact(item, "role")?.value ?? ""}`) &&
      has(
        [item.text, ...(item.facts ?? []).map(({ value }) => value)].filter(Boolean).join(" "),
        terms,
      ),
  );
  if (!found.length) {
    // A letter that says "runs out" is no answer, and a task or an event may name somebody.
    if (
      !/\b(?:running|runs?)\b/u.test(reading.full) ||
      corpus.entries.some(
        ({ item, title }) =>
          (item.kind === "event" || item.kind === "task") &&
          terms.every((term) => title.has(term)) &&
          item.people?.length,
      )
    )
      return undefined;
    context.claims.all();
    return result(
      "not-found",
      `None of your contacts says who runs ${quote(said, 60)}.`,
      [],
      `Who runs ${quote(said, 60)}`,
    );
  }
  context.claims.all();
  return result(
    found.length > 1 ? "list" : "fact",
    `${listed(
      found.map(({ item }) => {
        const note = clean(item.text ?? fact(item, "role")?.value ?? "", 160);
        return `${clean(item.title, 80)} (${quote(note.replace(/[.]$/u, ""), 160)})`;
      }),
    )}.`,
    found,
    `Who runs ${quote(said, 60)}`,
  );
};

const GETS =
  /^who (?:gets?|inherits?|is getting|will (?:get|inherit)|did i leave|have i left) (?:the |my |our )?(.{2,40}?)(?: to)?( in (?:my|the|our) will)?$/u;
/** "Who gets the piano in my will?" */
export const inherits: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = GETS.exec(reading.text.trim().replace(/[\s?.!,]+$/u, ""));
  const wills = corpus.entries.filter(
    ({ item }) =>
      ["document", "note"].includes(item.kind) &&
      /\bwill\b/iu.test(item.title) &&
      !/^(?:i|we|he|she|it|they|\p{L}+) will\b/iu.test(item.title),
  );
  const terms = corpus.stemsOf(match?.[1] ?? "");
  if (!match || !terms.length || (!match[2] && !wills.length)) return undefined;
  const found = wills.flatMap((entry) => {
    const line = passages(entry.item.text ?? "").find((one) => has(one, terms));
    return line ? [{ entry, line }] : [];
  });
  if (!found.length && !match[2]) return undefined;
  context.claims.all();
  const what = quote(match[1] as string, 40);
  return found.length
    ? result(
        "excerpt",
        found
          .map(({ entry, line }) =>
            ended(`${quote(titleOf(entry.item), 80)} says: ${quote(line, 300)}`),
          )
          .join(" "),
        found.map(({ entry }) => entry),
        `Who gets ${what}`,
      )
    : result(
        "not-found",
        wills.length
          ? `${quote(titleOf((wills[0] as Entry).item), 80)} doesn't mention ${what}.`
          : "I found no will in your pod.",
        wills,
        `Who gets ${what}`,
      );
};

const BUY =
  /^(?:do|did) (?:i|we) (?:still )?(?:need|have) (?:to (?:buy|get|pick up|order) )?(?:any |more |some |the |another )*(.{2,40})$|^(?:have|did) (?:i|we) (?:already )?(?:bought|buy|got|get) (?:any |the |some )*(.{2,40})$|^is there (?:any |some )?(.{2,40}) on (?:the|my|our) (?:shopping|grocery) list$/u;
/** "Do I need to buy milk?", from the ticks on a shopping list. */
export const toBuy: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = BUY.exec(
    reading.text
      .trim()
      .replace(/[\s?.!,]+$/u, "")
      .replace(/ yet$/u, ""),
  );
  const said = match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
  const terms = corpus.stemsOf(said);
  if (!match || !terms.length || reading.period) return undefined;
  const found = corpus.entries
    .filter(({ item }) => /\bshopping\b|\bgrocer(?:y|ies)\b|\bto buy\b/iu.test(item.title))
    .flatMap((entry) =>
      (entry.item.checks ?? [])
        .filter(({ text }) => has(text, terms))
        .map((check) => ({ entry, check })),
    );
  const [first] = found;
  if (!first) return undefined;
  context.claims.all();
  const open = found.filter(({ check }) => !check.done);
  const needs = match[1] !== undefined;
  const yes = match[3] !== undefined ? "Yes" : needs === !!open.length ? "Yes" : "No";
  const shown = open.length ? open : found;
  return result(
    "fact",
    `${yes}. ${listed(
      shown.map(
        ({ entry, check }) =>
          `${quote(check.text, 80)} is ${check.done ? "ticked off" : "not ticked off yet"} in ${quote(titleOf(entry.item), 60)}`,
      ),
    )}.`,
    shown.map(({ entry }) => entry),
    `Whether ${quote(said, 40)} is still on a shopping list`,
  );
};

const ATTENDS =
  /^(?:is|are|will|was|were) (.{2,40}?) (?:be )?(?:coming|going|invited|at|there for|down for) (?:to )?(?:the |my |our )?(.{2,60})$/u;
/** "Is Josh coming to the house dinner?", when the calendar names Josh on it. */
export const attends: Answerer = (context) => {
  const { corpus, reading } = context;
  const [, said = "", what = ""] =
    ATTENDS.exec(reading.text.trim().replace(/[\s?.!,]+$/u, "")) ?? [];
  const { mentions, period } = reading;
  const names = mentions[0]?.people.map(({ name }) => name) ?? [];
  const terms = corpus.stemsOf(what);
  if (!said || !names.length || mentions.length > 1 || !terms.length) return undefined;
  if (!stems(said).every((term) => mentions[0]?.stems.includes(term))) return undefined;
  const found = having(corpus, terms, ["event", "trip"]).flatMap(({ entry }) => {
    const span = occurrence(entry, corpus, reading.past, period);
    return span &&
      terms.every((term) => entry.title.has(term)) &&
      entry.item.people?.some((one) => names.includes(corpus.person(one)?.name ?? one))
      ? [{ entry, span }]
      : [];
  });
  const [first] = found;
  if (!first || found.length > 1) return undefined;
  context.claims.all();
  const { entry, span } = first;
  const who = entry.item.people?.find((one) => names.includes(corpus.person(one)?.name ?? one));
  return result(
    "fact",
    `${clean(who ?? "", 80)} is on the list for ${quote(titleOf(entry.item), 80)}, ${whenOf(span, corpus)}. Your calendar doesn't say whether they have said yes.`,
    [entry],
    `Whether ${clean(who ?? "", 80)} is down for ${quote(titleOf(entry.item), 80)}`,
    [first],
  );
};

const OFF =
  /^(?:what|which (?:events?|things|classes|meetings?)) (?:is|are|has been|have been|got|was|were) (?:cancell?ed|called off|postponed)$|^(?:is|has|have|are) (?:anything|any of my (?:events|plans|meetings)) (?:been )?(?:cancell?ed|called off|postponed)$/u;
/** "What has been cancelled?" */
export const calledOff: Answerer = (context) => {
  const { corpus, reading } = context;
  if (!asks(context, OFF)) return undefined;
  const { period } = reading;
  const found = corpus.entries
    .filter(({ item }) => item.kind === "event" && CANCELLED.test(item.title))
    .flatMap((entry) =>
      entry.spans
        .filter((span) => (period ? inPeriod(span.start, period) : !isOver(span, corpus)))
        .map((span) => ({ entry, span })),
    )
    .sort((a, b) => a.span.start.at - b.span.start.at);
  const understood = `What is marked as cancelled in your calendar${during(period)}`;
  return found.length
    ? result(
        "list",
        `Marked as cancelled or postponed in your calendar: ${listed(
          found.map(
            ({ entry, span }) => `${quote(titleOf(entry.item), 80)} ${whenOf(span, corpus)}`,
          ),
          6,
        )}.`,
        found.map(({ entry }) => entry),
        understood,
        found,
      )
    : result(
        "not-found",
        `Nothing ${period ? period.label : "that is coming up"} is marked as cancelled in your calendar.`,
        [],
        understood,
      );
};

const REST_OF_DAY =
  /^what (?:else )?(?:(?:have|has) (?:i|we) (?:still )?got|do (?:i|we) (?:still )?have|is) (?:left|still to come|to come|still)(?: (?:to do|on|for))*$|^what (?:have (?:i|we) still got|is still to come)(?: on)?$|^what (?:else )?is (?:left|still) (?:on|to do)$/u;
/** "What have I got left today?" leaves out what is over. */
export const restOfDay: Answerer = (context) => {
  const { corpus, reading } = context;
  const { today, now } = corpus.calendar;
  const { period } = reading;
  if (period?.from !== today || period.to !== today || !asks(context, REST_OF_DAY))
    return undefined;
  const events = corpus.entries
    .filter(({ item }) => ["event", "booking", "trip"].includes(item.kind))
    .flatMap((entry) =>
      entry.spans
        .filter((span) => span.start.day <= today && span.lastDay >= today && !isOver(span, corpus))
        .map((span) => ({ entry, span })),
    )
    .sort((a, b) => a.span.start.at - b.span.start.at);
  const tasks = corpus.entries.filter((entry) => isOwn(entry, corpus) && entry.due?.day === today);
  const understood = `What is still to come ${period.label}`;
  if (!events.length && !tasks.length)
    return result(
      "not-found",
      `Nothing is left in your calendar today, and no open task is due.`,
      [],
      understood,
    );
  return result(
    "list",
    [
      events.length
        ? `Still to come today: ${listed(
            events.map(({ entry, span }) => {
              const title = quote(titleOf(entry.item), 80);
              return span.start.at <= now.at && span.start.time
                ? `${title}, which is on now`
                : `${title}${span.start.day === today && span.start.time ? ` at ${clockText(span.start.time)}` : ""}`;
            }),
            8,
          )}.`
        : "Nothing is left in your calendar today.",
      tasks.length
        ? `${capital(amountOf(tasks.length, "open task"))} ${tasks.length === 1 ? "is" : "are"} due today: ${listed(tasks.map(({ item }) => quote(titleOf(item), 80)))}.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    [...events.map(({ entry }) => entry), ...tasks],
    understood,
    events,
  );
};

const CLOCK =
  /\b\d{1,2}[:.]\d\d\b|\b\d{1,2} ?(?:am|pm|o['’]clock)\b|\b(?:noon|midnight|half past)\b/iu;
const PART =
  /^(?:what time|when) (?:is|does|do|are|was|did) (?:the |my |our )?(.{2,40}?) (?:for|at|of|before|in) (?:the |my |our )?(.{2,60}?)(?: (?:start|begin|open|on))?$/u;
/** "What time is the warm-up for the concert?" is in the text of the concert. */
export const partOf: Answerer = (context) => {
  const { corpus, reading } = context;
  const [, part = "", whole = ""] = PART.exec(reading.text.trim().replace(/[\s?.!,]+$/u, "")) ?? [];
  const small = stemmed("start begin end finish time");
  const wanted = corpus.stemsOf(part).filter((term) => !small.has(term));
  const terms = corpus.stemsOf(whole);
  if (!wanted.length || !terms.length || reading.period) return undefined;
  const all = having(corpus, terms, ["event", "trip", "booking"])
    .map(({ entry }) => entry)
    .filter(({ title }) => terms.every((term) => title.has(term)));
  // Its own entry in the calendar says more.
  if (
    corpus.entries.some(
      ({ item, title }) =>
        ["event", "booking", "trip"].includes(item.kind) && wanted.every((term) => title.has(term)),
    )
  )
    return undefined;
  for (const entry of all) {
    const line = passages(entry.item.text ?? "").find((one) => has(one, wanted) && CLOCK.test(one));
    const span = occurrence(entry, corpus, reading.past);
    if (!line || !span) continue;
    context.claims.all();
    return result(
      "fact",
      ended(
        `${quote(titleOf(entry.item), 80)}, which ${isOver(span, corpus) ? "was" : "is"} ${whenOf(span, corpus)}, says: ${quote(line, 200)}`,
      ),
      [entry],
      `The time of ${quote(part, 40)} in ${quote(titleOf(entry.item), 80)}`,
      [{ entry, span }],
    );
  }
  return undefined;
};
