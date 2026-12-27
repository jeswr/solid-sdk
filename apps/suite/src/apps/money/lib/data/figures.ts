// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * What the overview, reports and budget say about a person's money, worked out from the ledger.
 * Every sum is of whole minor units in one currency, so nothing is rounded or converted.
 */
import type { Category, Transaction } from "@jeswr/solid-money";
import type { CurrencyBudget } from "../budget";
import { expandRecurring } from "../forecast";
import {
  addMoney,
  formatMoney,
  incomeExpenseTotals,
  type Money,
  money,
  type Transaction as ReportTransaction,
  spendingByCategory,
  subtractMoney,
} from "../reports";
import { type AccountSummary, isOpen } from "./accounts";
import { incomeCategoryIds } from "./budget";
import { resolveCategory } from "./categories";
import type { RecurringPayment } from "./recurring";
import {
  presetPeriods,
  type Recorded,
  recordedLastMonth,
  reportRows,
  storedMoney,
} from "./reports";
import { withParts } from "./splits";

const DAY = 86_400_000;
const utc = (date: string) => new Date(`${date}T00:00:00Z`);
/** The civil date `days` after another. */
export const shiftDays = (date: string, days: number) =>
  new Date(utc(date).getTime() + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) =>
  Math.round((utc(to).getTime() - utc(from).getTime()) / DAY);
/** The month `count` after (or before) a "2026-12" month. */
export function shiftMonth(month: string, count: number) {
  const date = utc(`${month}-01`);
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 7);
}
export const lastDayOf = (month: string) => shiftDays(`${shiftMonth(month, 1)}-01`, -1);

/* ------------------------------------------------------------------ spending this month */

export interface SpendingPace {
  /** Total spent by the end of each day this month, in minor units, up to today. */
  readonly current: readonly number[];
  /** The same for the whole of last month. */
  readonly previous: readonly number[];
  /** How many days this month has. */
  readonly days: number;
  readonly spent: Money;
  /** Last month's total at the same day. */
  readonly samePoint: Money;
  /** `spent` less `samePoint`. */
  readonly change: Money;
  /** How much of the same days last month there are records of. */
  readonly recorded: Recorded;
  /** The date of the first record. */
  readonly since?: string;
  /** Whether last month can be compared with: only when all those days are recorded. */
  readonly comparable: boolean;
}

function cumulative(
  rows: readonly ReportTransaction[],
  currency: string,
  month: string,
  days: number,
) {
  const daily = new Array<Money>(days).fill(money(currency, 0));
  for (const row of rows)
    if (row.kind === "expense" && row.date.startsWith(month)) {
      const index = Number(row.date.slice(8)) - 1;
      const before = daily[index];
      if (before) daily[index] = subtractMoney(before, row.amount);
    }
  let total = money(currency, 0);
  return daily.map((value) => {
    total = addMoney(total, value);
    return total;
  });
}

/** Spending so far this month, against the same day of last month. */
export function spendingPace(
  rows: readonly ReportTransaction[],
  currency: string,
  today: string,
): SpendingPace {
  const month = today.slice(0, 7);
  const before = shiftMonth(month, -1);
  const day = Number(today.slice(8));
  const current = cumulative(rows, currency, month, day);
  const previous = cumulative(rows, currency, before, Number(lastDayOf(before).slice(8)));
  const spent = current[day - 1] as Money;
  const records = recordedLastMonth(rows, today);
  const samePoint = previous[Math.min(day, previous.length) - 1] as Money;
  return {
    current: current.map((value) => value.minor),
    previous: previous.map((value) => value.minor),
    days: Number(lastDayOf(month).slice(8)),
    spent,
    samePoint,
    change: subtractMoney(spent, samePoint),
    ...records,
    comparable: records.recorded === "all",
  };
}

export interface CategoryChange {
  readonly id: string | null;
  readonly spent: Money;
  /** Spent by the same day of last month. */
  readonly previous: Money;
  readonly change: Money;
}

/** This month's spending by category, largest first, against the same days of last month. */
export function categoryChanges(
  rows: readonly ReportTransaction[],
  currency: string,
  today: string,
): CategoryChange[] {
  const { current, previous } = presetPeriods("month", today);
  const before = new Map(
    spendingByCategory(rows, previous, { currency }).map((row) => [row.categoryId, row.total]),
  );
  return spendingByCategory(rows, current, { currency })
    .map(({ categoryId, total }) => {
      const earlier = before.get(categoryId) ?? money(currency, 0);
      return {
        id: categoryId,
        spent: total,
        previous: earlier,
        change: subtractMoney(total, earlier),
      };
    })
    .sort((a, b) => b.spent.minor - a.spent.minor);
}

/* ---------------------------------------------------------------------------- budget */

export interface BudgetTotals {
  /** What this month's envelopes hold before spending: assigned plus carried over. */
  readonly planned: Money;
  readonly spent: Money;
  readonly left: Money;
  /** Whether an amount is set for this month. */
  readonly started: boolean;
}
export function budgetTotals(budget: CurrencyBudget): BudgetTotals {
  let spent = money(budget.currency, 0);
  let left = spent;
  for (const row of budget.envelopes) {
    spent = subtractMoney(spent, money(budget.currency, row.activity));
    left = addMoney(left, money(budget.currency, row.available));
  }
  return {
    planned: addMoney(left, spent),
    spent,
    left,
    started: budget.envelopes.some((row) => row.assigned !== 0),
  };
}

/**
 * What each category usually costs a month: the mean of up to three whole months before
 * `month`, rounded up to a whole unit. The start of a first budget. The month the records start
 * in only counts as whole when they start in its first week.
 */
export function usualSpending(
  rows: readonly ReportTransaction[],
  categories: readonly Category[],
  currency: string,
  month: string,
): { categoryId: string; amount: Money }[] {
  const income = incomeCategoryIds(categories);
  const since = rows.reduce((min, row) => (row.date < min ? row.date : min), `${month}-01`);
  const months = [1, 2, 3]
    .map((back) => shiftMonth(month, -back))
    .filter((key) => since <= `${key}-07`);
  if (!months.length) return [];
  const unit = 10 ** (formatMoney(money(currency, 0)).split(".")[1]?.length ?? 0);
  const period = {
    start: `${months.at(-1)}-01`,
    end: lastDayOf(months[0] as string),
  };
  return spendingByCategory(rows, period, { currency }).flatMap(({ categoryId, total }) =>
    categoryId === null || income.has(categoryId) || total.minor <= 0
      ? []
      : [
          {
            categoryId,
            amount: money(currency, Math.ceil(total.minor / (months.length * unit)) * unit),
          },
        ],
  );
}

/* --------------------------------------------------------------- bills and what is safe */

export interface UpcomingPayment {
  readonly key: string;
  readonly payee: string;
  readonly accountId: string;
  readonly amount: Money;
  readonly date: string;
  /** Its date has passed and it has not been seen yet. */
  readonly late: boolean;
}

/** Recurring payments (in and out) expected from now until `end`, in date order. */
export function upcomingPayments(
  payments: readonly RecurringPayment[],
  today: string,
  end: string,
): UpcomingPayment[] {
  const templates = payments.map((payment) => ({
    id: payment.key,
    accountId: payment.accountId,
    currency: payment.currency,
    payee: payment.payee,
    amount: storedMoney(payment.currency, payment.amount).minor,
    startDate: payment.nextDate,
    recurrence: payment.recurrence,
  }));
  // A schedule is dropped a week after a missed date, so this window holds every late one.
  return expandRecurring(templates, { start: shiftDays(today, -14), end }).map((item) => ({
    key: `${item.templateId}@${item.date}`,
    payee: item.payee,
    accountId: item.accountId,
    amount: money(item.currency, item.amount),
    date: item.date,
    late: item.date < today,
  }));
}

export interface SafeToSpend {
  /** What current and cash accounts hold. */
  readonly balance: Money;
  /** What is owed on credit cards, as a positive amount. */
  readonly cards: Money;
  /** Bills expected before `until`, as a positive amount. */
  readonly bills: Money;
  readonly safe: Money;
  /** The next payday, or the first of next month when no regular income is known. */
  readonly until: string;
  readonly payday: boolean;
  /** Days left, counting today. */
  readonly days: number;
  /** `safe` shared over those days, rounded down to a whole unit; zero when nothing is left. */
  readonly daily: Money;
}

/** A payment to a card shows on the card within this many days, over a long weekend too. */
const ARRIVES_WITHIN = 5;

/**
 * The regular payments that pay off a card kept here: of the latest three, at least two also
 * arrived on a card, for the same amount within a few days. Statements don't link the two sides.
 */
function cardRepayments(
  payments: readonly RecurringPayment[],
  transactions: readonly Transaction[],
  cards: ReadonlySet<string>,
  currency: string,
): Set<string> {
  const latest = (payment: RecurringPayment) => payment.ids.slice(0, 3);
  const sent = new Set(payments.flatMap(latest));
  // The whole payment is what arrives on the card, however it is split.
  const amounts = (rows: Transaction[]) =>
    reportRows(
      rows.map((row) => withParts(row, undefined)),
      [],
      currency,
    );
  const credits = amounts(
    transactions.filter((row) => cards.has(row.account) && !row.amount.startsWith("-")),
  );
  const paid = new Map(
    amounts(transactions.filter((row) => sent.has(row.id) && !cards.has(row.account))).map(
      (row) => [row.id, row],
    ),
  );
  return new Set(
    payments
      .filter((payment) => {
        const rows = latest(payment).flatMap((id) => paid.get(id) ?? []);
        const arrived = credits.filter((credit) =>
          rows.some(
            (row) =>
              row.amount.minor === -credit.amount.minor &&
              Math.abs(daysBetween(row.date, credit.date)) <= ARRIVES_WITHIN,
          ),
        );
        return arrived.length >= 2;
      })
      .map((payment) => payment.key),
  );
}

/**
 * What is left in everyday accounts once cards and the bills before payday are paid. All that is
 * owed on cards is taken off, so a regular payment to one of them is not a bill as well. One that
 * can't be matched to a card here stays a bill, as the card may be one Money doesn't know. A bill
 * due on a card counts too: it isn't in what the card owes yet.
 */
export function safeToSpend(
  accounts: readonly AccountSummary[],
  payments: readonly RecurringPayment[],
  transactions: readonly Transaction[],
  currency: string,
  today: string,
): SafeToSpend | undefined {
  const own = accounts.filter((account) => isOpen(account) && account.currency === currency);
  const everyday = own.filter((account) => account.type === "current" || account.type === "cash");
  if (!everyday.length) return undefined;
  const zero = money(currency, 0);
  const balance = everyday.reduce(
    (sum, account) => addMoney(sum, storedMoney(currency, account.currentBalance)),
    zero,
  );
  const cardAccounts = own.filter((account) => account.type === "credit card");
  const cards = cardAccounts
    .map((account) => storedMoney(currency, account.currentBalance))
    .filter((value) => value.minor < 0)
    .reduce(subtractMoney, zero);
  const ids = new Set(own.filter((a) => a.type !== "savings").map((account) => account.id));
  const cardIds = new Set(cardAccounts.map((account) => account.id));
  const known = payments.filter(
    (payment) => payment.currency === currency && ids.has(payment.accountId),
  );
  const repayments = cardRepayments(known, transactions, cardIds, currency);
  const scheduled = upcomingPayments(
    known.filter((payment) => !repayments.has(payment.key)),
    today,
    shiftDays(today, 45),
  );
  // The largest regular income is the pay; its next date after today ends the period. Money
  // arriving on a card pays it off.
  const pay = scheduled
    .filter((item) => item.amount.minor > 0 && item.date > today && !cardIds.has(item.accountId))
    .sort((a, b) => b.amount.minor - a.amount.minor || a.date.localeCompare(b.date))[0];
  const until = pay?.date ?? `${shiftMonth(today.slice(0, 7), 1)}-01`;
  const bills = scheduled
    .filter((item) => item.amount.minor < 0 && item.date < until)
    .map((item) => item.amount)
    .reduce(subtractMoney, zero);
  const safe = subtractMoney(subtractMoney(balance, cards), bills);
  const days = daysBetween(today, until);
  const unit = 10 ** (formatMoney(zero).split(".")[1]?.length ?? 0);
  return {
    balance,
    cards,
    bills,
    safe,
    until,
    payday: pay !== undefined,
    days,
    daily: money(currency, Math.max(0, Math.floor(safe.minor / (days * unit))) * unit),
  };
}

/* ------------------------------------------------------------------------ over the months */

export interface MonthTotals {
  readonly month: string;
  readonly income: Money;
  readonly spent: Money;
  readonly net: Money;
}

/** Money in and out for each month to today: at least 6 months, up to `most` with records. */
export function monthlyTotals(
  rows: readonly ReportTransaction[],
  currency: string,
  today: string,
  most = 12,
): MonthTotals[] {
  const month = today.slice(0, 7);
  const first = rows.reduce(
    (min, row) => (row.date.slice(0, 7) < min ? row.date.slice(0, 7) : min),
    month,
  );
  const byMonth = new Map<string, ReportTransaction[]>();
  for (const row of rows) {
    const key = row.date.slice(0, 7);
    const list = byMonth.get(key);
    if (list) list.push(row);
    else byMonth.set(key, [row]);
  }
  return Array.from({ length: most }, (_, index) => shiftMonth(month, index - most + 1))
    .filter((key, index) => key >= first || index >= most - 6)
    .map((key) => {
      const end = key === month ? today : lastDayOf(key);
      const totals = incomeExpenseTotals(
        byMonth.get(key) ?? [],
        { start: `${key}-01`, end },
        { currency },
      );
      return { month: key, income: totals.income, spent: totals.expense, net: totals.net };
    });
}

export interface WorthPoint {
  readonly date: string;
  readonly total: Money;
}
export interface WorthHistory {
  readonly points: readonly WorthPoint[];
  /** Accounts first recorded after the history starts: they add to it from that date. */
  readonly joined: readonly { readonly label: string; readonly date: string }[];
  /** Accounts closed since with money still in them: they are out of it from that date. */
  readonly left?: readonly { readonly label: string; readonly date: string }[];
}

/**
 * Net worth at each month end, and now, from the balances the ledger proves. An account counts
 * from the first date there is a record of it: its opening balance or its earliest transaction.
 * A closed one counts until the day it closed, or that of its last record when none is known.
 */
export function worthHistory(
  accounts: readonly AccountSummary[],
  transactions: readonly Transaction[],
  currency: string,
  today: string,
  months = 12,
): WorthHistory {
  const own = accounts
    .filter((account) => account.currency === currency)
    .map((account) => {
      const rows = transactions
        .filter((row) => row.account === account.id && row.postingTime.slice(0, 10) <= today)
        .map((row) => ({
          date: row.postingTime.slice(0, 10),
          amount: storedMoney(currency, row.amount),
        }));
      const since = rows.reduce(
        (min, row) => (row.date < min ? row.date : min),
        account.asOf.slice(0, 10),
      );
      const last = rows.reduce((max, row) => (row.date > max ? row.date : max), since);
      const until = isOpen(account) ? undefined : [account.closedOn ?? last, today].sort()[0];
      return { account, rows, since, until, now: storedMoney(currency, account.currentBalance) };
    });
  if (!own.length) return { points: [], joined: [] };
  const known = own.reduce((min, { since }) => (since < min ? since : min), today);
  const month = today.slice(0, 7);
  const ends = Array.from({ length: months }, (_, index) =>
    lastDayOf(shiftMonth(month, index - months)),
  ).filter((date) => date >= known);
  // A short history also starts where its records do, so there is a line to draw.
  const dates = [
    ...new Set([...(ends.length < months && known < today ? [known] : []), ...ends, today]),
  ];
  return {
    points: dates.map((date) => ({
      date,
      total: own
        .filter(({ since, until }) => since <= date && (until === undefined || date < until))
        .reduce(
          (sum, { now, rows }) =>
            addMoney(
              sum,
              rows
                .filter((row) => row.date > date)
                .reduce((value, row) => subtractMoney(value, row.amount), now),
            ),
          money(currency, 0),
        ),
    })),
    joined: own
      .filter(({ since }) => since > (dates[0] as string))
      .map(({ account, since }) => ({ label: account.label, date: since }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    left: own
      .flatMap(({ account, until, now }) =>
        until !== undefined && until > (dates[0] as string) && now.minor !== 0
          ? [{ label: account.label, date: until }]
          : [],
      )
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/* ------------------------------------------------------------------------- transactions */

/** The first line of a description that says something; the rest is the person's note. */
export const titleOf = (row: Pick<Transaction, "description">) =>
  (row.description.trim().split("\n")[0] as string).trim();
export const noteOf = (row: Pick<Transaction, "description">) =>
  row.description.trim().split("\n").slice(1).join("\n").trim();
export const isTransfer = (row: Transaction) => Boolean(row.debitAccount || row.creditAccount);
/** A manual expense can have a note but no payee. Its display text isn't a merchant. */
export const QUICK_EXPENSE = "Expense";
export const unnamedExpense = (row: Transaction) =>
  !row.derivedFrom && !row.payee && row.amount.startsWith("-") && titleOf(row) === QUICK_EXPENSE;

/** Rows by civil day, newest day first, keeping the order within a day. */
export function byDay<T extends Pick<Transaction, "postingTime">>(
  rows: readonly T[],
): { date: string; rows: T[] }[] {
  const days = new Map<string, T[]>();
  for (const row of rows) {
    const date = row.postingTime.slice(0, 10);
    const list = days.get(date);
    if (list) list.push(row);
    else days.set(date, [row]);
  }
  return [...days]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, values]) => ({ date, rows: values }));
}

export interface Merchant {
  readonly name: string;
  /** Whether money usually goes to them or comes from them. */
  readonly direction: "out" | "in";
  /** The category last used for them. */
  readonly category?: string;
  readonly count: number;
}

/** Everyone money has gone to or come from, most used first. */
export function merchants(
  transactions: readonly Transaction[],
  categories: readonly Category[],
): Merchant[] {
  const found = new Map<string, { name: string; out: number; count: number; category?: string }>();
  const newest = [...transactions].sort((a, b) => b.postingTime.localeCompare(a.postingTime));
  for (const row of newest) {
    if (isTransfer(row) || unnamedExpense(row)) continue;
    const name = titleOf(row);
    const key = name.toLowerCase();
    const entry = found.get(key) ?? { name, out: 0, count: 0 };
    entry.count++;
    if (row.amount.startsWith("-")) entry.out++;
    const category = resolveCategory(row.category, categories);
    if (category && !entry.category) entry.category = category;
    found.set(key, entry);
  }
  return [...found.values()]
    .map(
      ({ name, out, count, category }): Merchant => ({
        name,
        count,
        direction: out * 2 >= count ? "out" : "in",
        ...(category ? { category } : {}),
      }),
    )
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** The best few matches for what has been typed: names that start with it, then contain it. */
export function matchMerchants(
  known: readonly Merchant[],
  query: string,
  direction: "out" | "in",
  limit = 5,
): Merchant[] {
  const text = query.trim().toLowerCase();
  const rank = (name: string) =>
    name.startsWith(text) ? 0 : name.includes(` ${text}`) ? 1 : name.includes(text) ? 2 : 3;
  return known
    .map((merchant) => ({ merchant, rank: rank(merchant.name.toLowerCase()) }))
    .filter((item) => item.rank < 3 && item.merchant.direction === direction)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map((item) => item.merchant);
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\s]+/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2);

/**
 * A category to offer for an uncategorised row: the one last used for the same payee, also when
 * a statement writes its name another way ("SQ *PILOT LIGHT 4471" for "Pilot Light Coffee").
 */
export function suggestCategory(row: Transaction, known: readonly Merchant[]): string | undefined {
  if (unnamedExpense(row)) return undefined;
  const name = titleOf(row).toLowerCase();
  const exact = known.find((merchant) => merchant.category && merchant.name.toLowerCase() === name);
  if (exact) return exact.category;
  const text = ` ${words(name).join(" ")} `;
  return known.find((merchant) => {
    const start = words(merchant.name).slice(0, 2);
    return merchant.category && start.length === 2 && text.includes(` ${start.join(" ")} `);
  })?.category;
}
