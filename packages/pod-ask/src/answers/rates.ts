// AUTHORED-BY Claude Opus 5.6
/** Payments seen together: averages, each month by itself, who is paid most and what is regular. */
import {
  addDays,
  daysBetween,
  endOfMonth,
  longDay,
  monthName,
  onDay,
  startOfMonth,
  startOfWeek,
} from "../calendar.js";
import { type Entry, fact } from "../corpus.js";
import { measured } from "../measures.js";
import type { Period } from "../period.js";
import { amountOf, clean, join, listed, money, quote, result, titleOf } from "../phrases.js";
import { stem, stemmed, stems } from "../words.js";
import {
  type Answerer,
  about,
  type Context,
  during,
  having,
  inPeriod,
  REPEATED,
} from "./common.js";
import {
  cameIn,
  isTransfer,
  MONEY_WORDS,
  payments,
  pick,
  say,
  totals,
  value,
  wholeOf,
  written,
} from "./money.js";
import { ended, LIMIT, linesOf, rowOf } from "./passage.js";

const PAYING =
  /\b(?:spen[dt]|spending|pay|pays|paid|costs?|bills?|payments?|purchases?|expenses?|shop|outgoings)\b/u;
const EARNING = /\b(?:earn\w*|income|salary|wages|get paid|receive\w*)\b/u;
/** "My average monthly pay" is wages, and "what I pay" is not. */
const WAGES =
  /\b(?:salary|salaries|wages?)\b|\bget paid\b|\bmy (?:(?:average|typical|usual|normal|mean|weekly|monthly) )+pay\b/u;
const AVERAGE = /\b(?:on average|averages?|typical(?:ly)?|usual(?:ly)?|normal(?:ly)?|mean)\b/gu;
const UNIT =
  /\b(?:(?:a|an|per|each|every|by) (day|week|month)|(dai|week|month)ly|(month|week) by (?:month|week))\b/gu;
const RATE_WORDS = stemmed(
  "average averages typical typically usual usually normal normally mean daily weekly monthly day week month each every per shop bill cost",
);

const outgoing = ({ corpus }: Context, income = false) =>
  corpus.entries.filter(
    (entry) =>
      entry.item.kind === "transaction" &&
      entry.item.amount &&
      entry.date &&
      !isTransfer(entry) &&
      (income ? cameIn(entry, corpus) : value(entry) <= 0),
  );
const dayOf = (entry: Entry) => entry.date?.day as string;
const PAID_BY = /\bpaid\b.*\b(?:back|by|from)\b/u;
const wagesOf = (entries: readonly Entry[]) =>
  entries.filter(({ item }) => /\b(?:salary|wages?|pay)\b/iu.test(item.group ?? ""));
/** What came back from those who were paid, said beside a total that doesn't take it off. */
function refunds(context: Context, paid: readonly Entry[], period: Period | undefined): Entry[] {
  const names = new Set(paid.map(({ item }) => item.title));
  return outgoing(context, true).filter(
    (entry) => names.has(entry.item.title) && (!period || inPeriod(entry.date, period)),
  );
}
const returned = (entries: readonly Entry[]) =>
  entries.length ? ` You also got ${written(totals(entries))} back.` : "";
/** The currency that all of them are in. */
function oneCurrency(entries: readonly Entry[]): string | undefined {
  const all = new Set(entries.map(({ item }) => item.amount?.currency ?? ""));
  return all.size === 1 ? [...all][0] : undefined;
}
const sum = (entries: readonly Entry[]) => [...totals(entries).values()][0] ?? 0;

/** Whole months, or weeks from Monday, that the payments in the pod cover. */
function wholes(unit: "week" | "month", from: string, to: string): [from: string, to: string][] {
  const found: [string, string][] = [];
  let start = unit === "month" ? startOfMonth(from) : startOfWeek(from);
  // Payments that begin on the second or third of a month still cover it.
  if (daysBetween(start, from) > (unit === "month" ? 2 : 0))
    start = unit === "month" ? startOfMonth(from, 1) : addDays(start, 7);
  for (;;) {
    const end = unit === "month" ? endOfMonth(start) : addDays(start, 6);
    if (end > to) return found;
    found.push([start, end]);
    start = addDays(end, 1);
  }
}

/** "What do I spend on groceries a month?", "What is my average electricity bill?" */
export const averages: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  const average = full.search(AVERAGE) >= 0;
  const [, one, two, three] = [...full.matchAll(UNIT)][0] ?? [];
  const named = one ?? three ?? (two === "dai" ? "day" : two);
  const wages = WAGES.test(full);
  const income = wages || EARNING.test(full);
  if (
    REPEATED.test(full) ||
    // What somebody in particular paid is not the salary.
    PAID_BY.test(full) ||
    (wages && reading.mentions.length > 0) ||
    !(average || named) ||
    !(PAYING.test(full) || income) ||
    /\b(?:most|least|biggest|largest|budgets?|how (?:many|often)|when|who|where)\b/u.test(full) ||
    reading.kind?.kinds.some((kind) => kind !== "transaction")
  )
    return undefined;
  const all = wages ? wagesOf(outgoing(context, true)) : outgoing(context, income);
  const terms = reading.subject.filter(
    (term) =>
      !RATE_WORDS.has(term) &&
      !MONEY_WORDS.has(term) &&
      !(income && /^(?:salar|wage|pay)/u.test(term)),
  );
  const { matches, filedAs, category } = pick(context, terms, all);
  const { today } = corpus.calendar;
  const start = all.map(dayOf).sort()[0];
  if (!matches.length || !start) return undefined;
  const from = period?.from && period.from > start ? period.from : start;
  const until = addDays(today, -1);
  const currency = oneCurrency(matches);
  if (!currency) return undefined;
  claims.says(AVERAGE);
  claims.says(UNIT);
  claims.says(
    new RegExp(`${PAYING.source}|${EARNING.source}|\\b(?:how much|money|total)\\b`, "gu"),
  );
  claims.terms(terms);
  claims.period();
  const did = income ? "received" : "spent";
  const on = `${wages ? " in pay" : ""}${terms.length ? ` ${income ? "from" : "on"} ${filedAs}` : ""}`;
  const byMonth = /\b(?:each|every|by|(?:month|week) by) (?:month|week)\b/u.test(full) && !average;
  if (byMonth && named === "month") {
    const last = period?.to && period.to < today ? period.to : today;
    const months: Entry[][] = [];
    for (let month = startOfMonth(from); month <= last; month = startOfMonth(month, 1))
      months.push(
        matches.filter(
          (entry) =>
            startOfMonth(dayOf(entry)) === month &&
            dayOf(entry) <= last &&
            (!period || inPeriod(entry.date, period)),
        ),
      );
    const shown = months.slice(-12);
    if (!shown.flat().length) return undefined;
    const first = startOfMonth(last, 1 - shown.length);
    const parts = shown.map((entries, at) => {
      const month = startOfMonth(first, at);
      return `${money(sum(entries), currency)} in ${monthName(month)}${month === startOfMonth(today) ? " so far" : ""}`;
    });
    return result(
      "list",
      `You ${did}${on}${say(period)}: ${listed(parts, 12)}.${income ? "" : returned(refunds(context, shown.flat(), period))}`,
      shown.flat().reverse(),
      `${income ? "Money received" : "Spending"}${category ? ` in ${category}` : on} by month${during(period)}`,
    );
  }
  // "What do I usually pay for electricity?" asks about one payment, and "spend" about a month.
  const each =
    !named && /\b(?:bills?|payments?|purchases?|shop|pay|paid|costs?)\b/u.test(full) && !income;
  const within = matches.filter((entry) => !period || inPeriod(entry.date, period));
  if (each) {
    if (!within.length) return undefined;
    const mean = Math.round((sum(within) / within.length) * 100) / 100;
    const since = within.map(dayOf).sort()[0] as string;
    return measured(
      result(
        "total",
        `On average you paid ${money(mean, currency)} a time${terms.length ? ` for ${filedAs}` : ""}: ${money(sum(within), currency)} in ${amountOf(within.length, "payment")}${period ? say(period) : ` since ${longDay(since, today)}`}.${returned(refunds(context, within, period))}`,
        [...within].sort((a, b) => dayOf(b).localeCompare(dayOf(a))),
        `The average payment${terms.length ? ` for ${filedAs}` : ""}${during(period)}`,
      ),
      { amount: mean, currency, exact: true },
    );
  }
  const unit = (named ?? "month") as "day" | "week" | "month";
  const to = period?.to && period.to < until ? period.to : until;
  if (to < from) return undefined;
  const spans: [string, string][] = unit === "day" ? [[from, to]] : wholes(unit, from, to);
  const [low] = spans[0] ?? [];
  const high = spans.at(-1)?.[1];
  if (!low || !high) return undefined;
  const counted = matches.filter((entry) => dayOf(entry) >= low && dayOf(entry) <= high);
  // Nothing in the whole months is not an average of nothing: there are payments outside them.
  if (!counted.length) return undefined;
  const amount = unit === "day" ? daysBetween(low, high) + 1 : spans.length;
  const mean = Math.round((sum(counted) / amount) * 100) / 100;
  const range =
    unit === "month"
      ? amount === 1
        ? `in ${monthName(low)}${period ? "" : ", the only whole month in your pod"}`
        : `from ${monthName(low)} to ${monthName(high)}`
      : `from ${longDay(low, today)} to ${longDay(high, today)}`;
  return measured(
    result(
      "total",
      `On average you ${did} ${money(mean, currency)} a ${unit}${on}: ${money(sum(counted), currency)} in ${amountOf(amount, `${unit === "day" ? "" : "whole "}${unit}`)}, ${range}.${income ? "" : returned(refunds(context, counted, { from: low, to: high, label: "" }))}`,
      [...counted].sort((a, b) => dayOf(b).localeCompare(dayOf(a))),
      `The average ${unit === "day" ? "day" : unit}'s ${income ? "income" : "spending"}${on}${during(period)}`,
    ),
    { amount: mean, currency, exact: true },
  );
};

const payee = (entry: Entry) => titleOf(entry.item);
function grouped(entries: readonly Entry[]): [name: string, entries: Entry[]][] {
  const groups = new Map<string, Entry[]>();
  for (const entry of [...entries].sort((a, b) => dayOf(b).localeCompare(dayOf(a))))
    groups.set(payee(entry), [...(groups.get(payee(entry)) ?? []), entry]);
  return [...groups];
}

const BILLS =
  /\b(?:rent|mortgage|tax|utilities|phone|broadband|insurance|subscriptions?|bills?|loans?)\b/iu;
const WHERE_MOST =
  /\b(?:which|what) (?:shops?|stores?|places?|merchants?|company|companies|business(?:es)?|cafes?|restaurants?|supermarkets?)\b.*\b(?:spen[dt]|spending|pay|paid)\b.*\b(?:most|more)\b|\bwhere (?:do|did|have|am) i (?:been )?(?:spen[dt]|spending) (?:the )?(?:most|more)\b|\bwho (?:do|did|have) i (?:pay|paid|spen[dt]) (?:the )?most\b|\bwhat are my (?:biggest|largest|highest|top)\b.*\b(?:expenses|payments|bills|costs|purchases|outgoings)\b/u;
/** "Which shop do I spend the most at?" adds up what went to each of them. */
export const topPayees: Answerer = (context) => {
  const { reading, claims } = context;
  const { full, period } = reading;
  if (!WHERE_MOST.test(full)) return undefined;
  const drop = stemmed(
    "shop store place merchant company companies business businesses expense payment bill cost purchase outgoing outgoings",
  );
  const terms = reading.subject.filter((term) => !drop.has(term) && !MONEY_WORDS.has(term));
  const { matches, filedAs } = pick(context, terms, outgoing(context));
  // Rent and tax are not paid in a shop.
  const shops = /\b(?:shops?|stores?|cafes?|restaurants?|supermarkets?)\b/u.test(full);
  const chosen = matches.filter(
    (entry) =>
      (!period || inPeriod(entry.date, period)) && !(shops && BILLS.test(entry.item.group ?? "")),
  );
  const currency = oneCurrency(chosen);
  if (!currency) return undefined;
  claims.says(new RegExp(WHERE_MOST.source, "gu"));
  claims.terms(terms);
  claims.period();
  const ranked = grouped(chosen).sort((a, b) => sum(b[1]) - sum(a[1]));
  const first = ranked[0] as (typeof ranked)[number];
  const rest = ranked.slice(1);
  const { today } = context.corpus.calendar;
  const since = chosen.map(dayOf).sort()[0] as string;
  return result(
    "total",
    `You spent the most${terms.length ? ` on ${filedAs}` : ""} at ${quote(first[0], 80)}${period ? say(period) : ` since ${longDay(since, today)}`}: ${written(totals(first[1]))} in ${amountOf(first[1].length, "payment")}.${
      rest.length
        ? ` Next: ${listed(
            rest
              .slice(0, 3)
              .map(([name, entries]) => `${quote(name, 80)}, ${written(totals(entries))}`),
          )}.`
        : ""
    }${returned(refunds(context, first[1], period))}`,
    first[1],
    `Spending by who was paid${terms.length ? ` for ${filedAs}` : ""}${during(period)}`,
  );
};

/** "Which subscriptions do I have?" names each of them once, with what it last cost. */
export const regulars: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  if (
    period ||
    !/^(?:what|which) .*\b(?:do i (?:have|pay(?: for)?)|am i paying(?: for)?|have i got)\b|^(?:what are|list|show me) (?:all )?my (?:monthly |regular )?\w+\W*$/u.test(
      full,
    ) ||
    /\b(?:budget\w*|how much|most|biggest|last|total|average)\b/u.test(full)
  )
    return undefined;
  const often = /\bmy (?:monthly|regular) /u.test(full);
  const terms = reading.subject.filter(
    (term) => !["pay", "money", ...(often ? ["monthly", "regular"] : [])].includes(term),
  );
  if (!terms.length) return undefined;
  const { matches, category } = pick(context, terms, outgoing(context));
  if (!category || !matches.length) return undefined;
  // Only what was paid again within some five weeks is known to be monthly.
  const names = grouped(matches).filter(([, paid]) => {
    const days = paid.map(dayOf).sort();
    return (
      !often ||
      days.some((day, at) => {
        const gap = daysBetween(days[at - 1] ?? day, day);
        return gap > 20 && gap <= 36;
      })
    );
  });
  if (!names.length || names.length > 12) return undefined;
  claims.says(/\bmy (?:monthly|regular)\b/gu);
  claims.says(/\b(?:pay(?:ing)?|have|got|list|show)\b/gu);
  claims.terms(terms);
  const { today } = corpus.calendar;
  return result(
    "list",
    `Your payments for ${category.toLowerCase()} went to ${amountOf(names.length, "name")}: ${listed(
      names.map(
        ([name, [last]]) =>
          `${quote(name, 80)}, ${written(totals([last as Entry]))} ${onDay(dayOf(last as Entry), today)}`,
      ),
      12,
    )}.`,
    names.map(([, [last]]) => last as Entry),
    `Who is paid for ${category.toLowerCase()}`,
  );
};

/** "When is my rent due?": no date is saved, but the days that it was paid on are. */
export const billDay: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  const paidMe =
    /\bwhen (?:do|did|was|will|am) i (?:next |last )?(?:get |be )?paid\b(?! for)/u.test(full);
  const due =
    /\bwhen (?:is|are|does|do) (?:my|our|the|i (?:have to |need to )?pay)\b.*\b(?:due|paid|pay|go out|come out|leave|taken|bill|rent)\b/u.test(
      full,
    );
  const whether =
    /^(?:did (?:i|we) get|(?:have|had) (?:i|we) (?:been|got(?:ten)?)|was i|were we) paid\b(?! for)/u.test(
      full,
    );
  if ((period && !whether) || !(paidMe || due || whether)) return undefined;
  // "Did I get paid by Dana?" is not about the salary.
  if ((paidMe || whether) && (reading.mentions.length || PAID_BY.test(full))) {
    const { mentions } = reading;
    if (mentions.length !== 1 || !/\bpaid (?:back )?(?:by|from) (?:\S+ ?){1,3}$/u.test(full))
      return undefined;
    const names = mentions[0]?.stems ?? [];
    const [last] = payments(outgoing(context, true))
      .filter((entry) => names.every((name) => stems(entry.item.title).includes(name)))
      .sort((a, b) => dayOf(b).localeCompare(dayOf(a)));
    if (!last) return undefined;
    claims.period();
    claims.terms(names);
    claims.says(/\b(?:get|got|been|when|paid|back|last|by|from)\b/gu);
    return result(
      "fact",
      `${whether ? "Yes. " : ""}You last got ${written(totals([last]))} ${onDay(dayOf(last), corpus.calendar.today)}: ${quote(titleOf(last.item), 80)}.`,
      [last],
      `Payments from ${quote(titleOf(last.item), 80)}`,
    );
  }
  const drop = stemmed("due pay paid bill payment go come out leave taken next last");
  const terms = reading.subject.filter((term) => !drop.has(term));
  const mine = paidMe || whether;
  if (!mine && !terms.length) return undefined;
  const all = outgoing(context, mine);
  const { matches, filedAs } = pick(context, terms, all);
  const wages = terms.length ? [] : wagesOf(matches);
  const paid = (mine && wages.length ? wages : matches)
    .filter(({ date }) => !period || inPeriod(date, period))
    .sort((a, b) => dayOf(b).localeCompare(dayOf(a)));
  if (whether && period && !paid.length && wages.length) {
    claims.period();
    return result(
      "not-found",
      `No pay came in${say(period)}.`,
      [],
      `Pay received${during(period)}`,
    );
  }
  const [found, ...before] = paid;
  const last = found && mine ? wholeOf(found, corpus) : found;
  if (!last) return undefined;
  claims.period();
  claims.terms([...terms, ...drop]);
  claims.says(/\b(?:get|got|been|when|due|paid|pay|next|last|need|have|go|come|out|leave)\b/gu);
  const { today } = corpus.calendar;
  const at = Number(dayOf(last).slice(8));
  const same =
    before.length >= 2 && before.slice(0, 2).every((entry) => Number(dayOf(entry).slice(8)) === at);
  // A contract or a letter may say it: "Rent £485 a month, due on the 1st".
  const agreed = mine
    ? undefined
    : [...corpus.entries].sort(contractFirst).flatMap((entry) => {
        if (!["document", "note"].includes(entry.item.kind)) return [];
        const line = linesOf(entry).find(
          (one) =>
            /\bdue\b|\bpaid on\b|\bpayable\b/iu.test(one) &&
            !/\b(?:was|were|used to)\b/iu.test(one) &&
            /\d/u.test(one) &&
            terms.every((term) => stems(one).includes(term)),
        );
        return line ? [ended(`${quote(titleOf(entry.item), 80)} says: ${quote(line, 200)}`)] : [];
      })[0];
  const asksNext = /\bnext\b|\b(?:do|will|am) i\b/u.test(full);
  const text = mine
    ? `${whether ? "Yes. " : ""}You were ${whether && period ? "" : "last "}paid ${onDay(dayOf(last), today)}: ${written(totals([last]))}, ${quote(titleOf(last.item), 80)}.`
    : `${agreed ? `${agreed} You` : `Your pod doesn't say when ${filedAs} is due. You`} last paid it ${onDay(dayOf(last), today)}: ${written(totals([last]))}, ${quote(titleOf(last.item), 80)}.`;
  return result(
    "fact",
    `${text}${same ? ` The two before that were also on day ${at} of the month.` : ""}${paidMe && asksNext ? " Your pod doesn't say when the next one is." : ""}`,
    paid,
    mine ? "When you were last paid" : `When ${filedAs} was last paid`,
  );
};

/** A contract says more than a note, and a new one more than an old one. */
const contractFirst = (a: Entry, b: Entry) =>
  Number(b.item.kind === "document") - Number(a.item.kind === "document") ||
  (b.date?.at ?? 0) - (a.date?.at ?? 0);

const OWING = /\bow(?:e|es|ed|ing)\b/gu;
/** "What does Maya owe me?" is in a table that has a column for what is left to pay. */
export const owing: Answerer = ({ corpus, reading, claims }) => {
  const { full, mentions, period } = reading;
  if (full.search(OWING) < 0 || period) return undefined;
  const mine = /\b(?:do|did|must|should) (?:i|we)\b.*\bow|\b(?:i|we) (?:still )?owe\b/u.test(full);
  const own = corpus.owner?.split(" ")[0] ?? "";
  const names = mine
    ? [own]
    : mentions.map(({ people, said }) => people[0]?.name.split(" ")[0] ?? said);
  const drop = stemmed("owe owes owed owing still money settle");
  const others = reading.terms.filter(
    (term) => !drop.has(term) && !/^(?:mr|mrs|ms|dr|miss)$/u.test(term),
  );
  const everybody = !mentions.length && !mine;
  const rows = having(corpus, others, ["sheet"]).flatMap(({ entry }) => {
    let heading = "";
    const lines: string[] = [];
    for (const line of linesOf(entry)) {
      const name = /^([^,:]{1,60}), [^,:]{1,60}: /u.exec(line)?.[1]?.toLowerCase();
      if (!name) {
        // The rows of a table follow its name.
        if (!lines.length) heading = line;
        else break;
      } else if (
        /, (?:still )?(?:to pay|owe[sd]?|owing|left to pay)\b/iu.test(line) &&
        (everybody || names.some((wanted) => wanted && name.split(" ")[0] === wanted.toLowerCase()))
      )
        lines.push(rowOf(line));
    }
    return lines.length ? [{ entry, heading, lines }] : [];
  });
  const [first] = rows;
  if (!first) return undefined;
  claims.says(OWING);
  claims.says(/\b(?:still|me|us|money|anyone|anybody|who|need|settle)\b/gu);
  claims.terms([...others, ...mentions.flatMap(({ stems }) => stems)]);
  return result(
    "excerpt",
    `${quote(titleOf(first.entry.item))} says${first.heading ? `, under ${quote(first.heading, 80)}` : ""}: ${quote(first.lines.join("; "), LIMIT)}.`,
    rows.map(({ entry }) => entry),
    `What ${mine ? "you owe" : everybody ? "is owed" : `${join(names.map((name) => clean(name, 40)))} owes`}${about(reading, others)}`,
  );
};

/** "How much did I put into savings?" adds up the transfers that arrived in that account. */
export const moved: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  const saving = /\bhow much (?:have|did) i (?:managed? to )?saved?\b/u.test(full);
  if (
    !saving &&
    !/\bhow much\b.*\b(?:transfer(?:red)?|put|move|moved)\b.*\b(?:to|into|in|aside)\b/u.test(full)
  )
    return undefined;
  const arrived = corpus.entries.filter(
    (entry) =>
      isTransfer(entry) && !!entry.date && value(entry) > 0 && !!fact(entry.item, "account"),
  );
  const drop = stemmed("transfer transferred put move moved money account aside");
  const terms = saving ? [stem("savings")] : reading.subject.filter((term) => !drop.has(term));
  const accounts = [
    ...new Set(arrived.map(({ item }) => fact(item, "account")?.value as string)),
  ].filter((name) => terms.length > 0 && terms.every((term) => stems(name).includes(term)));
  const [account] = accounts;
  if (!account || accounts.length > 1) return undefined;
  const into = arrived.filter(
    (entry) =>
      fact(entry.item, "account")?.value === account && (!period || inPeriod(entry.date, period)),
  );
  claims.terms([...drop, ...terms]);
  claims.says(/\b(?:put|move|moved|managed?|saved?)\b/gu);
  claims.period();
  const name = quote(account, 60);
  const understood = `Transfers into ${name}${during(period)}`;
  if (!into.length)
    return result(
      "not-found",
      `No transfer into ${name}${say(period)} is in your pod.`,
      [],
      understood,
    );
  const since = into.map(dayOf).sort()[0] as string;
  const out = corpus.entries.filter(
    (entry) =>
      isTransfer(entry) &&
      value(entry) < 0 &&
      fact(entry.item, "account")?.value === account &&
      !!entry.date &&
      (!period || inPeriod(entry.date, period)),
  );
  return result(
    "total",
    `You moved ${written(totals(into))} into ${name}${period ? say(period) : ` since ${longDay(since, corpus.calendar.today)}`}, in ${amountOf(into.length, "transfer")}.${out.length ? ` You also moved ${written(totals(out))} out of it.` : ""}`,
    [...into, ...out].sort((a, b) => dayOf(b).localeCompare(dayOf(a))),
    understood,
  );
};

/** "What day did I spend the most in December?", and which month. */
export const topDay: Answerer = (context) => {
  const { reading, claims } = context;
  const { full, period } = reading;
  const [, unit] =
    /\b(?:what|which) (day|month) (?:did|do|have) i spen[dt] (?:the )?most\b/u.exec(full) ??
    /\b(?:what|which) (day|month) (?:is|was) (?:my |our |the )?(?:biggest|dearest|most expensive|highest)\b/u.exec(
      full,
    ) ??
    [];
  if (!unit) return undefined;
  const terms = reading.subject.filter(
    (term) =>
      term !== unit && !MONEY_WORDS.has(term) && !["biggest", "dearest", "highest"].includes(term),
  );
  const { matches, filedAs } = pick(context, terms, outgoing(context));
  const chosen = matches.filter((entry) => !period || inPeriod(entry.date, period));
  if (!oneCurrency(chosen)) return undefined;
  claims.says(/\b(?:day|month|spen[dt]|most|biggest|dearest|expensive|highest)\b/gu);
  claims.terms(terms);
  claims.period();
  const days = new Map<string, Entry[]>();
  for (const entry of chosen) {
    const at = unit === "month" ? startOfMonth(dayOf(entry)) : dayOf(entry);
    days.set(at, [...(days.get(at) ?? []), entry]);
  }
  const [[day, entries]] = [...days].sort((a, b) => sum(b[1]) - sum(a[1])) as [[string, Entry[]]];
  const { today } = context.corpus.calendar;
  const ranked = [...entries].sort((a, b) => value(a) - value(b));
  return result(
    "fact",
    `You spent the most${terms.length ? ` on ${filedAs}` : ""} ${unit === "month" ? `in ${monthName(day)}` : onDay(day, today)}: ${written(totals(entries))} in ${amountOf(entries.length, "payment")}. The biggest: ${listed(
      ranked.slice(0, 3).map((entry) => `${quote(payee(entry), 80)}, ${written(totals([entry]))}`),
    )}.${returned(refunds(context, entries, period))}`,
    ranked,
    `The ${unit} with the most spending${terms.length ? ` on ${filedAs}` : ""}${during(period)}`,
  );
};
