// AUTHORED-BY Claude Opus 5.6
/**
 * What Health has: medications, conditions, immunisations, readings and workouts. An answer says
 * what is recorded and when. It never says whether a reading is good, or what to take.
 */
import { addDays, clockText, dateText, longDay, onDay } from "../calendar.js";
import { type Entry, fact } from "../corpus.js";
import type { PodAnswer, PodReadings } from "../items.js";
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

type Type = "medication" | "condition" | "immunisation" | "reading" | "workout";
const ofType = ({ corpus }: Context, type: Type) =>
  corpus.entries.filter(
    ({ item }) => item.kind === "health" && fact(item, "type")?.value.toLowerCase() === type,
  );
/** What somebody wrote, sent, bought or has booked is not what Health recorded. */
const ELSEWHERE =
  /\b(?:say|says|said|tell|told|wrote|write|emails?|emailed|messages?|texts?|texted|buy|bought|cost|costs|spen[dt]|spending|pay|paid|appointments?|booked|book|collect|order|ordered|tasks?|notes?|journal|recipes?|who|where)\b/u;
const OWN = /\b(?:i|my|me|am i)\b/u;
const nameOf = ({ item }: Entry) => clean(item.title, 80);

/** The words of the subject that are not among `drop`, and the entries whose name has any. */
function named(context: Context, entries: readonly Entry[], drop: ReadonlySet<string>) {
  const terms = context.reading.subject.filter((term) => !drop.has(term));
  const best = Math.max(0, ...entries.map(({ title }) => terms.filter((t) => title.has(t)).length));
  const called = best
    ? entries.filter(({ title }) => terms.filter((term) => title.has(term)).length === best)
    : [];
  // "Vitamin D" and not "Vitamin B12", though a letter on its own is no word to search for.
  const said = ` ${words(context.reading.full).join(" ")} `;
  const exact = called.filter(({ item }) =>
    said.includes(` ${words(normalise(item.title)).join(" ")} `),
  );
  return { terms, called: exact.length ? exact : called };
}
/** Those that have every word somewhere: "for hay fever" is in the note of a medication. */
const mentioning = ({ corpus }: Context, entries: readonly Entry[], terms: readonly string[]) =>
  terms.length ? entries.filter((entry) => corpus.relevance(entry, terms).all) : [];

const MEDICINE =
  /\b(?:medications?|medicines?|meds|medicated|tablets?|pills?|supplements?|prescriptions?|prescribed|doses?|dosage)\b/gu;
const TAKING = /\b(?:tak(?:e|es|en|ing)|took|due|having|on|miss|missed|skip|skipped)\b/u;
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
/** "Do I take aspirin?", when nothing in the pod is called that. */
function unknown(
  { reading, corpus, claims }: Context,
  all: readonly Entry[],
  terms: readonly string[],
): PodAnswer | undefined {
  const [term] = terms;
  if (
    !term ||
    terms.length > 1 ||
    corpus.knows(term) ||
    // "Do I take the train?" is not about medicine.
    !/\b(?:do|am) i (?:still )?(?:take|taking|on)(?: any)? (?!(?:the|a|an|my|part|care)\b)[\p{L}-]+(?: \p{L}+)?\W*$/u.test(
      reading.full,
    )
  )
    return undefined;
  claims.terms(terms);
  claims.says(MEDICINE);
  claims.says(/\b(?:still|take|taking|any)\b/gu);
  return result(
    "fact",
    `Health has no medication called ${quote(typed(reading, terms), 60)}. It has ${listed(all.map(nameOf), 6)}.`,
    all,
    "Medication in Health",
  );
}
export const medicines: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  const all = ofType(context, "medication");
  if (!all.length || ELSEWHERE.test(full)) return undefined;
  const generic = full.search(MEDICINE) >= 0;
  const { terms, called } = named(context, all, MEDICINE_WORDS);
  const noted = mentioning(context, all, terms);
  if (
    !generic &&
    !(
      !terms.length &&
      /\bwhat (?:do|should) i (?:need to |have to )?take (?:at|before|in|with|every|each|today|tonight)\b/u.test(
        full,
      )
    ) &&
    !(called.length && TAKING.test(full)) &&
    !(noted.length && /\b(?:do|am) i (?:take|taking|on)\b.*\bfor\b/u.test(full))
  )
    return unknown(context, all, terms);
  const { calendar } = corpus;
  const { today } = calendar;
  const day = (entry: Entry, label: string) => calendar.read(fact(entry.item, label)?.value)?.day;
  const ended = (entry: Entry) => (day(entry, "ends") ?? "9999") < today;
  const about = called.length ? called : noted;
  if (terms.length && !about.length) return unknown(context, all, terms);
  const current = all.filter((entry) => !ended(entry));
  const chosen = about.length ? about : current;
  claims.says(MEDICINE);
  claims.says(
    /\b(?:tak(?:e|es|en|ing)|took|had|have|having|each|every|day|daily|regularly|currently|already|still|now|yet|due|need)\b/gu,
  );
  claims.terms(terms);
  const understood = `Medication in Health${terms.length ? `: ${join(about.map(nameOf))}` : ""}${during(period)}`;
  const one = chosen.length === 1 ? (chosen[0] as Entry) : undefined;

  const doses = chosen
    .flatMap((entry) =>
      (entry.item.doses ?? []).flatMap(({ at, taken }) => {
        const moment = calendar.read(at);
        return moment ? [{ entry, taken, moment }] : [];
      }),
    )
    .sort((a, b) => b.moment.at - a.moment.at);
  const said = ({ moment }: (typeof doses)[number]) =>
    `${onDay(moment.day, today)}${moment.time ? ` at ${clockText(moment.time)}` : ""}`;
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
    return result(
      "fact",
      `You last marked ${nameOf(last.entry)} as taken ${said(last)}.`,
      [last.entry],
      understood,
    );
  }
  if (/\b(?:have|did) i\b.*\b(?:tak(?:e|en)|took|had|miss|missed|skip|skipped)\b/u.test(full)) {
    if (/\bhow (?:many times|often)\b/u.test(full)) {
      claims.says(/\b(?:how (?:many times|often))\b/gu);
      claims.period();
      const count = doses.filter(
        ({ taken, moment }) => taken && (!period || inPeriod(moment, period)),
      );
      return result(
        "total",
        `${join(chosen.map(nameOf))} ${chosen.length === 1 ? "is" : "are"} marked as taken ${timesText(count.length)}${period ? ` ${period.label}` : ""}.`,
        chosen,
        understood,
      );
    }
    if (/\bhow many\b|\bwhen\b|\bever\b/u.test(full)) return undefined;
    claims.says(/\b(?:miss|missed|skip|skipped|today)\b/gu);
    claims.period();
    const span: Period = period ?? { from: today, to: today, label: "today" };
    const found = doses.filter(({ moment }) => inPeriod(moment, span));
    const taken = found.filter((dose) => dose.taken);
    const skipped = found.filter((dose) => !dose.taken);
    const marked = new Set(found.map(({ entry }) => entry));
    const single = span.from === span.to;
    // As needed, or once a week: nothing says that a day without it was missed.
    const missing = single
      ? chosen.filter(
          (entry) =>
            !marked.has(entry) &&
            (day(entry, "started") ?? "") <= (span.to ?? today) &&
            (entry === one || fact(entry.item, "repeats")?.value === "every day"),
        )
      : [];
    if (/\bmiss(?:ed)?\b/u.test(full) && !single) {
      const daily = chosen.filter((entry) => frequency(entry) === 0);
      const gaps = daily.flatMap((entry) => {
        const from = [span.from ?? "", day(entry, "started") ?? "", addDays(today, -59)]
          .sort()
          .at(-1) as string;
        const until = [span.to ?? today, addDays(today, -1)].sort()[0] as string;
        const days: string[] = [];
        for (let at = from; at <= until; at = addDays(at, 1)) {
          const marks = found.filter((dose) => dose.entry === entry && dose.moment.day === at);
          if (marks.length < Math.max(1, timesOf(entry).length)) days.push(at);
        }
        return days.length
          ? [
              `${nameOf(entry)} on ${listed(
                days.map((at) => longDay(at, today)),
                7,
              )}`,
            ]
          : [];
      });
      const left = skipped.length
        ? ` Marked as skipped: ${listed(
            skipped.map((dose) => `${nameOf(dose.entry)} ${said(dose)}`),
            6,
          )}.`
        : "";
      return result(
        "list",
        `${
          gaps.length
            ? `Not every daily dose is marked in Health ${span.label}: ${gaps.join("; ")}.`
            : !daily.length
              ? `${join(chosen.map(nameOf))} ${chosen.length === 1 ? "is" : "are"} not for every day, so Health can't say that a dose was missed.`
              : `Every daily dose up to yesterday is marked in Health ${span.label}.`
        }${left}`,
        chosen,
        understood,
      );
    }
    const line = (dose: (typeof doses)[number]) =>
      single && dose.moment.time
        ? `${nameOf(dose.entry)} at ${clockText(dose.moment.time)}`
        : `${nameOf(dose.entry)} ${said(dose)}`;
    const text = [
      ...(taken.length ? [`Marked as taken ${span.label}: ${listed(taken.map(line), 6)}.`] : []),
      ...(skipped.length ? [`Marked as skipped: ${listed(skipped.map(line), 6)}.`] : []),
      ...(missing.length
        ? [
            `Health has no dose of ${either(missing.map(nameOf))} marked ${found.length ? "for then" : span.label}.`,
          ]
        : []),
    ];
    if (!text.length) text.push(`Health has no dose marked ${span.label}.`);
    return result(
      "list",
      text.join(" "),
      [...new Set([...taken, ...skipped].map(({ entry }) => entry)), ...missing].concat(
        found.length || missing.length ? [] : chosen,
      ),
      understood,
    );
  }
  if (/\bwhen did i (?:start|begin|stop|finish)\b|\bhow long have i been\b/u.test(full)) {
    const stop = /\b(?:stop|finish)\b/u.test(full);
    claims.says(/\b(?:start|begin|stop|finish|been|how long)\b/gu);
    const lines = chosen.flatMap((entry) => {
      const on = day(entry, stop ? "ends" : "started");
      return on && !(stop && on > today)
        ? [`You ${stop ? "stopped" : "started"} ${nameOf(entry)} ${onDay(on, today)}.`]
        : [];
    });
    return result(
      lines.length > 1 ? "list" : "fact",
      lines.slice(0, 6).join(" ") ||
        `Health has no ${stop ? "end" : "start"} date for ${either(chosen.map(nameOf))}.`,
      chosen,
      understood,
    );
  }
  let due = chosen;
  const [part] = full.match(TIME_OF_DAY) ?? [];
  if (part) {
    const [from, to] = TIMES_OF_DAY[part] as readonly [string, string];
    claims.says(TIME_OF_DAY);
    claims.says(/\bbefore\b/gu);
    claims.period();
    due = chosen.filter((entry) => timesOf(entry).some((time) => time >= from && time <= to));
    if (!due.length)
      return result(
        "fact",
        `Health has no ${one ? `dose of ${nameOf(one)}` : "medication"} due at that time of day.`,
        chosen,
        understood,
      );
  } else if (period?.from === today || full.search(/\bnext\b|\bdue\b/u) >= 0) {
    if (period?.from === today && period.to === today) claims.period();
    const next = chosen
      .flatMap((entry) => {
        const moment = calendar.read(fact(entry.item, "next dose")?.value);
        return moment && moment.at >= calendar.now.at ? [{ entry, moment }] : [];
      })
      .sort((a, b) => a.moment.at - b.moment.at);
    const [first] = next;
    if (first && claims.says(/\bnext\b|\bdue\b/gu)) {
      const same = next.filter(({ moment }) => moment.at === first.moment.at);
      return result(
        "fact",
        `Your next dose is ${join(
          same.map(({ entry }) => {
            const dose = clean(fact(entry.item, "dose")?.value ?? "", 60);
            return `${nameOf(entry)}${dose ? ` (${dose})` : ""}`;
          }),
        )}, ${onDay(first.moment.day, today)} at ${clockText(first.moment.time as string)}.`,
        same.map(({ entry }) => entry),
        understood,
      );
    }
  }
  if (!due.length)
    return result(
      "list",
      `None of the medications in Health is current. The last one was ${nameOf(all[0] as Entry)}.`,
      all,
      understood,
    );
  claims.says(/\b(?:how (?:many|much|often)|dosage|when|times?)\b/gu);
  const single = due.length === 1 ? (due[0] as Entry) : undefined;
  if (single) {
    const how = howTaken(single);
    const over = ended(single) ? day(single, "ends") : undefined;
    const note = clean(single.item.text ?? "", 160);
    return result(
      "fact",
      over
        ? `You took ${nameOf(single)} until ${longDay(over, today)}${how ? `: ${how}` : ""}.`
        : `Health has ${nameOf(single)}${how ? `: ${how}` : ""}.${note ? ` Your note: ${quote(note)}` : ""}`,
      due,
      understood,
    );
  }
  return result(
    "list",
    `Health has ${amountOf(due.length, about.length ? "medication" : "current medication")}${part ? " due then" : ""}: ${due
      .toSorted((a, b) => frequency(a) - frequency(b))
      .slice(0, 12)
      .map((entry) => [nameOf(entry), howTaken(entry)].filter(Boolean).join(", "))
      .join("; ")}.`,
    due,
    understood,
  );
};

const CONDITION =
  /\b(?:(?:medical |health )?conditions?|diagnos\w*|illness(?:es)?|health (?:problems?|issues?)|medical problems?)\b/gu;
const CONDITION_WORDS = stemmed(
  "medical health condition conditions diagnosed diagnosis diagnoses illness illnesses problem problems issue issues develop start started begin long since",
);
export const conditions: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full } = reading;
  const all = ofType(context, "condition");
  if (!all.length || ELSEWHERE.test(full) || !/\b(?:i|my|me|medical|health)\b/u.test(full))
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
  claims.terms(terms);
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
  const { terms } = named(context, all, JAB_WORDS);
  const { today } = corpus.calendar;
  const chosen = (terms.length ? mentioning(context, all, terms) : all)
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
  ["weight", /\b(?:weigh(?:t|ed|s|ing)?(?: myself)?|heav(?:y|ier|iest)|light(?:er|est))\b/gu],
  ["blood pressure", /\b(?:blood pressure|bp|systolic|diastolic)\b/gu],
  ["heart rate", /\b(?:heart ?(?:rate|beat)|pulse|bpm)\b/gu],
  ["sleep", /\b(?:sleep|sleeping|slept|asleep)\b/gu],
  ["steps", /\b(?:steps?)\b/gu],
];
const READING_WORDS = stemmed(
  "weight weigh weighed weighing heavy heavier heaviest light lighter lightest blood pressure bp systolic diastolic heart rate heartrate heartbeat pulse bpm sleep sleeping slept asleep step steps reading readings measurement measurements vitals health stats number numbers average typical typically usual usually mean normally walk walked do did take took taken day days night nights week month hour hours daily highest lowest most least best worst longest shortest heaviest maximum minimum max min lose lost gain gained put on change changed go going gone down up trend total long record recorded",
);
interface Value {
  readonly day: string;
  readonly time?: string;
  readonly at: number;
  readonly value: number;
  readonly second?: number;
}
const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
export const readings: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, past } = reading;
  const all = ofType(context, "reading");
  if (!all.length || ELSEWHERE.test(full) || /\b(?:next|will|sleeps|appointments?)\b/u.test(full))
    return undefined;
  const { calendar } = corpus;
  const { today } = calendar;
  const { terms } = named(context, all, READING_WORDS);
  const metric = METRICS.find(
    ([title, pattern]) =>
      full.search(pattern) >= 0 && all.some(({ item }) => item.title.toLowerCase() === title),
  );
  const valuesOf = ({ item }: Entry): Value[] =>
    (item.readings?.values ?? []).flatMap(({ at, ...rest }) => {
      const moment = calendar.read(at);
      return moment ? [{ ...moment, ...rest }] : [];
    });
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
      !/\b(?:readings?|measurements?|vitals|health stats)\b|^how is my health\W*$/u.test(full)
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
  // "How much does the parcel weigh?", "the next steps for the launch", "a light lunch".
  if (
    !OWN.test(full) &&
    (terms.length || !/^(?:(?:latest|last|average) )?[\w ]{2,16}\W*$/u.test(full))
  )
    return undefined;
  if (
    title === "steps" &&
    !/\bhow many\b|\bmy\b.*\bsteps\b|\bsteps\b.*\bi\b|\bbest day\b|^(?:(?:latest|average) )?steps\W*$/u.test(
      full,
    )
  )
    return undefined;
  const entry = all.find(({ item }) => item.title.toLowerCase() === title) as Entry;
  const series = entry.item.readings;
  const values = valuesOf(entry);
  const last = values.at(-1);
  if (!series || !last) return undefined;
  claims.says(pattern);
  claims.says(
    /\b(?:how (?:much|many|long|well)|do|did|take|took|walk|walked|have|had|get|got|recorded|days?|nights?|hours?|in all|altogether)\b/gu,
  );
  claims.period();
  // The night just gone ends on the morning of the day that is now.
  const lastNight = nightly(title) && /\blast night\b/u.test(full);
  const period: Period | undefined = lastNight
    ? { from: today, to: today, label: "last night" }
    : reading.period;
  const inside = period
    ? values.filter(({ day, at, time }) => inPeriod({ day, at, ...(time ? { time } : {}) }, period))
    : values;
  const understood = `${nameOf(entry)} in Health${during(period)}`;
  const answer = (kind: PodAnswer["kind"], text: string) => result(kind, text, [entry], understood);
  /** So that "Did I do more than 10,000 steps?" gets a yes or a no. */
  const number = (found: PodAnswer, value: number) =>
    measured(found, { amount: series.unit === "s" ? value / 3600 : value, exact: true });
  const latest = `The latest is ${put(series, last)}, ${dated(entry, last)}.`;
  if (!inside.length)
    return answer(
      "fact",
      `Health has no ${title === "steps" ? "steps" : `${title} reading`} for ${(period?.label ?? "").replace(/^(?:in|on|for) /u, "")}. ${latest}`,
    );
  const final = inside.at(-1) as Value;
  const first = inside[0] as Value;
  const when = period ? ` ${period.label}` : "";

  if (/\b(?:los[et]|gain|gained|put on|chang\w*|going|gone|trend)\b/u.test(full)) {
    if (series.daily) return undefined;
    claims.says(/\b(?:los[et]|gain|gained|put on|chang\w*|going|gone|up|down|trend|any)\b/gu);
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
  if (title === "steps")
    return number(
      answer(
        "fact",
        `You took ${put(series, final)} ${onDay(final.day, today)}${final.day === today ? ", so far" : ""}.`,
      ),
      final.value,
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
];
const WORKOUT = /\b(?:workouts?|work(?:ed|ing)? out|exercis\w*)\b/gu;
const WORKOUT_WORDS = stemmed(
  "run runs ran running jog jogs jogged jogging ride rides rode riding cycle cycled cycling bike walk walks walked walking hike hikes hiked hiking workout workouts work worked working exercise exercised exercises exercising out go went far long distance time total longest furthest farthest fastest quickest slowest shortest average pace speed km kilometres miles day week month times often",
);
const kilometres = (metres: number) => measureText("km", metres / 1000);
export const workouts: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  const every = ofType(context, "workout").filter(({ date }) => date);
  if (
    !every.length ||
    ELSEWHERE.test(full) ||
    !OWN.test(full) ||
    /\b(?:next|will|should|tomorrow|plan\w*|run(?:ning|s)? (?:out|late|by|into|the|a)\b|ran (?:out|late|into|the|a)\b)/u.test(
      full,
    )
  )
    return undefined;
  const activity = ACTIVITIES.find(([, pattern]) => full.search(pattern) >= 0);
  const { today } = corpus.calendar;
  const { terms, called } = named(context, every, WORKOUT_WORDS);
  // "When did I last do the harbour loop?" names one.
  const byName =
    /\b(?:did|have) i\b.*\b(?:do|done)\b/u.test(full) &&
    called.some(({ title }) => terms.every((term) => title.has(term)));
  if (!activity && !byName && full.search(WORKOUT) < 0) return undefined;
  const all = every
    .filter(({ item }) => !activity || item.group?.toLowerCase() === activity[0])
    .filter((entry) => corpus.relevance(entry, terms).all)
    .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  if (!all.length) return undefined;
  const noun = activity?.[0] ?? "workout";
  if (activity) claims.says(activity[1]);
  claims.says(WORKOUT);
  claims.says(/\b(?:did|do|have|go|going|went|for a|how(?: often| many times)?|when|been)\b/gu);
  claims.terms(terms);
  claims.period();
  const found = all.filter(({ date }) => !period || inPeriod(date, period));
  const understood = `${capital(noun)}s in Health${terms.length ? ` about ${quote(terms.join(" "), 60)}` : ""}${during(period)}`;
  const describe = ({ item, date }: Entry) => {
    const { metres, seconds } = item.effort ?? {};
    const size = [
      metres ? kilometres(metres) : "",
      seconds ? `${metres ? "in " : ""}${measureText("s", seconds)}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `${quote(nameOf({ item } as Entry), 80)}${size ? `, ${size}` : ""}, ${onDay(date?.day as string, today)}`;
  };
  const [latest] = found;
  if (!latest)
    return result(
      "fact",
      `Health has no ${noun} ${period?.label ?? ""}. The latest was ${describe(all[0] as Entry)}.`,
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
  const total = claims.says(/\b(?:how (?:far|long|much)|distance|total)\b/gu);
  if (
    (found.length === 1 && !!period) ||
    only ||
    (!counts && !total && !period) ||
    (/\bwhen\b/u.test(full) && !counts)
  )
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
  const size = [metres ? kilometres(metres) : "", seconds ? measureText("s", seconds) : ""]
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
