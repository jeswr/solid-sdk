// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import { BudgetScreen, BudgetSummary } from "../src/apps/money/components/budget";
import { CategoriesScreen } from "../src/apps/money/components/categories";
import { ImportScreen } from "../src/apps/money/components/import";
import { LedgerScreen, TransactionsScreen } from "../src/apps/money/components/ledger";
import { OverviewScreen } from "../src/apps/money/components/overview";
import { RecurringScreen } from "../src/apps/money/components/recurring";
import { ReportsScreen } from "../src/apps/money/components/reports";
import { money as amountOf } from "../src/apps/money/lib/budget";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import { loadBudgetHistory, saveBudgetAssignments } from "../src/apps/money/lib/data/budget";
import { saveCategories } from "../src/apps/money/lib/data/categories";
import { provision, storeOf } from "../src/apps/money/lib/data/container";
import { addTransaction } from "../src/apps/money/lib/data/ledger";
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
  navigation.push.mockClear();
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
/** A page is only shown once Money is open, as in the app. */
function Ready({ children }: { children: ReactNode }) {
  const { status } = useMoney();
  return status === "loading" ? null : <div className="mon-page">{children}</div>;
}
let pods = 0;
type Paid = readonly [payee: string, amount: string, date?: string, category?: string];
async function open(
  page: (account: string) => ReactNode,
  {
    paid = [],
    names = ["Food", "Coffee", "Fun"],
    budget = {},
  }: { paid?: readonly Paid[]; names?: readonly string[]; budget?: Record<string, number> } = {},
) {
  const pod = createDemoPod({ root: `https://journey-${++pods}.example/`, latency: 0 });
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
  const id = (name: string) => `${storeOf(session).resolve("categories.ttl")}#${name}`;
  const account = await createAccount(session, "main", {
    name: "Main",
    type: "current",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-01-01",
  });
  if (names.length)
    await saveCategories(session, () => names.map((label) => ({ id: id(label), label })));
  for (const [index, [description, amount, date = TODAY, category]] of paid.entries())
    await addTransaction(session, `p${index}`, {
      account: account.id,
      postingTime: date,
      description,
      amount,
      currency: "GBP",
      ...(category ? { category: id(category) } : {}),
    });
  const amounts = Object.entries(budget).map(([name, minor]) => ({
    categoryId: id(name),
    amount: amountOf("GBP", minor),
  }));
  if (amounts.length) await saveBudgetAssignments(session, "2026-12", amounts, []);
  const tree = (node: ReactNode) => (
    <MoneyProvider session={session}>
      <Probe />
      <AddTransactionProvider>
        <Ready>{node}</Ready>
      </AddTransactionProvider>
      <Toaster />
    </MoneyProvider>
  );
  const view = render(tree(page(account.id)));
  await waitFor(() => expect(state.status).toBe("ready"));
  return { session, account, id, show: (node: ReactNode) => view.rerender(tree(node)) };
}
const press = (name: string | RegExp, root: HTMLElement = document.body) =>
  fireEvent.click(within(root).getByRole("button", { name }));
const settled = () => waitFor(() => expect(state.saving).toBe(false));
async function pick(label: string, option: string | RegExp) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

it("goes on to the next payment when the one just filed leaves the list", async () => {
  navigation.query = "category=uncategorised";
  await open(() => <TransactionsScreen />, {
    paid: [
      ["Bean There", "-3", "2026-11-01", "Coffee"],
      ["Bean There", "-4", "2026-12-23"],
      ["Kiosk", "-5", "2026-12-22"],
    ],
  });
  const guess = screen.getByRole("button", { name: "File Bean There under Coffee" });
  guess.focus();
  fireEvent.click(guess);
  // It used to leave focus nowhere, once for each payment filed.
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Category for Kiosk: none" }),
  );
  await settled();
});

it("stays on a payment whose suggestion was taken", async () => {
  await open(() => <TransactionsScreen />, {
    paid: [
      ["Bean There", "-3", "2026-11-01", "Coffee"],
      ["Bean There", "-4"],
    ],
  });
  const guess = screen.getByRole("button", { name: "File Bean There under Coffee" });
  guess.focus();
  fireEvent.click(guess);
  expect(document.activeElement?.closest("li")?.textContent).toContain("£4.00");
  expect(document.activeElement?.getAttribute("aria-label")).toBe(
    "Category for Bean There: Coffee",
  );
  await settled();
});

it("picks the first match with Enter, and adds a category that is missing on the spot", async () => {
  const f = await open(() => <TransactionsScreen />, { paid: [["Kiosk", "-5"]] });
  press("Category for Kiosk: none");
  const find = () => screen.getByRole("searchbox", { name: "Find a category" });
  fireEvent.change(find(), { target: { value: "f" } });
  expect(within(screen.getByRole("dialog")).getByRole("status").textContent).toBe(
    "3 categories. Enter chooses Food.",
  );
  fireEvent.keyDown(find(), { key: "Enter" });
  await settled();
  expect(state.transactions[0]?.category).toBe(f.id("Food"));
  press("Category for Kiosk: Food");
  fireEvent.change(find(), { target: { value: "  Snacks " } });
  expect(within(screen.getByRole("dialog")).getByRole("status").textContent).toBe(
    "No category matches. Enter adds Snacks.",
  );
  fireEvent.keyDown(find(), { key: "Enter" });
  await screen.findByRole("button", { name: "Category for Kiosk: Snacks" });
  await settled();
  expect(state.categories).toHaveLength(4);
  // A new name is as good as an old one for a rule.
  expect(await screen.findByText("Always file “Kiosk” under Snacks?")).toBeTruthy();
});

it("offers common categories to someone who has none, where they need one", async () => {
  await open(() => <TransactionsScreen />, { paid: [["Kiosk", "-5"]], names: [] });
  press("Category for Kiosk: none");
  press("Add common categories");
  fireEvent.click(await screen.findByRole("button", { name: "Groceries" }));
  await screen.findByRole("button", { name: "Category for Kiosk: Groceries" });
  await settled();
  expect(state.categories.map((row) => row.label)).toContain("Rent or mortgage");
});

it("fills an empty Categories page from the common list", async () => {
  await open(() => <CategoriesScreen />, { names: [] });
  press("Add common categories");
  expect(await screen.findByRole("treeitem", { name: "Groceries, 0 transactions" })).toBeTruthy();
  await settled();
});

it("deletes an unused category at once with Undo, and merges one in use", async () => {
  const f = await open(() => <CategoriesScreen />, {
    paid: [["Kiosk", "-5", TODAY, "Coffee"]],
    budget: { Coffee: 5000, Food: 1000 },
  });
  press("Delete Fun");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("treeitem", { name: /^Fun/ })).toBeNull();
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Coffee, 1 transaction"),
  );
  await screen.findByText("Deleted “Fun”");
  press("Undo");
  await screen.findByRole("treeitem", { name: /^Fun/ });
  await settled();
  press("Delete Coffee");
  const dialog = screen.getByRole("dialog", { name: "Delete Coffee?" });
  expect(dialog.textContent).toContain("1 transaction uses it and needs another category.");
  press("Move and delete", dialog);
  expect(within(dialog).getByRole("alert").textContent).toBe("Choose where its transactions go.");
  await pick("Move them to", "Food");
  press("Move and delete", dialog);
  await screen.findByText("Moved “Coffee” into Food");
  expect(state.transactions[0]?.category).toBe(f.id("Food"));
  expect(
    (await loadBudgetHistory(f.session))[0]?.assignments.find(
      (row) => row.categoryId === f.id("Food"),
    )?.amount.minor,
  ).toBe(6000);
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Fun, 0 transactions"),
  );
});

it("covers a category that is over from one with money left, and takes it back", async () => {
  await open(() => <BudgetScreen />, {
    paid: [
      ["Pay", "100", "2026-12-01"],
      ["Bean There", "-30", "2026-12-02", "Coffee"],
    ],
    budget: { Coffee: 1000, Food: 9000 },
  });
  const assigned = (name: string) =>
    (screen.getByRole("textbox", { name: `Assigned to ${name} (GBP)` }) as HTMLInputElement).value;
  press("Cover Coffee");
  const dialog = await screen.findByRole("dialog", { name: "Cover Coffee" });
  const amount = within(dialog).getByRole("textbox", { name: "Amount (GBP)" }) as HTMLInputElement;
  expect(amount.value).toBe("20.00");
  expect(document.activeElement).toBe(amount);
  expect(within(dialog).getByRole("combobox", { name: "From" }).textContent).toContain("Food");
  fireEvent.change(amount, { target: { value: "95" } });
  press("Move money", dialog);
  expect(within(dialog).getByRole("alert").textContent).toBe(
    "Food has £90.00 left. Move less, or choose another.",
  );
  fireEvent.change(amount, { target: { value: "20" } });
  press("Move money", dialog);
  await screen.findByText("Moved £20.00 from Food to Coffee");
  expect([assigned("Coffee"), assigned("Food")]).toEqual(["30.00", "70.00"]);
  expect(screen.queryByRole("button", { name: "Cover Coffee" })).toBeNull();
  press("Undo");
  await waitFor(() => expect([assigned("Coffee"), assigned("Food")]).toEqual(["10.00", "90.00"]));
  await settled();
});

it("moves what is ready to assign, and says so when there is nothing to move", async () => {
  const f = await open(() => <BudgetScreen />, {
    paid: [["Pay", "100", "2026-12-01"]],
    budget: { Food: 4000 },
  });
  press("Move money");
  const dialog = await screen.findByRole("dialog", { name: "Move money" });
  expect(within(dialog).getByRole("combobox", { name: "From" }).textContent).toBe(
    "Ready to assign · £60.00",
  );
  press("Move money", dialog);
  expect(within(dialog).getByRole("alert").textContent).toBe("Enter an amount, such as 12.50");
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "60" } });
  press("Move money", dialog);
  expect(within(dialog).getByRole("alert").textContent).toMatch(/^Choose where the money comes/);
  await pick("To", /^Fun/);
  press("Move money", dialog);
  await screen.findByText("Moved £60.00 from Ready to assign to Fun");
  await act(async () => {
    await addTransaction(f.session, "big", {
      account: f.account.id,
      postingTime: TODAY,
      description: "Party",
      amount: "-60",
      currency: "GBP",
      category: f.id("Fun"),
    });
    await addTransaction(f.session, "shop", {
      account: f.account.id,
      postingTime: TODAY,
      description: "Shop",
      amount: "-50",
      currency: "GBP",
      category: f.id("Food"),
    });
    await state.refresh();
  });
  press("Cover Food");
  expect((await screen.findByRole("dialog", { name: "Cover Food" })).textContent).toContain(
    "No category has money left",
  );
});

it("doesn't call a category over budget before there is a budget", async () => {
  await open(() => <BudgetSummary currency="GBP" />, {
    paid: [["Bean There", "-30", TODAY, "Coffee"]],
  });
  expect(document.body.textContent).toContain("Set an amount for each category");
  expect(document.body.textContent).not.toContain("over budget");
});

it("takes the keyboard through an import, then to what has no category and to the balance", async () => {
  const f = await open(() => <ImportScreen />);
  const text = "Date,Description,Amount\n2026-12-01,Coffee cart,-4\n2026-12-02,Kiosk,-2\n";
  fireEvent.change(screen.getByLabelText("Statement file"), {
    target: { files: [new File([text], "s.csv", { type: "text/csv" })] },
  });
  await waitFor(() =>
    expect((screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  const focusedOn = (step: string) =>
    waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: step })));
  press("Continue");
  await focusedOn("Map columns");
  press("Preview transactions");
  await focusedOn("Preview");
  expect(document.body.textContent).toContain("1 transaction will come in without a category");
  press("Import 2 transactions");
  await focusedOn("Done");
  expect(screen.getByRole("link", { name: "Sort 1 without a category" }).getAttribute("href")).toBe(
    `/money/transactions?category=uncategorised&account=${encodeURIComponent(f.account.id)}`,
  );
  expect(document.body.textContent).toContain("Money now has -£6.00 in Main.");
  press("Compare with your bank");
  expect(await screen.findByRole("dialog", { name: "Compare with your bank" })).toBeTruthy();
});

it("says how each category compares with the time before", async () => {
  await open(() => <ReportsScreen />, {
    paid: [
      ["Bean There", "-30", "2026-11-02", "Coffee"],
      ["Shop", "-50", "2026-11-02", "Food"],
      ["Fair", "-7", "2026-11-02", "Fun"],
      ["Bean There", "-20", "2026-10-02", "Coffee"],
      ["Shop", "-50", "2026-10-02", "Food"],
    ],
  });
  fireEvent.click(screen.getByRole("radio", { name: "Last month" }));
  const line = (name: string) => screen.getByRole("link", { name }).closest("li")?.textContent;
  expect(line("Coffee")).toContain("£10.00 more than the month before");
  expect(line("Food")).toContain("Same as the month before");
  expect(line("Fun")).toContain("None in the month before");
});

it("points out a bill whose price went up, and leads to its payments", async () => {
  const f = await open(() => <RecurringScreen />, {
    paid: ["09", "10", "11", "12"].map(
      (month) =>
        ["Songbird Music", month === "12" ? "-11.99" : "-9.99", `2026-${month}-23`] as const,
    ),
  });
  expect(screen.getByText(/· 1 went up$/)).toBeTruthy();
  const row = screen.getByRole("link", { name: "Songbird Music" });
  expect(row.closest("li")?.textContent).toMatch(/Up £2\.00, from £9\.99 to £11\.99 on /);
  expect(row.getAttribute("href")).toBe(
    `/money/transactions?q=Songbird%20Music&account=${encodeURIComponent(f.account.id)}`,
  );
  await act(async () => vi.setSystemTime(new Date("2027-01-15T12:00:00Z")));
  f.show(<OverviewScreen />);
  await waitFor(() =>
    expect(screen.getByRole("region", { name: "Coming up" }).textContent).toContain("Up £2.00"),
  );
});

it("deletes an account with nothing in it from Rename, with Undo, and not one in use", async () => {
  const f = await open((id) => <LedgerScreen accountId={id} />);
  press("Rename account");
  press("Delete account");
  await screen.findByText("Deleted “Main”");
  expect(navigation.push).toHaveBeenCalledWith("/money/accounts");
  expect(state.accounts).toHaveLength(0);
  press("Undo");
  await waitFor(() => expect(state.accounts.map((row) => row.label)).toEqual(["Main"]));
  await act(async () => {
    await addTransaction(f.session, "one", {
      account: f.account.id,
      postingTime: TODAY,
      description: "Kiosk",
      amount: "-2",
      currency: "GBP",
    });
    await state.refresh();
  });
  if (!screen.queryByRole("dialog")) press("Rename account");
  expect(screen.queryByRole("button", { name: "Delete account" })).toBeNull();
  expect(screen.getByRole("dialog").textContent).toContain("move or delete its 1 transaction.");
});

it("keeps the filters in the address, and reads them back from it", async () => {
  const f = await open(() => <TransactionsScreen />, {
    paid: [
      ["Kiosk", "-5"],
      ["Pay", "9", "2026-11-01"],
    ],
  });
  await pick("Direction", "Money in");
  await waitFor(() => expect(window.location.search).toBe("?direction=in"));
  await pick("Period", "November 2026");
  expect(window.location.search).toBe("?period=2026-11&direction=in");
  // The router reports the new address; the view that wrote it isn't started again.
  const control = screen.getByRole("combobox", { name: "Period" });
  navigation.query = window.location.search.slice(1);
  f.show(<TransactionsScreen />);
  expect(screen.getByRole("combobox", { name: "Period" })).toBe(control);
  press("Clear filters");
  await waitFor(() => expect(window.location.search).toBe(""));
  expect(window.location.pathname).toBe("/money/transactions");
  navigation.query = "direction=out";
  f.show(<TransactionsScreen />);
  expect(screen.getByRole("combobox", { name: "Direction" }).textContent).toBe("Money out");
  expect(screen.queryByText("Pay")).toBeNull();
});
