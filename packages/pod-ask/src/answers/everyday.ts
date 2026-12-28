// AUTHORED-BY Claude Opus 5.6
/** Things people ask about their own days, money and lists, where another reading would mislead. */
import { clockText, daysBetween, onDay } from "../calendar.js";
import { type Corpus, type Entry, fact, type Mention, passages, type Span } from "../corpus.js";
import type { PodItem } from "../items.js";
import type { Period } from "../period.js";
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
import { fold, stemmed, stems, words } from "../words.js";
import { type Answerer, asks, during, having, inPeriod, occurrence, overlaps } from "./common.js";
import { isOwn } from "./gaps.js";
import { cameIn, isTransfer, totals, written } from "./money.js";
import { ended, linesOf } from "./passage.js";
import { CANCELLED, isOfOthers, shiftsOf } from "./shifts.js";
import { relationIn, relative } from "./state.js";
import { isWary } from "./wary.js";

const newest = (a: Entry, b: Entry) => (b.date?.at ?? 0) - (a.date?.at ?? 0);
const has = (text: string, terms: readonly string[]) => {
  const found = new Set(stems(text));
  return terms.length > 0 && terms.every((term) => found.has(term));
};

/** How many minutes of a span are within these days. */
function minutesIn({ start, end }: Span, period: Period | undefined, until?: number): number {
  if (!start.time || !end?.time) return 0;
  // The calendar has the instant of a time, so days are counted back from it.
  const clock = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const whole = Math.round((Math.min(end.at, until ?? end.at) - start.at) / 60_000);
  const before =
    period?.from && start.day < period.from
      ? daysBetween(start.day, period.from) * 1440 - clock(start.time)
      : 0;
  const after =
    period?.to && end.day > period.to
      ? (daysBetween(period.to, end.day) - 1) * 1440 + clock(end.time)
      : 0;
  return Math.max(0, whole - before - after);
}

const HOURS =
  /^how (?:many (hours|shifts)|much) (?:do|did|have|had|am|are|will|was) (?:i|we)(?: (?:have|got|to|be|been|work|working|worked|do|doing|done|at work))*( left| to go| coming up| remaining)?$/u;
/** "How many hours did I work last week?" adds up the shifts in the calendar. */
export const hoursWorked: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = HOURS.exec(reading.text.trim().replace(/[\s?.!,]+$/u, ""));
  if (!match || !/\bwork|\bshifts\b/u.test(match[0])) return undefined;
  const all = shiftsOf(corpus);
  const { period } = reading;
  const left = !!match[2];
  // "Have I worked" is about what is done, and "have I got to work" is not.
  const past = !left && (reading.past || /\b(?:did|had|was|worked|done)\b/u.test(match[0]));
  if (!all.length || (!period && !left)) return undefined;
  // Half of a shift is in the morning, and what is said here is of whole days.
  if (period?.fromTime || !asks(context, HOURS)) return undefined;
  const now = corpus.calendar.now.at;
  const counting = match[1] === "shifts";
  const found = all.filter(
    ({ span }) =>
      (!period || inPeriod(span.start, period) || (!counting && minutesIn(span, period) > 0)) &&
      (left ? span.start.at > now : !past || span.start.at <= now),
  );
  const when = period ? ` ${period.label}` : "";
  const understood = `${counting ? "Shifts" : "Hours of the shifts"} in your calendar${left ? " that are still to come" : ""}${during(period)}`;
  if (!found.length)
    return result(
      "not-found",
      `Your calendar has no ${left ? "more shifts" : "shifts"}${when}${past && all.some(({ span }) => period && inPeriod(span.start, period)) ? " that have started" : ""}.`,
      [],
      understood,
    );
  const days = counting ? undefined : period;
  const minutes = found.reduce(
    (sum, { span }) => sum + minutesIn(span, days, past ? now : undefined),
    0,
  );
  const others = corpus.entries.filter(
    ({ item, spans }) =>
      item.kind === "event" &&
      /\bshifts?\b/iu.test(item.title) &&
      isOfOthers(item.title, corpus) &&
      spans.some((span) => !period || overlaps(span, period)),
  );
  const untimed = found.filter(({ span }) => !span.start.time || !span.end?.time);
  const running = past && found.some(({ span }) => span.end?.time && span.end.at > now);
  const cut = found.some(({ span }) => minutesIn(span, days) < minutesIn(span, undefined));
  const hours = Math.floor(minutes / 60);
  const size = [
    hours ? amountOf(hours, "hour") : "",
    minutes % 60 ? amountOf(minutes % 60, "minute") : "",
  ]
    .filter(Boolean)
    .join(" and ");
  const name = ({ entry }: { entry: Entry }) => quote(titleOf(entry.item), 60);
  const each = listed(
    found.map((shift) => `${name(shift)} ${whenOf(shift.span, corpus)}`),
    6,
  );
  const lead = counting
    ? `You ${past ? "had" : "have"} ${amountOf(found.length, "shift")}${left ? " left" : ""}${when}${size ? `, ${size} in all` : ""}`
    : size
      ? `Your shifts${when}${left ? " that are left" : ""} come to ${size}`
      : `I can't tell how many hours: no shift${when} has times`;
  const notes = [
    untimed.length && size
      ? `${listed(untimed.map(name))} ${untimed.length === 1 ? "has no times and is" : "have no times and are"} not counted.`
      : "",
    running ? "The one that is on now is counted up to this moment." : "",
    cut ? `Only the hours${when} are counted.` : "",
    others.length
      ? `That leaves out ${listed(others.map(({ item }) => quote(titleOf(item), 60)))}, as somebody else's.`
      : "",
  ].filter(Boolean);
  return result(
    "total",
    [`${lead}: ${each}. That goes by the times in your calendar.`, ...notes].join(" "),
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
function isWith(title: string, name: string, corpus: Corpus): boolean {
  const said = words(fold(title));
  const parts = words(fold(name));
  const last = parts.at(-1) ?? "";
  const at = said.indexOf(last);
  if (at < 0) return false;
  const [first = ""] = parts.filter((part) => !/^(?:dr|mr|mrs|ms|miss|prof)$/u.test(part));
  const before = said[at - 1];
  if (first === last || before === first) return true;
  // "K Osei" is nobody in particular when Kofi is an Osei too.
  return (
    before === first[0] &&
    !corpus.people.some(
      ({ tokens }) =>
        tokens.at(-1) === last && tokens[0]?.[0] === before && tokens.join(" ") !== parts.join(" "),
    )
  );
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
        cameIn(entry, corpus) &&
        !isTransfer(entry) &&
        isWith(entry.item.title, person.name, corpus) &&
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
    )}.${/\b(?:lent|lend|back)\b/u.test(reading.full) ? " Your pod doesn't say what that was for." : ""}`,
    found,
    understood,
  );
};

const OWE =
  /^(?:do|did) (?:i|we) (?:still )?owe (.{2,40}?)(?: (?:any money|anything|any|money|something))?$|^(?:who|what|how much)(?: money)? do (?:i|we) (?:still )?owe(?: (?:any )?money)?(?: to)?(?: (?:people|anyone|anybody|everyone|everybody|.{2,40}?))??$/u;
const EVERYBODY = /^(?:any(?:one|body)|people|every(?:one|body)|somebody|someone)$/u;
const TO_PAY = /^(?:pay|repay|settle|transfer|reimburse)\b|\bpay .{2,40} back\b/iu;
/** What makes a task to pay a debt, and not "Pay attention" or "Transfer photos". */
const A_DEBT =
  /[£$€]\s?\d|\b\d+(?:\.\d\d)? ?(?:pounds|euros?|dollars|quid)\b|\bback\b|\b(?:bills?|invoices?|rent|tax|fees?|deposit|subs|fines?|balance|money|debts?|loan)\b/iu;
/** "You owe me £20", said to the owner. */
const THEY_SAY =
  /(?:\byou (?:still |also |now )?owe\b|^(?:still )?owe (?:me|us)\b).{0,80}?(?:[£$€]?\s?\d|\b(?:money|tenner|fiver|quid|for)\b)|\byou (?:still |also |now )?owe (?:me|us)\W*$/iu;
const NOT_OWED =
  /\?|\b(?:sorted|settled|all paid)\b|\b(?:don['’]?t|do not|doesn['’]?t|no longer|never|not) (?:\w+ )?owe\b/iu;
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
  // "Pay Josh" can be any Josh, and "Pay Josh Whitby" only that one.
  const isNamed = (title: string) => {
    const said = ` ${words(fold(title)).join(" ")} `;
    return wanted.some((name) => {
      const tokens = words(fold(name));
      return (
        said.includes(` ${tokens.join(" ")} `) ||
        (said.includes(` ${tokens[0]} `) &&
          !corpus.people.some(
            (other) =>
              other.tokens.length > 1 &&
              !wanted.includes(other.name) &&
              said.includes(` ${other.tokens.join(" ")} `),
          ))
      );
    });
  };
  const isDebt = ({ title, text = "" }: PodItem) =>
    A_DEBT.test(`${title} ${text}`) || corpus.mentions(title).length > 0;
  const tasks = corpus.entries.filter(
    (entry) =>
      isOwn(entry, corpus) &&
      !entry.item.done &&
      TO_PAY.test(entry.item.title) &&
      (anybody ? isDebt(entry.item) : isNamed(entry.item.title)),
  );
  const lines = corpus.entries
    .filter(
      ({ item }) =>
        (item.kind === "chat" || item.kind === "email") &&
        !!item.from &&
        !corpus.isOwner(item.from) &&
        !isWary(item, corpus) &&
        (anybody || wanted.includes(corpus.person(item.from)?.name ?? item.from)),
    )
    .sort(newest)
    .flatMap((entry) => {
      const line = passages(entry.item.text ?? "").find(
        (one) => THEY_SAY.test(one.slice(0, 2000)) && !NOT_OWED.test(one.slice(0, 2000)),
      );
      return line ? [{ entry, line }] : [];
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
        `${clean(entry.item.from ?? "", 60)}${corpus.fromContact(entry.item) ? "" : ", who is not in your contacts,"} wrote${entry.date ? ` ${onDay(entry.date.day, today)}` : ""}: ${quote(line, 200)}`,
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
const LEADS_IT =
  /\b(?:runs?|leads?|organi[sz]es?|manages?|chairs?|coaches|conducts|directs|heads|in charge of)\b(?! (?:with|for|in|to|at|from|out)\b)([^,.;]{0,40})/iu;
const LEADER =
  /\b(?:leader|directors?|chair(?:man|woman|person)?|secretary|president|organi[sz]er|manager|head of|captain|coach|conductor|treasurer)\b/iu;
/** What was, and what somebody else does. */
const NOT_THEY =
  /\b(?:used to|until|former(?:ly)?|previous(?:ly)?|retired|ex|was|were|her|his|their|hates?|wants?|not|no longer)\b|['’]s (?:mum|dad|mother|father|sister|brother|wife|husband|son|daughter|partner|boss)\b/iu;
/** "Who is running the choir?", from what the contacts say. */
export const leaders: Answerer = (context) => {
  const { corpus, reading } = context;
  const [, said = ""] = LEADS.exec(reading.text.trim().replace(/[\s?.!,]+$/u, "")) ?? [];
  const terms = corpus.stemsOf(said);
  if (!terms.length || reading.mentions.length || reading.period) return undefined;
  if (/^(?:late|low|out|away|for|in|on|behind|errands)\b/u.test(said)) return undefined;
  /** What a contact says about it: "Runs the choir.", or the role and where they have it. */
  const saying = ({ item }: Entry) => {
    const place = [fact(item, "organisation")?.value, fact(item, "organization")?.value];
    const role = fact(item, "role")?.value;
    const labels = (item.facts ?? []).map(({ value }) => value).join(" ");
    return [
      ...passages(item.text ?? "").flatMap((one) => one.split(/(?<=[.!?;])\s+/u)),
      ...(role ? [[role, ...place].filter(Boolean).join(", ")] : []),
    ].find(
      (one) =>
        !NOT_THEY.test(one) &&
        // "Musical director." is of the choir that the contact is filed under.
        (has(LEADS_IT.exec(one)?.[1] ?? "", terms) ||
          (LEADER.test(one) &&
            (has(one, terms) || (one.split(" ").length <= 3 && has(labels, terms))))),
    );
  };
  const found = corpus.entries.filter((entry) => entry.item.kind === "contact" && saying(entry));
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
      found.map((entry) => {
        const note = clean(saying(entry) ?? "", 160);
        return `${clean(entry.item.title, 80)} (${quote(note.replace(/[.]$/u, ""), 160)})`;
      }),
    )}.`,
    found,
    `Who runs ${quote(said, 60)}`,
  );
};

const GETS =
  /^who (?:gets?|inherits?|is getting|will (?:get|inherit)|did i leave|have i left) (?:the |my |our )?(.{2,40}?)(?: to)?( in (?:my|the|our) will)?$/u;
/** "My will", "Last will and testament" and "Mum's will (draft)", but not "Things Bob will do". */
const A_WILL =
  /^(?:my |our |the |draft |new |last |latest |living |\p{L}+(?: \p{L}+)?['’]s |\p{L}+ (?:and|&) \p{L}+['’]s )*will(?: and testament| & testament)?(?: (?:draft|final|copy|notes?|signed|\d+|v\d+))*\s*(?:$|[(:,.–—-])/iu;
/** "Who gets the piano in my will?" */
export const inherits: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = GETS.exec(reading.text.trim().replace(/[\s?.!,]+$/u, ""));
  if (!match || reading.period) return undefined;
  const all = corpus.entries.filter(
    ({ item }) => ["document", "note"].includes(item.kind) && A_WILL.test(item.title),
  );
  // "Mum's will" is no answer about the owner's.
  const [me = ""] = words(fold(corpus.owner ?? ""));
  const own = all.filter(({ item }) => {
    const [, whose] = /(\p{L}+)['’]s\b.*\bwill\b/iu.exec(item.title) ?? [];
    return !whose || fold(whose) === me;
  });
  const wills = match[2] ? own : all;
  const terms = corpus.stemsOf(match?.[1] ?? "");
  if (!terms.length || (!match[2] && !wills.length)) return undefined;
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
          : all.length
            ? `I found no will of your own in your pod, only ${listed(all.map(({ item }) => quote(titleOf(item), 80)))}.`
            : "I found no will in your pod.",
        wills.length ? wills : all,
        `Who gets ${what}`,
      );
};

const BUY =
  /^(?:do|did) (?:i|we) (?:still )?(?:need(?: to (?:buy|get|pick up|order))?|have to (?:buy|get|pick up|order)) (?:any |more |some |the |another )*(.{2,40})$|^(?:(?:have|did) (?:i|we) (?:already )?(?:bought|buy|got|get)|do (?:i|we) (?:already )?have(?! to\b)) (?:any |the |some )*(.{2,40})$|^(?:is|are) (?:there )?(?:any |some |the )?(.{2,40}) on (?:the|my|our) (?:shopping |grocery )?list$/u;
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
  const madeAt = ({ item, date }: Entry) => item.modified ?? date?.day ?? "";
  const all = corpus.entries
    .filter(({ item }) => /\bshopping\b|\bgrocer(?:y|ies)\b|\bto buy\b/iu.test(item.title))
    .flatMap((entry) =>
      (entry.item.checks ?? [])
        .filter(({ text }) => has(text, terms))
        // "Raffle tickets" on a list says nothing about the tickets for the concert.
        .filter(
          ({ text }) =>
            match[2] === undefined ||
            stems(text).every(
              (term) => terms.includes(term) || /^\d|^(?:x|kg|g|ml|l|pack|of)$/u.test(term),
            ),
        )
        .map((check) => ({ entry, check })),
    );
  if (!all.length) return undefined;
  // "Do I have the tickets?", when there is a booking of that name.
  if (
    match[2] !== undefined &&
    corpus.entries.some(
      ({ item, title }) =>
        ["booking", "event", "other", "document"].includes(item.kind) &&
        terms.every((term) => title.has(term)),
    )
  )
    return undefined;
  context.claims.all();
  // Last month's list doesn't say what is needed now.
  const latest = all.reduce((a, b) => (madeAt(b.entry) > madeAt(a.entry) ? b : a)).entry;
  const listedThen = all.filter(({ entry }) => entry === latest);
  // "Milk" is milk before "Oat milk" is, and "Peanut butter" is not butter.
  const same = listedThen.filter(({ check }) =>
    stems(check.text).every(
      (term) => terms.includes(term) || /^\d|^(?:x|kg|g|ml|l|pack|of)$/u.test(term),
    ),
  );
  const found = same.length ? same : listedThen;
  const open = found.filter(({ check }) => !check.done);
  const needs = match[1] !== undefined;
  const yes = match[3] !== undefined ? "Yes" : needs === !!open.length ? "Yes" : "No";
  const shown = open.length ? open : found;
  return result(
    "fact",
    `${same.length ? `${yes}. ` : ""}${listed(
      shown.map(({ entry, check }) =>
        match[3] === undefined
          ? `${quote(check.text, 80)} is ${check.done ? "ticked off" : "not ticked off yet"} in ${quote(titleOf(entry.item), 60)}`
          : `${quote(check.text, 80)} is on ${quote(titleOf(entry.item), 60)}, ${check.done ? "and ticked off" : "not ticked off yet"}`,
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
  const over = isOver(span, corpus);
  const who = entry.item.people?.find((one) => names.includes(corpus.person(one)?.name ?? one));
  return result(
    "fact",
    `${clean(who ?? "", 80)} ${over ? "was" : "is"} on the list for ${quote(titleOf(entry.item), 80)}, ${whenOf(span, corpus)}. Your calendar doesn't say whether they ${over ? "came" : "have said yes"}.`,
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
        // "Tonight" is not the whole of what is left.
        .filter((span) => overlaps(span, period))
        .map((span) => ({ entry, span })),
    )
    .sort((a, b) => a.span.start.at - b.span.start.at);
  const tasks = corpus.entries.filter((entry) => isOwn(entry, corpus) && entry.due?.day === today);
  // "Today, Thursday 24 December" says no more than "today" here.
  const when = period.fromTime ? period.label : "today";
  const understood = `What is still to come ${when}`;
  if (!events.length && !tasks.length)
    return result(
      "not-found",
      `Nothing is left in your calendar ${when}, and no open task is due today.`,
      [],
      understood,
    );
  return result(
    "list",
    [
      events.length
        ? `Still to come ${when}: ${listed(
            events.map(({ entry, span }) => {
              const title = quote(titleOf(entry.item), 80);
              return span.start.at <= now.at && span.start.time
                ? `${title}, which is on now`
                : `${title}${span.start.day === today && span.start.time ? ` at ${clockText(span.start.time)}` : ""}`;
            }),
            8,
          )}.`
        : `Nothing is left in your calendar ${when}.`,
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
