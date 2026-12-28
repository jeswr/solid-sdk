// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { createConcurrentMapper } from "@/lib/parallel";
import type { BudgetTarget } from "../lib/budget/targets";
import { type AccountSummary, currentBalanceOf } from "../lib/data/accounts";
import type { BudgetFile } from "../lib/data/budget";
import { loadCategories, withCategoryLinks } from "../lib/data/categories";
import { type MoneyClient, moneyRoot, storeOf } from "../lib/data/container";
import { loadRules, RulesFileError } from "../lib/data/rules";
import { activeTargets, TARGETS_FILE } from "../lib/data/targets";
import { unnamedTransfers as unnamedIn } from "../lib/data/unnamed-transfers";
import { categoryTree, latestBalance, MoneyIoError, type Transaction } from "../lib/model";
import { readBudget } from "../lib/model/budget";
import { readTargets } from "../lib/model/targets";

export interface ReadProblem {
  url: string;
  kind: "accounts" | "transactions" | "categories" | "rules" | "budgets" | "targets";
  error: unknown;
}

/** Money documents read at the same time. */
const READS_AT_ONCE = 12;

/**
 * A missing collection is first use; a member advertised by a listing is required.
 *
 * The collections and their members are read together, but the answers are taken in a fixed
 * order: the Money folder, the account and transaction lists, then each document. So the error
 * thrown, the problems reported and the rows do not depend on which answer came first.
 */
export async function readMoneySnapshot(client: MoneyClient, today: string) {
  const store = storeOf(client);
  const problems: ReadProblem[] = [];
  const root = moneyRoot(client);
  const limited = createConcurrentMapper(READS_AT_ONCE);
  /** Start a read now; a failure is handled where its result is awaited. */
  const begin = <T>(read: () => Promise<T>): Promise<T> => {
    const reading = limited([read], (start) => start()).then(([value]) => value as T);
    reading.catch(() => {});
    return reading;
  };
  const indexed = begin(async () => {
    try {
      const result = await fetchRdf(root, { fetch: refuseRedirects(client.fetch) });
      return new Set(
        [...new Container(root, result.dataset, DataFactory).contains].map((n) => n.value),
      );
    } catch (error) {
      if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
      return new Set<string>();
    }
  });
  const indexedClient: MoneyClient = {
    ...client,
    fetch: async (input, init) => {
      const response = await client.fetch(input, init);
      const url = input instanceof Request ? input.url : String(input);
      if (response.status === 404 && (await indexed).has(url)) throw new MoneyIoError(404);
      return response;
    },
  };
  const required = async (url: string) => {
    const loaded = await store.read(url);
    if (!loaded.exists) throw new MoneyIoError(404);
    return loaded;
  };
  const listing = async (path: string, skipForeign = false) => {
    const loaded = await store.read(path);
    if (!loaded.exists && (await indexed).has(loaded.url)) throw new MoneyIoError(404);
    return [...new Container(loaded.url, loaded.document.dataset, DataFactory).contains].flatMap(
      (n) => {
        try {
          return [store.resolve(n.value)];
        } catch (error) {
          // Budget history skips members outside the money container; nothing is fetched for them.
          if (skipForeign) return [];
          throw error;
        }
      },
    );
  };
  // Read the main indexes before item reads: a failed index cannot masquerade as an empty list.
  const accountsListed = begin(() => listing("accounts/"));
  const transactionsListed = begin(() => listing("transactions/"));
  const categoriesRead = begin(() => loadCategories(indexedClient));
  const rulesRead = begin(() => loadRules(indexedClient));
  const members = (urls: string[]) =>
    urls.map((url) => ({ url, loading: begin(() => required(url)) }));
  const budgetsBase = store.resolve("budgets/");
  const targetsUrl = store.resolve(TARGETS_FILE);
  const budgetsListed = begin(() => listing("budgets/", true)).then((urls) =>
    members(
      urls.filter(
        (url) =>
          url === targetsUrl ||
          (url.startsWith(budgetsBase) &&
            /^\d{4}-(0[1-9]|1[0-2])\.ttl$/.test(url.slice(budgetsBase.length))),
      ),
    ),
  );
  budgetsListed.catch(() => {});
  await indexed;
  const accountUrls = await accountsListed;
  const transactionUrls = await transactionsListed;
  const transactionReads = members(
    transactionUrls.filter((url) => /\/transactions\/\d{4}-\d{2}\.ttl$/.test(url)),
  );
  const accountReads = members(accountUrls);
  const transactions: Transaction[] = [];
  const unnamedTransfers: string[] = [];
  const collect = async (kind: ReadProblem["kind"], url: string, read: () => Promise<void>) => {
    try {
      await read();
    } catch (error) {
      problems.push({ kind, url, error });
    }
  };
  for (const { url, loading } of transactionReads)
    await collect("transactions", url, async () => {
      const { document } = await loading;
      // Keep what an unreadable category link names, so usage counts still see the record.
      const rows = document.transactions();
      transactions.push(...rows.map((row) => withCategoryLinks(document, row)));
      unnamedTransfers.push(...unnamedIn(document, rows));
    });
  const accountDocuments: Awaited<ReturnType<typeof required>>[] = [];
  for (const { url, loading } of accountReads)
    await collect("accounts", url, async () => {
      const loaded = await loading;
      // Validate each document before including it in the cross-document balance lookup.
      loaded.document.accounts();
      loaded.document.balances();
      accountDocuments.push(loaded);
    });
  const accounts: AccountSummary[] = [];
  const balances = accountDocuments.flatMap(({ document }) => document.balances());
  for (const { url, document } of accountDocuments)
    await collect("accounts", url, async () => {
      const rows = document.accounts().map((account): AccountSummary => {
        const balance = latestBalance(balances, account.id);
        if (!balance) throw new Error("This account has no opening balance");
        const { asOf, currentBalance } = currentBalanceOf(account.id, balance, transactions, today);
        return {
          ...account,
          balance,
          asOf,
          currentBalance,
          currency: balance.currency,
          type: document.node(account.id).description ?? "current",
        };
      });
      accounts.push(...rows);
    });
  let categories: Awaited<ReturnType<typeof loadCategories>> = { categories: [], upgraded: false };
  await collect("categories", store.resolve("categories.ttl"), async () => {
    const result = await categoriesRead;
    categoryTree(result.categories);
    categories = result;
  });
  let rules: Awaited<ReturnType<typeof loadRules>>["rules"] = [];
  let rulesProblem: "invalid" | "unavailable" | undefined;
  await collect("rules", store.resolve("rules.json"), async () => {
    try {
      rules = (await rulesRead).rules;
    } catch (error) {
      rulesProblem = error instanceof RulesFileError ? "invalid" : "unavailable";
      throw error;
    }
  });
  const budgets: BudgetFile[] = [];
  let targets: BudgetTarget[] = [];
  let budgetProblem: unknown;
  await collect("budgets", budgetsBase, async () => {
    let budgetReads: Awaited<typeof budgetsListed>;
    try {
      budgetReads = await budgetsListed;
    } catch (error) {
      budgetProblem = error;
      throw error;
    }
    for (const { url, loading } of budgetReads)
      await collect(url === targetsUrl ? "targets" : "budgets", url, async () => {
        const loaded = await loading;
        if (url === targetsUrl) {
          targets = activeTargets(readTargets(loaded.document, url), categories.categories);
          return;
        }
        const month = url.slice(budgetsBase.length, budgetsBase.length + 7);
        budgets.push({ month, assignments: readBudget(loaded.document, url, month) });
      });
  });
  const has = (kind: ReadProblem["kind"]) => problems.some((problem) => problem.kind === kind);
  return {
    accounts,
    transactions,
    unnamedTransfers,
    /** Which derived figures were computed from a partial read. */
    incomplete: {
      transactions: has("transactions"),
      accounts: has("accounts"),
      budgets: has("budgets") || budgetProblem !== undefined,
      categories: has("categories"),
    },
    ...categories,
    rules,
    rulesProblem,
    budgets,
    targets,
    budgetProblem,
    problems,
  };
}
