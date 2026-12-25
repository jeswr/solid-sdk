// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  accountHref,
  categoryHref,
  payeeHref,
  transactionHref,
} from "../src/apps/money/lib/address";
import type { AccountSummary } from "../src/apps/money/lib/data/accounts";
import { titleOf } from "../src/apps/money/lib/data/figures";
import { type Found, finder } from "../src/apps/money/lib/data/find";
import type { Category, Transaction } from "../src/apps/money/lib/model";
import { decodeRef } from "../src/lib/refs";

const at = (path: string) => `https://find.example/money/${path}`;
const MAIN = at("accounts/main.ttl#it");
const POT = at("accounts/pot.ttl#it");
const account = (id: string, label: string): AccountSummary => ({
  id,
  label,
  type: "current",
  currency: "GBP",
  currentBalance: "0",
  asOf: "2026-01-01",
  balance: { id: `${id}-b`, account: id, amount: "0", currency: "GBP", asOf: "2026-01-01" },
});
const accounts = [account(MAIN, "Current account"), account(POT, "Coffee machine pot")];
const categories: Category[] = [
  { id: at("categories.ttl#food"), label: "Food" },
  { id: at("categories.ttl#coffee"), label: "Coffee", parent: at("categories.ttl#food") },
  { id: at("categories.ttl#cafes"), label: "Cafés and bars" },
];
let made = 0;
const tx = (
  description: string,
  postingTime: string,
  amount = "-3.40",
  more: Partial<Transaction> = {},
): Transaction => ({
  id: at(`transactions/${postingTime.slice(0, 7)}.ttl#t${++made}`),
  account: MAIN,
  postingTime,
  description,
  amount,
  currency: "GBP",
  ...more,
});
const legs = (date: string): Transaction[] => {
  const between = { debitAccount: MAIN, creditAccount: POT };
  return [
    tx("Saving up", date, "-50", between),
    tx("Saving up", date, "50", { ...between, account: POT }),
  ];
};
const nameOf = (found: Found) => {
  switch (found.kind) {
    case "account":
      return `account ${found.account.label}`;
    case "category":
      return `category ${found.category.label}`;
    case "payee":
      return `payee ${found.payee.name} ${found.payee.count}`;
    case "transaction":
      return `${titleOf(found.row)} ${found.row.postingTime} ${found.row.amount}`;
  }
};
const searching = (rows: readonly Transaction[]) => {
  const find = finder(accounts, categories, rows);
  return (query: string, limit?: number) => find(query, limit).map(nameOf);
};

describe("suggestions while somebody types in Money", () => {
  const rows = [
    tx("Pilot Light Coffee", "2026-11-02"),
    tx("Pilot Light Coffee", "2026-11-20", "-4.10"),
    tx("Pilot Light Coffee", "2026-11-09", "-2.95"),
    tx("Corner Shop\nfor the coffee morning", "2026-10-30", "-12.50"),
    tx("Café Nero", "2026-10-01", "-5"),
    ...legs("2026-11-15"),
  ];
  const find = searching(rows);

  it("puts the best name first, whatever it is, and the latest payments below", () => {
    expect(find("coffee")).toEqual([
      "category Coffee",
      "account Coffee machine pot",
      "payee Pilot Light Coffee 3",
      "Pilot Light Coffee 2026-11-20 -4.10",
      // By the accounts it was between, as its row says.
      "Saving up 2026-11-15 -50",
      "Pilot Light Coffee 2026-11-09 -2.95",
    ]);
  });

  it("keeps room for payments when many places match, and fills it when few do", () => {
    expect(find("c", 4)).toEqual([
      "account Current account",
      "account Coffee machine pot",
      "Pilot Light Coffee 2026-11-20 -4.10",
      "Saving up 2026-11-15 -50",
    ]);
    expect(find("pilot", 3)).toEqual([
      "payee Pilot Light Coffee 3",
      "Pilot Light Coffee 2026-11-20 -4.10",
      "Pilot Light Coffee 2026-11-09 -2.95",
    ]);
  });

  it("finds words in any order, half typed, without accents, and inside a name", () => {
    expect(find("cof pil")[0]).toBe("payee Pilot Light Coffee 3");
    expect(find("CAFE")).toEqual(["category Cafés and bars", "Café Nero 2026-10-01 -5"]);
    expect(find("ffee")).toContain("category Coffee");
    expect(find("&")).toEqual([]);
  });

  it("finds an amount and a note, as the list does", () => {
    expect(find("12.50")).toEqual(["Corner Shop 2026-10-30 -12.50"]);
    expect(find("4")).toEqual(["Pilot Light Coffee 2026-11-20 -4.10"]);
    expect(find("morning")).toEqual(["Corner Shop 2026-10-30 -12.50"]);
  });

  it("finds a transfer once, by the accounts it was between, or its own words", () => {
    expect(find("current account to")).toEqual(["Saving up 2026-11-15 -50"]);
    expect(find("saving")).toEqual(["Saving up 2026-11-15 -50"]);
    // Its other account isn't known here, so both the row and its own words are what there is.
    const [, credit] = legs("2026-11-15");
    const alone = { ...(credit as Transaction), debitAccount: at("accounts/gone.ttl#it") };
    expect(searching([alone])("saving")).toEqual(["Saving up 2026-11-15 50"]);
    const { debitAccount: _debit, ...nameless } = alone;
    expect(searching([nameless])("saving")).toEqual(["Saving up 2026-11-15 50"]);
  });

  it("puts the later of two on one day first, and answers nothing with nothing", () => {
    const same = [tx("Tea", "2026-11-01", "-1"), tx("Tea shop", "2026-11-01", "-2")];
    expect(searching(same)("tea")).toEqual(["Tea shop 2026-11-01 -2", "Tea 2026-11-01 -1"]);
    expect(find("  ")).toEqual([]);
    expect(find("zebra")).toEqual([]);
  });
});

it("gives each its own address", () => {
  const read = (href: string) => new URL(href, "https://suite.example");
  expect(decodeRef(accountHref(MAIN).split("/").at(-1) as string)).toBe(MAIN);
  const category = read(categoryHref(at("categories.ttl#food")));
  expect(category.searchParams.get("category")).toBe(at("categories.ttl#food"));
  expect(read(payeeHref("Fish & Chips")).searchParams.get("q")).toBe("Fish & Chips");
  const { pathname, searchParams } = read(transactionHref(at("transactions/2026-11.ttl#t"), "A+B"));
  expect(pathname).toBe("/money/transactions");
  expect(searchParams.get("q")).toBe("A+B");
  expect(decodeRef(searchParams.get("open") as string)).toBe(at("transactions/2026-11.ttl#t"));
});
