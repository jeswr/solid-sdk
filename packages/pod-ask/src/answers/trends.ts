// AUTHORED-BY Claude Opus 5.6
/**
 * "Is my grocery spending going up?" and "Am I spending more than last month?". The answer is the
 * figures of whole months, or of the same number of days, so that a month that is not over never
 * looks cheap. What they mean is left to the reader.
 */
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
import { type Corpus, type Entry, fact } from "../corpus.js";
import type { PodAnswer, PodReadings } from "../items.js";
import { type Period, readPeriod } from "../period.js";
import { amountOf, join, measureText, money, result } from "../phrases.js";
import type { Reading } from "../reading.js";
import { stemmed } from "../words.js";
import { type Answerer, type Context, inPeriod } from "./common.js";
import { isTransfer, MONEY_WORDS, pick, totals, value } from "./money.js";

export const MOVING =
  /\b(?:(?:go|going|gone|went|goes|creeping|crept|been going) (?:up|down)|increas\w*|decreas\w*|ris(?:e|en|es|ing)|rose|fall(?:en|ing|s)?|fell|dropp(?:ed|ing)|drop|chang(?:e|ed|es|ing)|trends?|(?:always )?(?:the )?same (?:amount )?(?:every|each) month|stay(?:ed|ing)? the same|var(?:y|ies|ied)|getting (?:more expensive|cheaper|higher|lower))\b/gu;
const THAN =
  /\b(more|less|higher|lower|fewer|cheaper|longer)\b.*?\b(?:than|compared (?:to|with))\b/u;
const USUAL =
  /\b(?:usual|usually|normal|normally|average|before|used to|it was|i was|i did|it used to be)\b/gu;
const PAYING =
  /\b(?:spen[dt]|spending|pay|pays|paid|paying|costs?|costing|bills?|payments?|expenses?|outgoings|shopping|budget)\b/gu;
const EARNING = /\b(?:earn\w*|income|salary|wages|pay)\b/u;
const LITTLE = stemmed(
  "up down going gone went go increase increased increasing decrease decreased decreasing rise rising risen rose fall falling fallen fell drop dropped dropping change changed changing trend usual usually normal normally average used more less higher lower fewer cheaper longer than compared creeping crept shop shopping bill month week year getting expensive per each every since same stay stayed staying vary always amount",
);
const total = (entries: readonly Entry[]) => [...totals(entries).values()][0] ?? 0;
const dayOf = (entry: Entry) => entry.date?.day as string;
const between = (entries: readonly Entry[], from: string, to: string) =>
  entries.filter((entry) => dayOf(entry) >= from && dayOf(entry) <= to);
const round = (amount: number) => Math.round(amount * 100) / 100;
const mean = (values: readonly number[]) =>
  values.reduce((all, one) => all + one, 0) / values.length;
/** Less than one part in twenty is no change that anybody would notice. */
const alike = (now: number, before: number) => Math.abs(now - before) <= Math.abs(before) * 0.05;

/** The first days of the whole months from one day to another. */
function monthsBetween(from: string, to: string): string[] {
  const found: string[] = [];
  let month = startOfMonth(from);
  // Payments that begin on the second or third of a month still cover it.
  if (daysBetween(month, from) > 2) month = startOfMonth(month, 1);
  for (; endOfMonth(month) <= to; month = startOfMonth(month, 1)) found.push(month);
  return found;
}
const spanOf = (months: readonly string[]) =>
  months.length === 1
    ? monthName(months[0] as string)
    : `${monthName(months[0] as string)} to ${monthName(months.at(-1) as string)}`;

/** "Less than in October" is about the last one, though the question is about now. */
const behind = ({ full, period }: Reading, { calendar }: Corpus): Period | undefined =>
  period?.from && period.from > calendar.today && !/\b\d{4}\b/u.test(full)
    ? readPeriod(full, calendar, true).period
    : period;

/** Money that came back: from somebody who is otherwise paid, or that is called a refund. */
function refundsIn({ entries }: Corpus): ReadonlySet<Entry> {
  const moved = entries.filter(({ item }) => item.kind === "transaction" && item.amount);
  const paid = new Set(moved.flatMap((entry) => (value(entry) < 0 ? [entry.item.title] : [])));
  return new Set(
    moved.filter(
      (entry) =>
        value(entry) > 0 &&
        !isTransfer(entry) &&
        (paid.has(entry.item.title) ||
          /\b(?:refund\w*|cashback|reimburs\w*)\b/iu.test(
            `${entry.item.title} ${entry.item.group ?? ""}`,
          )),
    ),
  );
}

function spendingTrend(context: Context): PodAnswer | undefined {
  const { corpus, reading, claims } = context;
  const { full } = reading;
  const period = behind(reading, corpus);
  const { today } = corpus.calendar;
  const income =
    EARNING.test(full) && !/\b(?:i|we|my) (?:\w+ )?pay(?:ing)? (?:for|more|less)\b/u.test(full);
  const paid = corpus.entries.filter(
    (entry) =>
      entry.item.kind === "transaction" &&
      entry.item.amount &&
      entry.date &&
      dayOf(entry) <= today &&
      !isTransfer(entry) &&
      value(entry) > 0 === income,
  );
  // Money that a shop gave back is no income.
  const refunds = refundsIn(corpus);
  const all = income ? paid.filter((entry) => !refunds.has(entry)) : paid;
  const terms = reading.subject.filter((term) => !LITTLE.has(term) && !MONEY_WORDS.has(term));
  const money_ = full.search(PAYING) >= 0 || income;
  if (!all.length || (!money_ && !terms.length)) return undefined;
  const { matches, filedAs, category } = pick(context, terms, all);
  // Without a word for money, only a category of that name is about it: "Are groceries going up?"
  if (!matches.length || (!money_ && !category)) return undefined;
  const currencies = new Set(matches.map(({ item }) => item.amount?.currency ?? ""));
  if (currencies.size !== 1) return undefined;
  const [currency = ""] = currencies;
  const say = (amount: number) => money(round(amount), currency);
  // What is usual starts with the first payment of the kind that is asked about.
  const start = matches.map(dayOf).sort()[0] as string;
  const on = terms.length ? ` ${income ? "from" : "on"} ${filedAs}` : "";
  const did = income ? "received" : "spent";
  const gap = (now: number, before: number) =>
    round(now) === round(before)
      ? "the same"
      : `${say(Math.abs(round(now) - round(before)))} ${now > before ? "more" : "less"}`;
  const payees = new Set(matches.map(({ item }) => item.title));
  /** What came back in that time, which the sums leave out. */
  const returned = (from: string) => {
    const back = income
      ? []
      : [...refunds].filter(
          (entry) =>
            payees.has(entry.item.title) &&
            entry.date &&
            dayOf(entry) >= from &&
            dayOf(entry) <= today &&
            (entry.item.amount?.currency ?? "") === currency,
        );
    return back.length ? ` That leaves out ${say(total(back))} that came back.` : "";
  };
  const take = () => {
    claims.terms(terms);
    claims.says(PAYING);
    claims.says(MOVING);
    claims.says(USUAL);
    claims.says(
      /\b(?:more|less|higher|lower|fewer|cheaper|than|compared (?:to|with)|money|now|this month|this week|on average|earn\w*|income|salary|wages|per|each|every|a month|been|since)\b/gu,
    );
    claims.period();
  };
  const byDate = (entries: readonly Entry[]) =>
    [...entries].sort((a, b) => dayOf(b).localeCompare(dayOf(a)));
  const than = THAN.exec(full);
  if (than) {
    // "More this month than last month" compares two times that the question names itself.
    const named = full.slice(than.index + than[0].length);
    // "Than I did in October" names its time, and "than I did" does not.
    const usual = !period && named.search(USUAL) >= 0;
    if (!usual && !period) return undefined;
    const wantsMore = /^(?:more|higher|longer)$/u.test(than[1] as string);
    const week =
      !!period &&
      !usual &&
      period.from === startOfWeek(period.from ?? today) &&
      daysBetween(period.from, period.to ?? "") === 6;
    const begin = week ? startOfWeek(today) : startOfMonth(today);
    const days = daysBetween(begin, today);
    const now = between(matches, begin, today);
    const months = week
      ? [period?.from as string]
      : usual
        ? monthsBetween(start, addDays(startOfMonth(today), -1)).slice(-6)
        : monthsBetween(
            period?.from && period.from > start ? period.from : start,
            [period?.to ?? today, addDays(startOfMonth(today), -1)].sort()[0] as string,
          );
    if (!months.length || (week && (period?.from as string) < start)) return undefined;
    // The same number of days of each of them, or all of a month that is shorter.
    const sums = months.map((from) => {
      const last = addDays(from, days);
      return total(
        between(matches, from, !week && last > endOfMonth(from) ? endOfMonth(from) : last),
      );
    });
    const before = mean(sums);
    take();
    const amount = total(now);
    const verdict = alike(amount, before)
      ? "About the same. "
      : amount > before === wantsMore
        ? "Yes. "
        : "No. ";
    const then = week
      ? "the same days of last week"
      : months.length === 1
        ? `the same day in ${monthName(months[0] as string)}`
        : `the same day of the month from ${spanOf(months)}`;
    if (!before && !now.length)
      return result(
        "fact",
        `You ${did} nothing${on} this ${week ? "week" : "month"} so far, and had not by ${then} either.`,
        byDate(matches).slice(0, 1),
        `${income ? "Money received" : "Spending"}${on} this ${week ? "week" : "month"} so far`,
      );
    return result(
      "fact",
      `${verdict}You ${did} ${say(amount)}${on} this ${week ? "week" : "month"} so far. By ${then} it was ${say(before)}${months.length > 1 ? " on average" : ""}: ${gap(amount, before)} now.${returned(months[0] as string)}`,
      byDate([...now, ...months.flatMap((from) => between(matches, from, addDays(from, days)))]),
      `${income ? "Money received" : "Spending"}${on} this ${week ? "week" : "month"} so far, against ${week ? "last week" : spanOf(months)}`,
    );
  }
  const within = byDate(
    matches.filter((entry) => !period || inPeriod(entry.date, period)),
  ).reverse();
  const [first] = within;
  const last = within.at(-1);
  if (!first || !last) return undefined;
  const from = period?.from && period.from > start ? period.from : start;
  const months = monthsBetween(from, addDays(startOfMonth(today), -1)).slice(-12);
  // A bill comes once a month: its payments are compared, and not the months.
  const perMonth = new Map<string, number>();
  for (const entry of within) {
    const month = startOfMonth(dayOf(entry));
    perMonth.set(month, (perMonth.get(month) ?? 0) + 1);
  }
  if (terms.length && within.length > 1 && [...perMonth.values()].every((count) => count === 1)) {
    take();
    const [low, high] = [Math.abs(value(first)), Math.abs(value(last))];
    const others = within.map((entry) => Math.abs(value(entry)));
    const lead =
      high === low && others.every((amount) => amount === low)
        ? "No change"
        : high > low
          ? "Up"
          : high < low
            ? "Down"
            : "Up and down";
    return result(
      "fact",
      `${lead}. Your payments ${income ? "from" : "for"} ${filedAs} went from ${say(low)} ${onDay(dayOf(first), today)} to ${say(high)} ${onDay(dayOf(last), today)}${high === low ? "" : `: ${gap(high, low)}`}. ${within.length > 2 && lead !== "No change" ? `Between ${say(Math.min(...others))} and ${say(Math.max(...others))} in ${amountOf(within.length, "payment")}.` : ""}`.trim(),
      byDate(within),
      `Payments ${income ? "from" : "for"} ${filedAs} over time`,
    );
  }
  if (months.length < 2) return undefined;
  take();
  const sums = months.map((month) => total(between(matches, month, endOfMonth(month))));
  const half = Math.ceil(months.length / 2);
  const [early, late] = [sums.slice(0, half), sums.slice(half)];
  const [a, b] = [mean(early), mean(late)];
  const each = (part: readonly number[], names: readonly string[]) =>
    `${say(mean(part))}${part.length > 1 ? " a month" : ""} ${part.length > 1 ? "from" : "in"} ${spanOf(names)}`;
  return result(
    "fact",
    `${alike(b, a) ? "About the same" : b > a ? "Up" : "Down"}. You ${did} ${each(late, months.slice(half))}${on}, and ${each(early, months.slice(0, half))}: ${gap(b, a)}. By month: ${join(months.map((month, at) => `${say(sums[at] as number)} in ${monthName(month)}`))}.${returned(months[0] as string)}`,
    byDate(months.flatMap((month) => between(matches, month, endOfMonth(month)))),
    `${income ? "Money received" : "Spending"}${on} by whole month, ${spanOf(months)}`,
  );
}

const DAILY: readonly (readonly [title: string, pattern: RegExp, verb: string])[] = [
  ["steps", /\b(?:walk|walking|walked|steps?|moving|active)\b/gu, "took"],
  ["sleep", /\b(?:sleep|sleeping|slept|asleep)\b/gu, "slept"],
];
/** "Am I sleeping less than last month?", from the days or nights that Health has. */
function dailyTrend({ corpus, reading, claims }: Context): PodAnswer | undefined {
  const { full } = reading;
  const period = behind(reading, corpus);
  const { today } = corpus.calendar;
  const known = DAILY.find(([, pattern]) => full.search(pattern) >= 0);
  if (!known) return undefined;
  const [title, pattern, did] = known;
  const entry = corpus.entries.find(
    ({ item }) =>
      item.kind === "health" &&
      fact(item, "type")?.value === "reading" &&
      item.title.toLowerCase() === title,
  );
  const series = entry?.item.readings;
  if (!entry || !series) return undefined;
  if (
    reading.subject.some(
      (term) =>
        !LITTLE.has(term) &&
        !stemmed("walk walking walked step steps moving active sleep sleeping slept asleep").has(
          term,
        ),
    )
  )
    return undefined;
  const values = series.values.flatMap(({ at, value }) => {
    const moment = corpus.calendar.read(at);
    // Today's steps are not over yet.
    return moment && (title === "sleep" ? moment.day <= today : moment.day < today)
      ? [{ day: moment.day, value }]
      : [];
  });
  const than = THAN.exec(full);
  const usual = !period && (!than || full.slice(than.index + than[0].length).search(USUAL) >= 0);
  if (!usual && !period) return undefined;
  const thisWeek = startOfWeek(today);
  // "Have my steps dropped this week?" is against last week. Of any other time, both ends are asked.
  const inWeek = !than && period?.from === thisWeek;
  if (!than && period && !inWeek) return undefined;
  const month: Period = { from: addDays(today, -30), to: today, label: "" };
  const before: Period = usual
    ? { to: addDays(today, -31), from: addDays(today, -120), label: "in the 90 days before" }
    : inWeek
      ? { from: addDays(thisWeek, -7), to: addDays(thisWeek, -1), label: "last week" }
      : (period as Period);
  const recent =
    !usual && period?.from && daysBetween(period.from, period.to ?? today) < 10
      ? { from: thisWeek, to: today, label: "" }
      : period?.to && period.to >= startOfMonth(today, -1) && !usual
        ? { from: startOfMonth(today), to: today, label: "" }
        : month;
  const [now, then] = [recent, before].map((one) =>
    values.filter(({ day }) => inPeriod({ day, at: 0 }, one)),
  );
  if (!now?.length || !then?.length || (recent.from as string) <= (before.to ?? ""))
    return undefined;
  claims.says(pattern);
  claims.says(MOVING);
  claims.says(USUAL);
  claims.says(/\b(?:more|less|fewer|longer|than|compared (?:to|with)|this (?:week|month)|now)\b/gu);
  claims.period();
  const [a, b] = [mean(then.map(({ value }) => value)), mean(now.map(({ value }) => value))];
  const put = (found: number) => measureText((series as PodReadings).unit, found);
  const wantsMore = /^(?:more|longer|higher)$/u.test(than?.[1] ?? "");
  const verdict = alike(b, a)
    ? "About the same"
    : than
      ? b > a === wantsMore
        ? "Yes"
        : "No"
      : b > a
        ? "Up"
        : "Down";
  const unit = title === "sleep" ? "night" : "day";
  return result(
    "fact",
    `${verdict}. You ${did} ${put(b)} a ${unit} on average since ${longDay(recent.from as string, today)}, and ${put(a)} ${before.label}, from ${amountOf(now.length, unit)} and ${amountOf(then.length, unit)}.`,
    [entry],
    `${entry.item.title} in Health, over time`,
  );
}

export const trends: Answerer = (context) => {
  const { full, mentions } = context.reading;
  if (
    mentions.length ||
    !/^(?:and )?(?:is|are|am|has|have|did|do|does|how (?:has|have|is|are|did|much has|much have))\b/u.test(
      full,
    ) ||
    /\b(?:plan|plans|address|password|appointment|time of)\b/u.test(full)
  )
    return undefined;
  if (full.search(MOVING) < 0 && !THAN.test(full)) return undefined;
  return dailyTrend(context) ?? spendingTrend(context);
};
