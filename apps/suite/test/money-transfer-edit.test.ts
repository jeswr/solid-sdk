// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  type AccountSummary,
  createAccount,
  listAccounts,
} from "../src/apps/money/lib/data/accounts";
import { loadBudget } from "../src/apps/money/lib/data/budget";
import { type MoneyClient, storeOf } from "../src/apps/money/lib/data/container";
import { monthlyTotals, safeToSpend } from "../src/apps/money/lib/data/figures";
import { commitImport, previewImport, suggestMapping } from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  createTransfer,
  type DeletedRecords,
  PARTLY_RESTORED,
  READ_ONLY_TRANSACTION,
  restoreRecords,
  TRANSACTION_REPLACED,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import { reportRows } from "../src/apps/money/lib/data/reports";
import {
  ACCOUNT_FIXED,
  canSeparate,
  deleteTransfer,
  editedTransfer,
  findTransfer,
  fixedAccounts,
  type PartlyDeletedError,
  rejoinTransfer,
  separateTransfer,
  type TransferEdit,
  transferNote,
  updateTransfer,
} from "../src/apps/money/lib/data/transfers";
import { parseMoney, serialiseMoney, type Transaction, V } from "../src/apps/money/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

const SCHEMA = "https://schema.org/";
const TODAY = "2026-12-20";
const NOV = "2026-11.ttl";
const DEC = "2026-12.ttl";

async function setup() {
  const pod = createDemoPod({ root: "https://transfers.example/", latency: 0 });
  const client: MoneyClient = {
    fetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}profile#me`,
    mode: "demo",
  };
  for (const [key, currency] of [
    ["current", "GBP"],
    ["savings", "GBP"],
    ["card", "GBP"],
    ["euros", "EUR"],
    ["francs", "EUR"],
  ] as const)
    await createAccount(client, key, {
      name: key,
      type: key === "savings" ? "savings" : "current",
      currency,
      openingBalance: "100",
      date: "2026-01-01",
    });
  const store = storeOf(client);
  const accounts = async () => {
    const rows = await listAccounts(client, TODAY);
    return (key: string) =>
      must(rows.find((row) => row.id.endsWith(`/${key}.ttl#account`))) as AccountSummary;
  };
  const account = await accounts();
  const balances = async () => {
    const now = await accounts();
    return ["current", "savings", "card", "euros", "francs"].map((key) => now(key).currentBalance);
  };
  const month = (name: string) => store.resolve(`transactions/${name}`);
  const inject = async (name: string, turtle: string) => {
    const shard = await store.read(month(name));
    const extra = await parseMoney(turtle, shard.url);
    for (const quad of extra.dataset) shard.document.dataset.add(quad);
    await store.write(shard.url, shard.document, shard.condition);
  };
  /** Everything stored in a month, whatever the blank nodes are called this time. */
  const text = async (name: string) =>
    (await serialiseMoney((await store.read(month(name))).document))
      .replace(/_:\w+/g, "_:x")
      .split(/[;.,]?\s*\n/)
      .map((line) => line.trim())
      .sort();
  const rows = () => allTransactions(client);
  const row = async (id: string) => must((await rows()).find((item) => item.id === id));
  return { client, store, account, balances, month, inject, text, rows, row };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** One transfer made in Money: 50 from the current account to savings on 28 November. */
async function moved(f: Setup, note = "") {
  const [debit, credit] = (await createTransfer(
    f.client,
    "move",
    f.account("current"),
    f.account("savings"),
    "2026-11-28",
    "50",
    note,
  )) as [Transaction, Transaction];
  return { debit, credit };
}
const edit = (f: Setup, change: Partial<TransferEdit> = {}): TransferEdit => ({
  from: f.account("current"),
  to: f.account("savings"),
  date: "2026-11-28",
  amount: "50",
  note: "",
  ...change,
});
/** Two statement rows paired as a transfer by another app; by default in two months. */
async function imported(f: Setup, arrives = "2026-12-01", pending = false) {
  for (const [key, date, amount, text] of [
    ["current", "2026-11-28", "-50", "TFR TO 1234"],
    ["savings", arrives, "50", "TFR FROM 9876"],
  ] as const) {
    const csv = `Date,Payee,Amount\n${date},${text},${amount}`;
    const { options } = suggestMapping(csv);
    const { id } = f.account(key);
    const preview = await previewImport(f.client, id, "GBP", csv, "csv", options);
    const broken: MoneyClient = {
      ...f.client,
      fetch: async (input, init) =>
        pending && key === "savings" && String(init?.body).includes('"completed"')
          ? new Response(null, { status: 500 })
          : f.client.fetch(input, init),
    };
    await commitImport(broken, id, "GBP", csv, "csv", options, preview, () => {}).catch(() => {});
  }
  const found = await f.rows();
  const pair = [];
  for (const { id } of found) {
    const shard = await f.store.read(must(id.split("#")[0]));
    const node = shard.document.node(id);
    node.types.add(V.transferClass);
    node.debitAccount = f.account("current").id;
    node.creditAccount = f.account("savings").id;
    await f.store.write(shard.url, shard.document, shard.condition);
    pair.push(await f.row(id));
  }
  const [debit, credit] = pair as [Transaction, Transaction];
  return { debit, credit };
}
/** Answers a request itself, or lets it through after some work of its own. */
function intercept(
  client: MoneyClient,
  handler: (url: string, init?: RequestInit) => Promise<Response | undefined>,
): MoneyClient {
  return {
    ...client,
    fetch: async (input, init) => (await handler(String(input), init)) ?? client.fetch(input, init),
  };
}
const failing = (client: MoneyClient, name: string) =>
  intercept(client, async (url, init) =>
    init?.method === "PUT" && url.endsWith(name) ? new Response(null, { status: 500 }) : undefined,
  );
/** The write lands, its answer is lost, and the transport's resend is refused. */
const losingAnswers = (client: MoneyClient, name = ".ttl") =>
  intercept(client, async (url, init) => {
    if (init?.method !== "PUT" || !url.endsWith(name)) return undefined;
    expect((await client.fetch(url, init)).ok).toBe(true);
    return client.fetch(url, init);
  });
function recording(client: MoneyClient) {
  const writes: { month: string; match: string | null }[] = [];
  return {
    writes,
    client: intercept(client, async (url, init) => {
      if (init?.method === "PUT")
        writes.push({
          month: url.slice(-11),
          match: new Headers(init.headers).get("if-match"),
        });
      return undefined;
    }),
  };
}

describe("editing a transfer", () => {
  it("changes both sides in one conditional write, under the same IDs", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f, "For the roof");
    expect(transferNote(debit, credit)).toBe("For the roof");
    const { client, writes } = recording(f.client);
    await updateTransfer(
      client,
      debit,
      credit,
      edit(f, { to: f.account("card"), amount: "70.25", date: "2026-11-20", note: "New roof" }),
    );
    expect(writes).toEqual([{ month: NOV, match: expect.stringMatching(/^"/) }]);
    expect(await f.rows()).toEqual([
      {
        ...debit,
        amount: "-70.25",
        creditAccount: f.account("card").id,
        postingTime: "2026-11-20",
        description: "Transfer\nNew roof",
      },
      {
        ...credit,
        account: f.account("card").id,
        amount: "70.25",
        creditAccount: f.account("card").id,
        postingTime: "2026-11-20",
        description: "Transfer\nNew roof",
      },
    ]);
    const { document } = await f.store.read(f.month(NOV));
    for (const { id } of [debit, credit])
      expect(document.node(id).types.has(V.transferClass)).toBe(true);
    expect(await f.balances()).toEqual(["29.75", "100", "170.25", "100", "100"]);
  });

  it("can turn a transfer round, move it to other currencies and clear its note", async () => {
    const f = await setup();
    const first = await moved(f, "Note");
    const [out, back] = (await updateTransfer(
      f.client,
      first.debit,
      first.credit,
      edit(f, { from: f.account("savings"), to: f.account("current") }),
    )) as [Transaction, Transaction];
    expect(out.description).toBe("Transfer");
    expect(await f.balances()).toEqual(["150", "50", "100", "100", "100"]);
    await updateTransfer(
      f.client,
      out,
      back,
      edit(f, { from: f.account("euros"), to: f.account("francs") }),
    );
    expect(await f.balances()).toEqual(["100", "100", "100", "50", "150"]);
    expect((await f.rows()).map((row) => row.currency)).toEqual(["EUR", "EUR"]);
  });

  it("keeps the rules for adding one: one currency, two accounts, a valid amount", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    const { client, writes } = recording(f.client);
    for (const [change, message] of [
      [{ to: f.account("euros") }, "same currency"],
      [{ to: f.account("current") }, "Invalid transfer"],
      [{ amount: "0" }, "Invalid transfer"],
      [{ amount: "1.234" }, "invalid-amount"],
    ] as const)
      await expect(updateTransfer(client, debit, credit, edit(f, change))).rejects.toThrow(message);
    // Saving with nothing changed writes nothing either.
    await updateTransfer(client, debit, credit, edit(f));
    expect(writes).toEqual([]);
    expect(await f.rows()).toEqual([debit, credit]);
  });

  it.each([
    "debit",
    "credit",
  ] as const)("refuses when the %s side changed since it was opened, and changes nothing", async (side) => {
    const f = await setup();
    const pair = await moved(f);
    const shard = await f.store.read(f.month(NOV));
    shard.document.node(pair[side].id).description = "Someone else's words";
    await f.store.write(shard.url, shard.document, shard.condition);
    const before = await f.text(NOV);
    const { client, writes } = recording(f.client);
    for (const change of [{ amount: "60" }, { date: "2026-12-02" }])
      await expect(
        updateTransfer(client, pair.debit, pair.credit, edit(f, change)),
      ).rejects.toMatchObject({ status: 412 });
    await expect(deleteTransfer(client, [pair.debit, pair.credit])).rejects.toMatchObject({
      status: 412,
    });
    expect(writes).toEqual([]);
    expect(await f.text(NOV)).toEqual(before);
  });

  it("refuses a change that lands between its read and its write", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    let once = true;
    const racing = intercept(f.client, async (url, init) => {
      if (once && init?.method === "PUT" && url.endsWith(NOV)) {
        once = false;
        await updateTransfer(f.client, debit, credit, edit(f, { amount: "60" }));
      }
      return undefined;
    });
    await expect(
      updateTransfer(racing, debit, credit, edit(f, { amount: "70" })),
    ).rejects.toMatchObject({ status: 412 });
    expect((await f.rows()).map((row) => row.amount)).toEqual(["-60", "60"]);
  });

  it("refuses a side holding links Money can't read, which saving would erase", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    await f.inject(NOV, `<${credit.id}> <${V.payee}> "not a link" .`);
    const before = await f.text(NOV);
    await expect(
      updateTransfer(f.client, debit, credit, edit(f, { amount: "60" })),
    ).rejects.toThrow(READ_ONLY_TRANSACTION);
    await expect(
      updateTransfer(f.client, debit, await f.row(credit.id), edit(f, { amount: "60" })),
    ).rejects.toThrow(READ_ONLY_TRANSACTION);
    expect(await f.text(NOV)).toEqual(before);
  });

  it("accepts an edit whose answer was lost", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    await updateTransfer(
      losingAnswers(f.client),
      debit,
      credit,
      edit(f, { date: "2026-12-02", amount: "60" }),
    );
    expect((await f.rows()).map((row) => [row.amount, row.postingTime])).toEqual([
      ["-60", "2026-12-02"],
      ["60", "2026-12-02"],
    ]);
    expect(await f.balances()).toEqual(["40", "160", "100", "100", "100"]);
  });
});

describe("moving a transfer to another month", () => {
  const extras = ({ debit, credit }: { debit: Transaction; credit: Transaction }) => `
    <${debit.id}> <${SCHEMA}orderNumber> "ORD-7" ; <${SCHEMA}isRelatedTo> <${credit.id}> ;
      <${SCHEMA}location> [ <${SCHEMA}name> "Green Lane" ] .`;

  it("keeps the IDs and what other apps said, and leaves nothing behind", async () => {
    const f = await setup();
    const pair = await moved(f);
    await f.inject(NOV, extras(pair));
    // Another record there already has a blank node of its own.
    const other = await addTransaction(f.client, "lunch", {
      account: f.account("current").id,
      postingTime: "2026-12-03",
      amount: "-5",
      currency: "GBP",
      description: "Lunch",
    });
    const { client, writes } = recording(f.client);
    const next = await updateTransfer(
      client,
      pair.debit,
      pair.credit,
      edit(f, { date: "2026-12-02" }),
    );
    expect(writes.map(({ month }) => month)).toEqual([DEC, NOV]);
    expect(next.map((row) => row.id)).toEqual([
      `${f.month(DEC)}#move-debit`,
      `${f.month(DEC)}#move-credit`,
    ]);
    expect((await f.store.read(f.month(NOV))).document.dataset.size).toBe(0);
    const { document } = await f.store.read(f.month(DEC));
    const said = (await f.text(DEC)).join("\n");
    for (const words of ["ORD-7", "Green Lane", "isRelatedTo"]) expect(said).toContain(words);
    expect(said).not.toContain(NOV);
    expect(document.node(must(next[0]).id).types.has(V.transferClass)).toBe(true);
    expect(await f.row(other.id)).toEqual(other);
    expect(await f.balances()).toEqual(["45", "150", "100", "100", "100"]);
  });

  it("changes nothing when the new month can't be written", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    await expect(
      updateTransfer(failing(f.client, DEC), debit, credit, edit(f, { date: "2026-12-02" })),
    ).rejects.toMatchObject({ status: 500 });
    expect(await f.rows()).toEqual([debit, credit]);
  });

  it("says what to do when the old copy stays, and saving again finishes without a duplicate", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    const change = edit(f, { date: "2026-12-02", amount: "60" });
    await expect(updateTransfer(failing(f.client, NOV), debit, credit, change)).rejects.toThrow(
      "Save again to finish, or delete the copy you don't want.",
    );
    const rows = await f.rows();
    expect(rows).toHaveLength(4);
    // Each copy is whole: opening one finds its own other side.
    for (const row of rows) {
      const found = findTransfer(rows, row);
      expect([found.debit, found.credit].map((side) => side?.id.split("#")[0])).toEqual(
        Array(2).fill(row.id.split("#")[0]),
      );
    }
    const { client, writes } = recording(f.client);
    await updateTransfer(client, debit, credit, change);
    expect(writes.map(({ month }) => month)).toEqual([NOV]);
    expect((await f.rows()).map((row) => row.amount)).toEqual(["-60", "60"]);
    expect(await f.balances()).toEqual(["40", "160", "100", "100", "100"]);
    // And again changes nothing.
    await updateTransfer(client, debit, credit, change);
    expect(writes).toHaveLength(1);
  });

  it("a second try takes along what another app said since the first, about either copy", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    await f.inject(NOV, extras({ debit, credit }));
    const tried = new Map();
    const change = edit(f, { date: "2026-12-02" });
    let once = true;
    const racing = intercept(f.client, async (url, init) => {
      if (once && init?.method === "PUT" && url.endsWith(NOV)) {
        once = false;
        await f.inject(NOV, `<${debit.id}> <${SCHEMA}orderNumber> "ORD-9" .`);
      }
      return undefined;
    });
    await expect(updateTransfer(racing, debit, credit, change, tried)).rejects.toThrow(
      "the old copy may still be there",
    );
    // Somebody writes to the new month just then: the old copy stays until all of it is there.
    let busy = true;
    const crossing = intercept(f.client, async (url, init) => {
      if (busy && init?.method === "PUT" && url.endsWith(DEC)) {
        busy = false;
        await f.inject(DEC, `<${f.month(DEC)}#other> <${SCHEMA}name> "Other" .`);
      }
      return undefined;
    });
    await expect(updateTransfer(crossing, debit, credit, change, tried)).rejects.toThrow();
    expect((await f.text(NOV)).join()).toContain("ORD-9");
    // Its first answer is lost, and the resend refused: what matters is that it is all there.
    const { client, writes } = recording(losingAnswers(f.client));
    await updateTransfer(client, debit, credit, change, tried);
    expect(writes.map(({ month }) => month)).toEqual([DEC, NOV]);
    // The order number used to go with the old copy.
    const said = (await f.text(DEC)).join("\n");
    for (const words of ["ORD-7", "ORD-9", "Green Lane", "isRelatedTo"])
      expect(said.split(words)).toHaveLength(2);
    expect(said).not.toContain(NOV);
    expect(await f.rows()).toHaveLength(2);
    expect(await f.balances()).toEqual(["50", "150", "100", "100", "100"]);

    // The new copy makes way for a changed edit, and what was said about it meanwhile stays.
    const g = await setup();
    const pair = await moved(g);
    const again = new Map();
    await expect(
      updateTransfer(failing(g.client, NOV), pair.debit, pair.credit, change, again),
    ).rejects.toThrow();
    await g.inject(DEC, `<${g.month(DEC)}#move-debit> <${SCHEMA}orderNumber> "ORD-9" .`);
    await updateTransfer(g.client, pair.debit, pair.credit, { ...change, amount: "60" }, again);
    expect((await g.text(DEC)).join("\n").split("ORD-9")).toHaveLength(2);
    expect(await g.balances()).toEqual(["40", "160", "100", "100", "100"]);
  });

  it("finishes a stopped move whatever the second try says", async () => {
    const attempt = async (...changes: Partial<TransferEdit>[]) => {
      const f = await setup();
      const { debit, credit } = await moved(f);
      const tried = new Map();
      for (const [index, change] of changes.entries()) {
        const last = index === changes.length - 1;
        // The new copy is saved, and the old one can't be removed.
        const client = last ? f.client : failing(f.client, index ? DEC : NOV);
        const saving = updateTransfer(client, debit, credit, edit(f, change), tried);
        if (last) await saving;
        else await expect(saving).rejects.toThrow("the old copy may still be there");
      }
      return { rows: await f.rows(), balances: (await f.balances()).slice(0, 2) };
    };
    const december = { date: "2026-12-02", amount: "60" };
    // Going back to the old month used to leave the transfer counted twice.
    const back = await attempt(december, { amount: "55" });
    expect(back.balances).toEqual(["45", "155"]);
    expect(back.rows.map(({ postingTime }) => postingTime)).toEqual(Array(2).fill("2026-11-28"));
    // Another amount used to be refused as changed elsewhere, every time.
    const more = await attempt(december, { ...december, amount: "65" });
    expect(more.balances).toEqual(["35", "165"]);
    expect(more.rows).toHaveLength(2);
    const third = await attempt(december, { date: "2026-10-02", amount: "70" });
    expect(third.balances).toEqual(["30", "170"]);
    expect(third.rows).toHaveLength(2);
  });

  it("stops when somebody changed the copy that a stopped move left", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    const tried = new Map();
    const move = edit(f, { date: "2026-12-02" });
    await expect(
      updateTransfer(failing(f.client, NOV), debit, credit, move, tried),
    ).rejects.toThrow();
    const id = `${f.month(DEC)}#move-debit`;
    const december = await f.store.read(f.month(DEC));
    december.document.node(id).description = "Mine";
    await f.store.write(december.url, december.document, december.condition);
    // Saving in the old month used to succeed and leave both to be counted.
    await expect(updateTransfer(f.client, debit, credit, edit(f), tried)).rejects.toThrow(
      "delete the copy you don't want",
    );
    expect((await f.row(id)).description).toBe("Mine");
  });

  it("goes on from the copy once the old one is gone, and not over somebody's change", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    const tried = new Map();
    const change = edit(f, { date: "2026-12-02" });
    await updateTransfer(f.client, debit, credit, change, tried);
    const inPlace = { ...change, amount: "61" };
    await updateTransfer(f.client, debit, credit, inPlace, tried);
    expect(await f.balances()).toMatchObject(["39", "161"].concat(["100", "100", "100"]));
    const october = edit(f, { date: "2026-10-02", amount: "62" });
    await updateTransfer(f.client, debit, credit, october, tried);
    expect(await f.balances()).toMatchObject(["38", "162"].concat(["100", "100", "100"]));
    expect(await f.rows()).toHaveLength(2);
    const [out] = await f.rows();
    await updateTransaction(f.client, must(out), { ...must(out), description: "Mine" }).catch(
      () => {},
    );
    await f.inject("2026-10.ttl", `<${must(out).id}> <${SCHEMA}description> "Theirs" .`);
    await expect(updateTransfer(f.client, debit, credit, change, tried)).rejects.toThrow();
  });

  it("or deleting the copy that isn't wanted finishes it", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    await updateTransfer(
      failing(f.client, NOV),
      debit,
      credit,
      edit(f, { date: "2026-12-02" }),
    ).catch(() => {});
    await deleteTransfer(f.client, [debit, credit]);
    expect((await f.rows()).map((row) => row.postingTime)).toEqual(["2026-12-02", "2026-12-02"]);
    expect(await f.balances()).toEqual(["50", "150", "100", "100", "100"]);
  });

  it("never removes an old copy that changed meanwhile, nor writes over a used ID", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    const change = edit(f, { date: "2026-12-02" });
    await updateTransfer(failing(f.client, NOV), debit, credit, change).catch(() => {});
    const shard = await f.store.read(f.month(NOV));
    shard.document.node(debit.id).description = "Changed";
    await f.store.write(shard.url, shard.document, shard.condition);
    await expect(updateTransfer(f.client, debit, credit, change)).rejects.toMatchObject({
      status: 412,
    });
    expect(await f.rows()).toHaveLength(4);
    const now = await f.row(debit.id);
    // The December copy differs from this edit, so its IDs are taken.
    await expect(
      updateTransfer(f.client, now, credit, { ...change, amount: "99" }),
    ).rejects.toMatchObject({ status: 412 });
    expect(await f.rows()).toHaveLength(4);
  });
});

describe("a transfer paired from statements, in two months", () => {
  it("keeps each side's own date and words, and its account", async () => {
    const f = await setup();
    const { debit, credit } = await imported(f);
    expect(findTransfer(await f.rows(), credit)).toEqual({ debit, credit, unclear: false });
    expect(fixedAccounts(debit, credit)).toEqual({ from: true, to: true });
    for (const change of [{ to: f.account("card") }, { from: f.account("card") }])
      await expect(updateTransfer(f.client, debit, credit, edit(f, change))).rejects.toThrow(
        ACCOUNT_FIXED,
      );
    await updateTransfer(f.client, debit, credit, edit(f, { amount: "51", note: "Rent" }));
    expect(await f.row(debit.id)).toEqual({
      ...debit,
      amount: "-51",
      description: "TFR TO 1234\nRent",
    });
    expect(await f.row(credit.id)).toEqual({
      ...credit,
      amount: "51",
      description: "TFR FROM 9876\nRent",
    });
  });

  it("can be finished when only one side was saved, from the same form or opened again", async () => {
    for (const reopened of [false, true]) {
      const f = await setup();
      const { debit, credit } = await imported(f);
      const change = edit(f, { amount: "60" });
      await expect(updateTransfer(failing(f.client, DEC), debit, credit, change)).rejects.toThrow(
        "Only one side of this transfer was saved. Save again to finish",
      );
      const rows = await f.rows();
      expect(rows.map((row) => row.amount)).toEqual(["-60", "50"]);
      // The sides no longer match, but they are still found together.
      const found = findTransfer(rows, must(rows[1]));
      expect(found).toEqual({ debit: rows[0], credit: rows[1], unclear: false });
      await updateTransfer(
        f.client,
        reopened ? must(found.debit) : debit,
        reopened ? must(found.credit) : credit,
        change,
      );
      expect(await f.balances()).toEqual(["40", "160", "100", "100", "100"]);
    }
  });

  it("a new date brings both sides into one month, and a stopped move can be finished", async () => {
    const f = await setup();
    const { debit, credit } = await imported(f);
    const change = edit(f, { date: "2026-11-30" });
    await expect(updateTransfer(failing(f.client, DEC), debit, credit, change)).rejects.toThrow(
      "Save again to finish",
    );
    const rows = await f.rows();
    expect(rows).toHaveLength(3);
    // The left-over side is alone; the finished pair is whole.
    const old = await f.row(credit.id);
    expect(findTransfer(rows, old)).toEqual({ debit: undefined, credit: old, unclear: false });
    const out = await f.row(debit.id);
    expect(findTransfer(rows, out).credit?.id).toBe(credit.id.replace(DEC, NOV));
    // Deleting that side alone finishes it, as does saving again.
    const deleted = must(await deleteTransfer(f.client, [old]));
    expect(await f.rows()).toHaveLength(2);
    expect(deleted).toHaveLength(1);
    await updateTransfer(f.client, debit, credit, change);
    expect(await f.balances()).toEqual(["50", "150", "100", "100", "100"]);
  });

  it("isn't deleted while one of the statements is still being imported", async () => {
    const f = await setup();
    const { debit, credit } = await imported(f, "2026-12-01", true);
    const { client, writes } = recording(f.client);
    await expect(deleteTransfer(client, [debit, credit])).rejects.toThrow("unfinished import");
    expect(writes).toEqual([]);
    expect(await f.rows()).toHaveLength(2);
  });

  it("deletes side by side, finishes after a failure, and comes back whole", async () => {
    const f = await setup();
    const { debit, credit } = await imported(f);
    await f.inject(DEC, `<${credit.id}> <${SCHEMA}orderNumber> "ORD-7" .`);
    const before = [await f.text(NOV), await f.text(DEC)];
    const both = [debit, credit];
    await expect(deleteTransfer(failing(f.client, DEC), both)).rejects.toThrow(
      "open it and delete it to finish",
    );
    expect(await f.rows()).toEqual([credit]);
    // The pair as opened is no longer what is stored; the side that is left can go by itself.
    await expect(deleteTransfer(f.client, both)).rejects.toMatchObject({ status: 412 });
    await deleteTransfer(f.client, [credit]);
    expect(await f.rows()).toEqual([]);
    expect(await deleteTransfer(f.client, both)).toBeUndefined();

    const g = await setup();
    const again = await imported(g);
    await g.inject(DEC, `<${again.credit.id}> <${SCHEMA}orderNumber> "ORD-7" .`);
    const deleted = must(await deleteTransfer(losingAnswers(g.client), Object.values(again)));
    expect(await g.rows()).toEqual([]);
    await expect(restoreRecords(failing(g.client, DEC), deleted)).rejects.toThrow(PARTLY_RESTORED);
    await expect(restoreRecords(failing(g.client, DEC), deleted)).rejects.toThrow(PARTLY_RESTORED);
    await restoreRecords(g.client, deleted);
    await restoreRecords(g.client, deleted);
    expect([await g.text(NOV), await g.text(DEC)]).toEqual(before);
  });

  it("brings neither side back when one ID was reused", async () => {
    const f = await setup();
    const { debit, credit } = await imported(f);
    const deleted = must(await deleteTransfer(f.client, [debit, credit]));
    await f.inject(DEC, `<${credit.id}> a <${SCHEMA}Event> .`);
    const { client, writes } = recording(f.client);
    await expect(restoreRecords(client, deleted)).rejects.toThrow(TRANSACTION_REPLACED);
    expect(writes).toEqual([]);
  });
});

describe("deleting a transfer", () => {
  it("removes both sides in one write and brings back exactly what was stored", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f, "For the roof");
    await addTransaction(f.client, "lunch", {
      account: f.account("current").id,
      postingTime: "2026-11-03",
      amount: "-5",
      currency: "GBP",
      description: "Lunch",
    });
    // Both sides share a blank node of another app's.
    await f.inject(
      NOV,
      `<${debit.id}> <${SCHEMA}location> _:place ; <${SCHEMA}orderNumber> "ORD-7" .
       <${credit.id}> <${SCHEMA}location> _:place .
       _:place <${SCHEMA}name> "Green Lane" .`,
    );
    const before = await f.text(NOV);
    const size = (await f.store.read(f.month(NOV))).document.dataset.size;
    const { client, writes } = recording(f.client);
    const deleted = must(await deleteTransfer(client, [debit, credit]));
    expect(writes).toHaveLength(1);
    expect((await f.rows()).map((row) => row.description)).toEqual(["Lunch"]);
    expect((await f.text(NOV)).join()).not.toMatch(/ORD-7|Green Lane|move/);
    expect(await f.balances()).toEqual(["95", "100", "100", "100", "100"]);
    await restoreRecords(client, deleted);
    expect(writes).toHaveLength(2);
    expect(await f.text(NOV)).toEqual(before);
    expect((await f.store.read(f.month(NOV))).document.dataset.size).toBe(size);
    expect(await f.balances()).toEqual(["45", "150", "100", "100", "100"]);
  });

  it("puts back both sides after connections that broke once the deletes had landed", async () => {
    const broken = (f: Setup, blind: boolean) => {
      let landed = "";
      return intercept(f.client, async (url, init) => {
        if (blind && url === landed) throw new TypeError("Failed to fetch");
        if (init?.method !== "PUT" || !url.endsWith(DEC)) return undefined;
        await f.client.fetch(url, init);
        landed = url;
        throw new TypeError("Failed to fetch");
      });
    };
    for (const blind of [false, true]) {
      const f = await setup();
      const { debit, credit } = await imported(f);
      const before = await f.rows();
      const deleted = await deleteTransfer(broken(f, blind), [debit, credit]).catch(
        (error: PartlyDeletedError) => error.deleted,
      );
      expect(await f.rows()).toEqual([]);
      // Only the first side used to come back.
      await restoreRecords(f.client, must(deleted));
      expect(await f.rows()).toEqual(before);
    }
  });
  it("still offers what Undo needs when the answer was lost", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    const deleted = must(await deleteTransfer(losingAnswers(f.client), [debit, credit]));
    await restoreRecords(f.client, deleted);
    expect(await f.rows()).toEqual([debit, credit]);
  });

  it("deletes one side alone only when its other side really is gone", async () => {
    const f = await setup();
    const { debit, credit } = await moved(f);
    for (const side of [debit, credit])
      await expect(deleteTransfer(f.client, [side])).rejects.toMatchObject({ status: 412 });
    expect(await f.rows()).toHaveLength(2);
  });

  it("reports the first failure as it is, with nothing changed", async () => {
    const f = await setup();
    const { debit, credit } = await imported(f);
    await expect(deleteTransfer(failing(f.client, NOV), [debit, credit])).rejects.toMatchObject({
      status: 500,
    });
    expect(await f.rows()).toHaveLength(2);
    const deleted = must(await deleteTransfer(f.client, [debit, credit])) as DeletedRecords[];
    await expect(restoreRecords(failing(f.client, NOV), deleted)).rejects.toMatchObject({
      status: 500,
    });
    expect(await f.rows()).toEqual([]);
  });
});

describe("keeping two statement rows as separate transactions", () => {
  it("only takes the pairing away, and Undo puts it back", async () => {
    const f = await setup();
    const { debit, credit } = await imported(f, "2026-11-30");
    const pair = [debit, credit];
    expect(canSeparate(pair)).toBe(true);
    const { client, writes } = recording(f.client);
    const plain = await separateTransfer(client, pair);
    expect(writes).toHaveLength(1);
    const rows = await f.rows();
    expect(rows.map((row) => [row.id, row.amount, row.debitAccount, row.creditAccount])).toEqual([
      [debit.id, "-50", undefined, undefined],
      [credit.id, "50", undefined, undefined],
    ]);
    // They are ordinary transactions now, so they can be edited one by one.
    const changed = await updateTransaction(f.client, must(rows[0]), {
      ...must(rows[0]),
      description: "Gift",
    });
    await expect(rejoinTransfer(f.client, plain, pair)).rejects.toMatchObject({ status: 412 });
    await updateTransaction(f.client, changed, must(rows[0]));
    await rejoinTransfer(f.client, plain, pair);
    await rejoinTransfer(f.client, plain, pair);
    expect(await f.rows()).toEqual(pair);
    expect(
      (await f.store.read(f.month(NOV))).document.node(debit.id).types.has(V.transferClass),
    ).toBe(true);
  });

  it("can be finished when only one side was changed", async () => {
    const f = await setup();
    const { debit, credit } = await imported(f);
    await expect(separateTransfer(failing(f.client, NOV), [debit, credit])).rejects.toMatchObject({
      status: 500,
    });
    await expect(separateTransfer(failing(f.client, DEC), [debit, credit])).rejects.toThrow(
      "Open the one still shown as a transfer to finish.",
    );
    const left = await f.row(credit.id);
    expect(findTransfer(await f.rows(), left).debit).toBeUndefined();
    await separateTransfer(f.client, [left]);
    expect((await f.rows()).some((row) => row.debitAccount)).toBe(false);
  });

  it("isn't offered for a transfer made in Money, or one with links it can't read", async () => {
    const f = await setup();
    const own = await moved(f);
    expect(canSeparate([own.debit, own.credit])).toBe(false);
    expect(
      canSeparate([
        { ...own.debit, derivedFrom: "https://x.example/", unreadableLinks: ["payee"] },
      ]),
    ).toBe(false);
  });
});

describe("finding the other side", () => {
  const A = "https://pod.example/a";
  const B = "https://pod.example/b";
  const side = (key: string, amount: string, date = "2026-11-28"): Transaction => ({
    id: `https://pod.example/transactions/${date.slice(0, 7)}.ttl#${key}`,
    account: amount.startsWith("-") ? A : B,
    postingTime: date,
    description: "Transfer",
    amount,
    currency: "GBP",
    debitAccount: A,
    creditAccount: B,
  });
  const other = (rows: Transaction[], index = 0) => {
    const row = must(rows[index]);
    const { debit, credit, unclear } = findTransfer(rows, row);
    return unclear ? "unclear" : (debit === row ? credit : debit)?.id.split("#")[1];
  };

  it("matches rows other apps paired by accounts, amount and nearness in time", () => {
    const out = side("one", "-50");
    expect(other([out, side("two", "50.00", "2026-12-01"), side("three", "60")])).toBe("two");
    expect(other([out])).toBeUndefined();
    expect(other([out, side("late", "50", "2026-12-20")])).toBeUndefined();
    expect(other([out, { ...side("wrong", "50"), creditAccount: A }])).toBeUndefined();
    // An account that is neither of the two says nothing.
    expect(
      other([out, { ...side("odd", "50"), account: "https://pod.example/c" }]),
    ).toBeUndefined();
    // Another currency never cancels out, but alone it can only be the other side.
    expect(other([out, { ...side("euro", "50"), currency: "EUR" }])).toBe("euro");
    expect(other([{ ...out, debitAccount: undefined } as unknown as Transaction])).toBeUndefined();
  });

  it("never guesses between two that fit", () => {
    const rows = [side("one", "-50"), side("two", "50"), side("three", "50")];
    expect(rows.map((_, index) => other(rows, index))).toEqual(["unclear", "unclear", "unclear"]);
  });

  it("finds sides Money named, also apart and changed, and not a copy that has its own", () => {
    const debit = side("m-debit", "-50");
    const credit = side("m-credit", "70", "2026-12-20");
    expect(other([debit, credit, side("two", "50")])).toBe("m-credit");
    const here = side("m-credit", "50");
    expect(other([credit, debit, here])).toBeUndefined();
    const elsewhere = side("m-credit", "50", "2026-10-02");
    expect(other([debit, credit, elsewhere])).toBe("unclear");
    expect(other([credit, debit, elsewhere])).toBe("unclear");
  });

  it("leaves a note alone unless it was changed", () => {
    const debit = { ...side("one", "-50"), description: "OUT\nMine" };
    const credit = { ...side("two", "50"), description: "IN" };
    const change = {
      from: { id: A, currency: "GBP" },
      to: { id: B, currency: "GBP" },
      date: "2026-11-28",
      amount: "50",
      note: "Mine",
    };
    expect(editedTransfer(debit, credit, change).map((row) => row.description)).toEqual([
      "OUT\nMine",
      "IN",
    ]);
    expect(
      editedTransfer(debit, credit, { ...change, note: " " }).map((row) => row.description),
    ).toEqual(["OUT", "IN"]);
    expect(transferNote(credit, debit)).toBe("Mine");
  });
});

it("keeps reports, the budget and safe to spend right after an edit and a delete", async () => {
  const f = await setup();
  await addTransaction(f.client, "lunch", {
    account: f.account("current").id,
    postingTime: "2026-12-03",
    amount: "-5",
    currency: "GBP",
    description: "Lunch",
  });
  const { debit, credit } = await moved(f);
  const figures = async () => {
    const [rows, accounts] = [await f.rows(), await listAccounts(f.client, TODAY)];
    const pounds = reportRows(rows, [], "GBP");
    const budget = await loadBudget(f.client, "2026-12");
    return {
      months: monthlyTotals(pounds, "GBP", TODAY).map((month) => [
        month.month,
        month.income.minor,
        month.spent.minor,
      ]),
      budget: budget.current.currencies.map((row) => row.availableToBudget),
      worth: accounts
        .filter((account) => account.currency === "GBP")
        .reduce((sum, account) => sum + Number(account.currentBalance), 0),
      // Savings aren't for spending, so only what left for them matters.
      safe: safeToSpend(accounts, [], rows, "GBP", TODAY)?.safe.minor,
    };
  };
  const before = await figures();
  expect(before).toMatchObject({ worth: 295, safe: 14_500 });
  await updateTransfer(f.client, debit, credit, edit(f, { amount: "80", date: "2026-12-02" }));
  expect(await figures()).toEqual({ ...before, safe: 11_500 });
  const deleted = must(
    await deleteTransfer(
      f.client,
      (await f.rows()).filter((row) => row.debitAccount),
    ),
  );
  expect(await figures()).toEqual({ ...before, safe: 19_500 });
  await restoreRecords(f.client, deleted);
  expect(await figures()).toEqual({ ...before, safe: 11_500 });
});
