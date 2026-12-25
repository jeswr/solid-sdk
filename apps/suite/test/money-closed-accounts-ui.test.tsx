// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
const navigation = vi.hoisted(() => ({ query: "", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  usePathname: () => "/money",
  useSearchParams: () => new URLSearchParams(navigation.query),
}));

import { Toaster, toast } from "@jeswr/suite-ui";
import { AddTransactionProvider } from "../src/apps/money/components/add-transaction";
import { ImportScreen } from "../src/apps/money/components/import";
import { LedgerScreen, TransactionsScreen } from "../src/apps/money/components/ledger";
import { AccountsScreen, OverviewScreen } from "../src/apps/money/components/overview";
import { RecurringScreen } from "../src/apps/money/components/recurring";
import { closeAccount, createAccount } from "../src/apps/money/lib/data/accounts";
import { provision, storeOf } from "../src/apps/money/lib/data/container";
import {
  addTransaction,
  CLOSED_ELSEWHERE,
  createTransfer,
} from "../src/apps/money/lib/data/ledger";
import { MoneyProvider, useMoney } from "../src/apps/money/state/money-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const TODAY = "2026-12-24";
beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  window.matchMedia ??= ((media: string) => ({
    matches: false,
    media,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  navigation.query = "";
  window.history.replaceState(null, "", "/money/transactions");
});
afterEach(() => {
  toast.dismiss();
  cleanup();
  vi.useRealTimers();
});

let state: ReturnType<typeof useMoney>;
function Probe() {
  state = useMoney();
  return null;
}
function Ready({ children }: { children: ReactNode }) {
  const { status } = useMoney();
  return status === "loading" ? null : <div className="mon-page">{children}</div>;
}
let pods = 0;
type Paid = readonly [name: string, amount: string, date?: string, account?: "old" | "main"];
async function open(
  page: (accounts: { old: string; main: string }) => ReactNode,
  {
    paid = [],
    closed,
    opening = "0",
  }: { paid?: readonly Paid[]; closed?: string; opening?: string } = {},
) {
  const pod = createDemoPod({ root: `https://closed-ui-${++pods}.example/`, latency: 0 });
  const session: PodSession = {
    mode: "demo",
    storageUrl: pod.root,
    webId: `${pod.root}me`,
    displayName: "Example",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  await provision(session);
  await storeOf(session).put(".sample-complete", "", "text/plain", { create: true });
  const make = async (key: string, name: string, openingBalance: string) =>
    (
      await createAccount(session, key, {
        name,
        type: "current",
        currency: "GBP",
        openingBalance,
        date: "2026-01-01",
      })
    ).id;
  const accounts = {
    old: await make("a-old", "Old bank", opening),
    main: await make("b-main", "Main", "500"),
  };
  for (const [index, [description, amount, date = TODAY, account = "old"]] of paid.entries())
    await addTransaction(session, `p${index}`, {
      account: accounts[account],
      postingTime: date,
      description,
      amount,
      currency: "GBP",
    });
  if (closed) await closeAccount(session, accounts.old, closed, TODAY);
  render(
    <MoneyProvider session={session}>
      <Probe />
      <AddTransactionProvider>
        <Ready>{page(accounts)}</Ready>
      </AddTransactionProvider>
      <Toaster />
    </MoneyProvider>,
  );
  await waitFor(() => expect(state.status).toBe("ready"));
  return { session, accounts };
}
const press = (name: string | RegExp, root: HTMLElement = document.body) =>
  fireEvent.click(within(root).getByRole("button", { name }));
const settled = () => waitFor(() => expect(state.saving).toBe(false));
async function optionsOf(label: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), { key: "Enter" });
  const names = (await screen.findAllByRole("option")).map((option) => option.textContent);
  fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
  return names;
}

it("offers to close an account that can't be deleted, warns of what is in it, and undoes it", async () => {
  await open(({ old }) => <LedgerScreen accountId={old} />, {
    opening: "120",
    paid: [["Tea", "-20", "2026-11-03"]],
  });
  press("Rename account");
  expect(screen.getByText(/close it instead: its history stays/)).toBeTruthy();
  press("Close account");
  const dialog = await screen.findByRole("dialog", { name: "Close Old bank" });
  expect(within(dialog).getByText(/^This account still has £100\.00\./)).toBeTruthy();
  const date = within(dialog).getByLabelText<HTMLInputElement>("Closing date");
  // The day of its last transaction, not today.
  expect(date.value).toBe("2026-11-03");
  for (const [value, message] of [
    ["2026-11-02", /has transactions after that day/],
    ["2026-12-25", /today or an earlier day/],
    ["", "Choose a date"],
  ] as const) {
    fireEvent.change(date, { target: { value } });
    press("Close account", dialog);
    expect(await within(dialog).findByText(message)).toBeTruthy();
    expect(document.activeElement).toBe(date);
  }
  fireEvent.change(date, { target: { value: "2026-11-30" } });
  press("Close account", dialog);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await settled();
  expect(screen.getByText(/Closed on Nov 30, 2026 · Last balance/)).toBeTruthy();
  // It takes nothing new, and its history is still here.
  for (const name of ["Transfer", "Add transaction", "Compare with your bank"])
    expect(screen.queryByRole("button", { name })).toBeNull();
  expect(screen.queryByRole("link", { name: "Import" })).toBeNull();
  expect(screen.getByRole("button", { name: /^Tea/ })).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await settled();
  expect(state.accounts.every((account) => !account.closed)).toBe(true);
  expect(screen.getByText(/^Current balance/)).toBeTruthy();
});

it("doesn't warn about an empty account, and says when a debt goes with it", async () => {
  await open(({ old }) => <LedgerScreen accountId={old} />, {
    paid: [
      ["Tea", "-20"],
      ["Back", "20"],
    ],
  });
  press("Rename account");
  press("Close account");
  const dialog = await screen.findByRole("dialog", { name: "Close Old bank" });
  expect(within(dialog).queryByText(/net worth/)).toBeNull();
  cleanup();
  await open(({ old }) => <LedgerScreen accountId={old} />, { paid: [["Tea", "-20"]] });
  press("Rename account");
  press("Close account");
  expect(await screen.findByText(/^This account is still £20\.00 below zero/)).toBeTruthy();
});

it("reopens a closed account from its page, and Undo closes it on the same day", async () => {
  await open(({ old }) => <LedgerScreen accountId={old} />, {
    paid: [["Tea", "-20", "2026-11-03"]],
    closed: "2026-11-30",
  });
  press("Rename account");
  // It is closed already, so that isn't offered again.
  expect(screen.getByText(/first move or delete its 1 transaction\.$/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Close account" })).toBeNull();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  press("Reopen account");
  await settled();
  expect(screen.getByRole("button", { name: "Add transaction" })).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await settled();
  expect(screen.getByText(/Closed on Nov 30, 2026/)).toBeTruthy();
});

it("is listed under Closed, out of the net worth", async () => {
  await open(() => <AccountsScreen />, { opening: "100", closed: "2026-11-30" });
  const own = screen.getByRole("region", { name: "Your accounts" });
  expect(
    within(own)
      .getAllByRole("link")
      .map((link) => link.textContent),
  ).toEqual(["Main"]);
  const closed = screen.getByRole("region", { name: "Closed" });
  expect(closed.textContent).toContain("Old bankClosed on Nov 30, 2026£100.00");
  const worth = screen.getByRole("region", { name: "Net worth" });
  expect(worth.querySelector(".mon-big")?.textContent).toBe("£500.00");
  expect(worth.textContent).toContain("Old bank is counted until it closed, ");
});

it("is not offered for anything new, and still filters what it has", async () => {
  await open(() => <TransactionsScreen />, {
    paid: [
      ["Tea", "-20", "2026-11-03"],
      ["Rent", "-5", "2026-11-04", "main"],
    ],
    closed: "2026-11-30",
  });
  press("Add transaction");
  // One account is left, so there is nothing to choose.
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).queryByRole("combobox", { name: "Account" })).toBeNull();
  fireEvent.click(within(dialog).getByRole("radio", { name: "Transfer" }));
  expect(await optionsOf("From account")).toEqual(["Main"]);
  expect(within(dialog).getByText(/^Add another account in GBP/)).toBeTruthy();
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await optionsOf("Account")).toEqual(["All accounts", "Main", "Old bank (closed)"]);
  // A payment in it can be put right, or moved out.
  press(/^Tea/);
  expect(screen.getByRole("combobox", { name: "Account" }).textContent).toBe("Old bank");
});

it("keeps the accounts of a transfer it had", async () => {
  const { session, accounts } = await open(() => <TransactionsScreen />);
  const [old, main] = [accounts.old, accounts.main].map((id) =>
    state.accounts.find((account) => account.id === id),
  );
  if (!old || !main) throw new Error("Expected both accounts");
  await state.mutate(() => createTransfer(session, "t", old, main, "2026-11-03", "20"));
  await state.mutate(() => closeAccount(session, accounts.old, "2026-11-30", TODAY));
  await settled();
  press(/^Old bank to Main/);
  expect(screen.getByRole("combobox", { name: "From account" }).textContent).toBe("Old bank");
});

it("isn't imported into, also from an old link", async () => {
  navigation.query = "account=x";
  const { accounts } = await open(() => <ImportScreen />, { closed: "2026-11-30" });
  expect(await optionsOf("Import into account")).toEqual(["Main · GBP"]);
  cleanup();
  navigation.query = "";
  await open(() => <ImportScreen />, { closed: "2026-11-30" });
  expect(screen.getByRole("combobox", { name: "Import into account" }).textContent).toBe(
    "Main · GBP",
  );
  expect(accounts.old).toBeTruthy();
});

it("expects no more bills in it", async () => {
  const bills = ["2026-10-02", "2026-11-02", "2026-12-02"].flatMap((date): Paid[] => [
    ["Old gym", "-20", date],
    ["Phone", "-10", date, "main"],
  ]);
  await open(() => <RecurringScreen />, { paid: bills, closed: "2026-12-10" });
  expect(screen.getByRole("link", { name: "Phone" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Old gym" })).toBeNull();
});

it("asks for an account when every one is closed, and still shows the overview", async () => {
  const { session, accounts } = await open(() => <OverviewScreen />, {
    paid: [["Tea", "-20"]],
    closed: TODAY,
  });
  await state.mutate(() => closeAccount(session, accounts.main, TODAY, TODAY));
  await settled();
  expect(screen.getByText("All your accounts are closed.")).toBeTruthy();
  expect(screen.getByRole("region", { name: /^Spent in/ }).textContent).toContain("£20.00");
  press("Add transaction");
  expect(await screen.findByRole("dialog", { name: "Add account" })).toBeTruthy();
});

it("says when transactions are dated after today, or after it closed", async () => {
  await open(({ old }) => <LedgerScreen accountId={old} />, {
    paid: [
      ["Tea", "-20", "2026-11-03"],
      ["Gym", "-5", "2027-01-05"],
    ],
  });
  expect(screen.queryByText(/after it closed/)).toBeNull();
  press("Rename account");
  press("Close account");
  const dialog = await screen.findByRole("dialog", { name: "Close Old bank" });
  expect(
    within(dialog).getByText(
      "1 transaction is dated after today, so the last balance will still change.",
    ),
  ).toBeTruthy();
  press("Close account", dialog);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await settled();
  expect(
    screen.getByText(
      "1 transaction is dated after it closed. No current total counts it. Move it to another account, or reopen this one.",
    ),
  ).toBeTruthy();
});

it("says nothing of later transactions when there are none", async () => {
  await open(({ old }) => <LedgerScreen accountId={old} />, {
    paid: [["Tea", "-20", "2026-11-03"]],
    closed: "2026-11-03",
  });
  expect(screen.queryByText(/after it closed/)).toBeNull();
  cleanup();
  await open(({ old }) => <LedgerScreen accountId={old} />, { paid: [["Tea", "-20"]] });
  press("Rename account");
  press("Close account");
  await screen.findByRole("dialog", { name: "Close Old bank" });
  expect(screen.queryByText(/dated after today/)).toBeNull();
});

it("lets a payment go to the account that is left when its own was closed elsewhere", async () => {
  const { session, accounts } = await open(({ old }) => <LedgerScreen accountId={old} />);
  press("Add transaction", screen.getByRole("banner"));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(/^Amount \(GBP\)/), { target: { value: "3" } });
  fireEvent.change(within(dialog).getByRole("combobox", { name: "Paid to" }), {
    target: { value: "Tea" },
  });
  // The other device, whose change this page hasn't heard of yet.
  await closeAccount({ ...session }, accounts.old, TODAY, TODAY);
  press("Add transaction", dialog);
  expect(await screen.findByText(CLOSED_ELSEWHERE)).toBeTruthy();
  await settled();
  expect(state.transactions).toEqual([]);
  fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "Account" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "Main" }));
  press("Add transaction", dialog);
  await waitFor(() => expect(state.transactions).toHaveLength(1));
  expect(state.transactions[0]?.account).toBe(accounts.main);
});
