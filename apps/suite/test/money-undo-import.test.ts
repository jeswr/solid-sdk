// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import { type MoneyClient, storeOf } from "../src/apps/money/lib/data/container";
import {
  commitImport,
  importStatus,
  previewImport,
  suggestMapping,
} from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  createTransfer,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import { undoImport } from "../src/apps/money/lib/data/undo-import";
import { parseMoney } from "../src/apps/money/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

const TEXT =
  "Date,Description,Amount\n2026-11-30,Tea,-3\n2026-12-01,Bread,-2\n2026-12-02,Milk,-1\n";

async function setup() {
  const pod = createDemoPod({ root: "https://undo.example/", latency: 0 });
  const client = {
    fetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}profile#me`,
    mode: "demo" as const,
  };
  const open = (key: string) =>
    createAccount(client, key, {
      name: key,
      type: "current",
      currency: "GBP",
      openingBalance: "0",
      date: "2026-11-01",
    });
  const account = await open("everyday");
  const other = await open("joint");
  // Already in the ledger before the import, in a month the statement covers.
  const own = await addTransaction(client, "own", {
    account: account.id,
    postingTime: "2026-12-01",
    description: "Typed in",
    currency: "GBP",
    amount: "-9",
  });
  const add = async (id = account.id) => {
    const { options } = suggestMapping(TEXT);
    const preview = await previewImport(client, id, "GBP", TEXT, "csv", options);
    return commitImport(client, id, "GBP", TEXT, "csv", options, preview, () => {});
  };
  const named = async () => (await allTransactions(client)).map((row) => row.description).sort();
  return { pod, client, account, other, own, add, named, store: storeOf(client) };
}

describe("undoing an import", () => {
  it("removes what the import added and nothing else, and the statement can go elsewhere", async () => {
    const { client, other, add, named } = await setup();
    const made = await add();
    expect(await named()).toEqual(["Bread", "Milk", "Tea", "Typed in"]);
    expect(await undoImport(client, made)).toEqual({ removed: 3, kept: 0 });
    expect(await named()).toEqual(["Typed in"]);
    expect(await importStatus(client, TEXT)).toBe("new");
    expect((await client.fetch(made.source)).status).toBe(404);
    // The reason to undo: it belonged in another account.
    expect((await add(other.id)).count).toBe(3);
    // The first import's Undo no longer has a say in what the second one made.
    expect(await undoImport(client, made)).toEqual({ removed: 0, kept: 3 });
    expect((await allTransactions(client)).filter((row) => row.account === other.id)).toHaveLength(
      3,
    );
  });

  it("keeps what was changed since, wherever it is now, and the statement it came from", async () => {
    const { client, add, named, store } = await setup();
    const made = await add();
    const row = (description: string) =>
      must(made.transactions.find((value) => value.description === description));
    // Moved to another month, and so to another address.
    await updateTransaction(client, row("Tea"), { ...row("Tea"), postingTime: "2026-10-31" });
    // Something another app said about it.
    const shard = await store.read("transactions/2026-12.ttl");
    const extra = await parseMoney(
      `<${row("Bread").id}> <https://schema.org/keywords> "party" .`,
      shard.url,
    );
    for (const quad of extra.dataset) shard.document.dataset.add(quad);
    await store.write(shard.url, shard.document, shard.condition);
    expect(await undoImport(client, made)).toEqual({ removed: 1, kept: 2 });
    expect(await named()).toEqual(["Bread", "Tea", "Typed in"]);
    const kept = await store.read("transactions/2026-12.ttl");
    expect([...kept.document.dataset].map(({ object }) => object.value)).toContain("party");
    expect((await client.fetch(made.source)).status).toBe(200);
    expect(await importStatus(client, TEXT)).toBe("completed");
  });

  it("leaves a transfer alone, and finishes on a second try", async () => {
    const { client, account, other, add, named } = await setup();
    const transfer = await createTransfer(
      client,
      "move",
      { ...account, currency: "GBP" } as never,
      { ...other, currency: "GBP" } as never,
      "2026-12-02",
      "5",
      "",
    );
    expect(transfer).toBeDefined();
    const made = await add();
    let broken = true;
    const flaky: MoneyClient = {
      ...client,
      fetch: async (input, init) =>
        broken && init?.method === "PUT" && String(input).endsWith("2026-12.ttl")
          ? new Response(null, { status: 503 })
          : client.fetch(input, init),
    };
    await expect(undoImport(flaky, made)).rejects.toMatchObject({ status: 503 });
    broken = false;
    expect(await undoImport(flaky, made)).toEqual({ removed: 2, kept: 0 });
    expect((await named()).filter((name) => ["Tea", "Bread", "Milk"].includes(name))).toEqual([]);
    expect(await allTransactions(client)).toHaveLength(3);
    // Pressing it again changes nothing.
    expect(await undoImport(client, made)).toEqual({ removed: 0, kept: 0 });
  });

  it("says when the statement itself could not be removed", async () => {
    const { client, add } = await setup();
    const made = await add();
    const refusing: MoneyClient = {
      ...client,
      fetch: async (input, init) =>
        init?.method === "DELETE" ? new Response(null, { status: 403 }) : client.fetch(input, init),
    };
    await expect(undoImport(refusing, made)).rejects.toMatchObject({ status: 403 });
    expect(await undoImport(client, made)).toEqual({ removed: 0, kept: 0 });
    expect(await importStatus(client, TEXT)).toBe("new");
  });
});
