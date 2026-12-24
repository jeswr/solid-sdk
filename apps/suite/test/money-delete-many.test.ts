// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  type AccountSummary,
  createAccount,
  listAccounts,
} from "../src/apps/money/lib/data/accounts";
import { type MoneyClient, storeOf } from "../src/apps/money/lib/data/container";
import {
  deleteTransactions,
  deletionItems,
  SOME_RESTORED,
} from "../src/apps/money/lib/data/deletions";
import { commitImport, previewImport, suggestMapping } from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  createTransfer,
  deleteTransaction,
  MAYBE_DELETED,
  type PartlyDeletedError,
  restoreRecords,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import { deleteTransfer } from "../src/apps/money/lib/data/transfers";
import { parseMoney, type Transaction, V } from "../src/apps/money/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

const SCHEMA = "https://schema.org/";
const MONTHS = ["2026-09.ttl", "2026-10.ttl", "2026-11.ttl"];

async function setup() {
  const pod = createDemoPod({ root: "https://bulk.example/", latency: 0 });
  const client: MoneyClient = {
    fetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}profile#me`,
    mode: "demo",
  };
  for (const key of ["current", "savings"])
    await createAccount(client, key, {
      name: key,
      type: "current",
      currency: "GBP",
      openingBalance: "100",
      date: "2026-01-01",
    });
  const accounts = await listAccounts(client, "2026-12-20");
  const account = (key: string) =>
    must(accounts.find((row) => row.id.includes(`/${key}.ttl`))) as AccountSummary;
  const store = storeOf(client);
  const inject = async (name: string, turtle: string) => {
    const shard = await store.read(`transactions/${name}`);
    for (const quad of (await parseMoney(turtle, shard.url)).dataset)
      shard.document.dataset.add(quad);
    await store.write(shard.url, shard.document, shard.condition);
  };
  const add = (key: string, postingTime: string, extra: Partial<Transaction> = {}) =>
    addTransaction(client, key, {
      account: account("current").id,
      postingTime,
      amount: "-10",
      currency: "GBP",
      description: `${key}\nA note`,
      category: `${pod.root}money/categories.ttl#food`,
      ...extra,
    });
  /** All that is stored in every month, whatever blank nodes are called this time. */
  const everything = async () => {
    const months = [];
    for (const name of MONTHS)
      months.push(
        [...(await store.read(`transactions/${name}`)).document.dataset]
          .map((quad) =>
            [quad.subject, quad.predicate, quad.object]
              .map((term) => (term.termType === "BlankNode" ? "_:x" : term.value))
              .join(" "),
          )
          .sort(),
      );
    return months;
  };
  return { client, store, account, inject, add, everything, rows: () => allTransactions(client) };
}
/** Answers a request itself, or lets it through. */
const intercept = (
  client: MoneyClient,
  handler: (url: string, init?: RequestInit) => Promise<Response | undefined>,
): MoneyClient => ({
  ...client,
  fetch: async (input, init) => (await handler(String(input), init)) ?? client.fetch(input, init),
});
/** The write to a month lands but its answer is lost; `blind` loses what follows as well. */
function dropping(client: MoneyClient, name: string, { lands = true, blind = false } = {}) {
  let dropped = false;
  return intercept(client, async (url, init) => {
    if (dropped && blind) throw new TypeError("Failed to fetch");
    if (init?.method !== "PUT" || !url.endsWith(name)) return undefined;
    if (lands) await client.fetch(url, init);
    dropped = true;
    throw new TypeError("Failed to fetch");
  });
}
const failure = async (work: Promise<unknown>) =>
  work.then(
    () => {
      throw new Error("Expected a failure");
    },
    (error: PartlyDeletedError) => error,
  );
/** Payments over three months, a transfer, and what other apps said about them. */
async function year() {
  const f = await setup();
  for (const [key, date] of [
    ["one", "2026-09-02"],
    ["two", "2026-10-03"],
    ["three", "2026-11-04"],
    ["kept", "2026-10-05"],
  ] as const)
    await f.add(key, date);
  await createTransfer(
    f.client,
    "move",
    f.account("current"),
    f.account("savings"),
    "2026-10-09",
    "50",
    "Roof",
  );
  const id = (key: string) => (row: Transaction) => row.id.endsWith(`#${key}`);
  const rows = await f.rows();
  const two = must(rows.find(id("two")));
  // A split with parts of its own, one with a name, and a blank node two payments share.
  await f.inject(
    "2026-10.ttl",
    `<${two.id}> <${SCHEMA}orderNumber> "ORD-7" ; <${SCHEMA}location> _:place ;
       <${SCHEMA}hasPart> [ <${SCHEMA}name> "Gifts" ; <${SCHEMA}price> 4 ], <#two-part> .
     <#two-part> <${SCHEMA}name> "Groceries" ; <${SCHEMA}price> 6 .
     <${must(rows.find(id("move-credit"))).id}> <${SCHEMA}orderNumber> "ORD-8" ; <${SCHEMA}location> _:place .
     _:place <${SCHEMA}name> "Green Lane" .`,
  );
  const selected = (await f.rows()).filter((row) => !id("kept")(row) && !id("move-credit")(row));
  return { ...f, selected, items: deletionItems(await f.rows(), selected) };
}

describe("deleting many transactions", () => {
  it("deletes over several months, both sides of a transfer too, and restores exactly", async () => {
    const { client, items, everything, rows } = await year();
    expect(items.map((item) => item.length).sort()).toEqual([1, 1, 1, 2]);
    const [before, listed] = [await everything(), await rows()];
    const writes: string[] = [];
    const counting = intercept(client, async (url, init) => {
      if (init?.method === "PUT") writes.push(url.slice(-11));
      return undefined;
    });
    const deleted = must(await deleteTransactions(counting, items));
    expect(writes.sort()).toEqual(MONTHS);
    expect((await rows()).map((row) => row.description)).toEqual(["kept\nA note"]);
    await restoreRecords(client, deleted, SOME_RESTORED);
    expect(await everything()).toEqual(before);
    const byId = (all: Transaction[]) => all.sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(await rows())).toEqual(byId(listed));
    // Undo twice, or deleting what has gone, changes nothing.
    await restoreRecords(client, deleted, SOME_RESTORED);
    expect(await everything()).toEqual(before);
    await deleteTransactions(client, items);
    expect(await deleteTransactions(client, items)).toBeUndefined();
  });

  it("says how many went when a month fails, and Undo brings back those", async () => {
    const { client, items, everything, rows } = await year();
    const before = await everything();
    const failing = intercept(client, async (url, init) =>
      init?.method === "PUT" && url.endsWith("2026-11.ttl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    const error = await failure(deleteTransactions(failing, items));
    expect(error.message).toBe("Deleted 3 of 4 transactions. The rest are still there.");
    expect([error.offer, error.action]).toEqual(["Undo brings back the 3 transactions", "Undo"]);
    expect(await rows()).toHaveLength(2);
    // Undo that stops half-way can be tried again.
    const stopping = intercept(client, async (url, init) =>
      init?.method === "PUT" && url.endsWith("2026-10.ttl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    await expect(restoreRecords(stopping, error.deleted, SOME_RESTORED)).rejects.toThrow(
      SOME_RESTORED,
    );
    await restoreRecords(client, error.deleted, SOME_RESTORED);
    expect(await everything()).toEqual(before);
  });

  it("carries on after an answer that was lost, and says when it can't tell", async () => {
    const f = await year();
    const before = await f.everything();
    const deleted = must(await deleteTransactions(dropping(f.client, "2026-10.ttl"), f.items));
    expect(await f.rows()).toHaveLength(1);
    await restoreRecords(f.client, deleted);
    expect(await f.everything()).toEqual(before);

    const blind = await failure(
      deleteTransactions(dropping(f.client, "2026-10.ttl", { blind: true }), f.items),
    );
    expect(blind.message).toBe(
      "Deleted 1 of 4 transactions. The connection dropped, so Money can't tell whether 2 more were deleted. The rest are still there.",
    );
    expect(blind.offer).toBe("Undo brings back what was deleted");
    await restoreRecords(f.client, blind.deleted);
    expect(await f.everything()).toEqual(before);

    // The very first one, of which nothing is known.
    const first = await failure(
      deleteTransactions(dropping(f.client, "2026-09.ttl", { blind: true }), f.items),
    );
    expect(first.message).toBe(
      "The connection dropped, so Money can't tell whether 1 of 4 transactions was deleted. The rest are still there.",
    );
    await restoreRecords(f.client, first.deleted);
    expect(await f.everything()).toEqual(before);
  });

  it("reports the first failure as it is, with nothing changed and nothing to undo", async () => {
    const { client, items, everything } = await year();
    const before = await everything();
    for (const broken of [
      dropping(client, "2026-09.ttl", { lands: false }),
      intercept(client, async (_url, init) =>
        init?.method === "PUT" ? new Response(null, { status: 403 }) : undefined,
      ),
    ]) {
      const error = await failure(deleteTransactions(broken, items));
      expect(error.deleted).toBeUndefined();
    }
    expect(await everything()).toEqual(before);
  });

  it("stops before anything goes when one changed or can't be deleted, and names it", async () => {
    const f = await year();
    const { client, items, rows } = f;
    const all = await rows();
    const refused = async (match: string | object) => {
      const before = await f.everything();
      const work = deleteTransactions(client, deletionItems(await rows(), await rows()));
      if (typeof match === "string") await expect(work).rejects.toThrow(match);
      else await expect(work).rejects.toMatchObject(match);
      expect(await f.everything()).toEqual(before);
    };
    // Changed since the list was read.
    const three = must(all.find((row) => row.id.endsWith("#three")));
    await updateTransaction(client, three, { ...three, amount: "-99" });
    await expect(deleteTransactions(client, items)).rejects.toMatchObject({ status: 412 });
    expect(await rows()).toHaveLength(all.length);
    // One side offered alone, though the other is there.
    const side = must(all.find((row) => row.id.endsWith("#move-debit")));
    await expect(deleteTransactions(client, [[side]])).rejects.toMatchObject({ status: 412 });
    // A second record that could be the other side of the same transfer.
    const twins = await setup();
    for (const [key, name, amount] of [
      ["out", "current", "-5"],
      ["in-a", "savings", "5"],
      ["in-b", "savings", "5"],
    ] as const) {
      const row = await twins.add(key, "2026-11-01", { account: twins.account(name).id, amount });
      await twins.inject(
        "2026-11.ttl",
        `<${row.id}> a <${V.transferClass}> ; <${V.debitAccount}> <${twins.account("current").id}> ;
           <${V.creditAccount}> <${twins.account("savings").id}> .`,
      );
    }
    const unclear = await twins.rows();
    await expect(deleteTransactions(twins.client, deletionItems(unclear, unclear))).rejects.toThrow(
      "“out” is a transfer, and more than one transaction could be its other side.",
    );
    expect(await twins.rows()).toHaveLength(3);
    // An old transfer that names no accounts.
    const old = await f.add("old", "2026-11-20");
    await f.inject("2026-11.ttl", `<${old.id}> a <${V.transferClass}> .`);
    await refused("“old” is an old transfer that doesn't say which accounts it was between.");
  });

  it("leaves the rows of an import that hasn't finished", async () => {
    const { client, rows, account } = await setup();
    const csv = "Date,Payee,Amount\n2026-11-02,Shop,-3";
    const { options } = suggestMapping(csv);
    const { id } = account("current");
    const preview = await previewImport(client, id, "GBP", csv, "csv", options);
    const broken = intercept(client, async (_url, init) =>
      String(init?.body).includes('"completed"') ? new Response(null, { status: 500 }) : undefined,
    );
    await commitImport(broken, id, "GBP", csv, "csv", options, preview, () => {}).catch(() => {});
    const imported = await rows();
    await expect(deleteTransactions(client, [imported])).rejects.toThrow(
      "“Shop” belongs to an import that hasn't finished. Deselect it, then delete the rest.",
    );
    const offline = intercept(client, async (url) =>
      url.endsWith(".import.json") ? new Response(null, { status: 500 }) : undefined,
    );
    await expect(deleteTransactions(offline, [imported])).rejects.toMatchObject({ status: 500 });
    expect(await rows()).toHaveLength(1);
  });

  it("deletes a side whose other side is gone, and says when just one side went", async () => {
    const f = await setup();
    for (const [key, name, amount, date] of [
      ["out", "current", "-5", "2026-10-31"],
      ["in", "savings", "5", "2026-11-01"],
    ] as const) {
      const row = await f.add(key, date, { account: f.account(name).id, amount });
      await f.inject(
        `${date.slice(0, 7)}.ttl`,
        `<${row.id}> a <${V.transferClass}> ; <${V.debitAccount}> <${f.account("current").id}> ;
           <${V.creditAccount}> <${f.account("savings").id}> .`,
      );
    }
    const pair = await f.rows();
    const failing = intercept(f.client, async (url, init) =>
      init?.method === "PUT" && url.endsWith("2026-11.ttl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    const error = await failure(deleteTransactions(failing, deletionItems(pair, pair)));
    expect(error.message).toBe(
      "Deleted 0 of 1 transaction. One side of a transfer went too, but not the other.",
    );
    const left = await f.rows();
    expect(left).toHaveLength(1);
    await deleteTransactions(f.client, deletionItems(left, left));
    expect(await f.rows()).toEqual([]);
  });
});

describe("one deletion whose connection drops", () => {
  it("offers Undo when it landed, says so when it can't tell, and fails when it didn't", async () => {
    const f = await setup();
    const row = await f.add("tea", "2026-11-04");
    await f.inject("2026-11.ttl", `<${row.id}> <${SCHEMA}orderNumber> "ORD-7" .`);
    const before = await f.everything();
    const at = "2026-11.ttl";
    // This used to be an error with no way back, though the payment had gone.
    const deleted = must(await deleteTransaction(dropping(f.client, at), row));
    expect(await f.rows()).toEqual([]);
    await restoreRecords(f.client, [{ rows: [deleted.row], turtle: deleted.turtle }]);
    expect(await f.everything()).toEqual(before);
    for (const lands of [true, false]) {
      const error = await failure(
        deleteTransaction(dropping(f.client, at, { lands, blind: true }), row),
      );
      expect([error.message, error.action]).toEqual([MAYBE_DELETED, "Undo"]);
      expect(await f.rows()).toHaveLength(lands ? 0 : 1);
      await restoreRecords(f.client, error.deleted);
      expect(await f.everything()).toEqual(before);
    }
    await expect(deleteTransaction(dropping(f.client, at, { lands: false }), row)).rejects.toThrow(
      "Failed to fetch",
    );
    expect(await f.everything()).toEqual(before);
  });

  it("does the same for a transfer", async () => {
    const f = await setup();
    await createTransfer(
      f.client,
      "move",
      f.account("current"),
      f.account("savings"),
      "2026-11-09",
      "50",
    );
    const pair = await f.rows();
    const error = await failure(
      deleteTransfer(dropping(f.client, "2026-11.ttl", { blind: true }), pair),
    );
    expect(error.message).toBe(MAYBE_DELETED);
    expect(await f.rows()).toEqual([]);
    await restoreRecords(f.client, error.deleted);
    expect(await f.rows()).toEqual(pair);
  });
});

describe("moving one transaction to another month", () => {
  const moved = (row: Transaction) => ({
    ...row,
    postingTime: "2026-11-02",
    amount: "-12.5",
    description: "Tea\nMoved",
  });
  it("takes along what other apps said, and a second try leaves nothing twice", async () => {
    for (const stops of ["2026-10.ttl", "2026-11.ttl", undefined]) {
      const f = await setup();
      const row = await f.add("tea", "2026-10-04");
      const other = await f.add("other", "2026-11-05");
      await f.inject(
        "2026-10.ttl",
        `<${row.id}> <${SCHEMA}orderNumber> "ORD-7" ; <${SCHEMA}location> [ <${SCHEMA}name> "Green Lane" ] .`,
      );
      await f.inject(
        "2026-11.ttl",
        `<${other.id}> <${SCHEMA}location> [ <${SCHEMA}name> "Elsewhere" ] .`,
      );
      if (stops) {
        // The answer to one of the two writes is lost.
        await updateTransaction(dropping(f.client, stops), row, moved(row)).catch(() => {});
      }
      const result = await updateTransaction(f.client, row, moved(row));
      expect(
        (await f.rows()).map(({ description, amount }) => [description, amount]).sort(),
      ).toEqual([
        ["Tea\nMoved", "-12.5"],
        ["other\nA note", "-10"],
      ]);
      const [, october, november] = await f.everything();
      expect(must(october).join()).not.toMatch(/ORD-7|Green Lane|tea/);
      const text = must(november).join("\n");
      // Order numbers and places used to be lost here.
      for (const term of ["ORD-7", "Green Lane", "Elsewhere"])
        expect(text.split(term)).toHaveLength(2);
      const { dataset } = (await f.store.read("transactions/2026-11.ttl")).document;
      expect(
        [...dataset].filter(
          (quad) => quad.subject.value === result.id && quad.predicate.value === V.amountNode,
        ),
      ).toHaveLength(1);
      expect([...dataset].filter((quad) => quad.predicate.value === V.amount)).toHaveLength(2);
    }
  });
});
