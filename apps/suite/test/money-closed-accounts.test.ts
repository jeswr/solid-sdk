// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  type AccountSummary,
  CLOSED_IN_FUTURE,
  CLOSED_TOO_EARLY,
  closeAccount,
  createAccount,
  inOpenAccounts,
  isOpen,
  lastRecordIn,
  listAccounts,
  nameOf,
  renameAccount,
  reopenAccount,
  UNFINISHED_IMPORT_HERE,
} from "../src/apps/money/lib/data/accounts";
import type { MoneyClient } from "../src/apps/money/lib/data/container";
import { safeToSpend, worthHistory } from "../src/apps/money/lib/data/figures";
import { commitImport, previewImport, suggestMapping } from "../src/apps/money/lib/data/import";
import { addTransaction, allTransactions } from "../src/apps/money/lib/data/ledger";
import { overview } from "../src/apps/money/lib/data/overview";
import { buildReport } from "../src/apps/money/lib/data/reports";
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
