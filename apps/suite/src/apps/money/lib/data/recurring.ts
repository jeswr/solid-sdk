// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import type { Transaction } from "@jeswr/solid-money";
import type { Recurrence } from "../forecast";
import { formatMoney, minorUnits, parseMoney } from "../reports";
import { titleOf, unnamedExpense } from "./figures";

export interface RecurringPayment {
  /** Unique within one result. */
  readonly key: string;
  readonly accountId: string;
  readonly payee: string;
  readonly currency: string;
  /**
   * What the next one is expected to cost, as a signed decimal string: the latest amount close to
   * the usual one. Until a second payment agrees with one that differs, it is whichever of the two
   * leaves less money: the higher bill, or the lower income.
   */
  readonly amount: string;
  readonly recurrence: Recurrence;
  readonly count: number;
  /** The transactions on the schedule, latest first. */
  readonly ids: readonly string[];
  readonly lastDate: string;
  readonly nextDate: string;
  /** A steady amount that changed in one of its last few payments, such as a price rise. */
  readonly change?: AmountChange;
  /** The next date (plus a few days' grace) has passed without the payment. */
  readonly late: boolean;
}

export interface AmountChange {
  /** Signed decimal strings, as `amount` is. */
  readonly from: string;
  readonly to: string;
  /** More is paid than before (or more comes in), and by how much, unsigned. */
  readonly up: boolean;
  readonly by: string;
  /** The first payment at the new amount. */
  readonly date: string;
}
/** A change this many payments ago is no longer news. */
export const CHANGE_NEWS = 3;
/** Nor is one this many days ago, unless it is the latest payment, as for a yearly bill. */
export const CHANGE_NEWS_DAYS = 92;
/**
 * The last change in a schedule's payments, given latest first, when the amount before it was
 * steady (twice the same). A bill that varies every time has no price to rise. `others` are the
 * payee's payments that aren't on the schedule: when the old amount is still paid, or the new one
 * was paid already, these are two things that cost different amounts, and nothing has changed.
 */
function lastChange(payments: readonly Payment[], others: readonly Payment[], today: number) {
  const [latest] = payments;
  const at = payments.findIndex((payment) => payment.minor !== latest?.minor);
  const before = payments[at];
  if (at < 1 || at > CHANGE_NEWS || before?.minor !== payments[at + 1]?.minor) return undefined;
  const from = before as Payment;
  const to = payments[at - 1] as Payment;
  if (at > 1 && today - to.day > CHANGE_NEWS_DAYS) return undefined;
  const separate = others.some(({ day, minor }) =>
    day < to.day ? minor === to.minor : minor === from.minor,
  );
  return separate ? undefined : { from, to };
}

/** Bills vary (energy, phone): one-offs within a fifth of a schedule's amount look like it. */
export const AMOUNT_TOLERANCE = 0.2;
/** A schedule's amounts span at most this share of their median (a bill ±15%). */
export const AMOUNT_SPREAD = 0.3;
/** Weekly and fortnightly amounts may vary only by this share, or one whole unit. */
export const WEEKLY_TOLERANCE = 0.05;
/** A payee with this many times more other payments than a schedule's is shopping. */
export const BUSY_PAYEE = 3;
/** Small payments may vary by this many whole currency units. */
export const AMOUNT_TOLERANCE_FLOOR = 5;
/** Banks move a monthly or yearly payment up to this many days either way (weekends, bank holidays). */
export const SHIFT_DAYS = 3;
/** A weekly or fortnightly one only a day, or everyday shopping would fit. */
export const WEEKLY_SHIFT_DAYS = 1;
/** At least this share of a schedule's payments land exactly on their dates. */
export const EXACT_SHARE = 0.75;
/** A payment on the next date within this share of the amount continues a schedule (a price rise). */
export const PRICE_CHANGE = 0.5;
/** A payment more than this many days past its expected date has probably stopped. */
export const STOPPED_AFTER_DAYS = 7;
/** The latest few payments to a payee may be one-offs, so a schedule is tried from each. */
const ANCHORS = 3;
/** Nearest first, so on a tie a payment counts as on time. */
const SHIFTS = [0, 1, -1, 2, -2, 3, -3];

interface Payment {
  readonly day: number;
  readonly minor: number;
}

interface Run {
  readonly rule: Recurrence;
  /** The schedule's latest expected date. */
  readonly anchor: number;
  /** Indexes into the payee's payments, latest first. */
  readonly indexes: readonly number[];
  /** How many payments landed exactly on their expected date. */
  readonly exact: number;
  /** The latest payment within the amount tolerance: the schedule's amount. */
  readonly amount: number;
  /** How many payments are for exactly that amount. */
  readonly steady: number;
}

const DAY = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const utcDay = (year: number, month: number, date: number) => Date.UTC(year, month, date) / DAY;
const lastOfMonth = (day: number) => new Date((day + 1) * DAY).getUTCDate() === 1;

/** The next (or previous) date on a schedule, from a date on it. */
function step(day: number, rule: Recurrence, direction: 1 | -1): number | undefined {
  const date = new Date(day * DAY);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  switch (rule.frequency) {
    case "weekly":
      return day + 7 * direction;
    case "biweekly":
      return day + 14 * direction;
    case "monthly": {
      if (rule.day === "last") return utcDay(year, month + direction + 1, 0);
      // A 29th, 30th or 31st skips the months without one; every second month has a 31st.
      for (let months = direction; ; months += direction) {
        const next = utcDay(year, month + months, rule.day);
        if (new Date(next * DAY).getUTCDate() === rule.day) return next;
      }
    }
    case "yearly": {
      // 29 February returns within four years, except across a century that isn't a leap year.
      for (let years = 1; years <= 4; years++) {
        const next = utcDay(year + years * direction, month, date.getUTCDate());
        if (new Date(next * DAY).getUTCMonth() === month) return next;
      }
      return undefined;
    }
  }
}

function rulesFor(anchor: number): Recurrence[] {
  return [
    { frequency: "weekly" },
    { frequency: "biweekly" },
    ...(lastOfMonth(anchor) ? [{ frequency: "monthly", day: "last" } as const] : []),
    { frequency: "monthly", day: new Date(anchor * DAY).getUTCDate() },
    { frequency: "yearly" },
  ];
}

const windowFor = (rule: Recurrence) =>
  rule.frequency === "weekly" || rule.frequency === "biweekly" ? WEEKLY_SHIFT_DAYS : SHIFT_DAYS;

/** Three similar payments a week apart happen by chance; a fourth rarely does. */
const leastPayments = (rule: Recurrence) => (windowFor(rule) === WEEKLY_SHIFT_DAYS ? 4 : 3);

/**
 * The unused payment closest to `expected`, within `window` days either way. On a tie it is the one
 * whose amount is closest to `like`, the payment beside it on the schedule, then the earliest: one
 * payee may be paid for two things on one day.
 */
function nearest(
  payments: readonly Payment[],
  used: ReadonlySet<number>,
  from: number,
  expected: number,
  window: number,
  like: number,
  fits: (payment: Payment) => boolean,
): number | undefined {
  let found: number | undefined;
  let distance = window + 1;
  let difference = 0;
  for (let index = from; index >= 0; index--) {
    const payment = payments[index] as Payment;
    if (payment.day < expected - window) break;
    const gap = Math.abs(payment.day - expected);
    if (payment.day <= expected + window && !used.has(index) && fits(payment)) {
      const away = Math.abs(payment.minor - like);
      if (gap < distance || (gap === distance && away <= difference)) {
        found = index;
        distance = gap;
        difference = away;
      }
    }
  }
  return found;
}

/**
 * On the date, or for a monthly or yearly date that falls at a weekend, on the
 * nearest working day when the amount is steady. (A weekly date stays on its weekday.)
 */
function onTime(day: number, expected: number, rule: Recurrence, steady: boolean): boolean {
  if (day === expected) return true;
  // Only a steady amount earns the weekend allowance: shopping varies.
  if (!steady || windowFor(rule) === WEEKLY_SHIFT_DAYS) return false;
  const weekday = new Date(expected * DAY).getUTCDay();
  if (weekday === 6) return day === expected - 1 || day === expected + 2;
  if (weekday === 0) return day === expected - 2 || day === expected + 1;
  return false;
}

const toleranceFor = (minor: number, floor: number) =>
  Math.max(Math.round(Math.abs(minor) * AMOUNT_TOLERANCE), floor);

const fixedTolerance = (minor: number, floor: number) =>
  Math.max(Math.round(Math.abs(minor) * WEEKLY_TOLERANCE), floor / AMOUNT_TOLERANCE_FLOOR);

/**
 * Walks back from one payment through the dates a schedule expects, taking the
 * unused payment nearest each date (a few days early or late) with a plausible
 * amount. Payments between those dates are skipped as one-offs; the run ends at
 * the first expected date with no payment. Weekly payments out must keep a fixed
 * amount; other runs are then cut to the longest recent stretch whose amounts
 * span at most AMOUNT_SPREAD of their median, so a varying bill is judged by its
 * usual amount, not by whichever payment came last.
 */
function walk(
  payments: readonly Payment[],
  used: ReadonlySet<number>,
  start: number,
  anchor: number,
  rule: Recurrence,
  floor: number,
): Run {
  const amount = (payments[start] as Payment).minor;
  // A varying weekly payment out is shopping; weekly pay may vary.
  const fixed = windowFor(rule) === WEEKLY_SHIFT_DAYS && amount < 0;
  const indexes = [start];
  const onTimes = [onTime((payments[start] as Payment).day, anchor, rule, true)];
  let sum = amount;
  let like = amount;
  const fits = (payment: Payment) => {
    if (fixed) return Math.abs(payment.minor - amount) <= fixedTolerance(amount, floor);
    const mean = sum / indexes.length;
    return Math.abs(payment.minor - mean) <= Math.max(Math.abs(mean) * PRICE_CHANGE, floor);
  };
  const window = windowFor(rule);
  let expected = anchor;
  let cursor = start - 1;
  for (;;) {
    const previous = step(expected, rule, -1);
    if (previous === undefined) break;
    while (cursor >= 0 && (payments[cursor] as Payment).day > previous + window) cursor--;
    const found = nearest(payments, used, cursor, previous, window, like, fits);
    if (found === undefined) break;
    indexes.push(found);
    onTimes.push(
      onTime(
        (payments[found] as Payment).day,
        previous,
        rule,
        Math.abs((payments[found] as Payment).minor - amount) <= fixedTolerance(amount, floor),
      ),
    );
    like = (payments[found] as Payment).minor;
    sum += like;
    cursor = found - 1;
    expected = previous;
  }
  let length = indexes.length;
  if (!fixed) {
    const sorted: number[] = [];
    length = 0;
    indexes.forEach((index, position) => {
      const minor = (payments[index] as Payment).minor;
      sorted.splice(sorted.findIndex((value) => value > minor) >>> 0, 0, minor);
      const median = sorted[Math.floor(sorted.length / 2)] as number;
      const spread = (sorted.at(-1) as number) - (sorted[0] as number);
      if (spread <= Math.max(Math.round(Math.abs(median) * AMOUNT_SPREAD), floor)) {
        length = position + 1;
      }
    });
  }
  const kept = indexes.slice(0, length);
  return {
    rule,
    anchor,
    indexes: kept,
    exact: onTimes.slice(0, length).filter(Boolean).length,
    amount,
    steady: kept.filter((index) => (payments[index] as Payment).minor === amount).length,
  };
}

/** A payment off its date counts for a quarter, so moved dates don't invent a schedule. */
const score = (run: Run) => run.exact + (run.indexes.length - run.exact) / 4;
/** On a tie the usual amount counts, not that of a one-off on the same day. */
const better = (run: Run, best: Run | undefined) =>
  !best ||
  score(run) > score(best) ||
  (score(run) === score(best) && run.anchor === best.anchor && run.steady > best.steady);

/**
 * The schedules in one payee's payments (sorted by date). Each pass keeps the
 * best run (most payments, mostly on their exact dates), then looks
 * again among the rest, so two schedules with one payee (pay on the 1st and the
 * 15th) are both found. A run with more one-off payments of a similar amount
 * inside it than on schedule is no schedule (a daily coffee is not seven weekly
 * ones), and the search stops there.
 */
function schedules(payments: readonly Payment[], floor: number, today: number): Run[] {
  const used = new Set<number>();
  const runs: Run[] = [];
  /** Whether a run reads as a schedule rather than everyday spending that happens to fit. */
  const plausible = (run: Run) => {
    const window = windowFor(run.rule);
    if (run.indexes.length < leastPayments(run.rule)) return false;
    // Mostly off its dates is everyday spending.
    if (run.exact < 3 || run.exact < run.indexes.length * EXACT_SHARE) return false;
    const first = (payments[run.indexes.at(-1) as number] as Payment).day;
    const inRun = new Set(run.indexes);
    const tolerance = toleranceFor(run.amount, floor);
    let strays = 0;
    let others = 0;
    payments.forEach((payment, index) => {
      if (used.has(index) || inRun.has(index) || payment.day < first) return;
      if (payment.day > run.anchor + window) return;
      others++;
      if (Math.abs(payment.minor - run.amount) <= tolerance) strays++;
    });
    if (strays > run.indexes.length) return false;
    // Among frequent shopping at one payee, only a fixed amount marks a schedule.
    const fixed = fixedTolerance(run.amount, floor);
    return !(
      others > run.indexes.length * BUSY_PAYEE &&
      run.indexes.some((index) => Math.abs((payments[index] as Payment).minor - run.amount) > fixed)
    );
  };
  for (;;) {
    let best: Run | undefined;
    let anchors = 0;
    for (let index = payments.length - 1; index >= 0 && anchors < ANCHORS; index--) {
      if (used.has(index)) continue;
      anchors++;
      const day = (payments[index] as Payment).day;
      for (const shift of SHIFTS) {
        for (const rule of rulesFor(day - shift)) {
          if (Math.abs(shift) > windowFor(rule)) continue;
          const run = walk(payments, used, index, day - shift, rule, floor);
          if (better(run, best)) best = run;
        }
      }
    }
    // Trying every implausible run in turn would find chance patterns in shopping.
    if (!best || !plausible(best)) return runs;
    const run: Run = best;
    const window = windowFor(run.rule);
    for (const index of run.indexes) used.add(index);
    // A payment on the next date at a new price keeps the schedule going; once two
    // agree, the new price is the schedule's amount. One payment of quite another size
    // does too, when the usual one never came: it takes two for a schedule to have ended.
    let anchor = run.anchor;
    let amount = run.amount;
    const indexes = [...run.indexes];
    const rolled: number[] = [];
    let odd = false;
    /** The same amount, paid often enough before on dates of its own, is another schedule. */
    const separate = ({ day, minor }: Payment) =>
      rulesFor(day).some((rule) => {
        let expected = day;
        for (let count = 1; count < leastPayments(rule); count++) {
          const before = step(expected, rule, -1);
          if (before === undefined) return false;
          expected = before;
          const paid = payments.some(
            (other, index) =>
              !used.has(index) &&
              other.minor === minor &&
              Math.abs(other.day - before) <= windowFor(rule),
          );
          if (!paid) return false;
        }
        return true;
      });
    const agrees = ({ minor }: Payment) => {
      const previous = rolled.at(-1);
      return previous !== undefined && Math.abs(minor - previous) <= toleranceFor(minor, floor);
    };
    const continues = (payment: Payment, latest: number) =>
      payment.minor === latest ||
      ((agrees(payment) ||
        Math.abs(payment.minor - run.amount) <=
          Math.max(Math.abs(run.amount) * PRICE_CHANGE, floor)) &&
        !separate(payment));
    for (;;) {
      const next = step(anchor, run.rule, 1);
      if (next === undefined) break;
      const latest = (payments[indexes[0] as number] as Payment).minor;
      const find = (fits: (payment: Payment) => boolean) =>
        nearest(payments, used, payments.length - 1, next, window, latest, fits);
      let found = find((payment) => continues(payment, latest));
      if (found !== undefined) odd = false;
      else if (!odd && next + window < today) {
        odd = true;
        found = find((payment) => onTime(payment.day, next, run.rule, true) && !separate(payment));
      }
      if (found === undefined) break;
      used.add(found);
      indexes.unshift(found);
      const payment = payments[found] as Payment;
      if (agrees(payment)) amount = payment.minor;
      rolled.push(payment.minor);
      anchor = next;
    }
    const [last, before, earlier] = indexes.map((index) => (payments[index] as Payment).minor);
    // Money out is negative, so the lowest is the higher bill and the lower income.
    amount = Math.min(last as number, amount, (before === earlier ? before : last) as number);
    runs.push({ ...run, anchor, indexes, amount });
  }
}

/**
 * Payments and income that repeat on a regular schedule (at least three times),
 * found in posted transactions. Suggestions only: nothing is written. Transfer
 * legs and unreadable rows are left out, and a schedule that has missed its next
 * date by more than a week is treated as stopped.
 */
export function recurringPayments(
  transactions: readonly Transaction[],
  today: string,
): RecurringPayment[] {
  const groups = new Map<
    string,
    { accountId: string; currency: string; payee: string; payments: (Payment & { id: string })[] }
  >();
  for (const row of transactions) {
    if (row.debitAccount || row.creditAccount || unnamedExpense(row)) continue;
    // The person's note is below the first line, and says nothing about who was paid.
    const payee = row.payee?.trim() || titleOf(row);
    const date = row.postingTime.slice(0, 10);
    const day = Date.parse(`${date}T00:00:00Z`) / DAY;
    if (!payee || !DATE.test(date) || !Number.isInteger(day) || dateOf(day) !== date) continue;
    let minor: number;
    try {
      minor = parseMoney(row.currency, row.amount).minor;
    } catch {
      continue;
    }
    if (minor === 0) continue;
    const key = JSON.stringify([row.account, row.currency, payee, Math.sign(minor)]);
    const group = groups.get(key) ?? {
      accountId: row.account,
      currency: row.currency,
      payee,
      payments: [],
    };
    group.payments.push({ id: row.id, day, minor });
    groups.set(key, group);
  }
  const output: RecurringPayment[] = [];
  const todayDay = Date.parse(`${today}T00:00:00Z`) / DAY;
  for (const [key, group] of groups) {
    const payments = group.payments.sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
    const floor = AMOUNT_TOLERANCE_FLOOR * 10 ** minorUnits(group.currency);
    schedules(payments, floor, todayDay).forEach((run, index) => {
      const next = step(run.anchor, run.rule, 1);
      // 29 February in a century year that isn't a leap year.
      if (next === undefined || next + STOPPED_AFTER_DAYS < todayDay) return;
      const latest = payments[run.indexes[0] as number] as Payment;
      const own = new Set(run.indexes);
      const change = lastChange(
        run.indexes.map((position) => payments[position] as Payment),
        payments.filter((_, position) => !own.has(position)),
        todayDay,
      );
      const text = (minor: number) =>
        formatMoney({
          currency: group.currency as Parameters<typeof formatMoney>[0]["currency"],
          minor,
        });
      output.push({
        key: `${key}#${index}`,
        accountId: group.accountId,
        payee: group.payee,
        currency: group.currency,
        amount: text(run.amount),
        ...(change && {
          change: {
            from: text(change.from.minor),
            to: text(change.to.minor),
            up: Math.abs(change.to.minor) > Math.abs(change.from.minor),
            by: text(Math.abs(change.to.minor - change.from.minor)),
            date: dateOf(change.to.day),
          },
        }),
        recurrence: run.rule,
        count: run.indexes.length,
        ids: run.indexes.map((position) => (payments[position] as { id: string }).id),
        lastDate: dateOf(latest.day),
        nextDate: dateOf(next),
        late: next + SHIFT_DAYS < todayDay,
      });
    });
  }
  return output.sort(
    (a, b) => a.nextDate.localeCompare(b.nextDate) || a.payee.localeCompare(b.payee),
  );
}

const ORDINAL = new Intl.PluralRules("en-GB", { type: "ordinal" });
const SUFFIX: Record<string, string> = { one: "st", two: "nd", few: "rd", other: "th" };

/** "Weekly", "Every 2 weeks", "Monthly on the 12th", "Monthly on the last day", "Yearly". */
export function describeRecurrence(recurrence: Recurrence): string {
  switch (recurrence.frequency) {
    case "weekly":
      return "Weekly";
    case "biweekly":
      return "Every 2 weeks";
    case "yearly":
      return "Yearly";
    case "monthly":
      return recurrence.day === "last"
        ? "Monthly on the last day"
        : `Monthly on the ${recurrence.day}${SUFFIX[ORDINAL.select(recurrence.day)]}`;
  }
}
