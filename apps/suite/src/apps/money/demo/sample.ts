// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import {
  type Category,
  monthKey,
  putTransaction,
  type Transaction,
  validateTransaction,
} from "@jeswr/solid-money";
import { addDays, storyDates } from "@/lib/demo-pod/story/facts";
import type { PodSession } from "@/lib/session/pod-session";
import { parseMoney } from "../lib/budget";
import type { AccountSummary } from "../lib/data/accounts";
import { createAccount } from "../lib/data/accounts";
import { saveBudgetAssignments } from "../lib/data/budget";
import { saveCategories } from "../lib/data/categories";
import { provision, storeOf } from "../lib/data/container";
import { allTransactions, createTransfer, transactionKey } from "../lib/data/ledger";
import { MoneyIoError } from "../lib/model";

const flights = new WeakMap<typeof globalThis.fetch, Promise<void>>();
export function ensureSample(session: PodSession, now = new Date()): Promise<void> {
  const existing = flights.get(session.fetch);
  if (existing) return existing;
  const task = seed(session, now).finally(() => flights.delete(session.fetch));
  flights.set(session.fetch, task);
  return task;
}
async function seed(session: PodSession, now: Date) {
  if (session.mode !== "demo") return;
  const store = storeOf(session);
  const check = await session.fetch(store.resolve(".sample-complete"), {
    method: "HEAD",
    redirect: "error",
  });
  if (check.ok) return;
  if (check.status !== 404) throw new Error("Couldn't check sample data");
  await provision(session);
  // Reserve the date first so retries on later days retain the same IDs and values.
  await alreadyDone(() =>
    store.put(
      ".sample-progress.json",
      JSON.stringify({ at: now.toISOString() }),
      "application/json",
      {
        create: true,
      },
    ),
  );
  const progress = await session.fetch(store.resolve(".sample-progress.json"), {
    redirect: "error",
  });
  if (!progress.ok) throw new MoneyIoError(progress.status);
  const seedDate = new Date((await progress.json()).at);
  const start = new Date(seedDate);
  start.setUTCDate(start.getUTCDate() - 90);
  const date = (value: Date) => value.toISOString().slice(0, 10);
  await alreadyDone(() =>
    createAccount(session, "current", {
      name: "Current account",
      type: "current",
      currency: "GBP",
      openingBalance: "2450",
      date: date(start),
    }),
  );
  await alreadyDone(() =>
    createAccount(session, "savings", {
      name: "Savings",
      type: "savings",
      currency: "GBP",
      openingBalance: "8200",
      date: date(start),
    }),
  );
  const current = {
    id: `${store.resolve("accounts/current.ttl")}#account`,
    currency: "GBP",
  } as AccountSummary;
  const savings = {
    id: `${store.resolve("accounts/savings.ttl")}#account`,
    currency: "GBP",
  } as AccountSummary;
  const base = store.resolve("categories.ttl");
  const categories: Category[] = [];
  for (const [parent, children] of [
    ["Income", ["Salary"]],
    ["Bills", ["Rent", "Utilities", "Phone"]],
    ["Food", ["Groceries", "Eating out"]],
    ["Transport", []],
    ["Travel", []],
    ["Fun", []],
  ] as const) {
    const id = `${base}#${parent.toLowerCase()}`;
    categories.push({ id, label: parent });
    for (const label of children)
      categories.push({
        id: `${base}#${label.toLowerCase().replaceAll(" ", "-")}`,
        label,
        parent: id,
      });
  }
  await alreadyDone(() => saveCategories(session, () => categories, true));
  const category = (label: string) => categories.find((c) => c.label === label)?.id;
  let index = 0;
  const rows: Transaction[] = [];
  const spending = tripSpending(seedDate.getTime());
  for (let day = 1; day <= 90; day++) {
    const at = new Date(start);
    at.setUTCDate(at.getUTCDate() + day);
    const postingTime = date(at);
    const write = (description: string, amount: string, label?: string) => {
      rows.push({
        id: store.transactionId(`sample-${index++}`, postingTime),
        account: current.id,
        postingTime,
        description,
        amount,
        currency: "GBP",
        ...(category(label ?? "") ? { category: category(label ?? "") as string } : {}),
      });
    };
    if (at.getUTCDate() === 1) {
      write("Northbank Studio · Salary", "3200", "Salary");
      write("Willow Court · Rent", "-1100", "Rent");
      const key = `sample-transfer-${index++}`;
      await alreadyDone(
        () => createTransfer(session, key, current, savings, postingTime, "350"),
        async () => {
          const keys = new Set(
            (await allTransactions(session)).map((row) => transactionKey(row.id)),
          );
          return keys.has(`${key}-debit`) && keys.has(`${key}-credit`);
        },
      );
    }
    for (const [description, amount, label] of spending[postingTime] ?? [])
      write(description, amount, label);
    if (at.getUTCDate() === 12) {
      write("Bright Energy", "-86.4", "Utilities");
      write("Mobile plan", "-18", "Phone");
    }
    if (day % 7 === 0) {
      write("Green Lane Market", `-${42 + (day % 19)}.65`, "Groceries");
      write("The Corner Kitchen", "-24.5", "Eating out");
      write("City transport", "-16.8", "Transport");
      write(
        day % 14 === 0 ? "Weekend cinema" : "Bookshop",
        "-12",
        day % 21 === 0 ? undefined : "Fun",
      );
    }
  }
  await saveMissing(session, rows);
  // An envelope left empty while money was spent stays overspent in every later month, so each
  // month of the ledger has a budget. The first, which the ledger joins part-way, gets its spending.
  const months = new Set(rows.map((row) => row.postingTime.slice(0, 7)));
  for (const month of months) {
    const whole = rows.some((row) => row.postingTime === `${month}-01`);
    const assigned = whole ? BUDGET : spentIn(rows, month, categories);
    await saveBudgetAssignments(
      session,
      month,
      assigned.map(([label, amount]) => ({
        categoryId: category(label) as string,
        amount: parseMoney("GBP", amount),
      })),
      [],
    );
  }
  await alreadyDone(() => store.put(".sample-complete", "", "text/plain", { create: true }));
}

const BUDGET: readonly (readonly [category: string, amount: string])[] = [
  ["Rent", "1100"],
  ["Utilities", "90"],
  ["Phone", "18"],
  ["Groceries", "280"],
  ["Eating out", "150"],
  ["Transport", "85"],
  ["Travel", "480"],
  ["Fun", "60"],
];

/** What a month's outgoings came to in each budgeted category, in whole pounds rounded up. */
function spentIn(rows: Transaction[], month: string, categories: Category[]) {
  return BUDGET.map(([label]) => {
    const id = categories.find((entry) => entry.label === label)?.id;
    const spent = rows
      .filter((row) => row.category === id && row.postingTime.startsWith(month))
      .reduce((sum, row) => sum - Number(row.amount), 0);
    return [label, String(Math.ceil(spent))] as const;
  });
}

/** What the story's trips and plans cost, by day. Later days are not in the ledger yet. */
function tripSpending(now: number): Record<string, [string, string, string][]> {
  const { today, ghent } = storyDates(now);
  return {
    [addDays(ghent.start, -14)]: [["Example Rail · Ghent return", "-118", "Travel"]],
    [ghent.start]: [
      ["Canal House Rooms, Ghent", "-164", "Travel"],
      ["Supper by the canal, Ghent", "-38.2", "Eating out"],
    ],
    [addDays(ghent.start, 1)]: [
      ["Gravensteen castle, Ghent", "-22", "Fun"],
      ["The Blue Bicycle, Ghent", "-14.6", "Eating out"],
    ],
    [addDays(today, -10)]: [["Little Lantern garden · Seeds and pots", "-27.45", "Fun"]],
    [addDays(today, -6)]: [["Example Air · Lisbon return", "-136", "Travel"]],
    [addDays(today, -3)]: [["Example Stays · Lisbon flat", "-330", "Travel"]],
    [addDays(today, -2)]: [["Maya Quill · Lisbon flat share", "110", "Travel"]],
  };
}

/** Add the sample transactions that are not stored yet, with one write for each month's file. */
async function saveMissing(session: PodSession, rows: readonly Transaction[]) {
  const store = storeOf(session);
  const stored = new Set((await allTransactions(session)).map((row) => transactionKey(row.id)));
  const missing = rows.filter((row) => !stored.has(transactionKey(row.id)));
  for (const month of new Set(missing.map((row) => monthKey(row.postingTime)))) {
    const shard = await store.read(`transactions/${month}.ttl`);
    for (const row of missing) {
      if (monthKey(row.postingTime) !== month) continue;
      validateTransaction(row);
      putTransaction(shard.document, row);
    }
    await store.write(shard.url, shard.document, shard.condition);
  }
}

/** A create conflict is a completed deterministic write from an earlier attempt. */
async function alreadyDone(write: () => Promise<unknown>, exists = async () => true) {
  try {
    await write();
  } catch (error) {
    if (!(error instanceof MoneyIoError) || error.status !== 412 || !(await exists())) throw error;
  }
}
