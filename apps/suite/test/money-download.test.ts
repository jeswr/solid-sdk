// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  type AccountSummary,
  correctBalance,
  createAccount,
  listAccounts,
} from "../src/apps/money/lib/data/accounts";
import { type MoneyClient, storeOf } from "../src/apps/money/lib/data/container";
import {
  accountNames,
  csvFileName,
  reportCsv,
  transactionsCsv,
} from "../src/apps/money/lib/data/download";
import { monthlyTotals } from "../src/apps/money/lib/data/figures";
import {
  commitImport,
  previewImport,
  recoveryPreview,
  suggestMapping,
} from "../src/apps/money/lib/data/import";
import { allTransactions, matchesFilters } from "../src/apps/money/lib/data/ledger";
import { buildReport, reportRows } from "../src/apps/money/lib/data/reports";
import { cellText, parseCsv } from "../src/apps/money/lib/import";
import type { Transaction } from "../src/apps/money/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

const TODAY = "2026-12-20";
const A = "https://download.example/money/accounts/a.ttl#account";
const B = "https://download.example/money/accounts/b.ttl#account";
const GONE = "https://download.example/money/accounts/gone.ttl#account";
const FOOD = "https://download.example/money/categories.ttl#food";
const SHOP = "https://download.example/money/categories.ttl#shop";
const accounts = [
  { id: A, label: "Current" },
  { id: B, label: "Current" },
];
const categories = [
  { id: FOOD, label: "Food" },
  { id: SHOP, label: "=Shop", parent: FOOD },
];
let count = 0;
const row = (extra: Partial<Transaction>): Transaction => ({
  id: `https://download.example/money/transactions/2026-12.ttl#t${++count}`,
  account: A,
  postingTime: "2026-12-03",
  amount: "-20",
  currency: "GBP",
  description: "Market",
  ...extra,
});

describe("transactions as a file", () => {
  it("writes ISO dates, exact plain amounts and text no spreadsheet runs", () => {
    const csv = transactionsCsv(
      [
        row({ category: SHOP, description: 'Café "Nord", Ltd\nTwo lemons\nand a lime' }),
        row({ postingTime: "2026-12-04T10:00:00Z", description: "=HYPERLINK(1)\n@note" }),
        row({ debitAccount: A, creditAccount: B, amount: "-1234.5", description: "Transfer" }),
        row({ account: B, debitAccount: GONE, creditAccount: B, amount: "7", currency: "JPY" }),
        row({ account: GONE, amount: "1.234", category: "https://elsewhere.example/x" }),
      ],
      accounts,
      categories,
    );
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(parseCsv(csv)).toEqual([
      ["Date", "Account", "Payee", "Category", "Amount", "Currency", "Transfer partner", "Notes"],
      [
        "2026-12-03",
        "Current",
        'Café "Nord", Ltd',
        "'=Shop",
        "-20.00",
        "GBP",
        "",
        "Two lemons\nand a lime",
      ],
      ["2026-12-04", "Current", "'=HYPERLINK(1)", "", "-20.00", "GBP", "", "'@note"],
      ["2026-12-03", "Current", "Transfer", "", "-1234.50", "GBP", "Current (2)", ""],
      ["2026-12-03", "Current (2)", "Market", "", "7", "JPY", "Another account", ""],
      ["2026-12-03", "Another account", "Market", "", "1.234", "GBP", "", ""],
    ]);
  });
  it("has the balance after each row for one account", () => {
    const csv = transactionsCsv(
      [{ ...row({}), runningBalance: "980" }, row({})],
      accounts,
      categories,
      true,
    );
    expect(parseCsv(csv).map((line) => line[6])).toEqual(["Balance", "980.00", ""]);
  });
  it("tells accounts of one name apart, and names the file", () => {
    expect([
      ...accountNames([
        ...accounts,
        { id: "z", label: "Current (2)" },
        { id: "zz", label: "Current" },
      ]).values(),
    ]).toEqual(["Current", "Current (2)", "Current (2) (2)", "Current (3)"]);
    // Whichever was read first. A file's names could otherwise point at the wrong account.
    expect(accountNames([...accounts].reverse())).toEqual(accountNames(accounts));
    expect(accountNames([...accounts].reverse()).get(B)).toBe("Current (2)");
    expect(csvFileName("Épargne / Été", "2026-12-24")).toBe("money-epargne-ete-2026-12-24.csv");
    expect(csvFileName("🏦")).toBe("money.csv");
  });
  it("only undoes an apostrophe that a download put there", () => {
    expect(["'=1+1", "'- tea", "'tis", " plain "].map(cellText)).toEqual([
      "=1+1",
      "- tea",
      "'tis",
      "plain",
    ]);
  });
});

it("writes a report as one table whose categories add up to its spending", () => {
  const rows = [
    row({ category: SHOP }),
    row({ category: FOOD, amount: "-5" }),
    row({ amount: "-1" }),
    row({ amount: "100", postingTime: "2026-11-30" }),
  ];
  const report = buildReport(rows, categories, "GBP", "month", TODAY);
  const months = monthlyTotals(reportRows(rows, categories, "GBP"), "GBP", TODAY).slice(-2);
  const table = parseCsv(reportCsv(report, months, categories, TODAY));
  const period = ["2026-12-01", TODAY];
  expect(table).toEqual([
    ["Part", "Name", "Within", "From", "To", "Amount", "Currency"],
    ["Total", "Money in", "", ...period, "0.00", "GBP"],
    ["Total", "Spending", "", ...period, "26.00", "GBP"],
    ["Total", "Left over", "", ...period, "-26.00", "GBP"],
    ["Spending by category", "'=Shop", "Food", ...period, "20.00", "GBP"],
    ["Spending by category", "Food", "", ...period, "5.00", "GBP"],
    ["Spending by category", "Uncategorised", "", ...period, "1.00", "GBP"],
    ["Month by month", "Money in", "", "2026-11-01", "2026-11-30", "100.00", "GBP"],
    ["Month by month", "Spending", "", "2026-11-01", "2026-11-30", "0.00", "GBP"],
    ["Month by month", "Money in", "", ...period, "0.00", "GBP"],
    ["Month by month", "Spending", "", ...period, "26.00", "GBP"],
  ]);
});

async function setup() {
  const pod = createDemoPod({ root: "https://download.example/", latency: 0 });
  const client: MoneyClient = {
    fetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}profile#me`,
    mode: "demo",
  };
  for (const [key, currency] of [
    ["a", "GBP"],
    ["b", "EUR"],
  ] as const)
    await createAccount(client, key, {
      name: key === "a" ? "Current" : "Euros",
      type: "current",
      currency,
      openingBalance: "100",
      date: "2026-01-01",
    });
  const list = async () => {
    const found = await listAccounts(client, TODAY);
    return [A, B].map((id) => must(found.find((item) => item.id === id))) as [
      AccountSummary,
      AccountSummary,
    ];
  };
  return { client, list };
}

it("a downloaded file goes back into each of its accounts, and is then all duplicates", async () => {
  const [from, to] = [await setup(), await setup()];
  const rows = [
    row({ description: "=1+1\nA note", amount: "-1.5" }),
    row({ description: "Market" }),
    // Two of the same on one day are two payments. The second used to be left out.
    row({ description: "Coffee", amount: "-3" }),
    row({ description: "Coffee", amount: "-3" }),
    // One side of a transfer, as a payment of its own account.
    row({ debitAccount: A, creditAccount: GONE, amount: "-40", description: "Transfer\nRoof" }),
    row({ account: B, currency: "EUR", description: "Kiosk", amount: "3" }),
  ];
  await storeOf(from.client).saveTransactions(rows);
  const named = [
    { id: A, label: "Current" },
    { id: B, label: "Euros" },
  ];
  const csv = transactionsCsv(await allTransactions(from.client), named, []);
  const { options, fileAccounts, accountColumn } = suggestMapping(csv);
  expect([fileAccounts, accountColumn]).toEqual([["Current", "Euros"], 1]);
  const preview = (client: MoneyClient, id: string, currency: string, value: string) =>
    previewImport(client, id, currency, csv, "csv", {
      ...options,
      only: { column: accountColumn, value },
    });
  // Where it came from, every row is known, also the one a formula guard was put on.
  for (const [id, currency, name, size] of [
    [A, "GBP", "Current", 5],
    [B, "EUR", "Euros", 1],
  ] as const) {
    const found = await preview(from.client, id, currency, name);
    expect(found.map(({ duplicate, include }) => [duplicate, include])).toEqual(
      Array(size).fill([true, false]),
    );
  }
  // Into an empty Money, one account after the other from the same file.
  for (const [id, currency, value] of [
    [A, "GBP", "Current"],
    [B, "EUR", "Euros"],
  ] as const) {
    const only = { column: accountColumn, value };
    expect(await recoveryPreview(to.client, id, currency, csv, "csv", only)).toBeUndefined();
    await commitImport(
      to.client,
      id,
      currency,
      csv,
      "csv",
      { ...options, only },
      await preview(to.client, id, currency, value),
      () => {},
    );
    await expect(recoveryPreview(to.client, id, currency, csv, "csv", only)).rejects.toThrow(
      "already been imported",
    );
  }
  const essence = (all: Transaction[]) =>
    all
      .map((item) => [item.account, item.postingTime, item.amount, item.description.split("\n")[0]])
      .sort();
  expect(essence(await allTransactions(to.client))).toEqual(essence(rows));
  // The notes and categories in the file are not read back.
  for (const item of await allTransactions(to.client))
    expect([item.description.includes("\n"), item.category, item.debitAccount]).toEqual([
      false,
      undefined,
      undefined,
    ]);
  // A longer file of the same days brings in only what is new.
  const longer = `${csv.trimEnd()}\r\n2026-12-03,Current,Coffee,,-3.00,GBP,,\r\n`;
  const more = await previewImport(to.client, A, "GBP", longer, "csv", {
    ...options,
    only: { column: accountColumn, value: "Current" },
  });
  expect(more.map(({ include }) => include)).toEqual([false, false, false, false, false, true]);
  // Without an account column, or without names, there is nothing to choose from.
  expect(suggestMapping("Date,Payee,Amount\n2026-12-01,Tea,-1").fileAccounts).toEqual([]);
  expect(suggestMapping("2026-12-01,Tea,-1").fileAccounts).toEqual([]);
});

it("puts a wrong opening balance right, once, and not over someone else's change", async () => {
  const { client, list } = await setup();
  const [{ balance }] = await list();
  await correctBalance(client, balance, "120.5");
  await correctBalance(client, balance, "120.5");
  expect((await list())[0]).toMatchObject({ currentBalance: "120.5", asOf: balance.asOf });
  await expect(correctBalance(client, balance, "7")).rejects.toMatchObject({ status: 412 });
  await expect(correctBalance(client, balance, "1.234")).rejects.toThrow("invalid-amount");
});

it("finds a payment by its amount, however it is typed", () => {
  const rows = [
    row({ amount: "-12.5", description: "Tea" }),
    row({ amount: "12.99", description: "Refund" }),
    row({ amount: "-1234", description: "Rent" }),
    row({ amount: "-1.23", description: "Gum" }),
    row({ amount: "-12", currency: "ZZZ", description: "Odd" }),
  ];
  const found = (query: string) => {
    const filters = { query, accountNames: new Map([[A, "Current"]]) };
    return rows.filter((item) => matchesFilters(item, filters)).map((item) => item.description);
  };
  expect(found("12")).toEqual(["Tea", "Refund", "Odd"]);
  expect(found("£12.50")).toEqual(["Tea"]);
  expect(found("-12.5")).toEqual(["Tea"]);
  expect(found("1,234.00")).toEqual(["Rent"]);
  // Two readings: both are looked for.
  expect(found("1,234")).toEqual(["Rent", "Gum"]);
  expect(found("€12.50")).toEqual([]);
  expect(found("ten")).toEqual([]);
});
