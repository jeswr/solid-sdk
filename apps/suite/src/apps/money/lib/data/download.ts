// AUTHORED-BY Claude Opus 5.6
/**
 * Files a person takes out of Money. They are CSV that Excel, Numbers and Google Sheets open as a
 * table: UTF-8 with a byte order mark, ISO dates and plain signed numbers. Money's statement
 * import reads the transactions back, and knows them for the ones it has.
 */
import type { Category, Transaction } from "@jeswr/solid-money";
import { serializeCsv } from "@/apps/sheets/lib/univer-spike/csv";
import { csvPlainText } from "@/lib/csv-formula";
import { formatMoney } from "../reports";
import { resolveCategory } from "./categories";
import { isTransfer, lastDayOf, type MonthTotals, noteOf, titleOf } from "./figures";
import { type MoneyReport, storedMoney } from "./reports";

const file = (rows: readonly (readonly string[])[]) => `\uFEFF${serializeCsv(rows)}`;

/**
 * What each account is called in a file: two of the same name are told apart by a number, which
 * doesn't depend on the order they were read in.
 */
export function accountNames(
  accounts: readonly { readonly id: string; readonly label: string }[],
): Map<string, string> {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const { id, label } of [...accounts].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    let name = label.trim();
    for (let count = 2; taken.has(name); count++) name = `${label.trim()} (${count})`;
    taken.add(name);
    names.set(id, name);
  }
  return names;
}

/** With the currency's own decimals, so that a column lines up; else exactly as it is stored. */
function amountOf(currency: string, amount: string) {
  try {
    return formatMoney(storedMoney(currency, amount));
  } catch {
    return amount;
  }
}

/**
 * One line for each row given, in the same order. A transfer is told from its own account's side.
 * A split payment is one line with its full amount too, so that the amounts add up and an import
 * knows it for the one it has; a column at the end says how it is split, when any is.
 */
export function transactionsCsv(
  rows: readonly (Transaction & { readonly runningBalance?: string })[],
  accounts: readonly { readonly id: string; readonly label: string }[],
  categories: readonly Category[],
  /** Adds the balance after each row, for one account's list. */
  balances = false,
): string {
  const names = accountNames(accounts);
  const labels = new Map(categories.map(({ id, label }) => [id, label]));
  const partner = (row: Transaction) => {
    const other = row.account === row.debitAccount ? row.creditAccount : row.debitAccount;
    return names.get(other as string) ?? "Another account";
  };
  const labelOf = (category: string | undefined) =>
    labels.get(resolveCategory(category, categories) ?? "") ?? "";
  const split = rows.some((row) => row.parts);
  const partsOf = (row: Transaction) =>
    (row.parts ?? [])
      .map(
        ({ amount, category }) =>
          `${labelOf(category) || "Uncategorised"} ${amountOf(row.currency, amount)}`,
      )
      .join("; ");
  return file([
    [
      "Date",
      "Account",
      "Payee",
      "Category",
      "Amount",
      "Currency",
      ...(balances ? ["Balance"] : []),
      "Transfer partner",
      "Notes",
      ...(split ? ["Split"] : []),
    ],
    ...rows.map((row) => [
      row.postingTime.slice(0, 10),
      csvPlainText(names.get(row.account) ?? "Another account"),
      csvPlainText(titleOf(row)),
      csvPlainText(row.parts ? "Split" : labelOf(row.category)),
      amountOf(row.currency, row.amount),
      row.currency,
      ...(balances
        ? [row.runningBalance === undefined ? "" : amountOf(row.currency, row.runningBalance)]
        : []),
      isTransfer(row) ? csvPlainText(partner(row)) : "",
      csvPlainText(noteOf(row)),
      ...(split ? [csvPlainText(partsOf(row))] : []),
    ]),
  ]);
}

/**
 * A report as one table: its totals, spending in each category by itself (so the column adds up),
 * and the months.
 */
export function reportCsv(
  /** The report with every category on its own line. */
  report: MoneyReport,
  months: readonly MonthTotals[],
  categories: readonly Category[],
  today: string,
): string {
  const { currency, current } = report;
  const parents = new Map(categories.map(({ id, parent }) => [id, parent]));
  const labels = new Map(categories.map(({ id, label }) => [id, label]));
  const line = (
    part: string,
    name: string,
    within: string,
    period: { start: string; end: string },
    amount: string,
  ) => [part, csvPlainText(name), csvPlainText(within), period.start, period.end, amount, currency];
  return file([
    ["Part", "Name", "Within", "From", "To", "Amount", "Currency"],
    line("Total", "Money in", "", current, report.income.amount),
    line("Total", "Spending", "", current, report.expense.amount),
    line("Total", "Left over", "", current, report.net.amount),
    ...report.categories.map((row) =>
      line(
        "Spending by category",
        row.label,
        labels.get(parents.get(row.id ?? "") ?? "") ?? "",
        current,
        row.amount,
      ),
    ),
    ...months.flatMap(({ month, income, spent }) => {
      const last = lastDayOf(month);
      const period = { start: `${month}-01`, end: last > today ? today : last };
      return [
        line("Month by month", "Money in", "", period, formatMoney(income)),
        line("Month by month", "Spending", "", period, formatMoney(spent)),
      ];
    }),
  ]);
}

/** Such as "money-daily-spending-2026-12-24.csv". */
export const csvFileName = (...parts: readonly string[]) =>
  `${["money", ...parts]
    .map((part) =>
      part
        .normalize("NFKD")
        .replace(/[^\p{L}\p{N}\s-]/gu, "")
        .trim()
        .replace(/\s+/g, "-")
        .slice(0, 60)
        .toLowerCase(),
    )
    .filter(Boolean)
    .join("-")}.csv`;
