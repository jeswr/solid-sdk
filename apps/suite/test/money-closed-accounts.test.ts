// AUTHORED-BY Claude Opus 5.6
import { closeAccount as markClosed, type Transaction, V } from "@jeswr/solid-money";
import { describe, expect, it } from "vitest";
import {
  type AccountSummary,
  CLOSED_IN_FUTURE,
  CLOSED_TOO_EARLY,
  closeAccount,
  createAccount,
  datedAfter,
  inOpenAccounts,
  isOpen,
  lastRecordIn,
  listAccounts,
  nameOf,
  renameAccount,
  reopenAccount,
  UNFINISHED_IMPORT_HERE,
} from "../src/apps/money/lib/data/accounts";
import { type MoneyClient, storeOf } from "../src/apps/money/lib/data/container";
import { safeToSpend, worthHistory } from "../src/apps/money/lib/data/figures";
import {
  commitImport,
  importStatus,
  previewImport,
  suggestMapping,
} from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  CLOSED_ELSEWHERE,
  createTransfer,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import { overview } from "../src/apps/money/lib/data/overview";
import { buildReport } from "../src/apps/money/lib/data/reports";
import { type TransferEdit, updateTransfer } from "../src/apps/money/lib/data/transfers";
import { nameTransfer } from "../src/apps/money/lib/data/unnamed-transfers";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

const TODAY = "2026-12-20";
async function setup() {
  const pod = createDemoPod({ root: "https://closed.example/", latency: 0 });
  const state = { lose: false, fail: (_url: string, _method: string) => false };
  const client = {
    storageUrl: pod.root,
    webId: `${pod.root}me`,
    mode: "demo" as const,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (state.fail(String(input), method)) return new Response(null, { status: 500 });
      const answer = await pod.fetch(input, init);
      if (state.lose && method === "PUT") {
        state.lose = false;
        throw new TypeError("connection lost");
      }
      return answer;
    },
  } satisfies MoneyClient;
  const make = (key: string, openingBalance: string) =>
    createAccount(client, key, {
      name: key,
      type: "current",
      currency: "GBP",
      openingBalance,
      date: "2026-09-01",
    });
  const old = await make("old", "100");
  const main = await make("main", "1000");
  const add = (key: string, account: string, amount: string, postingTime: string) =>
    addTransaction(client, key, {
      account,
      amount,
      postingTime,
      description: key,
      currency: "GBP",
    });
  await add("shop", old.id, "-30", "2026-10-05");
  await add("rent", main.id, "-200", "2026-12-05");
  const accounts = () => listAccounts(client, TODAY);
  const find = async (id: string) => must((await accounts()).find((row) => row.id === id));
  return { client, state, old, main, add, accounts, find };
}

describe("closing an account", () => {
  it("keeps everything recorded in it, takes a new name, and opens again as it was", async () => {
    const { client, old, find } = await setup();
    const before = await find(old.id);
    const rows = await allTransactions(client);
    await closeAccount(client, old.id, "2026-11-10", TODAY);
    expect(await find(old.id)).toEqual({ ...before, closed: true, closedOn: "2026-11-10" });
    expect(await allTransactions(client)).toEqual(rows);
    await renameAccount(client, old.id, "Old bank");
    expect(await find(old.id)).toMatchObject({ label: "Old bank", closedOn: "2026-11-10" });
    // Another day puts a wrong one right.
    await closeAccount(client, old.id, "2026-11-11", TODAY);
    expect((await find(old.id)).closedOn).toBe("2026-11-11");
    await reopenAccount(client, old.id);
    expect(await find(old.id)).toEqual({ ...before, label: "Old bank" });
    // Undo twice, or on two devices.
    await reopenAccount(client, old.id);
  });

  it("refuses a day to come, and one before its last transaction", async () => {
    const { client, old, add, find } = await setup();
    await expect(closeAccount(client, old.id, "2026-12-21", TODAY)).rejects.toThrow(
      CLOSED_IN_FUTURE,
    );
    await expect(closeAccount(client, old.id, "2026-10-04", TODAY)).rejects.toThrow(
      CLOSED_TOO_EARLY,
    );
    expect(isOpen(await find(old.id))).toBe(true);
    await add("later", old.id, "-1", "2027-01-05");
    const rows = await allTransactions(client);
    expect(lastRecordIn(old.id, rows, TODAY)).toBe("2026-10-05");
    expect(lastRecordIn("none", rows, TODAY)).toBeUndefined();
    await closeAccount(client, old.id, "2026-10-05", TODAY);
    await expect(
      closeAccount(client, old.id.replace("old", "gone"), TODAY, TODAY),
    ).rejects.toMatchObject({ status: 412 });
  });

  it("waits for an import into it that hasn't finished", async () => {
    const { client, state, old, find } = await setup();
    const text = "Date,Description,Amount\n2026-10-09,Tea,-3\n";
    const { options } = suggestMapping(text);
    const preview = await previewImport(client, old.id, "GBP", text, "csv", options);
    state.fail = (url, method) => method === "PUT" && url.includes("/transactions/");
    await expect(
      commitImport(client, old.id, "GBP", text, "csv", options, preview, () => {}),
    ).rejects.toThrow();
    state.fail = () => false;
    await expect(closeAccount(client, old.id, TODAY, TODAY)).rejects.toThrow(
      UNFINISHED_IMPORT_HERE,
    );
    expect(isOpen(await find(old.id))).toBe(true);
  });

  it("counts as done when only the answer was lost", async () => {
    const { client, state, old, find } = await setup();
    state.lose = true;
    await closeAccount(client, old.id, TODAY, TODAY).catch(() => {});
    expect((await find(old.id)).closed).toBe(true);
    await closeAccount(client, old.id, TODAY, TODAY);
  });
});

describe("the figures once an account is closed", () => {
  it("leaves today's totals, and stays in the reports", async () => {
    const { client, old, accounts } = await setup();
    const rows = await allTransactions(client);
    const total = async () => overview(await accounts(), rows, [], TODAY).totals;
    expect(await total()).toEqual([{ currency: "GBP", amount: "870" }]);
    const safe = async () => safeToSpend(await accounts(), [], rows, "GBP", TODAY)?.balance.minor;
    expect(await safe()).toBe(87000);
    await closeAccount(client, old.id, "2026-11-10", TODAY);
    expect(await total()).toEqual([{ currency: "GBP", amount: "800" }]);
    expect(await safe()).toBe(80000);
    expect(buildReport(rows, [], "GBP", "year", TODAY).expense.amount).toBe("230.00");
    // What was spent this month is still told when every account is closed.
    const all = (await accounts()).map((row) => ({ ...row, closed: true as const }));
    expect(overview(all, rows, [], TODAY)).toMatchObject({
      totals: [],
      spending: [{ amount: "200.00" }],
    });
    expect(inOpenAccounts(rows, await accounts()).map((row) => row.description)).toEqual(["rent"]);
    expect((await accounts()).map(nameOf).sort()).toEqual(["main", "old (closed)"]);
  });

  it("is in the net worth of past months until the day it closed", async () => {
    const { client, old, accounts } = await setup();
    const rows = await allTransactions(client);
    await closeAccount(client, old.id, "2026-11-10", TODAY);
    const own = await accounts();
    const totals = (list: readonly AccountSummary[]) => {
      const history = worthHistory(list, rows, "GBP", TODAY);
      return {
        points: Object.fromEntries(history.points.map((p) => [p.date, p.total.minor])),
        left: history.left,
      };
    };
    expect(totals(own)).toEqual({
      points: {
        "2026-08-31": 110000,
        "2026-09-30": 110000,
        "2026-10-31": 107000,
        "2026-11-30": 100000,
        [TODAY]: 80000,
      },
      left: [{ label: "old", date: "2026-11-10" }],
    });
    // Without a day that can be read, its last record says until when.
    const undated = own.map(({ closedOn: _, ...row }) => row);
    expect(totals(undated).points).toMatchObject({ "2026-09-30": 110000, "2026-10-31": 100000 });
    // Another app may name a day to come; it is closed all the same.
    const ahead = own.map((row) => (row.closed ? { ...row, closedOn: "2027-02-01" } : row));
    expect(totals(ahead).points).toMatchObject({ "2026-11-30": 107000, [TODAY]: 80000 });
    // One that was emptied first changes nothing, so nothing has to be said.
    const emptied = own.map((row) => (row.closed ? { ...row, currentBalance: "0" } : row));
    expect(totals(emptied).left).toEqual([]);
    const both = own.map((row) => ({ ...row, closed: true as const, closedOn: "2026-12-10" }));
    expect(worthHistory(both, rows, "GBP", TODAY).left).toHaveLength(2);
  });
});

// Another device had closed the account while this one still offered it. What was saved there left
// every current total without a word.
describe("an account that was closed on another device", () => {
  async function closedElsewhere() {
    const made = await setup();
    const { client, old, main, find } = made;
    // As this device last saw them.
    const seen = { old: await find(old.id), main: await find(main.id) };
    const row = async (key: string) =>
      must((await allTransactions(client)).find(({ id }) => id.endsWith(`#${key}`)));
    return { ...made, seen, row, close: () => closeAccount(client, old.id, "2026-12-10", TODAY) };
  }

  it("takes no payment, unless it was saved there before", async () => {
    const { client, old, add, close } = await closedElsewhere();
    await add("before", old.id, "-1", "2026-12-01");
    await close();
    const rows = await allTransactions(client);
    await expect(add("after", old.id, "-1", "2026-12-20")).rejects.toThrow(CLOSED_ELSEWHERE);
    // Only the answer to the first try was lost.
    await add("before", old.id, "-1", "2026-12-01");
    expect(await allTransactions(client)).toEqual(rows);
  });

  it("takes no transfer, either way", async () => {
    const { client, seen, close } = await closedElsewhere();
    const move = (key: string, back = false) =>
      createTransfer(
        client,
        key,
        back ? seen.old : seen.main,
        back ? seen.main : seen.old,
        "2026-12-09",
        "300",
      );
    await move("before");
    await close();
    const rows = await allTransactions(client);
    await expect(move("in")).rejects.toThrow(CLOSED_ELSEWHERE);
    await expect(move("out", true)).rejects.toThrow(CLOSED_ELSEWHERE);
    await move("before");
    expect(await allTransactions(client)).toEqual(rows);
  });

  it("isn't moved into, while what it has can still be put right and moved out", async () => {
    const { client, old, main, row, close } = await closedElsewhere();
    await close();
    const rent = await row("rent");
    for (const postingTime of [rent.postingTime, "2026-10-05"])
      await expect(
        updateTransaction(client, rent, { ...rent, account: old.id, postingTime }),
      ).rejects.toThrow(CLOSED_ELSEWHERE);
    expect(await row("rent")).toEqual(rent);
    const shop = await row("shop");
    const noted = await updateTransaction(client, shop, { ...shop, description: "shop\nnote" });
    await updateTransaction(client, noted, { ...noted, account: main.id });
    expect((await row("shop")).account).toBe(main.id);
  });

  it("isn't put on a transfer that hadn't got it", async () => {
    const { client, seen, close } = await closedElsewhere();
    const third = await createAccount(client, "third", {
      name: "third",
      type: "current",
      currency: "GBP",
      openingBalance: "0",
      date: "2026-09-01",
    });
    const pair = async (key: string, from: AccountSummary, to: AccountSummary) => {
      const [debit, credit] = await createTransfer(client, key, from, to, "2026-12-02", "10");
      return [must(debit), must(credit)] as const;
    };
    const other = { ...seen.main, id: third.id };
    const own = await pair("own", seen.main, seen.old);
    const without = await pair("without", seen.main, other);
    const given = await pair("given", seen.main, other);
    const edit: TransferEdit = {
      from: seen.main,
      to: seen.old,
      date: "2026-12-02",
      amount: "11",
      note: "",
    };
    const tried = new Map<string, Transaction[]>();
    const moved = await updateTransfer(client, ...given, edit, tried);
    await close();
    // Saved before it closed, and only the answer was lost, so trying again finishes.
    expect(await updateTransfer(client, ...given, edit, tried)).toEqual(moved);
    await expect(updateTransfer(client, ...without, edit)).rejects.toThrow(CLOSED_ELSEWHERE);
    await expect(
      updateTransfer(client, ...without, { ...edit, from: seen.old, to: other }),
    ).rejects.toThrow(CLOSED_ELSEWHERE);
    // One that had it already can be put right.
    const changed = await updateTransfer(client, ...own, edit);
    expect(changed.map(({ amount }) => amount)).toEqual(["-11", "11"]);
  });

  it("gets no other side of an old transfer added to it", async () => {
    const { client, seen, row, close } = await closedElsewhere();
    await close();
    const url = (await row("rent")).id.split("#")[0] as string;
    const store = storeOf(client);
    const loaded = await store.read(url);
    loaded.document.node(`${url}#rent`).types.add(V.transferClass);
    await store.write(url, loaded.document, loaded.condition);
    await expect(nameTransfer(client, await row("rent"), seen.old.id, "side")).rejects.toThrow(
      CLOSED_ELSEWHERE,
    );
  });

  it("takes no statement, but finishes one that had started", async () => {
    const { client, state, old, close } = await closedElsewhere();
    const text = "Date,Description,Amount\n2026-10-09,Tea,-3\n";
    const { options } = suggestMapping(text);
    const preview = await previewImport(client, old.id, "GBP", text, "csv", options);
    const run = (recover = false) =>
      commitImport(client, old.id, "GBP", text, "csv", options, preview, () => {}, recover);
    await close();
    const rows = await allTransactions(client);
    await expect(run()).rejects.toThrow(CLOSED_ELSEWHERE);
    // Nothing was kept of it either, so it can go into another account.
    expect(await importStatus(client, text)).toBe("new");
    expect(await allTransactions(client)).toEqual(rows);
    await reopenAccount(client, old.id);
    state.fail = (url, method) => method === "PUT" && url.includes("/transactions/");
    await expect(run()).rejects.toThrow();
    state.fail = () => false;
    const store = storeOf(client);
    const loaded = await store.read(old.id.split("#")[0] as string);
    markClosed(loaded.document, old.id, "2026-12-10");
    await store.write(loaded.url, loaded.document, loaded.condition);
    expect((await run(true)).count).toBe(1);
  });

  it("has what is dated after a day counted, also when that is still to come", async () => {
    const { client, old, main, add } = await closedElsewhere();
    await add("coming", old.id, "-1", "2027-01-05");
    const rows = await allTransactions(client);
    expect(datedAfter(old.id, rows, "2026-10-04")).toBe(2);
    expect(datedAfter(old.id, rows, "2026-10-05")).toBe(1);
    expect(datedAfter(main.id, rows, "2026-12-05")).toBe(0);
  });
});
