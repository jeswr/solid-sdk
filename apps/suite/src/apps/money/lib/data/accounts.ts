// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  addAmounts,
  type Balance,
  compareAmounts,
  instant,
  MoneyDocument,
  closeAccount as markClosed,
  reopenAccount as markOpen,
  putAccount,
  putBalance,
  type Transaction,
} from "@jeswr/solid-money";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { mapConcurrent } from "@/lib/parallel";
import { MoneyIoError } from "../model";
import { parseMoney } from "../reports";
import { type MoneyClient, type MoneyOwnerClient, provision, storeOf } from "./container";
import { readImportPlan } from "./import";
import { allTransactions, PartlyDeletedError } from "./ledger";
import { outcomeOf, reconcileMutation } from "./mutations";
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
  /** It takes nothing new and is in no total of today; its history stays. */
  closed?: true;
  closedOn?: string;
}
export const isOpen = (account: Pick<AccountSummary, "closed">) => !account.closed;
/** What an account is called in a list that also has closed ones. */
export const nameOf = (account: Pick<AccountSummary, "closed" | "label">) =>
  account.closed ? `${account.label} (closed)` : account.label;
/** The transactions of accounts that can still have more. */
export function inOpenAccounts(
  transactions: readonly Transaction[],
  accounts: readonly AccountSummary[],
): Transaction[] {
  const closed = new Set(accounts.filter((account) => account.closed).map(({ id }) => id));
  return transactions.filter((row) => !closed.has(row.account));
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

/** The latest day until today that something is recorded in an account, if anything is. */
export const lastRecordIn = (id: string, transactions: readonly Transaction[], today: string) =>
  transactions
    .filter((row) => row.account === id)
    .map((row) => row.postingTime.slice(0, 10))
    .filter((date) => date <= today)
    .sort()
    .at(-1);
/** How many transactions of an account are dated after a day, also ones still to come. */
export const datedAfter = (id: string, transactions: readonly Transaction[], date: string) =>
  transactions.filter((row) => row.account === id && row.postingTime.slice(0, 10) > date).length;
export const CLOSED_IN_FUTURE = "Choose today or an earlier day as the closing date.";
export const CLOSED_TOO_EARLY =
  "This account has transactions after that day. Choose the day of the last one, or a later day.";
/** Why an account can't have been closed on a day, if so. */
export function closingProblem(
  id: string,
  transactions: readonly Transaction[],
  date: string,
  today: string,
): string | undefined {
  if (date > today) return CLOSED_IN_FUTURE;
  return date < (lastRecordIn(id, transactions, today) ?? date) ? CLOSED_TOO_EARLY : undefined;
}
/** Changes whether an account is closed, over the version that was read. */
async function saveClosing(client: MoneyClient, id: string, closedOn: string | undefined) {
  const store = storeOf(client);
  const read = () => store.read(id.slice(0, id.indexOf("#")));
  const loaded = await read();
  await reconcileMutation(
    loaded,
    (value) =>
      value.document
        .accounts()
        .some(
          (row) =>
            row.id === id && Boolean(row.closed) === Boolean(closedOn) && row.closedOn === closedOn,
        ),
    async () => {
      if (!loaded.document.accounts().some((row) => row.id === id)) throw new MoneyIoError(412);
      if (closedOn) markClosed(loaded.document, id, closedOn);
      else markOpen(loaded.document, id);
      await store.write(loaded.url, loaded.document, loaded.condition);
    },
    read,
  );
}
/** Closes an account on a day. All that is recorded in it stays, and it can be opened again. */
export async function closeAccount(client: MoneyClient, id: string, date: string, today: string) {
  const problem = closingProblem(id, await allTransactions(client), date, today);
  if (problem) throw new Error(problem);
  await assertNoUnfinishedImport(client, id);
  await saveClosing(client, id, date);
}
export const reopenAccount = (client: MoneyClient, id: string) =>
  saveClosing(client, id, undefined);

/** Its transactions would be left with an account that isn't there. */
export const ACCOUNT_IN_USE =
  "This account has transactions. Move or delete them first, then delete the account.";
export const UNFINISHED_IMPORT_HERE =
  "An import into this account hasn't finished. Choose its file again on Import to finish it first.";
export const ACCOUNT_MAYBE_DELETED =
  "The connection dropped, so Money can't tell whether this account was deleted.";
export const ACCOUNT_NOT_CHECKED =
  "This account may be gone. Money couldn't check that nothing was added to it while it was being deleted.";
export const ACCOUNT_USED_MEANWHILE =
  "Transactions were added to this account while it was being deleted, and it couldn't be put back yet.";
const PUT_BACK = ["Putting it back is safe, even if it's still there", "Put it back"] as const;
/** Refuses an account that something is recorded in. */
async function assertAccountEmpty(client: MoneyClient, id: string) {
  const rows = await allTransactions(client);
  if (rows.some((row) => [row.account, row.debitAccount, row.creditAccount].includes(id)))
    throw new Error(ACCOUNT_IN_USE);
}
/** The accounts that an import still has rows for. */
export async function unfinishedImportAccounts(client: MoneyClient): Promise<Set<string>> {
  const listing = await storeOf(client).read("statements/");
  const { contains } = new Container(listing.url, listing.document.dataset, DataFactory);
  const keys = [...contains].flatMap(
    ({ value }) => /\/(statement-[a-f0-9]+)\.import\.json$/.exec(value)?.[1] ?? [],
  );
  const plans = await mapConcurrent(keys, async (key) => {
    try {
      return (await readImportPlan(client, key)).previous;
    } catch (cause) {
      // Not a plan at all, so no import can be finished from it.
      if (cause instanceof SyntaxError) return undefined;
      throw cause;
    }
  });
  return new Set(plans.flatMap((plan) => (plan?.status === "pending" ? plan.account : [])));
}
async function assertNoUnfinishedImport(client: MoneyClient, id: string) {
  if ((await unfinishedImportAccounts(client)).has(id)) throw new Error(UNFINISHED_IMPORT_HERE);
}
/**
 * Deletes an account that nothing is recorded in. Returns what `restoreAccount` needs, or nothing
 * when it was gone already. When it may be gone but that can't be made sure of, a
 * `PartlyDeletedError` holds the same, so that the account can still be put back.
 */
export async function deleteAccount(client: MoneyClient, id: string) {
  const store = storeOf(client);
  const loaded = await store.read(id.slice(0, id.indexOf("#")));
  await assertAccountEmpty(client, id);
  await assertNoUnfinishedImport(client, id);
  if (!loaded.exists) return undefined;
  const outcome = await outcomeOf(
    () => store.remove(loaded.url, loaded.condition),
    () => store.read(loaded.url),
    ({ exists }) => !exists,
  );
  if (outcome.state === "undone") throw outcome.cause;
  if (outcome.state === "unknown")
    throw new PartlyDeletedError(loaded, outcome.cause, ACCOUNT_MAYBE_DELETED, ...PUT_BACK);
  try {
    // Transactions are in other documents, so nothing stopped one from being added meanwhile.
    await assertAccountEmpty(client, id);
  } catch (cause) {
    await restoreAccount(client, loaded).catch(() => {
      const used = cause instanceof Error && cause.message === ACCOUNT_IN_USE;
      const message = used ? ACCOUNT_USED_MEANWHILE : ACCOUNT_NOT_CHECKED;
      throw new PartlyDeletedError(loaded, cause, message, ...PUT_BACK);
    });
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
