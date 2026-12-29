// AUTHORED-BY Claude Opus 5.5
// A stored record whose optional link does not project lists without it and is read-only:
// no app flow may write the listed copy anywhere or delete the source's quads behind it.
import { describe, expect, it, vi } from "vitest";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import {
  CATEGORY_IN_UNREADABLE_RECORD,
  deleteCategory,
  saveCategories,
  usesCategory,
} from "../src/apps/money/lib/data/categories";
import {
  type MoneyClient,
  type MoneyOwnerClient,
  storeOf,
} from "../src/apps/money/lib/data/container";
import { commitImport, previewImport, suggestMapping } from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  bulkCategorise,
  deleteTransaction,
  READ_ONLY_TRANSACTION,
  TRANSFER_WITHOUT_ACCOUNTS,
  UNREADABLE_DESCRIPTION,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import { categoriseByRules, type SavedRule } from "../src/apps/money/lib/data/rules";
import { type Category, parseMoney, serialiseMoney, V } from "../src/apps/money/lib/model";
import { readMoneySnapshot } from "../src/apps/money/state/read-snapshot";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

const root = "https://unreadable.example/";
const G = `${root}money/categories.ttl#groceries`;
const categories: Category[] = [{ id: G, label: "Groceries" }];
const rule: SavedRule = { id: "r1", match: "contains", value: "tesco", category: G };

async function setup() {
  const pod = createDemoPod({ root, latency: 0 });
  const client: MoneyOwnerClient = {
    fetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}profile#me`,
    mode: "demo",
  };
  const account = await createAccount(client, "current", {
    name: "Current",
    type: "current",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-08-01",
  });
  const add = (key: string, description: string, postingTime: string) =>
    addTransaction(client, key, {
      account: account.id,
      postingTime,
      description,
      amount: "-1",
      currency: "GBP",
    });
  return { client, store: storeOf(client), account, add };
}
/** Append raw Turtle about `id` to its shard, as another producer would. */
async function inject(client: MoneyClient, id: string, turtle: string) {
  const store = storeOf(client);
  const shard = await store.read(id.slice(0, id.indexOf("#")));
  const extra = await parseMoney(`<${id}> ${turtle} .`, shard.url);
  for (const quad of extra.dataset) shard.document.dataset.add(quad);
  await store.write(shard.url, shard.document, shard.condition);
  return shard.url;
}
async function shardText(client: MoneyClient, url: string) {
  return serialiseMoney((await storeOf(client).read(url)).document);
}

describe("Money records with unreadable optional links", () => {
  it("refuses a cross-month move before any write, keeping the source quads intact", async () => {
    const { client, add } = await setup();
    const good = await add("good", "Good", "2026-10-30");
    const bad = await add("bad", "Bad", "2026-10-31");
    const shard = await inject(client, bad.id, `<${V.derivedFrom}> <#stmtA>, <#stmtB>`);
    const listed = must((await allTransactions(client)).find((row) => row.id === bad.id));
    expect(listed.derivedFrom).toBeUndefined();
    expect(listed.unreadableLinks).toEqual(["derivedFrom"]);
    const writes = vi.fn();
    const watched: MoneyClient = {
      ...client,
      fetch: async (input, init) => {
        if (init?.method && init.method !== "GET") writes(String(input));
        return client.fetch(input, init);
      },
    };
    await expect(
      updateTransaction(watched, listed, { ...listed, postingTime: "2026-11-01" }),
    ).rejects.toThrow(READ_ONLY_TRANSACTION);
    // A snapshot without the marker (built elsewhere) is refused by the source check.
    const { unreadableLinks: _marker, ...unmarked } = listed;
    await expect(
      updateTransaction(watched, unmarked, { ...unmarked, postingTime: "2026-11-01" }),
    ).rejects.toThrow(READ_ONLY_TRANSACTION);
    await expect(
      updateTransaction(watched, unmarked, { ...unmarked, description: "In place" }),
    ).rejects.toThrow(READ_ONLY_TRANSACTION);
    expect(writes).not.toHaveBeenCalled();
    const text = await shardText(client, shard);
    expect(text).toContain("stmtA");
    expect(text).toContain("stmtB");
    const rows = await allTransactions(client);
    expect(rows.map((row) => row.id).sort()).toEqual([bad.id, good.id].sort());
    expect(rows.some((row) => row.postingTime.startsWith("2026-11"))).toBe(false);
  });

  it("refuses a cross-month move that would lose an unreadable description", async () => {
    const { client, store, add } = await setup();
    const bad = await add("fr", "Plain", "2026-10-31");
    const shard = await store.read(bad.id.slice(0, bad.id.indexOf("#")));
    for (const quad of [...shard.document.dataset])
      if (quad.subject.value === bad.id && quad.predicate.value === V.description)
        shard.document.dataset.delete(quad);
    await store.write(shard.url, shard.document, shard.condition);
    await inject(client, bad.id, `<${V.description}> "Café"@fr`);
    const listed = must((await allTransactions(client)).find((row) => row.id === bad.id));
    expect(listed.description).toBe("Transaction");
    const writes = vi.fn();
    const watched: MoneyClient = {
      ...client,
      fetch: async (input, init) => {
        if (init?.method && init.method !== "GET") writes(String(input));
        return client.fetch(input, init);
      },
    };
    await expect(
      updateTransaction(watched, listed, { ...listed, postingTime: "2026-11-01" }),
    ).rejects.toThrow(UNREADABLE_DESCRIPTION);
    expect(writes).not.toHaveBeenCalled();
    expect(await shardText(client, shard.url)).toContain('"Café"@fr');
    // An edit in the same month keeps the stored terms.
    await updateTransaction(client, listed, { ...listed, amount: "-2" });
    expect(await shardText(client, shard.url)).toContain('"Café"@fr');
    // A new description is an edit, so the move goes ahead with it.
    const edited = must((await allTransactions(client)).find((row) => row.id === bad.id));
    const moved = await updateTransaction(client, edited, {
      ...edited,
      description: "Coffee",
      postingTime: "2026-11-01",
    });
    const rows = await allTransactions(client);
    expect(rows.map((row) => [row.id, row.description])).toEqual([[moved.id, "Coffee"]]);
    // A readable description that happens to equal the default text still moves.
    const plain = await updateTransaction(client, must(rows[0]), {
      ...must(rows[0]),
      description: "Transaction",
    });
    const back = await updateTransaction(client, plain, { ...plain, postingTime: "2026-10-31" });
    expect((await allTransactions(client)).map((row) => [row.id, row.description])).toEqual([
      [back.id, "Transaction"],
    ]);
  });

  it("refuses a move of a transfer leg whose debit and credit links are both unreadable", async () => {
    const { client, add } = await setup();
    const bad = await add("leg", "Leg", "2026-10-31");
    const shard = await inject(
      client,
      bad.id,
      `a <${V.transferClass}>; <${V.debitAccount}> "x"; <${V.creditAccount}> "y"`,
    );
    const listed = must((await allTransactions(client)).find((row) => row.id === bad.id));
    expect(listed.debitAccount ?? listed.creditAccount).toBeUndefined();
    expect(listed.unreadableLinks).toEqual(["debitAccount", "creditAccount"]);
    const { unreadableLinks: _marker, ...unmarked } = listed;
    await expect(
      updateTransaction(client, unmarked, { ...unmarked, postingTime: "2026-11-01" }),
    ).rejects.toThrow(READ_ONLY_TRANSACTION);
    expect(await allTransactions(client)).toHaveLength(1);
    expect(await shardText(client, shard)).toContain('"x"');
  });

  it("skips a record with a literal category in a rule run and files the others", async () => {
    const { client, add } = await setup();
    await add("s1", "Tesco 1", "2026-09-01");
    const bad = await add("s2", "Tesco 2", "2026-09-02");
    await add("s3", "Tesco 3", "2026-10-01");
    const shard = await inject(client, bad.id, `<${V.category}> "Groceries"`);
    expect(await categoriseByRules(client, [rule], categories)).toEqual({ filed: 2, skipped: 1 });
    const byDescription = Object.fromEntries(
      (await allTransactions(client)).map((row) => [row.description, row.category]),
    );
    expect(byDescription).toEqual({ "Tesco 1": G, "Tesco 2": undefined, "Tesco 3": G });
    expect(await shardText(client, shard)).toContain('"Groceries"');
    // Running again neither fails nor touches the bad record.
    expect(await categoriseByRules(client, [rule], categories)).toEqual({ filed: 0, skipped: 1 });
    // Bulk categorise refuses up front rather than half-applying a selection.
    const ids = (await allTransactions(client)).map((row) => row.id);
    await expect(bulkCategorise(client, ids)).rejects.toThrow("links Money can't read");
    expect((await allTransactions(client)).filter((row) => row.category === G)).toHaveLength(2);
  });

  it("checks every stored derivedFrom value against pending imports before a delete", async () => {
    const { client, account, add } = await setup();
    const text = "Date,Payee,Amount\n2026-09-03,A,-1\n2026-10-03,B,-2";
    const options = suggestMapping(text).options;
    const preview = await previewImport(client, account.id, "GBP", text, "csv", options);
    const broken: MoneyClient = {
      ...client,
      fetch: async (input, init) =>
        init?.method === "PUT" && String(init.body).includes('"completed"')
          ? new Response(null, { status: 500 })
          : client.fetch(input, init),
    };
    await expect(
      commitImport(broken, account.id, "GBP", text, "csv", options, preview, vi.fn()),
    ).rejects.toMatchObject({ status: 500 });
    const imported = must((await allTransactions(client)).find((row) => row.derivedFrom));
    const statement = must(imported.derivedFrom);
    // A second, overlapping source makes the link ambiguous, so it lists as absent.
    await inject(client, imported.id, `<${V.derivedFrom}> <${root}money/statements/other.csv>`);
    const listed = must((await allTransactions(client)).find((row) => row.id === imported.id));
    expect(listed.derivedFrom).toBeUndefined();
    await expect(deleteTransaction(client, listed)).rejects.toThrow("unfinished import");
    expect((await allTransactions(client)).some((row) => row.id === imported.id)).toBe(true);
    expect(statement).toContain("statements/statement-");
    // A record with an unreadable link that belongs to no pending import can still be deleted.
    const plain = await add("plain", "Plain", "2026-09-04");
    await inject(client, plain.id, `<${V.derivedFrom}> <#x>, <#y>`);
    const plainListed = must((await allTransactions(client)).find((row) => row.id === plain.id));
    await deleteTransaction(client, plainListed);
    expect((await allTransactions(client)).some((row) => row.id === plain.id)).toBe(false);
  });
});

describe("deleting a category used by a record with unreadable links (int6 money F1)", () => {
  const H = `${root}money/categories.ttl#household`;
  async function withCategories() {
    const context = await setup();
    await saveCategories(context.client, () => [...categories, { id: H, label: "Household" }]);
    return context;
  }
  it("refuses with a category message when a record using it has another unreadable link", async () => {
    const { client, add } = await withCategories();
    const row = await add("bad", "Tesco", "2026-10-31");
    await bulkCategorise(client, [row.id], G);
    await inject(client, row.id, `<${V.derivedFrom}> <#stmtA>, <#stmtB>`);
    await expect(deleteCategory(client, G, H)).rejects.toThrow(CATEGORY_IN_UNREADABLE_RECORD);
    expect((await storeOf(client).read("categories.ttl")).document.categories()).toHaveLength(2);
  });
  it("refuses when an ambiguous category link still names the category", async () => {
    const { client, add } = await withCategories();
    const row = await add("two", "Two categories", "2026-10-31");
    await inject(client, row.id, `<${V.category}> <${G}>, <${H}>`);
    const listed = must((await allTransactions(client)).find((r) => r.id === row.id));
    expect(listed.category).toBeUndefined();
    await expect(deleteCategory(client, G)).rejects.toThrow(CATEGORY_IN_UNREADABLE_RECORD);
    // A category the ambiguous record does not name can still be deleted.
    await saveCategories(client, (current) => [
      ...current,
      { id: `${root}money/categories.ttl#other`, label: "Other" },
    ]);
    await deleteCategory(client, `${root}money/categories.ttl#other`);
  });
  it("counts an ambiguous record as using every category it names", async () => {
    const { client, add } = await withCategories();
    const row = await add("two", "Two categories", "2026-10-31");
    const plain = await add("plain", "Plain", "2026-10-30");
    await bulkCategorise(client, [plain.id], G);
    await inject(client, row.id, `<${V.category}> <${G}>, <${H}>`);
    const { transactions } = await readMoneySnapshot(client, "2026-11-01");
    const listed = must(transactions.find((r) => r.id === row.id));
    expect(listed.category).toBeUndefined();
    expect(
      transactions
        .filter((r) => usesCategory(r, G))
        .map((r) => r.id)
        .sort(),
    ).toEqual([plain.id, row.id].sort());
    expect(transactions.filter((r) => usesCategory(r, H)).map((r) => r.id)).toEqual([row.id]);
    expect(transactions.filter((r) => usesCategory(r, `${root}other`))).toEqual([]);
    // A record whose category is readable carries no extra links.
    expect(must(transactions.find((r) => r.id === plain.id))).not.toHaveProperty("categoryLinks");
  });
});

describe("an older producer's transfer node without account links (int6 money F2)", () => {
  async function withLegacyTransfer() {
    const context = await setup();
    const legacy = await context.add("legacy", "Tesco transfer", "2026-10-31");
    await inject(context.client, legacy.id, `a <${V.transferClass}>`);
    const listed = must((await allTransactions(context.client)).find((r) => r.id === legacy.id));
    expect(listed.unreadableLinks).toBeUndefined();
    expect(listed.debitAccount ?? listed.creditAccount).toBeUndefined();
    return { ...context, listed };
  }
  it("refuses an edit or move with the transfer message, not the unreadable-links one", async () => {
    const { client, listed } = await withLegacyTransfer();
    for (const postingTime of ["2026-10-30", "2026-11-01"])
      await expect(updateTransaction(client, listed, { ...listed, postingTime })).rejects.toThrow(
        TRANSFER_WITHOUT_ACCOUNTS,
      );
    await expect(deleteTransaction(client, listed)).rejects.toThrow(TRANSFER_WITHOUT_ACCOUNTS);
    expect(await allTransactions(client)).toHaveLength(1);
  });
  it("is skipped and counted by a rule run instead of aborting it", async () => {
    const { client, add } = await withLegacyTransfer();
    await add("s1", "Tesco 1", "2026-10-01");
    expect(await categoriseByRules(client, [rule], categories)).toEqual({ filed: 1, skipped: 1 });
    // Every retry finishes instead of stopping at the same row.
    expect(await categoriseByRules(client, [rule], categories)).toEqual({ filed: 0, skipped: 1 });
    const byDescription = Object.fromEntries(
      (await allTransactions(client)).map((row) => [row.description, row.category]),
    );
    expect(byDescription).toEqual({ "Tesco 1": G, "Tesco transfer": undefined });
  });
  it("refuses a bulk categorise that includes it before any month is written", async () => {
    const { client, add, listed } = await withLegacyTransfer();
    const before = await add("before", "Earlier", "2026-09-30");
    const after = await add("after", "Later", "2026-11-01");
    await expect(bulkCategorise(client, [before.id, listed.id, after.id], G)).rejects.toThrow(
      "Transfer legs must be changed together. Exclude transfers from your selection.",
    );
    expect((await allTransactions(client)).map((row) => row.category)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // Without it, the rest of the selection is filed.
    await bulkCategorise(client, [before.id, after.id], G);
    expect((await allTransactions(client)).filter((row) => row.category === G)).toHaveLength(2);
  });
});
