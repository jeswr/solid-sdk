// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  type AccountSummary,
  createAccount,
  listAccounts,
} from "../src/apps/money/lib/data/accounts";
import { type MoneyClient, storeOf } from "../src/apps/money/lib/data/container";
import { addTransaction, allTransactions } from "../src/apps/money/lib/data/ledger";
import { findTransfer } from "../src/apps/money/lib/data/transfers";
import {
  makePayment,
  nameTransfer,
  possibleSides,
  unnamedTransfers,
} from "../src/apps/money/lib/data/unnamed-transfers";
import { parseMoney, type Transaction, V } from "../src/apps/money/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

const ORDER = "https://schema.org/orderNumber";
async function setup() {
  const pod = createDemoPod({ root: "https://old.example/", latency: 0 });
  const client: MoneyClient = {
    fetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}profile#me`,
    mode: "demo",
  };
  for (const key of ["current", "savings", "card"])
    await createAccount(client, key, {
      name: key,
      type: "current",
      currency: "GBP",
      openingBalance: "100",
      date: "2026-01-01",
    });
  const summaries = () => listAccounts(client, "2026-12-20");
  const accounts = await summaries();
  const account = (key: string) =>
    (must(accounts.find((row) => row.id.includes(`/${key}.ttl`))) as AccountSummary).id;
  const store = storeOf(client);
  const add = async (
    key: string,
    owner: string,
    amount: string,
    postingTime: string,
    old = false,
  ) => {
    const row = await addTransaction(client, key, {
      account: account(owner),
      amount,
      postingTime,
      currency: "GBP",
      description: key,
    });
    if (old) {
      const shard = await store.read(must(row.id.split("#")[0]));
      const extra = `<${row.id}> a <${V.transferClass}> ; <${ORDER}> "ORD-7" .`;
      for (const quad of (await parseMoney(extra, shard.url)).dataset)
        shard.document.dataset.add(quad);
      await store.write(shard.url, shard.document, shard.condition);
    }
    return row;
  };
  const rows = () => allTransactions(client);
  const row = async (id: string) => must((await rows()).find((item) => item.id === id));
  const unnamed = async (name: string) =>
    unnamedTransfers((await store.read(`transactions/${name}`)).document);
  const orders = async (name: string) =>
    [...(await store.read(`transactions/${name}`)).document.dataset].filter(
      (quad) => quad.object.value === "ORD-7",
    ).length;
  const balances = async () => (await summaries()).map((item) => item.currentBalance).sort();
  return { client, account, add, rows, row, unnamed, orders, balances };
}
const refusing = (client: MoneyClient, name: string): MoneyClient => ({
  ...client,
  fetch: async (input, init) =>
    init?.method === "PUT" && String(input).endsWith(name)
      ? new Response(null, { status: 500 })
      : client.fetch(input, init),
});

describe("an old transfer that names no accounts", () => {
  it("joins the payment it belongs with, in either direction, and changes no balance", async () => {
    for (const [mine, theirs] of [
      ["-50", "50"],
      ["50", "-50"],
    ] as const) {
      const f = await setup();
      const old = await f.add("old", "current", mine, "2026-10-31", true);
      const other = await f.add("other", "savings", theirs, "2026-11-01");
      expect(await f.unnamed("2026-10.ttl")).toEqual([old.id]);
      const before = await f.balances();
      expect(possibleSides(await f.rows(), old, f.account("savings"))).toEqual([other]);
      // It stops between the two: saving again finishes it, and nothing is there twice.
      await expect(
        nameTransfer(refusing(f.client, "2026-10.ttl"), old, f.account("savings"), other),
      ).rejects.toThrow("Save again to finish");
      const half = await f.row(other.id);
      expect(possibleSides(await f.rows(), old, f.account("savings"))).toEqual([half]);
      expect(possibleSides(await f.rows(), old, f.account("card"))).toEqual([]);
      await nameTransfer(f.client, old, f.account("savings"), half);
      await nameTransfer(f.client, old, f.account("savings"), half);
      const all = await f.rows();
      expect(all).toHaveLength(2);
      const { debit, credit } = findTransfer(all, await f.row(old.id));
      expect([debit?.amount, credit?.amount]).toEqual(["-50", "50"]);
      expect([debit?.debitAccount, credit?.creditAccount]).toEqual([
        debit?.account,
        credit?.account,
      ]);
      expect(await f.balances()).toEqual(before);
      expect(await f.unnamed("2026-10.ttl")).toEqual([]);
      expect(await f.orders("2026-10.ttl")).toBe(1);
      // Both are spoken for now.
      expect(possibleSides(all, { ...old, id: `${old.id}-2` }, f.account("savings"))).toEqual([]);
    }
  });

  it("offers only the same amount the other way, close in time", async () => {
    const f = await setup();
    const old = await f.add("old", "current", "-50", "2026-11-10", true);
    await f.add("late", "savings", "50", "2026-11-18");
    await f.add("less", "savings", "49", "2026-11-10");
    await f.add("same-way", "savings", "-50", "2026-11-10");
    const near = await f.add("near", "savings", "50", "2026-11-17");
    expect(possibleSides(await f.rows(), old, f.account("savings"))).toEqual([near]);
  });

  it("adds the missing side once, in one write with its own", async () => {
    for (const [amount, added] of [
      ["-50", "50"],
      ["50", "-50"],
    ] as const) {
      const f = await setup();
      const old = await f.add("old", "current", amount, "2026-11-10", true);
      await nameTransfer(f.client, old, f.account("savings"), "side");
      await nameTransfer(f.client, old, f.account("savings"), "side");
      const all = await f.rows();
      expect(all.map((row) => row.amount).sort()).toEqual([amount, added].sort());
      const { debit, credit } = findTransfer(all, await f.row(old.id));
      expect(Boolean(debit && credit)).toBe(true);
      expect(await f.balances()).toEqual(["100", "150", "50"]);
      expect(await f.orders("2026-11.ttl")).toBe(1);
    }
  });

  it("is done when only the answer was lost, and says so when it can't tell", async () => {
    const dropping = (client: MoneyClient, blind = false): MoneyClient => {
      let dropped = false;
      return {
        ...client,
        fetch: async (input, init) => {
          if (dropped && blind) throw new TypeError("Failed to fetch");
          if (init?.method !== "PUT") return client.fetch(input, init);
          await client.fetch(input, init);
          dropped = true;
          throw new TypeError("Failed to fetch");
        },
      };
    };
    for (const way of ["join", "add", "payment"] as const)
      for (const blind of [false, true]) {
        const f = await setup();
        const old = await f.add("old", "current", "-50", "2026-11-10", true);
        const other = await f.add("other", "savings", "50", "2026-11-10");
        const client = dropping(f.client, blind);
        const work =
          way === "payment"
            ? makePayment(client, old)
            : nameTransfer(client, old, f.account("savings"), way === "join" ? other : "side");
        // It used to be reported as failed, though it was saved.
        if (blind) await expect(work).rejects.toThrow("Failed to fetch");
        else await work;
        expect(await f.unnamed("2026-11.ttl")).toEqual([]);
        expect(await f.rows()).toHaveLength(way === "add" ? 3 : 2);
      }
  });

  it("can become an ordinary payment, and nothing is saved over someone else's change", async () => {
    const f = await setup();
    const old = await f.add("old", "current", "-50", "2026-11-10", true);
    const stale: Transaction = { ...old, amount: "-51" };
    await expect(nameTransfer(f.client, stale, f.account("savings"), "side")).rejects.toMatchObject(
      { status: 412 },
    );
    await expect(makePayment(f.client, stale)).rejects.toMatchObject({ status: 412 });
    await makePayment(f.client, old);
    await makePayment(f.client, old);
    expect(await f.unnamed("2026-11.ttl")).toEqual([]);
    expect(await f.rows()).toEqual([old]);
    expect(await f.orders("2026-11.ttl")).toBe(1);
    await expect(nameTransfer(f.client, old, f.account("savings"), "side")).rejects.toMatchObject({
      status: 412,
    });
  });
});
