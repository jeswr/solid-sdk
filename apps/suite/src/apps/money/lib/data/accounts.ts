// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  addAmounts,
  type Balance,
  compareAmounts,
  instant,
  MoneyDocument,
  putAccount,
  putBalance,
  type Transaction,
} from "@jeswr/solid-money";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { MoneyIoError } from "../model";
import { parseMoney } from "../reports";
import { type MoneyClient, type MoneyOwnerClient, provision, storeOf } from "./container";
import { readImportPlan } from "./import";
import { allTransactions } from "./ledger";
import { reconcileMutation } from "./mutations";
export const accountTypes = ["current", "savings", "credit card", "cash"] as const;
export type AccountType = (typeof accountTypes)[number];
export interface AccountSummary {
  id: string;
  label: string;
  type: string;
  currency: string;
  balance: Balance;
  asOf: string;
  currentBalance: string;
}
/**
 * The one balance rule: the latest balance snapshot plus every posting for the account after
 * it, up to and including today. Shared by `listAccounts` and the snapshot reader.
 */
export function currentBalanceOf(
  accountId: string,
  balance: Balance,
  transactions: readonly Transaction[],
  today: string,
) {
  const asOf = balance.asOf ?? "0001-01-01";
  let currentBalance = balance.amount;
  for (const row of transactions)
    if (
      row.account === accountId &&
      Date.parse(row.postingTime) > Date.parse(asOf) &&
      row.postingTime.slice(0, 10) <= today
    ) {
      if (row.currency !== balance.currency) throw new Error("Account currency mismatch");
      currentBalance = addAmounts(currentBalance, row.amount);
    }
  return { asOf, currentBalance };
}
export async function listAccounts(client: MoneyClient, today: string): Promise<AccountSummary[]> {
  const store = storeOf(client);
  const transactions = await allTransactions(client);
  return Promise.all(
    (await store.accounts()).map(async (account) => {
      if (!account.balance) throw new Error("This account has no opening balance");
      const document = (await store.read(account.id.slice(0, account.id.indexOf("#")))).document;
      const { asOf, currentBalance } = currentBalanceOf(
        account.id,
        account.balance,
        transactions,
        today,
      );
      return {
        ...account,
        balance: account.balance,
        asOf,
        currency: account.balance.currency,
        type: document.node(account.id).description ?? "current",
        currentBalance,
      };
    }),
  );
}
export async function createAccount(
  client: MoneyOwnerClient,
  key: string,
  input: {
    name: string;
    type: AccountType;
    currency: string;
    openingBalance: string;
    date: string;
  },
) {
  parseMoney(input.currency, input.openingBalance);
  if (!accountTypes.includes(input.type)) throw new Error("Choose an account type");
  const store = storeOf(client);
  const url = store.resolve(`accounts/${key}.ttl`);
  const account = { id: `${url}#account`, label: input.name.trim() };
  const document = new MoneyDocument();
  putAccount(document, account);
  document.node(account.id).description = input.type;
  putBalance(document, {
    id: `${url}#opening`,
    account: account.id,
    amount: input.openingBalance,
    currency: input.currency,
    asOf: new Date(instant(input.date) - 1).toISOString(),
  });
  await provision(client);
  const existing = await store.read(url);
  if (existing.exists) {
    const saved = existing.document.accounts().find((row) => row.id === account.id);
    const opening = existing.document.balances().find((row) => row.id === `${url}#opening`);
    if (
      saved?.label !== account.label ||
      existing.document.node(account.id).description !== input.type ||
      JSON.stringify(opening) !== JSON.stringify(document.balances()[0])
    )
      throw new MoneyIoError(412);
    return saved;
  }
  await store.write(url, document, { create: true });
  return account;
}
export async function renameAccount(client: MoneyClient, id: string, label: string) {
  const store = storeOf(client);
  const read = () => store.read(id.slice(0, id.indexOf("#")));
  const loaded = await read();
  await reconcileMutation(
    loaded,
    (value) => value.document.accounts().some((row) => row.id === id && row.label === label),
    async () => {
      if (!loaded.document.accounts().some((row) => row.id === id)) throw new MoneyIoError(412);
      putAccount(loaded.document, { id, label });
      await store.write(loaded.url, loaded.document, loaded.condition);
    },
    read,
  );
}
/**
 * Changes the recorded balance that an account's later transactions count from, so its current
 * balance moves by as much. `was` is that record as the person saw it: if it has changed since,
 * nothing is written.
 */
export async function correctBalance(client: MoneyClient, was: Balance, amount: string) {
  parseMoney(was.currency, amount);
  const store = storeOf(client);
  const read = () => store.read(was.id.slice(0, was.id.indexOf("#")));
  const loaded = await read();
  const holds = (value: typeof loaded, expected: string) =>
    value.document
      .balances()
      .some(
        (row) =>
          row.id === was.id &&
          row.currency === was.currency &&
          compareAmounts(row.amount, expected) === 0,
      );
  await reconcileMutation(
    loaded,
    (value) => holds(value, amount),
    async () => {
      if (!holds(loaded, was.amount)) throw new MoneyIoError(412);
      putBalance(loaded.document, { ...was, amount });
      await store.write(loaded.url, loaded.document, loaded.condition);
    },
    read,
  );
}

/** Its transactions would be left with an account that isn't there. */
export const ACCOUNT_IN_USE =
  "This account has transactions. Move or delete them first, then delete the account.";
export const UNFINISHED_IMPORT_HERE =
  "An import into this account hasn't finished. Choose its file again on Import to finish it first.";
/** Refuses an account that something is recorded in, or that an import still has rows for. */
async function assertAccountUnused(client: MoneyClient, id: string) {
  const rows = await allTransactions(client);
  if (rows.some((row) => [row.account, row.debitAccount, row.creditAccount].includes(id)))
    throw new Error(ACCOUNT_IN_USE);
  const listing = await storeOf(client).read("statements/");
  const { contains } = new Container(listing.url, listing.document.dataset, DataFactory);
  for (const { value } of contains) {
    const [, key] = /\/(statement-[a-f0-9]+)\.import\.json$/.exec(value) ?? [];
    const plan = key && (await readImportPlan(client, key)).previous;
    if (plan && plan.status === "pending" && plan.account === id)
      throw new Error(UNFINISHED_IMPORT_HERE);
  }
}
/**
 * Deletes an account that nothing is recorded in. Returns what `restoreAccount` needs, or nothing
 * when it was gone already.
 */
export async function deleteAccount(client: MoneyClient, id: string) {
  const store = storeOf(client);
  const loaded = await store.read(id.slice(0, id.indexOf("#")));
  await assertAccountUnused(client, id);
  if (!loaded.exists) return undefined;
  await store.remove(loaded.url, loaded.condition);
  try {
    // Transactions are in other documents, so nothing stopped one from being added meanwhile.
    await assertAccountUnused(client, id);
  } catch (cause) {
    await restoreAccount(client, loaded);
    throw cause;
  }
  return loaded;
}
export async function restoreAccount(
  client: MoneyClient,
  { url, document }: NonNullable<Awaited<ReturnType<typeof deleteAccount>>>,
) {
  const store = storeOf(client);
  if (!(await store.read(url)).exists) await store.write(url, document, { create: true });
}
