// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import {
  assertWithinPodScope,
  createPodScopedFetch,
  normalizePodBase,
  refuseRedirects,
} from "@jeswr/guarded-fetch";
import type { Money, Range, Transaction } from "@jeswr/solid-money";
import {
  createTransfer,
  identifier,
  latestBalance,
  MoneyDocument,
  monthKey,
  monthKeys,
  putTransaction,
  runningBalance,
  serialiseMoney,
  transactionIdentifier,
  V,
  validateTransaction,
} from "@jeswr/solid-money";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { takeTransaction } from "./record";

export type Precondition = { readonly etag: string } | { readonly create: true };
export class MoneyIoError extends Error {
  constructor(readonly status: number) {
    super(`Money request failed (${status})`);
    this.name = "MoneyIoError";
  }
}
export function conditionalHeaders(value: Precondition): Record<string, string> {
  if ("create" in value) return { "if-none-match": "*" };
  if (!/^"[^"\r\n]*"$/.test(value.etag)) throw new TypeError("A strong ETag is required");
  return { "if-match": value.etag };
}
function checked(response: Response): Response {
  if (!response.ok) throw new MoneyIoError(response.status);
  return response;
}
export interface MoneyStoreOptions {
  /** Runs before every write with the target URL; a rejection stops the write. */
  readonly beforeWrite?: (url: string) => Promise<void>;
}
/** Caller supplies an authenticated transport and an already provisioned money container. */
export function createMoneyStore(
  fetch: typeof globalThis.fetch,
  moneyContainer: string,
  options: MoneyStoreOptions = {},
) {
  const base = normalizePodBase(moneyContainer);
  const transport = createPodScopedFetch(base, { fetch: refuseRedirects(fetch) });
  function resolve(path: string): string {
    const result = assertWithinPodScope(base, path, { allowRoot: false });
    const url = new URL(result);
    if (url.hash || url.search) throw new TypeError("Expected a money document path");
    return result;
  }
  function transactionId(key: string, at: string): string {
    return `${resolve(`transactions/${monthKey(at)}.ttl`)}#${identifier(key)}`;
  }
  async function read(path: string) {
    const url = resolve(path);
    try {
      const result = await fetchRdf(url, { fetch: transport });
      return {
        document: new MoneyDocument(result.dataset),
        url,
        condition: { etag: result.etag ?? "" } as Precondition,
        exists: true,
      };
    } catch (error) {
      if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
      return {
        document: new MoneyDocument(),
        url,
        condition: { create: true } as Precondition,
        exists: false,
      };
    }
  }
  async function put(path: string, body: BodyInit, contentType: string, condition: Precondition) {
    const headers = conditionalHeaders(condition);
    const url = resolve(path);
    await options.beforeWrite?.(url);
    return checked(
      await transport(url, {
        method: "PUT",
        headers: { "content-type": contentType, ...headers },
        body,
      }),
    );
  }
  async function write(path: string, document: MoneyDocument, condition: Precondition) {
    conditionalHeaders(condition);
    return put(path, await serialiseMoney(document), "text/turtle", condition);
  }
  /** Deletes a document as it was read; one that is already gone counts as deleted. */
  async function remove(path: string, condition: Precondition) {
    const headers = conditionalHeaders(condition);
    const url = resolve(path);
    await options.beforeWrite?.(url);
    const response = await transport(url, { method: "DELETE", headers });
    if (response.status !== 404 && response.status !== 410) checked(response);
  }
  async function accounts() {
    const listing = await read("accounts/");
    const container = new Container(resolve("accounts/"), listing.document.dataset, DataFactory);
    const documents = await Promise.all(
      [...container.contains].map((resource) => read(resolve(resource.value))),
    );
    const balances = documents.flatMap((result) => result.document.balances());
    return documents
      .flatMap((result) => result.document.accounts())
      .map((account) => ({ ...account, balance: latestBalance(balances, account.id) }));
  }
  /** Opening balance precedes the first requested month shard, not the filtered range. */
  async function transactions(account: string, range: Range, opening: Money) {
    const records: Transaction[] = [];
    for (const key of monthKeys(range))
      records.push(...(await read(`transactions/${key}.ttl`)).document.transactions());
    return runningBalance(records, account, opening, range);
  }
  /** Records must keep their month/subject identity. Cross-month moves need explicit delete/create. */
  async function saveTransactions(values: readonly Transaction[]) {
    const shards = new Map<string, Transaction[]>();
    for (const value of values) {
      validateTransaction(value);
      const path = `transactions/${monthKey(value.postingTime)}.ttl`;
      if (!value.id.startsWith(`${resolve(path)}#`))
        throw new TypeError("Transaction is outside its month shard");
      const rows = shards.get(path) ?? [];
      rows.push(value);
      shards.set(path, rows);
    }
    const saved: string[] = [];
    for (const [path, rows] of shards) {
      const loaded = await read(path);
      for (const value of rows) {
        if (loaded.document.node(value.id).types.has(V.transferClass))
          throw new TypeError("Transfer legs must be changed together");
      }
      for (const value of rows) putTransaction(loaded.document, value);
      await write(path, loaded.document, loaded.condition);
      saved.push(resolve(path));
    }
    return saved;
  }
  /** Both legs in one write; `description` replaces the model's own text on each of them. */
  async function transfer(
    key: string,
    from: string,
    to: string,
    at: string,
    money: Money,
    description?: string,
  ) {
    const id = transactionId(key, at);
    // Validate all transfer inputs before issuing the first request.
    createTransfer(new MoneyDocument(), id, from, to, at, money);
    const path = `transactions/${monthKey(at)}.ttl`;
    const loaded = await read(path);
    const pair = createTransfer(loaded.document, id, from, to, at, money).map((leg) => {
      if (description === undefined) return leg;
      loaded.document.node(leg.id).description = description;
      return { ...leg, description };
    });
    await write(path, loaded.document, loaded.condition);
    return pair;
  }
  /**
   * Deletes a transaction with everything that belongs to it alone, and returns all that was
   * stored about it so it can be put back.
   */
  async function deleteTransaction(key: string, at: string): Promise<MoneyDocument> {
    const path = `transactions/${monthKey(at)}.ttl`;
    const id = `${resolve(path)}#${transactionIdentifier(key)}`;
    const loaded = await read(path);
    if (loaded.document.node(id).types.has(V.transferClass))
      throw new TypeError("Transfer legs must be changed together");
    const removed = new MoneyDocument();
    takeTransaction(loaded.document, id, removed);
    await write(path, loaded.document, loaded.condition);
    return removed;
  }
  return {
    resolve,
    transactionId,
    read,
    write,
    remove,
    put,
    accounts,
    transactions,
    saveTransactions,
    transfer,
    deleteTransaction,
  };
}
export type MoneyStore = ReturnType<typeof createMoneyStore>;
