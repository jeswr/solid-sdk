// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * What Health has: medications, conditions, immunisations, readings and workouts. An answer says
 * what is recorded and when. It never says whether a reading is good, or what to take.
 */
import { addDays, clockText, dateText, longDay, type Moment, onDay } from "../calendar.js";
import { type Entry, fact } from "../corpus.js";
import type { PodAnswer, PodDue, PodReadings } from "../items.js";
import { measured } from "../measures.js";
import type { Period } from "../period.js";
import {
  amountOf,
  capital,
  clean,
  either,
  join,
  listed,
  measureText,
  quote,
  result,
  timesText,
} from "../phrases.js";
import { isStop, normalise, stem, stemmed, words } from "../words.js";
import { type Answerer, type Context, during, inPeriod, typed } from "./common.js";

type Type =
  | "allergy"
  | "allergy statement"
  | "medication"
  | "condition"
  | "immunisation"
  | "reading"
  | "workout";
const ofType = ({ corpus }: Context, type: Type) =>
  corpus.entries.filter(
    ({ item }) => item.kind === "health" && fact(item, "type")?.value.toLowerCase() === type,
  );
/** What somebody wrote, sent, bought or has booked is not what Health recorded. */
const ELSEWHERE =
  /\b(?:say|says|said|tell|told|wrote|write|emails?|emailed|messages?|texts?|texted|buy|bought|cost|costs|spen[dt]|spending|pay|paid|appointments?|booked|book|collect|order|ordered|tasks?|notes?|journal|recipes?|who|where)\b/u;
const OWN = /\b(?:i|my|me|am i)\b/u;
const nameOf = ({ item }: Entry) => clean(item.title, 80);

/**
 * The words of the subject that are not among `drop`, and the entries whose name has any.
 * `lacking` is a name that Health has nothing for although it has one like it: "vitamin C", next
 * to a Vitamin D. A letter on its own is no word to search for, so it has to be looked at here.
 */
function named(context: Context, entries: readonly Entry[], drop: ReadonlySet<string>) {
  const { reading } = context;
  const terms = reading.subject.filter((term) => !drop.has(term));
  const best = Math.max(0, ...entries.map(({ title }) => terms.filter((t) => title.has(t)).length));
  const called = best
    ? entries.filter(({ title }) => terms.filter((term) => title.has(term)).length === best)
    : [];
  const spoken = words(reading.full);
  const said = ` ${spoken.join(" ")} `;
  const titles = called.map(({ item }) => words(normalise(item.title)));
  const lacking = spoken.flatMap((word, at) => {
    const letter = spoken[at + 1] ?? "";
    const after = spoken[at + 2] ?? "";
    const alike = titles.filter((title) => title.includes(word));
    // "Iron a day" has an article, and "hepatitis a jab" has a name.
    const isName =
      /^[b-hj-z]\d{0,2}$/u.test(letter) ||
      (letter === "a" &&
        !/^(?:day|night|week|month|year|lot)$/u.test(after) &&
        alike.some((title) => title.some((part) => /^[a-z]\d{0,2}$/u.test(part))));
    return isName && alike.length && !alike.some((title) => title.includes(letter))
      ? [`${reading.spelled(word)} ${letter.toUpperCase()}`]
      : [];
  })[0];
  const exact = called.filter((_, at) => said.includes(` ${titles[at]?.join(" ")} `));
  return { terms, called: exact.length ? exact : called, lacking };
}
/** Marks the words that are in what the answer is about. What isn't there was not found. */
function found({ claims }: Context, terms: readonly string[], entries: readonly Entry[]) {
  claims.terms(
    terms.filter((term) =>
      entries.some(({ title, side, body }) => title.has(term) || side.has(term) || body.has(term)),
    ),
  );
}
const startOf = ({ corpus }: Context, entry: Entry) =>
  corpus.calendar.read(fact(entry.item, "started")?.value)?.day;
const endOf = ({ corpus }: Context, entry: Entry) =>
  corpus.calendar.read(fact(entry.item, "ends")?.value)?.day;
/** Those that have every word somewhere: "for hay fever" is in the note of a medication. */
const mentioning = ({ corpus }: Context, entries: readonly Entry[], terms: readonly string[]) =>
  terms.length ? entries.filter((entry) => corpus.relevance(entry, terms).all) : [];

const MEDICINE =
  /\b(?:medications?|medicines?|meds|medicated|tablets?|pills?|supplements?|prescriptions?|prescribed|doses?|dosage)\b/gu;
const TAKING =
  /\b(?:tak(?:e|es|en|ing)|took|due|had my|having|on|when did i (?:start|stop|begin|finish)|miss|missed|skip|skipped)\b/u;
const MEDICINE_WORDS = stemmed(
  "medication medications medicine medicines meds medicated tablet tablets pill pills supplement supplements prescription prescriptions prescribed dose doses dosage take taking taken took due daily regular regularly day skip skipped miss missed start started stop stopped time times current morning breakfast lunch lunchtime afternoon evening dinner tonight night bedtime bed before",
);
/** "1 tablet, every day at 08:00 and 20:00". */
function howTaken(entry: Entry): string {
  const { item } = entry;
  const dose = clean(fact(item, "dose")?.value ?? "", 60);
  const repeats = clean(fact(item, "repeats")?.value ?? "", 80);
  const times = timesOf(entry);
  const when = `${repeats}${times.length ? ` at ${join(times.map(clockText))}` : ""}`;
  return [dose, when].filter(Boolean).join(", ");
}
/** Every day first, then on some days, then as needed. */
const frequency = ({ item }: Entry) => {
  const repeats = fact(item, "repeats")?.value ?? "";
  return repeats === "every day" ? 0 : repeats.startsWith("every") ? 1 : 2;
};
const TIMES_OF_DAY: Record<string, readonly [from: string, to: string]> = {
  morning: ["04:00", "11:59"],
  breakfast: ["04:00", "11:59"],
  lunchtime: ["11:00", "14:59"],
  lunch: ["11:00", "14:59"],
  afternoon: ["12:00", "17:59"],
  evening: ["17:00", "21:59"],
  dinner: ["17:00", "21:59"],
  tonight: ["17:00", "23:59"],
  night: ["19:00", "23:59"],
  bedtime: ["20:00", "23:59"],
  bed: ["20:00", "23:59"],
};
const TIME_OF_DAY = new RegExp(`\\b(?:${Object.keys(TIMES_OF_DAY).join("|")})\\b`, "gu");
const timesOf = ({ item }: Entry) =>
  (fact(item, "times")?.value ?? "")
    .split(",")
    .map((time) => time.trim())
    .filter((time) => /^\d\d:\d\d$/u.test(time));
/** Says that Health has nothing of this name, and what it does have. */
function absent(
  { reading, claims }: Context,
  all: readonly Entry[],
  terms: readonly string[],
  name: string,
  type: "medication" | "immunisation",
): PodAnswer {
  claims.terms(terms);
  claims.says(type === "medication" ? MEDICINE : JAB);
  claims.says(
    /\b(?:still|take|taking|taken|took|on|any|had|have|get|got|against|ever|when|last|today)\b/gu,
  );
  claims.period();
  const others = all.length ? ` It has ${listed(all.map(nameOf), 6)}.` : "";
  return result(
    "fact",
    `Health has no ${type} called ${quote(name, 60)}.${others}`,
    all,
    `${capital(type)} in Health${during(reading.period)}`,
  );
}
/** "Do I take aspirin?", when nothing in the pod is called that. */
function unknown(
  context: Context,
  all: readonly Entry[],
  terms: readonly string[],
): PodAnswer | undefined {
  const { reading, corpus } = context;
  const [term] = terms;
  if (
    !term ||
    terms.length > 1 ||
    corpus.knows(term) ||
    // "Do I take the train?" is not about medicine.
    !/\b(?:do|am) i (?:still )?(?:take|taking|on)(?: any)? (?!(?:the|a|an|my|part|care|with|without|at|before|after|in|on|for|every|each|when|if)\b)[\p{L}-]+(?: \p{L}+)?\W*$/u.test(
      reading.full,
    )
  )
    return undefined;
  return absent(context, all, terms, typed(reading, terms), "medication");
}
/** A time at which a dose was due, and what Health says became of it. */
interface Slot {
  readonly entry: Entry;
  readonly moment: Moment;
  readonly state: PodDue["state"];
}
/** A dose that was marked. It counts for the time it was due, whenever it was taken. */
interface Mark {
  readonly entry: Entry;
  readonly taken: boolean;
  readonly moment: Moment;
  readonly due?: Moment;
}
/** What was marked in a period, what was not, and how far back that can be said. */
function marked(
  context: Context,
  chosen: readonly Entry[],
  slots: readonly Slot[],
  doses: readonly Mark[],
  understood: string,
): PodAnswer {
  const { claims } = context;
  const { today } = context.corpus.calendar;
  // "Have I missed any doses?" is about more than today.
  let span: Period =
    context.reading.period ??
    (/\b(?:miss|missed|skip|skipped|forgotten|forget)\b/u.test(context.reading.full)
      ? { from: addDays(today, -6), to: today, label: "in the last seven days" }
      : { from: today, to: today, label: "today" });
  // "At 7pm" names the dose of 19:00, which may be marked at 19:10: the whole day is shown.
  if (span.fromTime && span.fromTime === span.toTime && span.from)
    span = { from: span.from, to: span.from, label: onDay(span.from, today) };
  claims.period();
  const single = span.from === span.to;
  const due = slots.filter(({ moment }) => inPeriod(moment, span));
  const marks = doses.filter((dose) => inPeriod(dose.due ?? dose.moment, span));
  const say = ({ entry, moment }: Pick<Slot, "entry" | "moment">, dayless = single) =>
    `${nameOf(entry)}${dayless ? "" : ` ${onDay(moment.day, today)}`}${moment.time ? ` at ${clockText(moment.time)}` : ""}`;
  const put = (
    label: string,
    found: readonly Pick<Slot, "entry" | "moment">[],
    dayless = single,
  ) =>
    found.length
      ? [
          `${label}: ${listed(
            found.map((slot) => say(slot, dayless)),
            8,
          )}.`,
        ]
      : [];
  const of = (...states: Slot["state"][]) => due.filter(({ state }) => states.includes(state));
  const taken = marks.filter((mark) => mark.taken);
  const skipped = marks
    .filter((mark) => !mark.taken)
    .map((mark) => ({ ...mark, moment: mark.due ?? mark.moment }));
  // Nothing is known of these: not one dose that was due, and none that was marked.
  const silent = chosen.filter(
    (entry) =>
      !due.some((slot) => slot.entry === entry) &&
      !marks.some((mark) => mark.entry === entry) &&
      (startOf(context, entry) ?? "") <= (span.to ?? today) &&
      // One that ended before then has no dose to mark.
      (chosen.length === 1 || (endOf(context, entry) ?? "9999") >= (span.from ?? "")) &&
      (chosen.length === 1 || frequency(entry) === 0),
  );
  const counted = single
    ? []
    : chosen.flatMap((entry) => {
        const own = due.filter(
          (slot) => slot.entry === entry && slot.state !== "later" && slot.state !== "due",
        );
        const times = taken.filter((mark) => mark.entry === entry).length;
        if (!own.length) return times ? [`${nameOf(entry)}, ${timesText(times)}`] : [];
        const done = own.filter(({ state }) => state === "taken").length;
        return [
          `${nameOf(entry)}, ${done === own.length ? `all ${done}` : `${done || "none"} of ${own.length}`} ${own.length === 1 ? "dose" : "doses"} due`,
        ];
      });
  // Days before anybody kept track are not days on which something was missed.
  const never = single
    ? []
    : chosen.filter(
        (entry) =>
          due.some((slot) => slot.entry === entry) && !doses.some((dose) => dose.entry === entry),
      );
  const later = single
    ? []
    : chosen.flatMap((entry) => {
        const [first] = slots.filter((slot) => slot.entry === entry);
        const from = [span.from ?? "", startOf(context, entry) ?? ""].sort().at(-1) as string;
        return first &&
          !never.includes(entry) &&
          first.moment.day > from &&
          first.moment.day <= today
          ? [`${nameOf(entry)} from ${longDay(first.moment.day, today)}`]
          : [];
      });
  const text = [
    ...(single
      ? put(`Marked as taken ${span.label}`, taken)
      : counted.length
        ? [`Marked as taken ${span.label}: ${counted.join("; ")}.`]
        : []),
    ...put("Marked as skipped", skipped),
    ...put("Not marked", of("missed")),
    ...put(single ? "Not marked yet" : "Not marked yet today", of("due"), true),
    ...(single ? put("Still to come", of("later")) : []),
    ...(silent.length
      ? [
          `Health has no dose of ${either(silent.map(nameOf))} marked ${due.length || marks.length ? "for then" : span.label}.`,
        ]
      : []),
    ...(never.length
      ? [`No dose of ${either(never.map(nameOf))} has been marked in Health so far.`]
      : []),
    ...(later.length ? [`Health can only say which doses were missed for ${join(later)}.`] : []),
  ];
  return result(
    "list",
    text.join(" ") || `Health has no dose marked ${span.label}.`,
    chosen.filter(
      (entry) =>
        silent.includes(entry) ||
        [...due, ...marks].some((known) => known.entry === entry) ||
        !(due.length || marks.length),
    ),
    understood,
  );
}
const ownSchedule = ({ item }: Entry) =>
  fact(item, "repeats")?.value === "on a schedule of its own";
const unscheduled = (chosen: readonly Entry[]) => {
  const own = chosen.filter(ownSchedule);
  return own.length ? ` Health can't say when ${either(own.map(nameOf))} is due.` : "";
};
/** What is due on one day, with what became of it so far. */
function dueOn(
  { corpus }: Context,
  chosen: readonly Entry[],
  slots: readonly Slot[],
  period: Period,
  understood: string,
): PodAnswer {
  const { today } = corpus.calendar;
  const due = slots
    .filter(({ moment }) => inPeriod(moment, period))
    .sort((a, b) => a.moment.at - b.moment.at);
  const states: Partial<Record<Slot["state"], string>> = {
    taken: "marked as taken",
    skipped: "marked as skipped",
    due: "not marked yet",
  };
  const lines = due.map(({ entry, moment, state }) => {
    const dose = clean(fact(entry.item, "dose")?.value ?? "", 60);
    const notes = [dose, period.from === today ? states[state] : ""].filter(Boolean).join(", ");
    return `${nameOf(entry)} at ${clockText(moment.time as string)}${notes ? ` (${notes})` : ""}`;
  });
  const own = chosen.filter(ownSchedule);
  if (!lines.length && own.length)
    return result("fact", unscheduled(chosen).trim(), chosen, understood);
  return result(
    "list",
    `${
      lines.length
        ? `Due ${period.label}: ${listed(lines, 12)}.`
        : `Health has no dose${chosen.length === 1 ? ` of ${nameOf(chosen[0] as Entry)}` : ""} due ${period.label}.`
    }${unscheduled(chosen)}`,
    due.length ? [...new Set([...due.map(({ entry }) => entry), ...own])] : chosen,
    understood,
  );
}
/** "Last night" is the evening before for a dose, though not for sleep, so it is read here. */
function lastNight(context: Context): Context {
  const { reading, corpus } = context;
  if (reading.period || !/\blast night\b(?! shift)/u.test(reading.full)) return context;
  const day = addDays(corpus.calendar.today, -1);
  const period = { from: day, to: day, fromTime: "17:00", toTime: "23:59", label: "last night" };
  return {
    ...context,
    reading: { ...reading, period, text: reading.text.replace(/\blast night\b(?! shift)/gu, "") },
  };
}
export const medicines: Answerer = (asked) => {
  const context = lastNight(asked);
  const { corpus, reading, claims } = context;
  const { full } = reading;
  const all = ofType(context, "medication");
  if (!all.length || ELSEWHERE.test(full)) return undefined;
  // "How is the new tablet?" is about a screen.
  const generic =
    full.search(MEDICINE) >= 0 &&
    !(/\bnew tablet\b/u.test(full) && !/\btak(?:e|ing)\b/u.test(full));
  const { terms, called, lacking } = named(context, all, MEDICINE_WORDS);
  if (lacking && (generic || TAKING.test(full)))
    return absent(context, all, terms, lacking, "medication");
  const noted = mentioning(context, all, terms);
  if (
    !generic &&
    !(
      !terms.length &&
      /\bwhat (?:do|should) i (?:still )?(?:need to |have to )?(?:still )?take (?:at|before|in|with(?! (?:me|us)\b)|on \p{L}+days\b|every|each|today|tonight|tomorrow)\b/u.test(
        full,
      )
    ) &&
    !(
      !terms.length &&
      /\bwhat did i take (?:last night|yesterday|today|this \p{L}+)\W*$/u.test(full)
    ) &&
    !(called.length && TAKING.test(full)) &&
    !(noted.length && /\b(?:do|am) i (?:take|taking|on)\b.*\bfor\b/u.test(full))
  )
    return unknown(context, all, terms);
  const { period } = reading;
  const { calendar } = corpus;
  const { today } = calendar;
  if (period?.label === "last night") claims.says(/\blast night\b(?! shift)/gu);
  const day = (entry: Entry, label: string) => calendar.read(fact(entry.item, label)?.value)?.day;
  const ended = (entry: Entry) => (day(entry, "ends") ?? "9999") < today;
  const future = (entry: Entry) => (startOf(context, entry) ?? "") > today;
  const about = called.length ? called : noted;
  if (terms.length && !about.length) return unknown(context, all, terms);
  const current = all.filter((entry) => !ended(entry) && !future(entry));
  // The bounds on a prescription are dates in its own time zone. A
  // scheduled instant or a log can fall on the adjacent reader date.
  const relevant = (at: string) => {
    if (!period) return false;
    const moment = calendar.read(at);
    return moment && inPeriod(moment, period);
  };
  const upcoming = !period && /\b(?:next|due)\b/u.test(full);
  const chosen = about.length
    ? about
    : all.filter((entry) => {
        if (current.includes(entry)) return true;
        if (!period && !upcoming) return false;
        const { schedule, doses } = entry.item;
        return (
          schedule?.some(({ at, state }) =>
            upcoming ? state === "later" || state === "due" : relevant(at),
          ) || doses?.some(({ at, due }) => relevant(due ?? at))
        );
      });
  claims.says(MEDICINE);
  claims.says(
    /\b(?:tak(?:e|es|en|ing)|took|had|have|having|each|every|day|daily|regularly|currently|already|still|now|yet|need)\b/gu,
  );
  found(context, terms, chosen);
  const understood = `Medication in Health${terms.length ? `: ${join(about.map(nameOf))}` : ""}${during(period)}`;
  const one = chosen.length === 1 ? (chosen[0] as Entry) : undefined;

  const slots = chosen.flatMap((entry) =>
    (entry.item.schedule ?? []).flatMap(({ at, state }): Slot[] => {
      const moment = calendar.read(at);
      return moment?.time ? [{ entry, moment, state }] : [];
    }),
  );
  const doses = chosen
    .flatMap((entry) =>
      (entry.item.doses ?? []).flatMap(({ at, taken, due }): Mark[] => {
        const moment = calendar.read(at);
        const was = calendar.read(due);
        return moment ? [{ entry, taken, moment, ...(was ? { due: was } : {}) }] : [];
      }),
    )
    .sort((a, b) => b.moment.at - a.moment.at);
  if (/\bwhen\b.*\blast\b|\blast\b.*\bdoses?\b/u.test(reading.text)) {
    claims.says(/\b(?:last|latest)\b/gu);
    const last = doses.find(({ taken, moment }) => taken && (!period || inPeriod(moment, period)));
    claims.period();
    if (!last)
      return result(
        "fact",
        `Health has no dose of ${either(chosen.map(nameOf))} marked as taken${period ? ` ${period.label}` : ""}.`,
        chosen,
        understood,
      );
    const { moment } = last;
    return result(
      "fact",
      `You last marked ${nameOf(last.entry)} as taken ${onDay(moment.day, today)}${moment.time ? ` at ${clockText(moment.time)}` : ""}.`,
      [last.entry],
      understood,
    );
  }
  if (/\b(?:have|did) i\b.*\b(?:tak(?:e|en)|took|had|miss|missed|skip|skipped)\b/u.test(full)) {
    if (claims.says(/\bhow (?:many(?: times)?|often)\b/gu)) {
      if (claims.says(/\b(?:miss|missed|skip|skipped)\b/gu))
        return marked(context, chosen, slots, doses, understood);
      claims.period();
      const counts = chosen.map((entry) => ({
        entry,
        count: doses.filter(
          (dose) =>
            dose.entry === entry && dose.taken && (!period || inPeriod(dose.moment, period)),
        ).length,
      }));
      const some = counts.filter(({ count }) => count);
      if (!some.length)
        return result(
          "fact",
          `Health has no dose of ${either(chosen.map(nameOf))} marked as taken${period ? ` ${period.label}` : ""}.`,
          chosen,
          understood,
        );
      return result(
        "total",
        `${join(some.map(({ entry, count }) => `${nameOf(entry)} is marked as taken ${timesText(count)}`))}${period ? ` ${period.label}` : ""}.`,
        chosen,
        understood,
      );
    }
    if (/\bwhen\b|\bever\b/u.test(full)) return undefined;
    claims.says(/\b(?:miss|missed|skip|skipped|today)\b/gu);
    return marked(context, chosen, slots, doses, understood);
  }
  if (/\bwhen did i (?:start|begin|stop|finish)\b|\bhow long have i been\b/u.test(full)) {
    const stop = /\b(?:stop|finish)\b/u.test(full);
    claims.says(/\b(?:start|begin|stop|finish|been|how long)\b/gu);
    const lines = chosen.flatMap((entry) => {
      const on = day(entry, stop ? "ends" : "started");
      return on && on <= today
        ? [`You ${stop ? "stopped" : "started"} ${nameOf(entry)} ${onDay(on, today)}.`]
        : [];
    });
    return result(
      lines.length > 1 ? "list" : "fact",
      lines.slice(0, 6).join(" ") ||
        `Health has no ${stop ? "end" : "start"} date for ${either(chosen.map(nameOf))}${one && future(one) ? " that has passed" : ""}.`,
      chosen,
      understood,
    );
  }
  let due = chosen;
  let then = "";
  const [part] = full.match(TIME_OF_DAY) ?? [];
  const [weekday] =
    full.match(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)days\b|\b(?<=every )\p{L}+day\b/gu) ?? [];
  // The times that are due are known for a week from now.
  const soon =
    period?.from !== undefined &&
    period.from === period.to &&
    period.from >= today &&
    period.from <= addDays(today, 7);
  // "On Sundays" asks for the upcoming date. "Every Sunday" asks which
  // prescriptions recur on that weekday, including selected weekday lists.
  if (
    soon &&
    !/\bevery \p{L}+day\b/u.test(full) &&
    chosen.some(({ item }) => item.schedule !== undefined)
  ) {
    claims.period();
    claims.says(/\b(?:due|when|times?)\b/gu);
    return dueOn(context, chosen, slots, period, understood);
  }
  if (weekday) {
    const name = weekday.replace(/s$/u, "");
    claims.period();
    claims.says(new RegExp(`\\b(?:on |every )?${weekday}\\b`, "gu"));
    then = ` for a ${capital(name)}`;
    due = chosen.filter(({ item }) => {
      const repeats = fact(item, "repeats")?.value.toLowerCase() ?? "";
      const days = repeats.split(" at ")[0] as string;
      return (
        days === "every day" ||
        days === `every ${name}` ||
        days.split(/[ ,]+/u).includes(name.slice(0, 3))
      );
    });
  }
  if (part) {
    const [from, to] = TIMES_OF_DAY[part] as readonly [string, string];
    claims.says(TIME_OF_DAY);
    claims.says(/\bbefore\b/gu);
    if (!period || period.from === today) claims.period();
    then = then || " due then";
    due = due.filter((entry) => timesOf(entry).some((time) => time >= from && time <= to));
    if (!due.length)
      return result(
        "fact",
        `Health has no ${one ? `dose of ${nameOf(one)}` : "medication"} due at that time of day.`,
        chosen,
        understood,
      );
  } else if (upcoming) {
    const next = slots
      .filter(({ state }) => state === "later")
      .sort((a, b) => a.moment.at - b.moment.at);
    const [first] = next;
    if (
      chosen.some(({ item }) => item.schedule !== undefined) &&
      claims.says(/\b(?:next|due)\b/gu)
    ) {
      const open = slots.filter(({ state }) => state === "due");
      const pending = open.length
        ? ` Not marked yet today: ${listed(
            open.map(
              ({ entry, moment }) => `${nameOf(entry)} at ${clockText(moment.time as string)}`,
            ),
            6,
          )}.`
        : "";
      if (!first) {
        const unknown = unscheduled(chosen);
        return result(
          "fact",
          `${unknown.trim() || "Health has no later dose scheduled."}${pending}`,
          chosen,
          understood,
        );
      }
      const same = next.filter(({ moment }) => moment.at === first.moment.at);
      return result(
        "fact",
        `Your next dose is ${join(
          same.map(({ entry }) => {
            const dose = clean(fact(entry.item, "dose")?.value ?? "", 60);
            return `${nameOf(entry)}${dose ? ` (${dose})` : ""}`;
          }),
        )}, ${onDay(first.moment.day, today)} at ${clockText(first.moment.time as string)}.${pending}${unscheduled(chosen)}`,
        [...new Set([...same, ...open].map(({ entry }) => entry))],
        understood,
      );
    }
  }
  const starting = about.length ? [] : all.filter(future);
  const soonText = starting.length
    ? ` Not started yet: ${listed(
        starting.map(
          (entry) => `${nameOf(entry)}, from ${longDay(startOf(context, entry) as string, today)}`,
        ),
        6,
      )}.`
    : "";
  if (!due.length)
    return result(
      "list",
      weekday && chosen.length
        ? `Health has no ${one ? `dose of ${nameOf(one)}` : "medication"}${then}.`
        : `None of the medications in Health is current.${soonText || ` The last one was ${nameOf(all[0] as Entry)}.`}`,
      weekday && chosen.length ? chosen : all,
      understood,
    );
  // Health records what somebody takes. Whether it is safe is not for this answer to suggest.
  const advice = claims.says(
    /\b(?:can|could|may) i (?:\p{L}+ )?take\b|\b(?:safe(?:ly)?|together)\b/gu,
  )
    ? "Health can't say what is safe to take. "
    : "";
  claims.says(/\b(?:how (?:much|often)|dosage|when|times?)\b/gu);
  if (!about.length) claims.says(/\bhow many\b/gu);
  const single = due.length === 1 ? (due[0] as Entry) : undefined;
  if (single) {
    const how = howTaken(single);
    const over = ended(single) ? day(single, "ends") : undefined;
    const note = clean(single.item.text ?? "", 160);
    const from = future(single) ? startOf(context, single) : undefined;
    return result(
      "fact",
      advice +
        (over
          ? `You took ${nameOf(single)} until ${longDay(over, today)}${how ? `: ${how}` : ""}.`
          : from
            ? `Health has ${nameOf(single)} starting ${onDay(from, today)}${how ? `: ${how}` : ""}.`
            : `Health has ${nameOf(single)}${how ? `: ${how}` : ""}.${note ? ` Your note: ${quote(note)}` : ""}${soonText}`),
      due,
      understood,
    );
  }
  return result(
    "list",
    `${advice}Health has ${amountOf(due.length, about.length ? "medication" : "current medication")}${then}: ${due
      .toSorted((a, b) => frequency(a) - frequency(b))
      .slice(0, 12)
      .map((entry) => {
        const over = ended(entry) ? endOf(context, entry) : undefined;
        const from = future(entry) ? startOf(context, entry) : undefined;
        const when = over
          ? `ended ${longDay(over, today)}`
          : from
            ? `not started yet, from ${longDay(from, today)}`
            : "";
        const line = [nameOf(entry), howTaken(entry)].filter(Boolean).join(", ");
        return when ? `${line} (${when})` : line;
      })
      .join("; ")}.${soonText}`,
    due,
    understood,
  );
};

const ALLERGY = /\b(?:allerg(?:y|ies|ic)|intoleran(?:ce|ces|t))\b/u;
const ALLERGY_WORDS = stemmed(
  "allergy allergies allergic intolerance intolerances intolerant any anything",
);
const CONDITION =
  /\b(?:(?:medical |health )?conditions?|diagnos\w*|illness(?:es)?|health (?:problems?|issues?)|medical problems?)\b/gu;
const CONDITION_WORDS = stemmed(
  "medical health condition conditions diagnosed diagnosis diagnoses illness illnesses problem problems issue issues develop start started begin long since",
);
export const conditions: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full } = reading;
  // A dated absence often has the word "allergies" in its title. A named
  // allergy usually doesn't. Prefer the records to a text match on that title.
  if (ALLERGY.test(full) && OWN.test(full) && !ELSEWHERE.test(full)) {
    const records = ofType(context, "allergy");
    const entries = records.length
      ? records
      : ofType(context, "allergy statement").filter(
          ({ item }) => fact(item, "status")?.value === "stated",
        );
    if (entries.length) {
      const { terms, called } = named(context, entries, ALLERGY_WORDS);
      const chosen = called.length ? called : entries;
      claims.says(
        /\b(?:allerg(?:y|ies|ic)|intoleran(?:ce|ces|t)|what|any|anything|have|do|am|to)\b/gu,
      );
      found(context, terms, called);
      return result(
        "list",
        `Health records ${listed(
          chosen.map(({ item }) => quote(clean(item.text || item.title, 240))),
          8,
        )}.`,
        chosen,
        "Allergies and intolerances in Health",
      );
    }
  }
  const all = ofType(context, "condition");
  if (
    !all.length ||
    ELSEWHERE.test(full) ||
    !/\b(?:i|my|me|medical|health)\b/u.test(full) ||
    /\bhow (?:often|many times)\b/u.test(full)
  )
    return undefined;
  const generic = full.search(CONDITION) >= 0;
  if (
    /\bam i allergic\b|\bmy allerg(?:y|ies)\b|\ballerg(?:y|ies) (?:do|have) i\b|\bdo i have (?:any )?allerg/u.test(
      full,
    ) &&
    !corpus.entries.some(({ title }) => title.has(stem("allergy")) || title.has(stem("allergies")))
  ) {
    claims.says(/\b(?:allerg\w*|what|any|anything|have|do|am|to)\b/gu);
    return result(
      "fact",
      `Health has no list of allergies. The conditions in it are ${listed(all.map(nameOf), 8)}.`,
      all,
      "Allergies and conditions in Health",
    );
  }
  const { terms, called } = named(context, all, CONDITION_WORDS);
  const whole = called.filter(({ title }) =>
    [...title].every((term) => terms.includes(term) || isStop(term)),
  );
  if (terms.length ? !called.length : !generic) return undefined;
  if (
    !generic &&
    !(
      whole.length &&
      /\b(?:do|did|have) i\b.*\b(?:have|had|get|develop|start)\b|\bsince when\b/u.test(full)
    )
  )
    return undefined;
  const { today } = corpus.calendar;
  const chosen = called.length ? called : all;
  claims.says(CONDITION);
  claims.says(
    /\b(?:when was|when did|how long|how many|since|have|had|get|develop|start|still)\b/gu,
  );
  found(context, terms, chosen);
  const since = (entry: Entry) => (entry.date ? dateText(entry.date.day, today) : "");
  const understood = `Conditions in Health${terms.length ? `: ${join(chosen.map(nameOf))}` : ""}`;
  const [first] = chosen;
  if (first && chosen.length === 1) {
    const from = since(first);
    const note = clean(first.item.text ?? "", 160);
    return result(
      "fact",
      `Health has ${nameOf(first)}${from ? `, dated ${from}` : ", with no date"}.${note ? ` Your note: ${quote(note)}` : ""}`,
      chosen,
      understood,
    );
  }
  return result(
    "list",
    `Health has ${amountOf(chosen.length, "condition")}: ${listed(
      chosen.map((entry) => `${nameOf(entry)}${since(entry) ? ` (${since(entry)})` : ""}`),
      10,
    )}.`,
    chosen,
    understood,
  );
};

const JAB =
  /\b(?:vaccin\w*|immuni[sz]\w*|jabs?|jabbed|boosters?|inoculat\w*|flu shots?|shots?)\b/gu;
const JAB_WORDS = stemmed(
  "vaccine vaccines vaccination vaccinations vaccinated immunisation immunisations immunization immunizations immunised immunized jab jabs jabbed booster boosters inoculation inoculations inoculated shot shots date against",
);
export const jabs: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  const all = ofType(context, "immunisation");
  if (
    !all.length ||
    full.search(JAB) < 0 ||
    ELSEWHERE.test(full) ||
    /\b(?:next|need|due|should|will)\b/u.test(full) ||
    !OWN.test(full)
  )
    return undefined;
  const { terms, lacking } = named(context, all, JAB_WORDS);
  // One that is booked is what "when is my flu jab?" asks for.
  if (
    /^(?:when|what time) (?:is|are)\b/u.test(full) &&
    corpus.entries.some(
      ({ item, spans }) =>
        item.kind === "event" &&
        item.title.search(JAB) >= 0 &&
        spans.some(({ start }) => start.at > corpus.calendar.now.at),
    )
  )
    return undefined;
  const { today } = corpus.calendar;
  const had = all.filter(({ date }) => !date || date.day <= today);
  if (lacking) return absent(context, had, terms, lacking, "immunisation");
  // "Did I give it a shot?" is not about a vaccine, and neither is "Did I get shot?".
  if (
    full
      .replace(/\bflu shots?\b/gu, "jab")
      .replace(/\bshots?\b/gu, "")
      .search(JAB) < 0 &&
    !terms.length &&
    !/\bmy (?:last |latest )?shots?\b|\b(?:what|which) shots\b/u.test(full)
  )
    return undefined;
  const chosen = (terms.length ? mentioning(context, had, terms) : had)
    .filter(({ date }) => !period || inPeriod(date, period))
    .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  const [first] = chosen;
  const understood = `Immunisations in Health${terms.length && first ? `: ${join(chosen.map(nameOf))}` : ""}${during(period)}`;
  if (!first) {
    if (terms.length || !period) return undefined;
    claims.says(JAB);
    claims.period();
    return result("not-found", `Health has no immunisation dated ${period.label}.`, [], understood);
  }
  claims.says(JAB);
  claims.says(/\b(?:had|have|get|got|against|ever|how many|when)\b/gu);
  claims.terms(terms);
  claims.period();
  const last = /\b(?:last|latest|most recent)\b/u.test(reading.text);
  claims.says(/\b(?:last|latest|most recent)\b/gu);
  const line = (entry: Entry) =>
    `${nameOf(entry)}${entry.date ? `, ${longDay(entry.date.day, today)}` : ""}`;
  if (last || chosen.length === 1)
    return result(
      "fact",
      `${last ? "The latest in Health is" : "Health has"} ${line(first)}.`,
      [first],
      understood,
    );
  return result(
    "list",
    `Health has ${amountOf(chosen.length, "immunisation")}: ${chosen.slice(0, 12).map(line).join("; ")}.`,
    chosen,
    understood,
  );
};

const METRICS: readonly (readonly [title: string, pattern: RegExp])[] = [
  [
    "weight",
    /\b(?:how many (?:stones?|kilos?|kgs?|pounds|lbs?) (?:am i|have i (?:lost|gained|put on)|did i (?:lose|gain|put on))|weigh(?:t|ed|s|ing)?(?: myself)?|heav(?:y|ier|iest)|light(?:er|est))\b/gu,
  ],
  ["blood pressure", /\b(?:blood pressure|bp|systolic|diastolic)\b/gu],
  ["heart rate", /\b(?:heart ?(?:rate|beat)|pulse|bpm)\b/gu],
  ["sleep", /\b(?:sleep|sleeping|slept|asleep)\b/gu],
  ["steps", /\b(?:steps?)\b/gu],
  [
    "blood glucose",
    /\b(?:(?:blood sugars?|blood glucose|glucose)(?: levels?)?|(?:how|what|is|are|were|was) (?:are |were )?my sugars|sugar levels?)\b/gu,
  ],
  // Without "my" or "body", it is the weather's, an oven's or a freezer's.
  ["body temperature", /(?:(?<=\bmy (?:[a-z]+ ){0,2})(?:body )?|\bbody )temperature\b/gu],
  ["blood oxygen", /\b(?:blood oxygen|oxygen|spo2|sats)(?: (?:levels?|saturation))?\b/gu],
  ["height", /\b(?:height|how tall|tall)\b/gu],
];
/**
 * A word is a unit only after "in", "how many" or a number: there are people called Miles, and
 * stones that weigh something.
 */
const asUnit = (names: string) =>
  new RegExp(`(?:\\b(?:in|how many) |(?<=\\d) ?)(?:${names})\\b`, "gu");
/** Units that a reading may be asked for in, each as so many of the measure's own. */
const UNITS: readonly {
  readonly unit: string;
  readonly of: string;
  readonly pattern: RegExp;
  readonly per: number;
  readonly from?: number;
}[] = [
  { unit: "kg", of: "weight", pattern: asUnit("kgs?|kilos?|kilograms?"), per: 1 },
  {
    unit: "st",
    of: "weight",
    pattern: asUnit("stones?(?: and (?:pounds|lbs?))?"),
    per: 0.45359237,
  },
  { unit: "lb", of: "weight", pattern: asUnit("pounds?|lbs?"), per: 0.45359237 },
  { unit: "cm", of: "height", pattern: asUnit("cm|centimet(?:re|er)s?"), per: 1 },
  { unit: "ft", of: "height", pattern: asUnit("(?:feet|foot|ft)(?: and inches)?"), per: 2.54 },
  { unit: "in", of: "height", pattern: asUnit("inch(?:es)?"), per: 2.54 },
  { unit: "°C", of: "warmth", pattern: asUnit("celsius|centigrade"), per: 1 },
  { unit: "°F", of: "warmth", pattern: asUnit("fahrenheit"), per: 5 / 9, from: 32 },
];
/** The words of a question that name a unit, as its subject has them. */
const unitWords = (full: string) =>
  stemmed(UNITS.flatMap(({ pattern }) => full.match(pattern) ?? []).join(" "));
const MILES = asUnit("miles?");
const KILOMETRES = asUnit("km|kilomet(?:er|re)s?");
/** What a value in one unit is in another, or nothing when they don't measure the same. */
function converted(value: number, from: string, to: string): number | undefined {
  const [a, b] = [from, to].map((name) => UNITS.find(({ unit }) => unit === name));
  if (!a || !b || a.of !== b.of) return undefined;
  return a === b ? value : ((value - (a.from ?? 0)) * a.per) / b.per + (b.from ?? 0);
}
/** "Steps last week", "average weight": too short to be about anything else. */
const brief = ({ text, subject }: Context["reading"]) =>
  words(text).length <= 5 &&
  /^(?:(?:how (?:many|much|far|often)|(?:what (?:is|was) )?(?:the )?(?:latest|last|average|current|total|longest|shortest|fastest|highest|lowest)) )?[\p{L} ]+\W*$/u.test(
    text.trim(),
  ) &&
  subject.length <= 3;
const READING_WORDS = stemmed(
  "kg kilo kilos kilogram kilograms weight weigh weighed weighing heavy heavier heaviest light lighter lightest blood pressure bp systolic diastolic heart rate heartrate heartbeat pulse bpm sleep sleeping slept asleep step steps reading readings measurement measurements vitals health stats number numbers average typical typically usual usually mean normally walk walked do did take took taken glucose sugar sugars level levels body temperature oxygen spo2 sats saturation height tall day days night nights week month hour hours daily highest lowest most least best worst longest shortest heaviest maximum minimum max min lose lost gain gained put on change changed go going gone down up trend total long record recorded",
);
interface Value {
  readonly day: string;
  readonly time?: string;
  readonly at: number;
  readonly value: number;
  readonly second?: number;
}
/** Words that ask what a reading means. Health does not say, and the answer has to say so. */
const JUDGED = stemmed(
  "resting normal healthy unhealthy good bad fine high low higher lower ideal target goal safe dangerous deep rem light fasting enough okay ok alright right",
);
/** Those that are passed over elsewhere. "Right now" is only a time. */
const JUDGING = /\b(?:ok|okay|alright|all right|right(?! now\b))\b/gu;
const seriesOf = new WeakMap<Entry, readonly Value[]>();
const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
export const readings: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, past } = reading;
  const all = ofType(context, "reading");
  if (
    !all.length ||
    ELSEWHERE.test(full) ||
    /\b(?:next|will|should|ought|supposed|sleeps|appointments?)\b/u.test(full)
  )
    return undefined;
  const { calendar } = corpus;
  const { today } = calendar;
  const { terms } = named(context, all, READING_WORDS);
  const metric = METRICS.find(
    ([title, pattern]) =>
      full.search(pattern) >= 0 && all.some(({ item }) => item.title.toLowerCase() === title),
  );
  const valuesOf = (entry: Entry): readonly Value[] => {
    const known = seriesOf.get(entry);
    if (known) return known;
    const values = (entry.item.readings?.values ?? []).flatMap(({ at, ...rest }) => {
      const moment = calendar.read(at);
      // A reading dated in the future was not measured yet.
      return moment && moment.day <= today ? [{ ...moment, ...rest }] : [];
    });
    seriesOf.set(entry, values);
    return values;
  };
  const put = ({ unit }: PodReadings, { value, second }: Pick<Value, "value" | "second">) =>
    measureText(unit, value, second);
  const nightly = (title: string) => title.toLowerCase() === "sleep";
  /** "on Friday 8 January at 07:10", or for a night the morning that it ended. */
  const dated = (entry: Entry, { day, time }: Value) =>
    nightly(entry.item.title)
      ? `the night to ${longDay(day, today)}`
      : `${onDay(day, today)}${time ? ` at ${clockText(time)}` : ""}`;

  if (!metric) {
    if (
      terms.length ||
      reading.period ||
      !/\b(?:readings?(?! list)|measurements?|vitals|health stats)\b|^how is my health\W*$/u.test(
        full,
      )
    )
      return undefined;
    claims.says(/\b(?:latest|last|recent|current|health|readings?|measurements?|vitals|stats)\b/gu);
    const latest = all.flatMap((entry) => {
      const last = valuesOf(entry).at(-1);
      return last && entry.item.readings
        ? [
            {
              entry,
              text: `${nameOf(entry)} ${put(entry.item.readings, last)}, ${dated(entry, last)}`,
            },
          ]
        : [];
    });
    return latest.length
      ? result(
          "list",
          `The latest in Health: ${latest.map(({ text }) => text).join("; ")}.`,
          latest.map(({ entry }) => entry),
          "Latest readings in Health",
        )
      : undefined;
  }
  const [title, pattern] = metric;
  // "How much does my suitcase weigh?", "How did I sleep at the hotel?", "the steps to renew my passport".
  const unitTerms = unitWords(full);
  if (terms.some((term) => !JUDGED.has(term) && !unitTerms.has(term) && !/^[\d.,]+k?$/u.test(term)))
    return undefined;
  // "Do I have a temperature?" asks whether it is a fever, which Health does not say.
  const short = brief(reading);
  if (!OWN.test(full) && !short) return undefined;
  // "How tall is it?", "How heavy are they?" and "What is the height?" are not about the owner.
  if (
    !OWN.test(full) &&
    (/\b(?:it|(?:this|that|these|those)(?! (?:past |last )?(?:mornings?|afternoons?|evenings?|days?|weeks?|weekends?|months?|quarters?|years?|spring|summer|autumn|winter)\b)|they|them|you|your|we|us|our|heavy|tall)\b/u.test(
      full,
    ) ||
      (title === "height" && !/^(?:(?:current|latest) )?height\W*$/u.test(full)))
  )
    return undefined;
  // "How long did I walk at body temperature?", "What height did I walk to?"
  if (title !== "steps" && /\bwalk(?:ed)?\b/u.test(full)) return undefined;
  // Health does not say what somebody was doing: "my blood sugar after lunch".
  if (!reading.period && /\b(?:before|after|during|while)\b/u.test(full)) return undefined;
  if (
    title === "steps" &&
    !short &&
    !/\bhow many\b|\bmy\b.*\bsteps\b|\bsteps\b.*\bi\b|\bbest day\b/u.test(full)
  )
    return undefined;
  // Neither when sleep began nor how often something was measured is in the answers below.
  if (
    (nightly(title) && /\b(?:when|what time)\b(?!.*(?:est|most|least)\b)/u.test(full)) ||
    /\bhow (?:often|many (?!steps|hours|kgs?\b|kilos?\b|stones?\b|pounds\b|lbs?\b|cm\b|feet\b|inches\b))/u.test(
      full,
    )
  )
    return undefined;
  const entry = all.find(({ item }) => item.title.toLowerCase() === title) as Entry;
  const kept = entry.item.readings;
  const wanted =
    kept &&
    UNITS.find(
      ({ unit, pattern }) =>
        full.search(pattern) >= 0 && converted(1, kept.unit, unit) !== undefined,
    );
  // "2 kg" is an amount to compare with, and "in stone" is how to say it. Either way it is read.
  if (wanted) claims.says(wanted.pattern);
  const series = kept && wanted ? { ...kept, unit: wanted.unit } : kept;
  const values =
    kept && wanted && wanted.unit !== kept.unit
      ? valuesOf(entry).map((one) => ({
          ...one,
          value: converted(one.value, kept.unit, wanted.unit) as number,
        }))
      : valuesOf(entry);
  const last = values.at(-1);
  if (!series || !last) return undefined;
  claims.says(pattern);
  claims.leaves(JUDGING);
  claims.says(
    /\b(?:how (?:much|many|long|well)|do|did|take|took|walk|walked|have|had|get|got|recorded|days?|nights?|hours?|in all|altogether)\b/gu,
  );
  // A total of a whole day says nothing about a part of it.
  const part = reading.period?.fromTime ?? reading.period?.toTime;
  if (!(series.daily && part) || /\blast night\b(?! shift)/u.test(full)) claims.period();
  // The night just gone ends on the morning of the day that is now.
  const lastNight = nightly(title) && /\blast night\b(?! shift)/u.test(full);
  const yesterday = addDays(today, -1);
  // Steps are added up by the day, and the evening of last night was yesterday's.
  const dayOfNight = series.daily && !nightly(title) && /\blast night\b(?! shift)/u.test(full);
  if (dayOfNight) claims.says(/\blast night\b/gu);
  const period: Period | undefined = lastNight
    ? { from: today, to: today, label: "last night" }
    : dayOfNight
      ? { from: yesterday, to: yesterday, label: `yesterday, ${longDay(yesterday, today)}` }
      : reading.period;
  // Of what is measured at a moment, last night is the evening before and the small hours.
  const overnight = !series.daily && !nightly(title) && /\blast night\b(?! shift)/u.test(full);
  if (overnight) claims.says(/\blast night\b/gu);
  const inside = overnight
    ? values.filter(({ day, time = "" }) =>
        day === today ? time !== "" && time < "05:00" : day === yesterday && time >= "18:00",
      )
    : period
      ? values.filter(({ day, at, time }) =>
          inPeriod({ day, at, ...(time ? { time } : {}) }, period),
        )
      : values;
  const understood = `${nameOf(entry)} in Health${during(period)}`;
  const answer = (kind: PodAnswer["kind"], text: string) => result(kind, text, [entry], understood);
  /** So that "Did I do more than 10,000 steps?" gets a yes or a no. */
  const number = (found: PodAnswer, value: number) =>
    measured(found, { amount: series.unit === "s" ? value / 3600 : value, exact: true });
  const latest = `The latest is ${put(series, last)}, ${dated(entry, last)}.`;
  const requested = overnight ? "last night" : period?.label;
  if (requested && !inside.length) {
    claims.says(/\b(?:averages?|highest|lowest|most|least|longest|shortest)\b/gu);
    return answer(
      "fact",
      `Health has no ${title === "steps" ? "steps" : `${title} reading`} for ${requested.replace(/^(?:in|on|for) /u, "")}. ${latest}`,
    );
  }
  const final = inside.at(-1) as Value;
  const first = inside[0] as Value;
  const when = period ? ` ${period.label}` : "";

  if (
    /\b(?:los[et]|gain|gained|put on|chang\w*|going|gone|trend|(?:go|went) (?:up|down)|risen|rose|dropped|fell|fallen)\b/u.test(
      full,
    )
  ) {
    if (series.daily) return undefined;
    claims.says(
      /\b(?:los[et]|gain|gained|put on|chang\w*|go|went|going|gone|up|down|trend|any|risen|rose|dropped|fell|fallen)\b/gu,
    );
    if (inside.length < 2)
      return answer(
        "fact",
        `Health has only one ${title} reading${when}: ${put(series, final)}, ${dated(entry, final)}.`,
      );
    const by = Math.round((final.value - first.value) * 10) / 10;
    return answer(
      "fact",
      `Your ${title} went from ${put(series, first)} ${dated(entry, first)} to ${put(series, final)} ${dated(entry, final)}${
        final.second === undefined
          ? `: ${by ? `${measureText(series.unit, Math.abs(by))} ${by > 0 ? "more" : "less"}` : "no change"}`
          : ""
      }.`,
    );
  }
  const high = /\b(?:highest|most|best|max(?:imum)?|longest|heaviest)\b/gu;
  const low = /\b(?:lowest|least|worst|min(?:imum)?|shortest|lightest|fewest)\b/gu;
  // Today is not over, so its steps are not its total.
  const whole = title === "steps" ? inside.filter(({ day }) => day < today) : inside;
  const highest = claims.says(high);
  if ((highest || claims.says(low)) && whole.length) {
    const best = whole.reduce((found, value) =>
      (highest ? value.value > found.value : value.value < found.value) ? value : found,
    );
    return answer(
      "fact",
      nightly(title)
        ? `Your ${highest ? "longest" : "shortest"} sleep${when} was ${put(series, best)}, in ${dated(entry, best)}.`
        : title === "steps"
          ? `Your ${highest ? "best" : "lowest"} day${when} was ${dated(entry, best).replace(/^on /u, "")}, with ${put(series, best)}.`
          : `Your ${highest ? "highest" : "lowest"} ${title}${when} was ${put(series, best)}, ${dated(entry, best)}.`,
    );
  }
  const typical =
    claims.says(
      /\b(?:on average|averages?|typical(?:ly)?|usual(?:ly)?|normally|mean|(?:a|each|per|every) (?:day|night))\b/gu,
    ) ||
    (series.daily && !period && /\bdo i\b/u.test(full));
  const many = whole.length > 1;
  if (many && (typical || (period && (series.daily || series.unit === "bpm")))) {
    const recent = period ? whole : whole.slice(series.daily ? -30 : -whole.length);
    const start = recent[0] as Value;
    const seconds = recent.flatMap(({ second }) => (second === undefined ? [] : [second]));
    const average = put(series, {
      value: mean(recent.map(({ value }) => value)),
      ...(seconds.length ? { second: mean(seconds) } : {}),
    });
    const total = inside.reduce((all, { value }) => all + value, 0);
    const of = series.daily
      ? amountOf(recent.length, nightly(title) ? "night" : "whole day")
      : amountOf(recent.length, "reading");
    const over = `${when}${period ? "" : ` since ${longDay(start.day, today)}`}`;
    if (title === "steps")
      return period && !typical
        ? number(
            answer(
              "total",
              `You took ${put(series, { value: total })}${when}. That is an average of ${average} a day, from ${of}.`,
            ),
            total,
          )
        : answer("total", `On average you took ${average} a day${over}, from ${of}.`);
    return answer(
      "total",
      nightly(title)
        ? `On average you slept ${average} a night${over}, from ${of}.`
        : `Your average ${title}${over} ${period?.to && period.to < today ? "was" : "is"} ${average}, from ${of}.`,
    );
  }
  claims.says(/\b(?:latest|last|current|recent|most recent|now)\b/gu);
  if (nightly(title))
    return number(
      answer("fact", `You slept ${put(series, final)} in ${dated(entry, final)}.`),
      final.value,
    );
  if (dayOfNight)
    return answer(
      "fact",
      `${title === "steps" ? "You took" : `Your ${title} was`} ${put(series, final)} ${onDay(final.day, today)}. Health has that only by the day, not for the night.`,
    );
  if (title === "steps")
    return number(
      answer(
        "fact",
        `You took ${put(series, final)} ${onDay(final.day, today)}${final.day === today ? ", so far" : ""}.`,
      ),
      final.value,
    );
  if (title === "height" && !period && !past)
    return answer(
      "fact",
      `You are ${put(series, final)} tall, as measured ${dated(entry, final)}.`,
    );
  return answer(
    "fact",
    `Your ${title} was ${put(series, final)} ${dated(entry, final)}${period || past ? "" : ", the latest in Health"}.`,
  );
};

const ACTIVITIES: readonly (readonly [activity: string, pattern: RegExp])[] = [
  ["run", /\b(?:runs?|ran|running|jog|jogs|jogged|jogging)\b/gu],
  ["ride", /\b(?:rides?|rode|riding|cycl\w*|bike)\b/gu],
  ["walk", /\b(?:walks?|walked|walking)\b/gu],
  ["hike", /\b(?:hikes?|hiked|hiking)\b/gu],
  ["swim", /\b(?:swims?|swam|swum|swimming)\b/gu],
];
/** Whatever else Health has a workout of: "yoga". */
function activityIn(full: string, entries: readonly Entry[]) {
  const known = ACTIVITIES.find(([, pattern]) => full.search(pattern) >= 0);
  if (known) return known;
  const groups = new Set(entries.map(({ item }) => item.group?.toLowerCase() ?? ""));
  for (const group of groups) {
    if (!/^\p{L}{3,}(?: \p{L}+)*$/u.test(group)) continue;
    const pattern = new RegExp(`\\b${group}(?:s|ing)?\\b`, "gu");
    if (full.search(pattern) >= 0) return [group, pattern] as const;
  }
  return undefined;
}
// "I worked out the total" is not exercise.
const WORKOUT =
  /\b(?:workouts?|work(?:ed|ing)? out(?! (?:the|a|an|how|what|why|who|where|when|if|that|my|our|which)\b)|exercis\w*)\b/gu;
const WORKOUT_WORDS = stemmed(
  "swim swims swam swum swimming run runs ran running jog jogs jogged jogging ride rides rode riding cycle cycled cycling bike walk walks walked walking hike hikes hiked hiking workout workouts work worked working exercise exercised exercises exercising out go went far long distance time total longest furthest farthest fastest quickest slowest shortest average pace speed km kilometres kilometre kilometers mile miles day week month times often",
);
const distance = (metres: number, unit: "km" | "mi") =>
  measureText(unit, metres / (unit === "mi" ? 1609.344 : 1000));
export const workouts: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  const { today, now } = corpus.calendar;
  const every = ofType(context, "workout").filter(
    (entry): entry is Entry & { date: Moment } => !!entry.date && entry.date.at <= now.at,
  );
  if (
    !every.length ||
    ELSEWHERE.test(full) ||
    !(OWN.test(full) || brief(reading)) ||
    /\bhow long have i been\b|\bhow did (?:i|we) do (?:at|in)\b/u.test(full) ||
    // "Do we have swimming on Tuesday?" is about the calendar.
    /^(?:do|have) (?:we|i) (?:have|got)\b/u.test(full) ||
    /\b(?:next|will|should|tomorrow|plan\w*|run(?:ning|s)? (?:out|late|by|into|the|a)\b|ran (?:out|late|into|the|a)\b)/u.test(
      full,
    )
  )
    return undefined;
  // "When am I running with Miles?"
  if (/\bmiles\b/u.test(full.replace(MILES, ""))) return undefined;
  const activity = activityIn(full, every);
  const { terms, called } = named(
    context,
    every,
    new Set([...WORKOUT_WORDS, ...stemmed(activity?.[0] ?? "")]),
  );
  // "When did I last do the harbour loop?" names one.
  const byName =
    /\b(?:did|have) i\b.*\b(?:do|done)\b/u.test(full) &&
    called.some(({ title }) => terms.every((term) => title.has(term)));
  if (!activity && !byName && full.search(WORKOUT) < 0) return undefined;
  const all = every
    .filter(({ item }) => !activity || item.group?.toLowerCase() === activity[0])
    .filter((entry) => corpus.relevance(entry, terms).all)
    .sort((a, b) => b.date.at - a.date.at);
  if (!all.length) return undefined;
  // "My long run" is one of them by name, and no other run is an answer about it.
  if (
    /(?<!\bhow )\blong (?:\p{L}+ )?(?:run|ride|walk|swim|hike)s?\b/u.test(full) &&
    !all.every(({ title }) => title.has("long"))
  )
    return undefined;
  const [kind] = activity ?? [];
  const noun = !kind
    ? "workout"
    : ACTIVITIES.some(([name]) => name === kind)
      ? kind
      : `${kind} workout`;
  if (activity) claims.says(activity[1]);
  claims.says(WORKOUT);
  claims.says(/\b(?:did|do|have|go|going|went|for a|how(?: often| many times)?|when|been)\b/gu);
  claims.terms(terms);
  claims.period();
  const found = all.filter(({ date }) => !period || inPeriod(date, period));
  const understood = `${capital(noun)}s in Health${terms.length ? ` about ${quote(terms.join(" "), 60)}` : ""}${during(period)}`;
  // In the unit that is asked for, or else the one that Health shows.
  const unit = claims.says(MILES)
    ? "mi"
    : claims.says(KILOMETRES)
      ? "km"
      : (all[0]?.item.effort?.unit ?? "km");
  const describe = ({ item, date }: Entry) => {
    const { metres, seconds } = item.effort ?? {};
    const size = [
      metres ? distance(metres, unit) : "",
      seconds ? `${metres ? "in " : ""}${measureText("s", seconds)}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `${quote(nameOf({ item } as Entry), 80)}${size ? `, ${size}` : ""}, ${onDay(date?.day as string, today)}`;
  };
  const latest = found[0] as Entry;
  if (period && !latest)
    return result(
      "fact",
      `Health has no ${noun} ${period.label}. The latest was ${describe(all[0] as Entry)}.`,
      [all[0] as Entry],
      understood,
    );
  const pace = ({ item }: Entry) => {
    const { metres, seconds } = item.effort ?? {};
    return metres && seconds ? metres / seconds : undefined;
  };
  const order = (
    [
      [/\b(?:longest|furthest|farthest)\b/gu, "longest", ({ item }) => item.effort?.metres],
      [/\bshortest\b/gu, "shortest", ({ item }) => -(item.effort?.metres ?? Number.NaN)],
      [/\b(?:fastest|quickest)\b/gu, "fastest", pace],
      [/\bslowest\b/gu, "slowest", (entry) => -(pace(entry) ?? Number.NaN)],
    ] as readonly (readonly [RegExp, string, (entry: Entry) => number | undefined])[]
  ).find(([pattern]) => claims.says(pattern));
  if (order) {
    const [, label, score] = order;
    const [best] = found
      .flatMap((entry) => {
        const value = score(entry);
        return value === undefined || Number.isNaN(value) ? [] : [{ entry, value }];
      })
      .sort((a, b) => b.value - a.value);
    return best
      ? result(
          "fact",
          `Your ${label} ${noun}${period ? ` ${period.label}` : " in Health"} was ${describe(best.entry)}.`,
          [best.entry],
          understood,
        )
      : undefined;
  }
  const only = /\b(?:last|latest|most recent)\b/u.test(reading.text);
  claims.says(/\b(?:last|latest|most recent)\b/gu);
  const counts = claims.says(/\bhow (?:many(?: times)?|often)\b/gu);
  const total = claims.says(
    /\b(?:how (?:far|long|much)|how many (?:km|miles|kilomet(?:er|re)s)|km|distance|total)\b/gu,
  );
  const when = /\bwhen\b/u.test(full) && !counts;
  if (!only && when && period && found.length > 1) {
    return result(
      "list",
      `Health has ${amountOf(found.length, noun)} ${period.label}. ${listed(found.map(describe), 12)}.`,
      found,
      understood,
    );
  }
  if ((found.length === 1 && !!period) || only || (!counts && !total && !period) || when)
    return result(
      "fact",
      only || !period
        ? `Your last ${noun} was ${describe(latest)}.`
        : `Health has one ${noun} ${period.label}: ${describe(latest)}.`,
      [latest],
      understood,
    );
  const metres = found.reduce((sum, { item }) => sum + (item.effort?.metres ?? 0), 0);
  const seconds = found.reduce((sum, { item }) => sum + (item.effort?.seconds ?? 0), 0);
  const size = [metres ? distance(metres, unit) : "", seconds ? measureText("s", seconds) : ""]
    .filter(Boolean)
    .join(" in ");
  return result(
    "total",
    `Health has ${amountOf(found.length, noun)}${period ? ` ${period.label}` : ""}${size ? `, ${size} in all` : ""}. The latest: ${describe(latest)}.`,
    found,
    understood,
  );
};

const RECORDS = stemmed("health medical record records data information app list details");
/** "What's in my health records?": what there is of each kind. */
export const overview: Answerer = (context) => {
  const { full, subject } = context.reading;
  if (
    !/\b(?:health|medical) (?:records?|data|information|details)\b|\b(?:in|about) (?:my )?health\W*$/u.test(
      full,
    ) ||
    ELSEWHERE.test(full) ||
    subject.some((term) => !RECORDS.has(term))
  )
    return undefined;
  const names = (type: Type, one: string) => {
    const entries = ofType(context, type);
    return entries.length
      ? [`${amountOf(entries.length, one)} (${listed(entries.map(nameOf), 5)})`]
      : [];
  };
  const measured = ofType(context, "reading");
  const workouts = ofType(context, "workout");
  const parts = [
    ...names("medication", "medication"),
    ...names("condition", "condition"),
    ...names("immunisation", "immunisation"),
    ...(workouts.length ? [amountOf(workouts.length, "workout")] : []),
    ...(measured.length ? [`readings of ${join(measured.map(nameOf)).toLowerCase()}`] : []),
  ];
  if (!parts.length) return undefined;
  context.claims.says(
    /\b(?:health|medical|records?|data|information|details|app|list|how many|have|about|in)\b/gu,
  );
  return result(
    "list",
    `Health has ${parts.join("; ")}.`,
    [
      ...ofType(context, "medication"),
      ...ofType(context, "condition"),
      ...ofType(context, "immunisation"),
      ...measured,
    ],
    "Everything in Health",
  );
};
