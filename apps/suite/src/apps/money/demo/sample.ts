// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import {
  type Category,
  createTransfer,
  monthKey,
  putTransaction,
  type Transaction,
  V,
  validateTransaction,
} from "@jeswr/solid-money";
import { storyDates } from "@/lib/demo-pod/story/facts";
import type { PodSession } from "@/lib/session/pod-session";
import { formatMoney, money, parseMoney } from "../lib/budget";
import { createAccount } from "../lib/data/accounts";
import { saveBudgetAssignments } from "../lib/data/budget";
import { saveCategories } from "../lib/data/categories";
import { provision, storeOf } from "../lib/data/container";
import { allTransactions, transactionKey } from "../lib/data/ledger";
import { MoneyDocument, MoneyIoError } from "../lib/model";
import {
  CARD_OPENING,
  SAMPLE_BUDGET,
  SAMPLE_CATEGORIES,
  sampleLedger,
  sampleStart,
} from "./ledger";

const flights = new WeakMap<typeof globalThis.fetch, Promise<void>>();
export function ensureSample(session: PodSession, now = new Date()): Promise<void> {
  const existing = flights.get(session.fetch);
  if (existing) return existing;
  const task = seed(session, now).finally(() => flights.delete(session.fetch));
  flights.set(session.fetch, task);
  return task;
}
const ACCOUNTS = [
  { key: "current", name: "Current account", type: "current", openingBalance: "900" },
  { key: "savings", name: "Savings", type: "savings", openingBalance: "8200" },
  {
    key: "card",
    name: "Everyday card",
    type: "credit card",
    openingBalance: pounds(-CARD_OPENING),
  },
] as const;
function pounds(pence: number) {
  return formatMoney(money("GBP", pence));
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
  const seedDate = new Date((await progress.json()).at).getTime();
  const start = sampleStart(storyDates(seedDate).today);
  for (const { key, ...account } of ACCOUNTS)
    await alreadyDone(() =>
      createAccount(session, key, { ...account, currency: "GBP", date: start }),
    );
  const base = store.resolve("categories.ttl");
  const idOf = (label: string) => `${base}#${label.toLowerCase().replaceAll(" ", "-")}`;
  const categories = SAMPLE_CATEGORIES.flatMap(([parent, children]): Category[] => [
    { id: idOf(parent), label: parent },
    ...children.map((label) => ({ id: idOf(label), label, parent: idOf(parent) })),
  ]);
  await alreadyDone(() => saveCategories(session, () => categories, true));

  const { rows, transfers } = sampleLedger(seedDate);
  const accountId = (key: string) => `${store.resolve(`accounts/${key}.ttl`)}#account`;
  await saveMissing(session, [
    ...rows.map(
      (row, index): Transaction => ({
        id: store.transactionId(`sample-${index}`, row.day),
        account: accountId(row.account),
        postingTime: row.day,
        description: row.description,
        amount: pounds(row.pence),
        currency: "GBP",
        ...(row.category ? { category: idOf(row.category) } : {}),
      }),
    ),
    // The model makes both legs of a transfer; they are saved with the rest of their month.
    ...transfers.flatMap((transfer, index) =>
      createTransfer(
        new MoneyDocument(),
        store.transactionId(`sample-transfer-${index}`, transfer.day),
        accountId(transfer.from),
        accountId(transfer.to),
        transfer.day,
        { amount: pounds(transfer.pence), currency: "GBP" },
      ),
    ),
  ]);
  // An envelope left empty while money was spent stays overspent in every later month, so each
  // month of the ledger has a budget.
  for (const month of new Set(rows.map((row) => row.day.slice(0, 7))))
    await saveBudgetAssignments(
      session,
      month,
      SAMPLE_BUDGET.map(([label, amount]) => ({
        categoryId: idOf(label),
        amount: parseMoney("GBP", amount),
      })),
      [],
    );
  await alreadyDone(() => store.put(".sample-complete", "", "text/plain", { create: true }));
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
      if (row.debitAccount) shard.document.node(row.id).types.add(V.transferClass);
    }
    await store.write(shard.url, shard.document, shard.condition);
  }
}

/** A create conflict is a completed deterministic write from an earlier attempt. */
async function alreadyDone(write: () => Promise<unknown>) {
  try {
    await write();
  } catch (error) {
    if (!(error instanceof MoneyIoError) || error.status !== 412) throw error;
  }
}
