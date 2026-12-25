// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import { type MoneyClient, storeOf } from "../src/apps/money/lib/data/container";
import { previewImport, suggestMapping } from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  deleteTransaction,
  restoreTransaction,
  TRANSACTION_REPLACED,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import { parseMoney, serialiseMoney } from "../src/apps/money/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

const SCHEMA = "https://schema.org/";
const DAY = "2026-11-03";
async function setup() {
  const pod = createDemoPod({ root: "https://restore.example/", latency: 0 });
  const client: MoneyClient = {
    fetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}profile#me`,
    mode: "demo",
  };
  const account = await createAccount(client, "current", {
    name: "Current",
    type: "current",
    currency: "GBP",
    openingBalance: "500",
    date: "2026-11-01",
  });
  const value = {
    account: account.id,
    postingTime: DAY,
    description: "Market\nTwo lemons",
    currency: "GBP",
    amount: "-10",
  };
  const row = await addTransaction(client, "purchase", value);
  const store = storeOf(client);
  const url = must(row.id.split("#")[0]);
  /** Adds statements to the month, as another app would. */
  const inject = async (turtle: string) => {
    const shard = await store.read(url);
    const extra = await parseMoney(turtle, url);
    for (const quad of extra.dataset) shard.document.dataset.add(quad);
    await store.write(url, shard.document, shard.condition);
  };
  // Labels of blank nodes differ on every read.
  const text = async () =>
    (await serialiseMoney((await store.read(url)).document)).replace(/_:\w+/g, "_:x");
  const size = async () => (await store.read(url)).document.dataset.size;
  const has = async (term: string) => (await text()).includes(term);
  const current = async () =>
    must((await allTransactions(client)).find((item) => item.id === row.id));
  return { client, value, row, store, url, inject, text, size, has, current };
}
const isPlace = (predicate: { value: string }) => predicate.value === `${SCHEMA}location`;
/** What other apps might say about a payment, some of it in blank nodes. */
const extras = (id: string) => `
  <${id}> a <https://www.w3.org/ns/activitystreams#Object> ;
    <${SCHEMA}orderNumber> "ORD-7" ;
    <${SCHEMA}location> [ <${SCHEMA}name> "Green Lane" ; <${SCHEMA}geo> [ <${SCHEMA}postalCode> "MW1" ] ] .`;

describe("bringing a deleted transaction back", () => {
  it("restores every statement about it, other apps' included, under the same ID", async () => {
    const { client, value, row, store, url, inject, text, size, has, current } = await setup();
    await inject(extras(row.id));
    const other = await addTransaction(client, "other", { ...value, description: "Other" });
    await inject(`<${other.id}> <${SCHEMA}location> [ <${SCHEMA}name> "Elsewhere" ] .`);
    const [before, full, stored] = [await text(), await size(), await current()];
    const deleted = must(await deleteTransaction(client, await current()));
    // Nothing of it is left behind, and the other record is whole.
    for (const term of ["ORD-7", "Green Lane", "MW1", "purchase"])
      expect(await has(term)).toBe(false);
    expect(await has("Elsewhere")).toBe(true);
    await restoreTransaction(client, deleted);
    expect(await size()).toBe(full);
    expect(await current()).toEqual(stored);
    const lines = (turtle: string) =>
      turtle
        .split(/[;.,]?\s*\n/)
        .map((line) => line.trim())
        .sort();
    expect(lines(await text())).toEqual(lines(before));
    // Its blank nodes did not run into the other record's.
    const { dataset } = (await store.read(url)).document;
    const placeOf = (id: string) =>
      must([...dataset].find((quad) => quad.subject.value === id && isPlace(quad.predicate)))
        .object;
    const names = (id: string) =>
      [...dataset.match(placeOf(id))]
        .filter((quad) => quad.object.termType === "Literal")
        .map((quad) => quad.object.value);
    expect([names(row.id), names(other.id)]).toEqual([["Green Lane"], ["Elsewhere"]]);
    // A second Undo changes nothing.
    await restoreTransaction(client, deleted);
    expect(await size()).toBe(full);
  });

  it("restores into a month that has changed since, keeping what is there now", async () => {
    const { client, value, row, current } = await setup();
    const deleted = must(await deleteTransaction(client, row));
    await addTransaction(client, "later", { ...value, description: "Later", amount: "-3" });
    await restoreTransaction(client, deleted);
    expect((await allTransactions(client)).map((item) => item.description).sort()).toEqual([
      "Later",
      value.description,
    ]);
    expect((await current()).amount).toBe("-10");
  });

  it("refuses when the ID has been reused, here, in another month or by another record", async () => {
    const { client, value, row, store, url, inject, text } = await setup();
    const deleted = must(await deleteTransaction(client, row));
    const refused = async () => {
      const before = await text();
      await expect(restoreTransaction(client, deleted)).rejects.toThrow(TRANSACTION_REPLACED);
      expect(await text()).toBe(before);
    };
    const reused = await addTransaction(client, "purchase", { ...value, amount: "-99" });
    await refused();
    const moved = await updateTransaction(client, reused, { ...reused, postingTime: "2026-10-03" });
    await refused();
    await deleteTransaction(client, moved);
    await inject(`<${row.id}> a <${SCHEMA}Event> .`);
    await refused();
    // An untyped statement that contradicts the stored one must not be mixed in either.
    const shard = await store.read(url);
    for (const quad of [...shard.document.dataset]) shard.document.dataset.delete(quad);
    await store.write(url, shard.document, shard.condition);
    await inject(`<${row.id}> <${SCHEMA}description> "Another thing" .`);
    await refused();
  });

  it("writes only over the version it read, and accepts a restore that got there first", async () => {
    const { client, value, row, url, current } = await setup();
    const deleted = must(await deleteTransaction(client, row));
    const headers: (string | null)[] = [];
    const during = (work: () => Promise<unknown>): MoneyClient => {
      let once = true;
      return {
        ...client,
        fetch: async (input, init) => {
          if (once && init?.method === "PUT" && String(input) === url) {
            once = false;
            headers.push(new Headers(init.headers).get("if-match"));
            await work();
          }
          return client.fetch(input, init);
        },
      };
    };
    const other = { ...value, description: "Racing" };
    await expect(
      restoreTransaction(
        during(() => addTransaction(client, "racing", other)),
        deleted,
      ),
    ).rejects.toMatchObject({ status: 412 });
    expect((await allTransactions(client)).map((item) => item.description)).toEqual(["Racing"]);
    await restoreTransaction(
      during(() => restoreTransaction(client, deleted)),
      deleted,
    );
    expect(await current()).toEqual(row);
    expect(headers.every((value) => value?.startsWith('"'))).toBe(true);
    expect(await allTransactions(client)).toHaveLength(2);
    // Someone else's delete got there first. A 412 can't tell that from our own delete whose
    // answer was lost, so Undo is offered in both cases and brings the record back.
    const theirs = must(
      await deleteTransaction(
        during(() => deleteTransaction(client, row)),
        row,
      ),
    );
    // Already gone before it began: nothing of ours to bring back.
    expect(await deleteTransaction(client, row)).toBeUndefined();
    await restoreTransaction(client, theirs);
    expect(await current()).toEqual(row);
  });

  it("can still be undone when the answer to the delete was lost and a resend was refused", async () => {
    const { client, row, url, inject, text, has } = await setup();
    await inject(extras(row.id));
    const before = await text();
    // The transport sends the same request again after losing the first answer, as browsers do.
    const resending: MoneyClient = {
      ...client,
      fetch: async (input, init) => {
        if (init?.method === "PUT" && String(input) === url) {
          expect((await client.fetch(input, init)).ok).toBe(true);
          expect((await client.fetch(input, init)).status).toBe(412);
          return client.fetch(input, init);
        }
        return client.fetch(input, init);
      },
    };
    // This used to report success with nothing to undo.
    const deleted = must(await deleteTransaction(resending, row));
    expect(await has("ORD-7")).toBe(false);
    await restoreTransaction(client, deleted);
    const lines = (turtle: string) => turtle.split(/[;.,]?\s*\n/).sort();
    expect(lines(await text())).toEqual(lines(before));
  });

  it("gives a place that another payment shares back as a copy, with nothing lost", async () => {
    const { client, value, row, store, url, inject } = await setup();
    const other = await addTransaction(client, "other", { ...value, description: "Other" });
    await inject(
      `<${row.id}> <${SCHEMA}location> _:place . <${other.id}> <${SCHEMA}location> _:place .
       _:place <${SCHEMA}name> "Green Lane" .`,
    );
    await restoreTransaction(client, must(await deleteTransaction(client, row)));
    const { dataset } = (await store.read(url)).document;
    const places = [...dataset].filter((quad) => isPlace(quad.predicate));
    expect(places.map((quad) => quad.subject.value).sort()).toEqual([other.id, row.id].sort());
    for (const { object } of places)
      expect([...dataset.match(object)].map((quad) => quad.object.value)).toEqual(["Green Lane"]);
  });

  it("keeps a blank amount another record shares, and still restores its own", async () => {
    const { client, value, row, store, url, current } = await setup();
    const other = await addTransaction(client, "other", { ...value, description: "Other" });
    const shard = await store.read(url);
    shard.document.node(other.id).amountNode = shard.document.node(row.id).amountNode;
    await store.write(url, shard.document, shard.condition);
    const deleted = must(await deleteTransaction(client, row));
    expect((await allTransactions(client)).map((item) => item.amount)).toEqual(["-10"]);
    await restoreTransaction(client, deleted);
    expect(await current()).toEqual(row);
    expect(await allTransactions(client)).toHaveLength(2);
  });
});

it("spots a statement row again after a note was added to it, or it already had two lines", async () => {
  const { client, row } = await setup();
  const preview = async (...lines: string[]) => {
    const text = ["Date,Description,Amount", ...lines].join("\n");
    const { options } = suggestMapping(text);
    const found = await previewImport(client, row.account, "GBP", text, "csv", options);
    return found.map((item) => [item.duplicate, item.include]);
  };
  const [short, long, other] = [
    `${DAY},Market,-10`,
    `${DAY},"Market\nTwo lemons",-10`,
    `${DAY},Market hall,-10`,
  ] as const;
  const [known, fresh] = [
    [true, false],
    [false, true],
  ];
  expect(await preview(short, other)).toEqual([known, fresh]);
  expect(await preview(long, other)).toEqual([known, fresh]);
  // There is one of them, so the second is a payment of its own.
  expect(await preview(short, long)).toEqual([fresh, known]);
});
