// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it } from "vitest";
import {
  describeRecurrence,
  recurringPayments,
  SHIFT_DAYS,
  STOPPED_AFTER_DAYS,
} from "../src/apps/money/lib/data/recurring";
import type { Transaction } from "../src/apps/money/lib/model";

const DAY = 86_400_000;
let n = 0;
const row = (
  description: string,
  date: string,
  amount: string,
  extra: Partial<Transaction> = {},
): Transaction => ({
  id: `https://pod.example/money/transactions/${date.slice(0, 7)}.ttl#t${++n}`,
  account: "https://pod.example/money/accounts/current.ttl#it",
  postingTime: `${date}T09:00:00Z`,
  description,
  amount,
  currency: "GBP",
  ...extra,
});
const formatOf = (amount: string | undefined) => Number(amount).toFixed(2);
const monthly = (description: string, day: string, amount: string, months: string[]) =>
  months.map((month) => row(description, `2026-${month}-${day}`, amount));

describe("recurring payments", () => {
  it("doesn't turn several unnamed manual expenses into a bill", () => {
    const expenses = monthly("Expense", "05", "-20", ["08", "09", "10", "11"]);
    expect(recurringPayments(expenses, "2026-11-20")).toEqual([]);
    expect(
      recurringPayments(
        expenses.map((payment) => ({ ...payment, payee: "https://shop.example/" })),
        "2026-11-20",
      ),
    ).toHaveLength(1);
  });
  it("finds bills and income on a schedule, with their next date", () => {
    const rows = [
      ...monthly("Willow Court · Rent", "01", "-1100", ["08", "09", "10"]),
      ...monthly("Northbank Studio · Salary", "01", "3200", ["08", "09", "10"]),
      // Energy varies a little; still one schedule.
      row("Bright Energy", "2026-08-12", "-86.40"),
      row("Bright Energy", "2026-09-12", "-91.10"),
      row("Bright Energy", "2026-10-12", "-79.95"),
      // Weekly, with the payee field preferred over the description.
      ...["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"].map((date) =>
        row("CARD 1234", date, "-12", { payee: "  City transport " }),
      ),
    ];
    const found = recurringPayments(rows, "2026-10-28");
    expect(found.map((value) => [value.payee, value.amount, value.nextDate, value.count])).toEqual(
      [
        ["City transport", "-12.00", "2026-11-02", 4],
        ["Northbank Studio · Salary", "3200.00", "2026-11-01", 3],
        ["Willow Court · Rent", "-1100.00", "2026-11-01", 3],
        ["Bright Energy", "-79.95", "2026-11-12", 3],
      ].sort(
        (a, b) =>
          String(a[2]).localeCompare(String(b[2])) || String(a[0]).localeCompare(String(b[0])),
      ),
    );
    expect(found.find((value) => value.payee === "Bright Energy")).toMatchObject({
      recurrence: { frequency: "monthly", day: 12 },
      lastDate: "2026-10-12",
      currency: "GBP",
    });
    expect(new Set(found.map((value) => value.key)).size).toBe(found.length);
  });

  it("leaves out transfers, unreadable rows, irregular payees and stopped schedules", () => {
    const rows = [
      ...monthly("Savings", "01", "-350", ["08", "09", "10"]).map((value) => ({
        ...value,
        debitAccount: "x",
      })),
      ...monthly("Savings in", "01", "350", ["08", "09", "10"]).map((value) => ({
        ...value,
        creditAccount: "x",
      })),
      ...monthly("   ", "03", "-5", ["08", "09", "10"]),
      ...monthly("Odd currency", "04", "-5", ["08", "09", "10"]).map((value) => ({
        ...value,
        currency: "XXX",
      })),
      // Amount swings too much to be one bill.
      row("Shop", "2026-08-05", "-5"),
      row("Shop", "2026-09-05", "-95"),
      row("Shop", "2026-10-05", "-50"),
      // Only twice.
      ...monthly("Gym", "06", "-30", ["09", "10"]),
      // Last seen in July: its August date passed long ago.
      ...monthly("Old subscription", "07", "-9.99", ["05", "06", "07"]),
    ];
    expect(recurringPayments(rows, "2026-10-28")).toEqual([]);
  });

  it("keeps a schedule up to a week after a missed date, marked late", () => {
    const rows = monthly("Phone", "12", "-18", ["07", "08", "09"]);
    expect(recurringPayments(rows, "2026-10-12")[0]?.late).toBe(false);
    const late = recurringPayments(rows, `2026-10-${12 + STOPPED_AFTER_DAYS}`);
    expect(late.map((value) => [value.nextDate, value.late])).toEqual([["2026-10-12", true]]);
    expect(recurringPayments(rows, `2026-10-${13 + STOPPED_AFTER_DAYS}`)).toHaveLength(0);
  });

  it("follows a price change and the latest run, ignoring older history", () => {
    const rows = [
      // A small rise stays one schedule, at the new price.
      ...monthly("Rent", "01", "-1100", ["04", "05", "06", "07"]),
      ...monthly("Rent", "01", "-1150", ["08", "09", "10"]),
      // A big rise starts a new run: the old one ends at the change.
      ...monthly("Broadband", "03", "-25", ["01", "02", "03", "04", "05"]),
      ...monthly("Broadband", "03", "-45", ["08", "09", "10"]),
      // Paid on the 5th until June, then moved to the 20th.
      ...monthly("Insurance", "05", "-40", ["01", "02", "03", "04", "05", "06"]),
      ...monthly("Insurance", "20", "-40", ["08", "09", "10"]),
    ];
    const found = recurringPayments(rows, "2026-10-28");
    expect(found.map((value) => [value.payee, value.amount, value.count])).toEqual([
      ["Rent", "-1150.00", 7],
      ["Broadband", "-45.00", 3],
      ["Insurance", "-40.00", 3],
    ]);
    expect(found.find((value) => value.payee === "Insurance")?.recurrence).toEqual({
      frequency: "monthly",
      day: 20,
    });
  });

  it("skips stray one-off payments to the same payee", () => {
    const rows = [
      ...monthly("Gym", "01", "-30", ["06", "07", "08", "09", "10"]),
      // A class paid for separately, mid-month.
      row("Gym", "2026-09-15", "-12"),
      // The latest payment is a one-off too.
      row("Gym", "2026-10-20", "-8"),
    ];
    expect(
      recurringPayments(rows, "2026-10-28").map((value) => [value.amount, value.count]),
    ).toEqual([["-30.00", 5]]);
  });

  it("allows more variation for larger amounts and in whole currency units", () => {
    const rows = [
      // 20% of 310 is 62: still one schedule.
      row("Council tax", "2026-08-01", "-260"),
      row("Council tax", "2026-09-01", "-300"),
      row("Council tax", "2026-10-01", "-310"),
      // Small payments may vary by £5.
      row("Coffee club", "2026-08-02", "-1"),
      row("Coffee club", "2026-09-02", "-5.50"),
      row("Coffee club", "2026-10-02", "-1"),
      // Yen have no minor unit: the floor is 5 yen, not 500.
      ...[
        ["2026-08-03", "-10"],
        ["2026-09-03", "-16"],
        ["2026-10-03", "-10"],
      ].map(([date, amount]) =>
        row("Locker", date as string, amount as string, { currency: "JPY" }),
      ),
    ];
    expect(recurringPayments(rows, "2026-10-28").map((value) => value.payee)).toEqual([
      "Council tax",
      "Coffee club",
    ]);
  });

  it("finds yearly payments, leaving out 29 February with no next date in range", () => {
    const yearly = (date: string) => row("Licence", date, "-169");
    expect(
      recurringPayments(
        [yearly("2024-03-01"), yearly("2025-03-01"), yearly("2026-03-01")],
        "2026-10-28",
      ),
    ).toMatchObject([{ recurrence: { frequency: "yearly" }, nextDate: "2027-03-01" }]);
    const leap = [yearly("2088-02-29"), yearly("2092-02-29"), yearly("2096-02-29")];
    expect(recurringPayments(leap, "2096-03-01")).toEqual([]);
    // No 29 February in 2100: nothing to walk back to.
    expect(recurringPayments([...leap, yearly("2104-02-29")], "2104-03-01")).toEqual([]);
  });

  it("skips one unreadable or zero row without losing its payee", () => {
    const rows = [
      ...monthly("Water", "09", "-30", ["07", "08", "09", "10"]),
      row("Water", "2026-10-09", "-30", { postingTime: "not a date" }),
      row("Water", "2026-10-10", "0"),
      row("Water", "2026-10-11", "not money"),
      // A one-off on the same day as the latest bill.
      row("Water", "2026-10-09", "-2"),
    ];
    expect(recurringPayments(rows, "2026-10-28").map((value) => value.count)).toEqual([4]);
  });

  it("keeps accounts apart", () => {
    const other = "https://pod.example/money/accounts/other.ttl#it";
    const rows = [
      ...monthly("Rent", "01", "-1100", ["08", "09", "10"]),
      ...monthly("Club", "02", "-10", ["08", "09"]),
      ...monthly("Club", "02", "-10", ["10"]).map((value) => ({ ...value, account: other })),
    ];
    expect(recurringPayments(rows, "2026-10-28").map((value) => value.payee)).toEqual(["Rent"]);
  });

  it("counts a payment taken a few days late, after a weekend", () => {
    // 1 November 2026 is a Sunday: the rent leaves on Tuesday the 3rd.
    const rows = [
      ...monthly("Rent", "01", "-1100", ["08", "09", "10"]),
      row("Rent", "2026-11-03", "-1100"),
    ];
    expect(recurringPayments(rows, "2026-11-05")).toMatchObject([
      {
        recurrence: { frequency: "monthly", day: 1 },
        count: 4,
        lastDate: "2026-11-03",
        nextDate: "2026-12-01",
        late: false,
      },
    ]);
    // Not late during the grace days, late after them.
    const before = rows.slice(0, 3);
    expect(recurringPayments(before, `2026-11-0${1 + SHIFT_DAYS}`)[0]?.late).toBe(false);
    expect(recurringPayments(before, `2026-11-0${2 + SHIFT_DAYS}`)[0]?.late).toBe(true);
  });

  it("finds two schedules with one payee, but not daily spending", () => {
    const rows = [
      ...monthly("Northbank · Pay", "01", "1500", ["07", "08", "09", "10"]),
      ...monthly("Northbank · Pay", "15", "1500", ["07", "08", "09", "10"]),
      // Every day for three months is no weekly schedule.
      ...Array.from({ length: 90 }, (_, day) =>
        row("Corner café", new Date(Date.UTC(2026, 7, 1 + day)).toISOString().slice(0, 10), "-3"),
      ),
    ];
    expect(
      recurringPayments(rows, "2026-10-28").map((value) => [
        value.payee,
        describeRecurrence(value.recurrence),
        value.count,
      ]),
    ).toEqual([
      ["Northbank · Pay", "Monthly on the 1st", 4],
      ["Northbank · Pay", "Monthly on the 15th", 4],
    ]);
  });

  it("handles the last day of the month and long histories quickly", () => {
    const ends = ["2026-06-30", "2026-07-31", "2026-08-31", "2026-09-30"];
    expect(
      recurringPayments(
        ends.map((date) => row("Card bill", date, "-40")),
        "2026-10-28",
      ),
    ).toMatchObject([
      { recurrence: { frequency: "monthly", day: "last" }, nextDate: "2026-10-31" },
    ]);
    // Ten years of weekly payments, plus noise from many other payees.
    const weekly = Array.from({ length: 520 }, (_, week) =>
      row("Allotment", new Date(Date.UTC(2016, 10, 7 + week * 7)).toISOString().slice(0, 10), "-4"),
    );
    const noise = Array.from({ length: 3000 }, (_, index) =>
      row(
        `Shop ${index % 40}`,
        new Date(Date.UTC(2017, 0, 1 + index)).toISOString().slice(0, 10),
        `-${1 + (index % 17)}`,
      ),
    );
    // And ten years of thirteen monthly bills.
    const bills = Array.from({ length: 13 * 120 }, (_, index) =>
      row(
        `Bill ${index % 13}`,
        new Date(Date.UTC(2016, 10 + Math.floor(index / 13), 1 + (index % 13)))
          .toISOString()
          .slice(0, 10),
        "-20",
      ),
    );
    const started = performance.now();
    const found = recurringPayments([...weekly, ...noise, ...bills], "2026-10-28");
    expect(performance.now() - started).toBeLessThan(500);
    expect(found.find((value) => value.payee === "Allotment")).toMatchObject({ count: 520 });
    expect(found.filter((value) => value.count === 120)).toHaveLength(13);
  });

  it("follows pay moved earlier by a weekend", () => {
    const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
    // Back to Friday from a weekend.
    const working = (time: number) => {
      const weekday = new Date(time).getUTCDay();
      return weekday === 6 ? time - DAY : weekday === 0 ? time - 2 * DAY : time;
    };
    const months = Array.from({ length: 22 }, (_, index) => index);
    const lastWorking = months.map((month) =>
      row("Last day pay", iso(working(Date.UTC(2025, month + 1, 0))), "2400"),
    );
    const the25th = months.map((month) =>
      row("Pay on the 25th", iso(working(Date.UTC(2025, month, 25))), "1800"),
    );
    expect(
      recurringPayments([...lastWorking, ...the25th], "2026-11-05").map((value) => [
        value.payee,
        describeRecurrence(value.recurrence),
        value.nextDate,
        value.count,
      ]),
    ).toEqual([
      ["Pay on the 25th", "Monthly on the 25th", "2026-11-25", 22],
      ["Last day pay", "Monthly on the last day", "2026-11-30", 22],
    ]);
  });

  it("ignores one-offs of other amounts and keeps a schedule through a price rise", () => {
    const months = ["11", "12", "01", "02", "03", "04", "05", "06", "07", "08", "09", "10"];
    const prime = months.map((month) =>
      row("Amazon", `${month < "11" ? 2026 : 2025}-${month}-03`, "-8.99"),
    );
    const purchases = Array.from({ length: 30 }, (_, index) =>
      row(
        "Amazon",
        new Date(Date.UTC(2025, 10, 5 + index * 11)).toISOString().slice(0, 10),
        `-${20 + ((index * 7) % 57)}`,
      ),
    );
    expect(
      recurringPayments([...prime, ...purchases], "2026-10-28").map((value) => [
        value.amount,
        value.count,
      ]),
    ).toEqual([["-8.99", 12]]);
    // £80 a month, then £110 on 12 October: the schedule carries on.
    const energy = [
      ...monthly("Energy", "12", "-80", ["06", "07", "08", "09"]),
      row("Energy", "2026-10-12", "-110"),
    ];
    // What comes next costs what the last one did, as the change beside it says.
    expect(recurringPayments(energy, "2026-10-18")).toMatchObject([
      {
        amount: "-110.00",
        change: { from: "-80.00", to: "-110.00", up: true, by: "30.00" },
        count: 5,
        lastDate: "2026-10-12",
        nextDate: "2026-11-12",
        late: false,
      },
    ]);
  });

  it("finds no schedules in everyday shopping", () => {
    // A small seeded generator, so the test is the same every run.
    const random = (seed: number) => () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
    };
    const patterns = [
      // Visits a week, lowest and highest amount.
      ["Grocer", 1.5, 30, 60],
      ["Grocer", 2.5, 20, 90],
      ["Takeaway", 1, 18, 28],
      ["Coffee", 4, 3, 4],
      ["Fuel", 0.85, 40, 70],
    ] as const;
    const found: string[] = [];
    for (let seed = 1; seed <= 50; seed++) {
      const next = random(seed);
      for (const [payee, perWeek, low, high] of patterns) {
        const rows: Transaction[] = [];
        for (let day = 0; day < 365; day++) {
          if (next() >= perWeek / 7) continue;
          const date = new Date(Date.UTC(2025, 10, 1 + day)).toISOString().slice(0, 10);
          rows.push(row(payee, date, `-${(low + next() * (high - low)).toFixed(2)}`));
        }
        for (const value of recurringPayments(rows, "2026-10-28")) {
          found.push(`${seed} ${payee} ${describeRecurrence(value.recurrence)} ${value.count}`);
        }
      }
    }
    expect(found).toEqual([]);
    // Varying amounts on the 10th, among many other visits, are still shopping.
    const shop = [
      row("Corner shop", "2026-08-10", "-20"),
      row("Corner shop", "2026-09-10", "-22"),
      row("Corner shop", "2026-10-10", "-18"),
      ...Array.from({ length: 15 }, (_, index) =>
        row(
          "Corner shop",
          new Date(Date.UTC(2026, 7, 12 + index * 4)).toISOString().slice(0, 10),
          `-${50 + index * 2}`,
        ),
      ),
    ];
    expect(recurringPayments(shop, "2026-10-28")).toEqual([]);
    // The same amount every time is a schedule, however busy the payee.
    const fixed = shop.map((value, index) => (index < 3 ? { ...value, amount: "-20" } : value));
    expect(recurringPayments(fixed, "2026-10-28")).toMatchObject([{ count: 3 }]);
  });

  it("takes a new price once it repeats, but not a one-off on the date", () => {
    const energy = [
      ...monthly("Energy", "12", "-80", ["06", "07", "08", "09"]),
      row("Energy", "2026-10-12", "-110"),
      row("Energy", "2026-11-12", "-112"),
    ];
    expect(recurringPayments(energy, "2026-11-14")).toMatchObject([
      { amount: "-112.00", count: 6, nextDate: "2026-12-12" },
    ]);
    const subscription = [
      ...monthly("Stream", "05", "-9.99", ["07", "08", "09", "10"]),
      row("Stream", "2026-11-04", "-250"),
      row("Stream", "2026-11-05", "-9.99"),
    ];
    expect(recurringPayments(subscription, "2026-11-06")).toMatchObject([
      { amount: "-9.99", count: 5, lastDate: "2026-11-05", nextDate: "2026-12-05" },
    ]);
  });

  it("judges a varying bill by its usual amount and counts weekend moves as on time", () => {
    const phone = [
      ["06", "-40"],
      ["07", "-46"],
      ["08", "-35"],
      ["09", "-44"],
      ["10", "-34"],
    ].map(([month, amount]) => row("Phone", `2026-${month}-20`, amount as string));
    // 1 August 2026 is a Saturday; 14 March 2026 too.
    const rent = [
      row("Rent", "2026-08-03", "-1100"),
      ...monthly("Rent", "01", "-1100", ["09", "10"]),
    ];
    const insurance = ["2023-03-14", "2024-03-14", "2025-03-17", "2026-03-16"].map((date) =>
      row("Insurance", date, "-310"),
    );
    // Weekly pay may vary; weekly payments out may not.
    const pay = ["380", "470", "415", "440", "395"].map((amount, index) =>
      row("Hours", `2026-10-${String(2 + index * 7).padStart(2, "0")}`, amount),
    );
    expect(
      recurringPayments([...phone, ...rent, ...insurance, ...pay], "2026-10-28").map((value) => [
        value.payee,
        describeRecurrence(value.recurrence),
        value.count,
      ]),
    ).toEqual([
      ["Rent", "Monthly on the 1st", 3],
      ["Hours", "Weekly", 5],
      ["Phone", "Monthly on the 20th", 5],
      ["Insurance", "Yearly", 4],
    ]);
  });

  it("describes schedules in words", () => {
    expect(describeRecurrence({ frequency: "weekly" })).toBe("Weekly");
    expect(describeRecurrence({ frequency: "biweekly" })).toBe("Every 2 weeks");
    expect(describeRecurrence({ frequency: "yearly" })).toBe("Yearly");
    expect(describeRecurrence({ frequency: "monthly", day: "last" })).toBe(
      "Monthly on the last day",
    );
    expect(
      [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map((day) =>
        describeRecurrence({ frequency: "monthly", day }).replace("Monthly on the ", ""),
      ),
    ).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "31st"]);
  });
});

describe("a price that changed", () => {
  const change = (amounts: string[]) =>
    recurringPayments(
      amounts.map((amount, index) => row("Songbird Music", `2026-0${index + 1}-03`, amount)),
      `2026-0${amounts.length}-20`,
    )[0]?.change;
  it("says what it was, what it is and since when", () => {
    expect(change(["-9.99", "-9.99", "-9.99", "-11.99"])).toEqual({
      from: "-9.99",
      to: "-11.99",
      up: true,
      by: "2.00",
      date: "2026-04-03",
    });
    expect(change(["-9.99", "-9.99", "-7.99", "-7.99"])).toMatchObject({
      up: false,
      by: "2.00",
      date: "2026-03-03",
    });
    expect(change(["100", "100", "100", "110"])).toMatchObject({ up: true, by: "10.00" });
  });
  it("says nothing of a steady price, an old change or a bill that always varies", () => {
    expect(change(["-9.99", "-9.99", "-9.99"])).toBeUndefined();
    expect(change(["-9.99", "-9.99", "-11.99", "-11.99", "-11.99", "-11.99"])).toBeUndefined();
    expect(change(["-80", "-84", "-88", "-91"])).toBeUndefined();
  });
  it("lists the price it announces, however large the rise and in every later payment", () => {
    for (const amounts of [
      ["-20", "-20", "-20", "-20", "-20", "-20", "-28"],
      ["-20", "-20", "-20", "-25", "-25"],
      ["-9.99", "-9.99", "-9.99", "-11.99"],
      ["-100", "-100", "-100", "-60", "-60"],
    ]) {
      const [found] = recurringPayments(
        amounts.map((amount, index) => row("Gym", `2026-0${index + 1}-03`, amount)),
        `2026-0${amounts.length}-20`,
      );
      expect(found?.change?.to).toBe(formatOf(amounts.at(-1)));
      expect(found?.amount).toBe(found?.change?.to);
    }
  });
  it("tells two steady payments to one payee on one day apart, in whatever order they are read", () => {
    const months = ["01", "02", "03", "04", "05", "06", "07"];
    for (const [low, high] of [
      ["-2.99", "-6.99"],
      ["-100", "-120"],
    ] as const)
      for (let order = 0; order < 2 ** months.length; order++) {
        const rows = months.flatMap((month, index) => {
          const first = (order >> index) & 1;
          return [low, high].map((amount, at) =>
            row("Apple", `2026-${month}-03`, amount, {
              id: `${month}-${at === first ? "a" : "b"}`,
            }),
          );
        });
        const found = recurringPayments(rows, "2026-07-20");
        expect(found.map((value) => [value.amount, value.change, value.count]).sort()).toEqual(
          [
            [formatOf(high), undefined, 7],
            [formatOf(low), undefined, 7],
          ].sort(),
        );
      }
  });
  it("says nothing when the old or the new amount is another payment to them", () => {
    const steady = monthly("Sam", "01", "-100", ["03", "04", "05", "06"]);
    const extra = (date: string, amount: string) =>
      recurringPayments(
        [...steady, row("Sam", "2026-07-01", "-110"), row("Sam", date, amount)],
        "2026-07-20",
      ).map((value) => [value.amount, value.count, Boolean(value.change)]);
    expect(extra("2026-07-10", "-5")).toEqual([["-110.00", 5, true]]);
    expect(extra("2026-07-10", "-100")).toEqual([["-110.00", 5, false]]);
    expect(extra("2026-04-15", "-110")).toEqual([["-110.00", 5, false]]);
    // A second order on the 3rd carries on after the longer first one stops: it isn't a rise of
    // the first, and is there once.
    const two = [
      ...monthly("Alex", "01", "-100", ["01", "02", "03", "04", "05", "06"]),
      ...monthly("Alex", "03", "-140", ["03", "04", "05", "06", "07"]),
    ];
    expect(
      recurringPayments(two, "2026-07-05").map((value) => [
        value.amount,
        value.nextDate,
        value.count,
        value.change,
      ]),
    ).toEqual([
      ["-100.00", "2026-07-01", 6, undefined],
      ["-140.00", "2026-08-03", 5, undefined],
    ]);
    // A one-off on the day of the usual one, whichever is read first.
    for (const id of ["a", "zz"]) {
      const [found, ...others] = recurringPayments(
        [
          ...steady.slice(0, 3),
          row("Sam", "2026-06-01", "-100", { id: "m" }),
          row("Sam", "2026-06-01", "-110", { id }),
        ],
        "2026-06-20",
      );
      expect(found).toMatchObject({ amount: "-100.00", count: 4 });
      expect(found?.change).toBeUndefined();
      expect(others).toEqual([]);
    }
  });
  it("stops calling an old change news, also for a bill that comes once a year", () => {
    const insurance = (last: number) =>
      recurringPayments(
        [2021, 2022, 2023, 2024, 2025, 2026]
          .filter((year) => year <= last)
          .map((year) => row("Insurance", `${year}-05-02`, year < 2024 ? "-200" : "-230")),
        `${last}-12-24`,
      )[0];
    // The latest payment is what the next one will be like, even half a year on.
    expect(insurance(2024)?.change).toMatchObject({ date: "2024-05-02", up: true });
    expect(insurance(2025)?.change).toBeUndefined();
    expect(insurance(2026)).toMatchObject({ amount: "-230.00", count: 6 });
    expect(insurance(2026)?.change).toBeUndefined();
  });
});

describe("one payment that differs", () => {
  const found = (rows: Transaction[], today: string) =>
    recurringPayments(rows, today).map((value) => [value.amount, value.nextDate, value.count]);
  const gym = (amounts: string[]) =>
    amounts.map((amount, index) =>
      row("Gym", `2026-${String(index + 1).padStart(2, "0")}-05`, amount),
    );

  it("keeps a bill whose new price is what a one-off cost before", () => {
    const rows = [
      ...monthly("Gym", "05", "-20", ["04", "05", "06", "07", "08", "09", "10"]),
      row("Gym", "2026-08-19", "-28"),
      row("Gym", "2026-11-05", "-28"),
    ];
    // It used to leave the list a week after 5 November.
    expect(found(rows, "2026-11-20")).toEqual([["-28.00", "2026-12-05", 8]]);
    // It may be two different things, so no price rise is announced.
    expect(recurringPayments(rows, "2026-11-20")[0]?.change).toBeUndefined();
  });

  it("keeps a weekly bill whose new price is what a one-off cost before", () => {
    const weekly = ["09-07", "09-14", "09-21", "09-28", "10-05", "10-12"].map((date) =>
      row("Class", `2026-${date}`, "-10"),
    );
    const rows = [...weekly, row("Class", "2026-09-24", "-12"), row("Class", "2026-10-19", "-12")];
    expect(found(rows, "2026-10-22")).toEqual([["-12.00", "2026-10-26", 7]]);
    expect(found([...rows, row("Class", "2026-10-26", "-12")], "2026-10-30")).toEqual([
      ["-12.00", "2026-11-02", 8],
    ]);
  });

  it("keeps a bill whose price changes on 29 February, when four years earlier had none", () => {
    const rows = [
      ...["2103-10-31", "2103-11-30", "2103-12-31", "2104-01-31"].map((date) =>
        row("Gym", date, "-20"),
      ),
      row("Gym", "2104-02-29", "-28"),
    ];
    expect(found(rows, "2104-03-02")).toEqual([["-28.00", "2104-03-31", 5]]);
  });

  it("still leaves another schedule's payment to that schedule", () => {
    const rows = [
      ...monthly("Alex", "01", "-100", ["01", "02", "03", "04", "05", "06", "07"]),
      ...monthly("Alex", "03", "-140", ["06", "07", "08"]),
    ];
    expect(found(rows, "2026-08-05")).toEqual([
      ["-100.00", "2026-08-01", 7],
      ["-140.00", "2026-09-03", 3],
    ]);
  });

  it("expects the higher bill and the lower income until a second payment agrees", () => {
    const next = (amounts: string[]) =>
      found(gym(amounts), `2026-0${amounts.length}-20`).map(([amount]) => amount);
    expect(next(["-20", "-20", "-20", "-12"])).toEqual(["-20.00"]);
    expect(next(["-20", "-20", "-20", "-17"])).toEqual(["-20.00"]);
    expect(next(["-20", "-20", "-20", "-12", "-12"])).toEqual(["-12.00"]);
    expect(next(["-20", "-20", "-20", "-12", "-20"])).toEqual(["-20.00"]);
    expect(next(["-20", "-20", "-20", "-28"])).toEqual(["-28.00"]);
    expect(next(["-20", "-20", "-20", "-28", "-20"])).toEqual(["-20.00"]);
    expect(next(["2000", "2000", "2000", "2900"])).toEqual(["2000.00"]);
    expect(next(["2000", "2000", "2000", "2900", "2900"])).toEqual(["2900.00"]);
    expect(next(["2000", "2000", "2000", "1500"])).toEqual(["1500.00"]);
    // A bill that varies has no usual price to go back to.
    expect(next(["-80", "-84", "-88", "-83"])).toEqual(["-83.00"]);
  });

  it("keeps a bill or income after one payment of quite another size", () => {
    const steady = Array.from({ length: 6 }, () => "-20");
    // Before, it left the list a week later, and for three months.
    expect(found(gym([...steady, "-50"]), "2026-07-20")).toEqual([["-50.00", "2026-08-05", 7]]);
    expect(found(gym([...steady, "-50", "-20"]), "2026-08-20")).toEqual([
      ["-20.00", "2026-09-05", 8],
    ]);
    expect(found(gym([...steady, "-50", "-50"]), "2026-08-20")).toEqual([
      ["-50.00", "2026-09-05", 8],
    ]);
    expect(found(gym(["2000", "2000", "2000", "2000", "4500"]), "2026-05-20")).toEqual([
      ["2000.00", "2026-06-05", 5],
    ]);
    // Until the usual one is overdue it may still come.
    expect(found(gym([...steady, "-50"]), "2026-07-07")).toEqual([["-20.00", "2026-07-05", 6]]);
    // Two that agree with nothing are no bill.
    expect(found(gym([...steady, "-50", "-200"]), "2026-08-20")).toEqual([]);
  });
});
