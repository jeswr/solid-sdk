// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { Transaction } from "@jeswr/solid-money";
import { describe, expect, it } from "vitest";
import {
  dateText,
  dayHeading,
  dayText,
  localToday,
  untilText,
} from "../src/apps/money/components/format";
import { sampleLedger } from "../src/apps/money/demo/ledger";
import { money as budgetMoney } from "../src/apps/money/lib/budget";
import type { AccountSummary } from "../src/apps/money/lib/data/accounts";
import { budgetView } from "../src/apps/money/lib/data/budget";
import {
  budgetTotals,
  byDay,
  categoryChanges,
  daysBetween,
  isTransfer,
  lastDayOf,
  matchMerchants,
  merchants,
  monthlyTotals,
  noteOf,
  safeToSpend,
  shiftMonth,
  spendingPace,
  suggestCategory,
  titleOf,
  upcomingPayments,
  usualSpending,
  worthHistory,
} from "../src/apps/money/lib/data/figures";
import { ledgerRows, matchesFilters } from "../src/apps/money/lib/data/ledger";
import { recurringPayments } from "../src/apps/money/lib/data/recurring";
import { reportRows } from "../src/apps/money/lib/data/reports";

const FOOD = "https://pod.example/c#food";
const MARKET = "https://pod.example/c#market";
const FUN = "https://pod.example/c#fun";
const PAY = "https://pod.example/c#income";
const categories = [
  { id: FOOD, label: "Food" },
  { id: MARKET, label: "Groceries", parent: FOOD },
  { id: FUN, label: "Fun" },
  { id: PAY, label: "Income" },
];
const ACCOUNT = "https://pod.example/a#current";
let next = 0;
const tx = (
  postingTime: string,
  amount: string,
  description = "Shop",
  more: Partial<Transaction> = {},
): Transaction => ({
  id: `https://pod.example/t#${++next}`,
  account: ACCOUNT,
  currency: "GBP",
  postingTime,
  amount,
  description,
  ...more,
});
const account = (
  id: string,
  type: string,
  currentBalance: string,
  asOf = "2026-01-01",
  currency = "GBP",
): AccountSummary => ({
  id,
  type,
  label: id,
  currency,
  currentBalance,
  asOf,
  balance: { id: `${id}-b`, account: id, amount: "0", currency, asOf },
});
const rowsOf = (rows: Transaction[], currency = "GBP") => reportRows(rows, categories, currency);
const minor = (value: { minor: number }) => value.minor;

it("shifts months and counts days across year ends", () => {
  expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  expect(lastDayOf("2028-02")).toBe("2028-02-29");
  expect(daysBetween("2026-12-23", "2027-01-01")).toBe(9);
});

describe("spending pace", () => {
  it("compares this month with the same day of last month, leaving out transfers and income", () => {
    const pace = spendingPace(
      rowsOf([
        tx("2026-11-02", "-0.10"),
        tx("2026-11-20", "-50"),
        tx("2026-12-01", "-0.10"),
        tx("2026-12-01", "-0.20"),
        tx("2026-12-03", "100"),
        tx("2026-12-03", "-9", "Move", { debitAccount: ACCOUNT, creditAccount: "x" }),
        tx("2026-12-09", "-7"),
      ]),
      "GBP",
      "2026-12-03",
    );
    expect(pace.current).toEqual([30, 30, 30]);
    expect(pace.previous).toHaveLength(30);
    expect(pace.previous.at(-1)).toBe(5010);
    expect([pace.days, pace.spent.minor, pace.samePoint.minor, pace.change.minor]).toEqual([
      31, 30, 10, 20,
    ]);
    expect(pace.comparable).toBe(true);
  });
  it("doesn't compare with days that Money has no records of, or only from partway", () => {
    // Records that start on 20 November say nothing about its first three days.
    const pace = (first: string, today: string) =>
      spendingPace(rowsOf([tx(first, "-4"), tx("2026-12-02", "-90")]), "GBP", today);
    expect(pace("2026-11-20", "2026-12-03")).toMatchObject({
      recorded: "none",
      since: "2026-11-20",
      comparable: false,
    });
    expect(pace("2026-11-20", "2026-12-24")).toMatchObject({ recorded: "part", comparable: false });
    expect(pace("2026-11-07", "2026-12-24")).toMatchObject({ recorded: "all", comparable: true });
    // Nothing was spent that month, and the records say so.
    const quiet = spendingPace(
      rowsOf([tx("2026-10-09", "-4"), tx("2026-12-02", "-90")]),
      "GBP",
      "2026-12-24",
    );
    expect([quiet.comparable, quiet.change.minor]).toEqual([true, 9000]);
  });
  it("compares the 31st with the end of a shorter month, and says when there is nothing before", () => {
    const pace = spendingPace(rowsOf([tx("2026-11-30", "-4")]), "GBP", "2026-12-31");
    expect(pace.samePoint.minor).toBe(400);
    expect(pace).toMatchObject({ recorded: "part", comparable: false });
    expect(spendingPace([], "GBP", "2026-12-31")).toMatchObject({
      recorded: "none",
      comparable: false,
    });
  });
});

it("ranks this month's categories with their change", () => {
  const changes = categoryChanges(
    rowsOf([
      tx("2026-11-02", "-3", "Shop", { category: FUN }),
      tx("2026-12-02", "-5", "Shop", { category: FUN }),
      tx("2026-12-02", "-8"),
    ]),
    "GBP",
    "2026-12-10",
  );
  expect(
    changes.map((row) => [row.id, row.spent.minor, row.previous.minor, row.change.minor]),
  ).toEqual([
    [null, 800, 0, 800],
    [FUN, 500, 300, 200],
  ]);
});

describe("budget", () => {
  it("adds up what is planned, spent and left", () => {
    const row = { categoryId: FOOD, assigned: 1000, activity: -300, rollover: 50, available: 750 };
    const totals = budgetTotals({
      currency: "GBP",
      availableToBudget: 0,
      envelopes: [row, { ...row, categoryId: FUN, assigned: 0, activity: 0, available: -20 }],
    });
    expect([totals.planned, totals.spent, totals.left].map(minor)).toEqual([1030, 300, 730]);
    expect(totals.started).toBe(true);
  });
  it("starts from usual spending: the mean of up to three whole months, in whole pounds", () => {
    const rows = [
      tx("2026-09-05", "-900", "Shop", { category: MARKET }),
      tx("2026-10-05", "-10", "Shop", { category: MARKET }),
      tx("2026-11-30", "-10.01", "Shop", { category: MARKET }),
      tx("2026-11-30", "-5"),
      tx("2026-11-30", "-5", "Shop", { category: PAY }),
      tx("2026-12-01", "-70", "Shop", { category: FUN }),
    ];
    expect(usualSpending(rowsOf(rows.slice(1)), categories, "GBP", "2026-12")).toEqual([
      { categoryId: MARKET, amount: { currency: "GBP", minor: 1100 } },
    ]);
    expect(usualSpending(rowsOf(rows), categories, "GBP", "2026-12")[0]?.amount.minor).toBe(30700);
    expect(usualSpending(rowsOf([]), categories, "GBP", "2026-12")).toEqual([]);
    const yen = [tx("2026-11-05", "-101", "Shop", { category: MARKET, currency: "JPY" })];
    expect(usualSpending(rowsOf(yen, "JPY"), categories, "JPY", "2026-12")[0]?.amount.minor).toBe(
      101,
    );
  });
  it("leaves out a first month whose records start partway through", () => {
    const late = tx("2026-11-28", "-30", "Shop", { category: MARKET });
    expect(usualSpending(rowsOf([late]), categories, "GBP", "2026-12")).toEqual([]);
    const next = tx("2026-12-05", "-90", "Shop", { category: MARKET });
    expect(usualSpending(rowsOf([late, next]), categories, "GBP", "2027-01")).toEqual([
      { categoryId: MARKET, amount: { currency: "GBP", minor: 9000 } },
    ]);
  });
  const plan = (month: string, minor: number) => ({
    month,
    assignments: [{ categoryId: MARKET, amount: budgetMoney("GBP", minor) }],
  });
  const ready = (files: Parameters<typeof budgetView>[0], rows: Transaction[], month = "2026-12") =>
    budgetView(files, rows, categories, month, ["GBP"], "2026-12").current.currencies.map((row) => [
      row.currency,
      row.availableToBudget,
    ]);
  it("never says someone who has planned nothing has planned too much", () => {
    // A card statement: only ever money out, before this month and in it.
    const card = ["2026-09-04", "2026-10-04", "2026-11-04", "2026-12-04"].map((day) =>
      tx(day, "-600", "Shop", { category: MARKET }),
    );
    expect(ready([], card)).toEqual([["GBP", 0]]);
    // Pay taken back this month, and amounts cleared to nothing, are no plan either.
    const back = tx("2026-12-05", "-50", "Correction", { category: PAY });
    expect(ready([plan("2026-10", 0)], [...card, back])).toEqual([["GBP", 0]]);
    // One currency's plan says nothing about another's.
    const yen = tx("2026-12-05", "-50", "Correction", { category: PAY, currency: "JPY" });
    expect(ready([plan("2026-12", 100)], [yen])).toEqual([
      ["GBP", -100],
      ["JPY", 0],
    ]);
  });
  it("still warns someone whose plan is more than has come in, by the plan alone", () => {
    const rows = [
      tx("2026-11-04", "-1800", "Shop", { category: MARKET }),
      tx("2026-12-01", "500", "Pay"),
    ];
    expect(ready([plan("2026-12", 60000)], rows)).toEqual([["GBP", -10000]]);
    expect(ready([plan("2026-12", 40000)], rows)).toEqual([["GBP", 10000]]);
    // Once a budget has begun, a later month with nothing planned still carries the shortfall.
    expect(ready([plan("2026-11", 60000)], [], "2026-12")).toEqual([["GBP", -60000]]);
  });
  it("does not start a first budget overspent by what came before it", () => {
    const rows = [
      tx("2026-10-01", "1000", "Pay"),
      tx("2026-10-02", "-300", "Shop", { category: MARKET }),
      tx("2026-11-02", "-40", "Shop", { category: MARKET }),
    ];
    const budget = budgetView(
      [
        {
          month: "2026-11",
          assignments: [{ categoryId: MARKET, amount: budgetMoney("GBP", 10000) }],
        },
      ],
      rows,
      categories,
      "2026-11",
      ["GBP"],
      "2026-11",
    ).current.currencies[0];
    // October's shopping came out of the pool (1000 - 300 - 100), not out of the envelope.
    expect(budget?.availableToBudget).toBe(60000);
    expect(budget?.envelopes.find((row) => row.categoryId === MARKET)?.available).toBe(6000);
  });
});

describe("what is due and safe to spend", () => {
  const monthly = (day: string, amount: string, name: string, on = ACCOUNT) =>
    ["2026-09", "2026-10", "2026-11", "2026-12"].map((month) =>
      tx(`${month}-${day}`, amount, name, { account: on }),
    );
  const known = () =>
    recurringPayments(
      [
        ...monthly("01", "2000", "Salary"),
        ...monthly("02", "-600", "Rent"),
        ...monthly("15", "5", "Interest"),
        ...monthly("20", "-30", "Power").slice(0, 3),
        ...monthly("28", "-12", "Phone").slice(0, 3),
        ...monthly("27", "-9", "Saver fee", "https://pod.example/a#savings").slice(0, 3),
      ],
      "2026-12-23",
    );
  it("lists payments in date order, with late ones first", () => {
    const due = upcomingPayments(known(), "2026-12-23", "2027-01-02");
    expect(due.map((row) => [row.payee.toLowerCase(), row.date, row.late])).toEqual([
      ["power", "2026-12-20", true],
      ["saver fee", "2026-12-27", false],
      ["phone", "2026-12-28", false],
      ["salary", "2027-01-01", false],
      ["rent", "2027-01-02", false],
    ]);
  });
  it("uses a new price for what is due and for what is safe to spend", () => {
    const rows = [
      ...["09", "10", "11"].map((month) => tx(`2026-${month}-28`, "-20", "Gym")),
      tx("2026-08-28", "-20", "Gym"),
      tx("2026-12-01", "-1", "Kiosk"),
      tx("2026-07-28", "-20", "Gym"),
    ].map((row) => (row.postingTime.startsWith("2026-11-28") ? { ...row, amount: "-28" } : row));
    const today = "2026-12-23";
    const payments = recurringPayments(rows, today);
    // The change said £28 while the bill, and all that is worked out from it, still said £20.
    expect(payments[0]).toMatchObject({ amount: "-28.00", change: { to: "-28.00" } });
    expect(upcomingPayments(payments, today, "2027-01-02").map((due) => due.amount.minor)).toEqual([
      -2800,
    ]);
    const safe = safeToSpend([account(ACCOUNT, "current", "100")], payments, rows, "GBP", today);
    expect([safe?.bills.minor, safe?.safe.minor]).toEqual([2800, 7200]);
  });
  it("takes cards and the bills before payday from everyday accounts, never from savings", () => {
    const accounts = [
      account(ACCOUNT, "current", "500"),
      account("cash", "cash", "20.50"),
      account("https://pod.example/a#savings", "savings", "9000"),
      account("card", "credit card", "-100"),
      account("paid-card", "credit card", "15"),
      account("euro", "current", "70", "2026-01-01", "EUR"),
    ];
    const safe = safeToSpend(accounts, known(), [], "GBP", "2026-12-23");
    expect(safe).toMatchObject({ until: "2027-01-01", payday: true, days: 9 });
    expect(
      [safe?.balance, safe?.cards, safe?.bills, safe?.safe, safe?.daily].map((v) => v?.minor),
    ).toEqual([52050, 10000, 4200, 37850, 4200]);
    // Without regular income the month's end closes the period, and a shortfall is not a daily sum.
    const short = safeToSpend([account(ACCOUNT, "current", "-5")], [], [], "GBP", "2026-12-23");
    expect(short).toMatchObject({ until: "2027-01-01", payday: false, daily: { minor: 0 } });
    expect(short?.safe.minor).toBe(-500);
    expect(safeToSpend(accounts, [], [], "USD", "2026-12-23")).toBeUndefined();
    expect(
      safeToSpend([account("y", "cash", "95", "2026-01-01", "JPY")], [], [], "JPY", "2026-12-23")
        ?.daily.minor,
    ).toBe(10);
  });
});

describe("safe to spend with a card", () => {
  const Card = "https://pod.example/a#card";
  const Months = ["2026-09", "2026-10", "2026-11"];
  const accounts = [account(ACCOUNT, "current", "1000"), account(Card, "credit card", "-200")];
  const paid = Months.map((month) => tx(`${month}-28`, "-150", "CARD PAYMENT"));
  const arrived = (days: readonly string[], amount = "150") =>
    days.map((day) => tx(day, amount, "PAYMENT RECEIVED", { account: Card }));
  const figures = (rows: Transaction[], held = accounts) => {
    const today = "2026-12-23";
    const safe = safeToSpend(held, recurringPayments(rows, today), rows, "GBP", today);
    return [safe?.cards.minor, safe?.bills.minor, safe?.safe.minor, safe?.payday];
  };
  it("takes off what is owed once, not the regular repayment as well", () => {
    // Statements don't link the two sides; a weekend moves one of them.
    const received = arrived(["2026-09-29", "2026-10-28", "2026-11-30"]);
    // Money arriving on a card is not pay.
    expect(figures([...paid, ...received])).toEqual([20000, 0, 80000, false]);
    // The card's latest statement may not be in yet.
    expect(figures([...paid, ...received.slice(0, 2)])).toEqual([20000, 0, 80000, false]);
  });
  it("keeps a payment it can't match to a card here as a bill", () => {
    const bill = [20000, 15000, 65000, false];
    expect(figures(paid)).toEqual(bill);
    // One refund of the same amount is chance; other amounts and other dates are no match.
    expect(figures([...paid, ...arrived(["2026-11-30"])])).toEqual(bill);
    expect(figures([...paid, ...arrived(["2026-09-28", "2026-10-28"], "149")])).toEqual(bill);
    expect(figures([...paid, ...arrived(["2026-09-10", "2026-10-10"])])).toEqual(bill);
    // An amount that can't be added exactly matches nothing and breaks nothing.
    expect(figures([...paid, ...arrived(["2026-09-28", "2026-10-28"], "150.001")])).toEqual(bill);
  });
  it("counts a bill due on the card, which the card doesn't owe yet", () => {
    const stream = Months.map((month) => tx(`${month}-27`, "-10", "Stream", { account: Card }));
    expect(figures(stream)).toEqual([20000, 1000, 79000, false]);
  });
  it("keeps a bill, and what is safe, when its latest payment has a note", () => {
    const noted = paid.map((row, index) =>
      index === 2 ? { ...row, description: `${row.description}\nask about this` } : row,
    );
    expect(figures(noted)).toEqual(figures(paid));
    expect(recurringPayments(noted, "2026-12-23")).toMatchObject([
      { payee: "CARD PAYMENT", count: 3, ids: [2, 1, 0].map((index) => noted[index]?.id) },
    ]);
  });
});

describe("over the months", () => {
  it("shows at least six months, and more when there are records", () => {
    const rows = rowsOf([tx("2026-12-02", "-5"), tx("2026-12-03", "9"), tx("2026-12-30", "-1")]);
    const months = monthlyTotals(rows, "GBP", "2026-12-23");
    expect(months.map((row) => row.month)).toEqual([
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(months.at(-1)).toMatchObject({
      income: { minor: 900 },
      spent: { minor: 500 },
      net: { minor: 400 },
    });
    expect(
      monthlyTotals([...rows, ...rowsOf([tx("2026-02-01", "-2")])], "GBP", "2026-12-23"),
    ).toHaveLength(11);
  });
  it("works net worth back from today's balances, adding accounts from their first record", () => {
    const history = worthHistory(
      [
        account(ACCOUNT, "current", "100.05", "2026-10-15"),
        account("savings", "savings", "40", "2026-12-05"),
        account("isa", "savings", "1", "2026-11-05"),
        account("euro", "current", "70", "2026-01-01", "EUR"),
      ],
      [
        tx("2026-10-20", "-10"),
        tx("2026-11-10", "0.05"),
        tx("2026-12-10", "60"),
        tx("2026-12-30", "5000"),
        tx("2026-11-02", "1", "x", { account: "isa" }),
      ],
      "GBP",
      "2026-12-23",
    );
    expect(history.points.map((point) => [point.date, point.total.minor])).toEqual([
      ["2026-10-15", 5000],
      ["2026-10-31", 4000],
      ["2026-11-30", 4105],
      ["2026-12-23", 14105],
    ]);
    expect(history.joined.map((row) => row.date)).toEqual(["2026-11-02", "2026-12-05"]);
    expect(worthHistory([], [], "GBP", "2026-12-23")).toEqual({ points: [], joined: [] });
    // A long history keeps to its last months; a new account has one point.
    const old = worthHistory([account("a", "cash", "5")], [], "GBP", "2026-12-23", 3);
    expect(old.points.map((point) => point.date)).toEqual([
      "2026-09-30",
      "2026-10-31",
      "2026-11-30",
      "2026-12-23",
    ]);
    expect(
      worthHistory([account("a", "cash", "5", "2026-12-23")], [], "GBP", "2026-12-23").points,
    ).toHaveLength(1);
  });
});

describe("people paid", () => {
  const coffee = "Pilot Light Coffee";
  const rows = [
    tx("2026-12-01", "-3", coffee, { category: FOOD }),
    tx("2026-12-02", "-3", `${coffee}\nwith Bo`),
    tx("2026-12-03", "-3", "Copilot Books", { category: FUN }),
    tx("2026-12-04", "50", "The Pilot Club"),
    tx("2026-12-04", "-1", "The Pilot Shop"),
    tx("2026-12-05", "-9", "Move", { debitAccount: ACCOUNT }),
  ];
  const known = merchants(rows, categories);
  it("never guesses a merchant or category from a manual expense's default name", () => {
    const quick = tx("2026-12-01", "-3", "Expense\nForgot the name", { category: FOOD });
    const other = tx("2026-12-01", "-2", "Expense");
    const named = tx("2026-12-01", "-4", "Expense", {
      category: FUN,
      derivedFrom: "https://pod.example/statement.csv",
    });
    expect(merchants([quick, other], categories)).toEqual([]);
    const imported = merchants([named], categories);
    expect(imported).toMatchObject([{ name: "Expense", category: FUN }]);
    expect(suggestCategory(other, imported)).toBeUndefined();
  });
  it("remembers a name, its usual category and which way money goes", () => {
    expect(known[0]).toEqual({ name: coffee, direction: "out", category: FOOD, count: 2 });
    expect(known.find((row) => row.name === "The Pilot Club")).toEqual({
      name: "The Pilot Club",
      direction: "in",
      count: 1,
    });
    expect(known).toHaveLength(4);
  });
  it("offers names that start with what is typed, then names with a word that does", () => {
    expect(matchMerchants(known, " pilot", "out").map((row) => row.name)).toEqual([
      coffee,
      "The Pilot Shop",
      "Copilot Books",
    ]);
    expect(matchMerchants(known, "pilot", "in", 1).map((row) => row.name)).toEqual([
      "The Pilot Club",
    ]);
    expect(matchMerchants(known, "zebra", "out")).toEqual([]);
  });
  it("suggests a category from the same payee, also as a statement writes it", () => {
    expect(suggestCategory(tx("2026-12-06", "-3", coffee.toUpperCase()), known)).toBe(FOOD);
    expect(suggestCategory(tx("2026-12-06", "-3", "SQ *PILOT LIGHT 4471"), known)).toBe(FOOD);
    expect(suggestCategory(tx("2026-12-06", "-3", "Pilot Garage"), known)).toBeUndefined();
  });
  it("splits a name from its note, spots transfers and groups by day", () => {
    const [, noted] = rows;
    expect(noted && [titleOf(noted), noteOf(noted)]).toEqual([coffee, "with Bo"]);
    // A blank first line is no name, and must not repeat the name as a note.
    const late = { description: "\n Later \n\nBy card" };
    expect([titleOf(late), noteOf(late)]).toEqual(["Later", "By card"]);
    expect(noteOf({ description: "\nLater" })).toBe("");
    expect(rows.map(isTransfer)).toEqual([false, false, false, false, false, true]);
    expect(byDay(rows).map((day) => [day.date, day.rows.length])).toEqual([
      ["2026-12-05", 1],
      ["2026-12-04", 2],
      ["2026-12-03", 1],
      ["2026-12-02", 1],
      ["2026-12-01", 1],
    ]);
  });
});

it("filters by a category and everything under it, by none, by direction and by text", () => {
  const market = tx("2026-12-01", "-3", "Market hall", { category: MARKET });
  const none = tx("2026-12-01", "3", "Gift");
  const gone = tx("2026-12-01", "-3", "Old", { category: "https://pod.example/c#gone" });
  const moved = tx("2026-12-01", "3", "Move", { creditAccount: ACCOUNT });
  const all = [market, none, gone, moved];
  const names = (filters: Parameters<typeof matchesFilters>[1]) =>
    all.filter((row) => matchesFilters(row, filters, categories)).map((row) => row.description);
  expect(names({ category: FOOD })).toEqual(["Market hall"]);
  expect(names({ category: FUN })).toEqual([]);
  expect(names({ category: "uncategorised" })).toEqual(["Gift", "Old"]);
  expect(names({ sign: "in" })).toEqual(["Gift", "Move"]);
  expect(names({ sign: "out", query: "MARKET" })).toEqual(["Market hall"]);
  expect(matchesFilters(none, {})).toBe(true);
  const loop = [
    { id: FOOD, label: "Food", parent: FUN },
    { id: FUN, label: "Fun", parent: FOOD },
  ];
  expect(
    matchesFilters(tx("2026-12-01", "-3", "x", { category: FOOD }), { category: MARKET }, loop),
  ).toBe(false);
  expect(
    ledgerRows(
      account(ACCOUNT, "current", "0"),
      [market],
      { start: "0001-01-01", end: "9999-12-31" },
      { category: FOOD },
      categories,
    ),
  ).toHaveLength(1);
});

it("writes days the way people do", () => {
  const today = "2026-12-23";
  expect(dayHeading(today, today)).toBe("Today");
  expect(dayHeading("2026-12-22", today)).toBe("Yesterday");
  expect(dayHeading("2026-12-24", today)).toBe("Tomorrow");
  expect(dayText("2027-01-01", today)).not.toContain("2027");
  expect(dayText("2025-12-23", today)).toContain("2025");
  expect(dateText("2026-12-01")).toContain("2026");
  expect([today, "2026-12-24", "2026-12-30"].map((date) => untilText(date, today))).toEqual([
    "today",
    "tomorrow",
    "in 7 days",
  ]);
  expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
});

it("makes a sample with six months of everyday life, all but a few rows filed", () => {
  for (const day of ["2026-12-23", "2026-06-15", "2027-03-01"]) {
    const { rows, transfers } = sampleLedger(Date.parse(`${day}T12:00:00Z`));
    expect(new Set(rows.map((row) => row.day.slice(0, 7))).size).toBe(6);
    expect(rows.length).toBeGreaterThan(250);
    expect(rows.every((row) => row.day <= day)).toBe(true);
    expect(rows.filter((row) => !row.category)).toHaveLength(4);
    expect(new Set(rows.map((row) => row.description)).size).toBeGreaterThan(25);
    expect(transfers.some((row) => row.to === "savings")).toBe(true);
    // The same facts the other apps' samples tell.
    expect(rows.map((row) => row.pence)).toEqual(expect.arrayContaining([-40_800, -33_000]));
  }
});
