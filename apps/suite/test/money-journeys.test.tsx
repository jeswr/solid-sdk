// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
const navigation = vi.hoisted(() => ({
  path: "/money",
  query: "",
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  usePathname: () => navigation.path,
  useSearchParams: () => new URLSearchParams(navigation.query),
}));

import { BackLayerProvider, Toaster, toast } from "@jeswr/suite-ui";
import { AddTransactionProvider } from "../src/apps/money/components/add-transaction";
import { BudgetScreen, BudgetSummary } from "../src/apps/money/components/budget";
import { CopyOption, useBudgetCopy } from "../src/apps/money/components/budget-copy";
import { CategoriesScreen } from "../src/apps/money/components/categories";
import { dateText } from "../src/apps/money/components/format";
import { ImportScreen } from "../src/apps/money/components/import";
import { LedgerScreen, TransactionsScreen } from "../src/apps/money/components/ledger";
import { MoneyContent } from "../src/apps/money/components/money-states";
import { AccountsScreen, OverviewScreen } from "../src/apps/money/components/overview";
import { RecurringScreen } from "../src/apps/money/components/recurring";
import { ReportsScreen } from "../src/apps/money/components/reports";
import { RulesScreen } from "../src/apps/money/components/rules";
import { notBackText } from "../src/apps/money/components/take-category";
import { TransactionDialog } from "../src/apps/money/components/transaction-dialog";
import { money as amountOf } from "../src/apps/money/lib/budget";
import {
  ACCOUNT_NOT_CHECKED,
  createAccount,
  deleteAccount,
} from "../src/apps/money/lib/data/accounts";
import { loadBudgetHistory, saveBudgetAssignments } from "../src/apps/money/lib/data/budget";
import { reparent, saveCategories } from "../src/apps/money/lib/data/categories";
import { provision, storeOf } from "../src/apps/money/lib/data/container";
import {
  addTransaction,
  createTransfer,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import { MERGE_STOPPED, mergeCategory } from "../src/apps/money/lib/data/merge-category";
import { saveRules } from "../src/apps/money/lib/data/rules";
import { saveTarget } from "../src/apps/money/lib/data/targets";
import { MoneyProvider, useMoney } from "../src/apps/money/state/money-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { answerLeaving, leavingNeedsWarning } from "../src/shell/lib/leave-warning";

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
  navigation.path = "/money";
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
  const row = guess.closest("li");
  expect(row?.querySelector(".mon-tx-title")?.getAttribute("dir")).toBe("auto");
  expect(row?.querySelector(".mon-amount")?.getAttribute("dir")).toBe("ltr");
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

it("takes the category whose name was typed, not one that only holds it, and shows which", async () => {
  const f = await open(() => <TransactionsScreen />, {
    paid: [["Kiosk", "-5"]],
    names: ["Funeral", "BigFun", "Fun"],
  });
  press("Category for Kiosk: none");
  const dialog = () => screen.getByRole("dialog");
  const find = () => screen.getByRole("searchbox", { name: "Find a category" });
  const list = () =>
    within(within(dialog()).getByRole("list", { name: "Categories" }))
      .getAllByRole("button")
      .map((row) => row.textContent);
  expect(list()).toEqual(["Funeral", "BigFun", "Fun"]);
  fireEvent.change(find(), { target: { value: "fu" } });
  expect(list()).toEqual(["FuneralEnter", "Fun", "BigFun"]);
  fireEvent.change(find(), { target: { value: "FUN" } });
  expect(list()).toEqual(["FunEnter", "Funeral", "BigFun"]);
  expect(within(dialog()).getByRole("status").textContent).toBe("3 categories. Enter chooses Fun.");
  fireEvent.keyDown(find(), { key: "Enter" });
  await settled();
  expect(state.transactions[0]?.category).toBe(f.id("Fun"));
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
  // It has Undo now, like every other delete in Money.
  expect(dialog.textContent).not.toContain("undone");
  press("Move and delete", dialog);
  expect(within(dialog).getByRole("alert").textContent).toBe("Choose where its transactions go.");
  await pick("Move them to", "Food");
  press("Move and delete", dialog);
  await screen.findByText("Merged “Coffee” into “Food”");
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

it.each([
  false,
  true,
])("explains what happens to a target when deleting its category (merge = %s)", async (merge) => {
  const f = await open(() => <CategoriesScreen />, { budget: merge ? { Coffee: 1200 } : {} });
  const goal = {
    categoryId: f.id("Coffee"),
    start: "2026-12",
    amount: amountOf("GBP", 4500),
    repeat: "P1M" as const,
  };
  const other = { ...goal, categoryId: f.id("Food"), amount: amountOf("GBP", 20000) };
  await act(async () => {
    await saveTarget(f.session, goal, undefined);
    await saveTarget(f.session, other, undefined);
    await state.refresh();
  });
  press("Delete Coffee");
  const dialog = screen.getByRole("dialog", { name: "Delete Coffee?" });
  expect(dialog.textContent).toContain("Its target will be hidden. Undo brings it back.");
  expect(dialog.textContent).not.toContain("Nothing uses it");
  if (merge) {
    await pick("Move them to", "Food");
    press("Move and delete", dialog);
  } else {
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    expect(state.categories.some((category) => category.id === goal.categoryId)).toBe(true);
    press("Delete category", dialog);
  }
  await screen.findByText(merge ? "Merged “Coffee” into “Food”" : "Deleted “Coffee”");
  await settled();
  expect(state.targets).toEqual([other]);
  press("Undo");
  await waitFor(() => expect(state.targets).toEqual([goal, other]));
  await settled();
});

it("brings a merged category back with its payments, budget and rules", async () => {
  const f = await open(() => <CategoriesScreen />, {
    paid: [
      ["Kiosk", "-5", TODAY, "Coffee"],
      ["Bakery", "-3", TODAY, "Food"],
      ["Bean There", "-4", TODAY, "Coffee"],
    ],
    budget: { Coffee: 5000, Food: 1000 },
  });
  await act(async () => {
    await saveRules(f.session, () => [
      { id: "r", match: "contains", value: "bean", category: f.id("Coffee") },
    ]);
    await state.refresh();
  });
  const amounts = () =>
    Object.fromEntries(
      (state.budgets[0]?.assignments ?? []).map((row) => [
        row.categoryId.split("#")[1],
        row.amount.minor,
      ]),
    );
  const merge = async () => {
    press("Delete Coffee");
    await pick("Move them to", "Food");
    press("Move and delete", screen.getByRole("dialog", { name: "Delete Coffee?" }));
    await screen.findByText("Merged “Coffee” into “Food”");
    expect(screen.queryByRole("treeitem", { name: /^Coffee/ })).toBeNull();
    expect(amounts()).toEqual({ Coffee: 0, Food: 6000 });
  };
  await merge();
  press("Undo");
  await screen.findByRole("treeitem", { name: "Coffee, 2 transactions" });
  await settled();
  expect(amounts()).toEqual({ Coffee: 5000, Food: 1000 });
  expect(state.rules[0]?.category).toBe(f.id("Coffee"));
  await waitFor(() => expect(screen.queryByText("Merged “Coffee” into “Food”")).toBeNull());
  // What is changed in between stays, and Undo says what that was.
  await merge();
  const kiosk = state.transactions.find((row) => row.description === "Kiosk");
  if (!kiosk) throw new Error("Missing fixture");
  await act(async () => {
    await updateTransaction(f.session, kiosk, { ...kiosk, category: f.id("Fun") });
  });
  press("Undo");
  await screen.findByText("“Coffee” is back, except for what was changed since: 1 transaction.");
  await screen.findByRole("treeitem", { name: "Coffee, 1 transaction" });
  expect(screen.getByRole("treeitem", { name: "Fun, 1 transaction" })).toBeTruthy();
  expect(screen.queryByText("Undo didn't finish")).toBeNull();
});

it("offers the way back when a merge stops part-way, and one Undo for both tries", async () => {
  const f = await open(() => <CategoriesScreen />, {
    paid: [["Kiosk", "-5", TODAY, "Coffee"]],
    budget: { Coffee: 5000 },
  });
  const { fetch } = f.session;
  let refuse = true;
  const stopping: typeof fetch = (input, init) =>
    refuse && init?.method === "PUT" && String(input).endsWith("transactions/2026-12.ttl")
      ? Promise.resolve(new Response(null, { status: 503 }))
      : fetch(input, init);
  Object.assign(f.session, { fetch: stopping });
  const merge = async () => {
    press("Delete Coffee");
    await pick("Move them to", "Food");
    press("Move and delete", screen.getByRole("dialog", { name: "Delete Coffee?" }));
  };
  await merge();
  await screen.findByText(MERGE_STOPPED);
  // Its dialog would lie over the message with the way back.
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: "Put it back" })).toBeTruthy();
  refuse = false;
  await merge();
  await screen.findByText("Merged “Coffee” into “Food”");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Put it back" })).toBeNull());
  press("Undo");
  await screen.findByRole("treeitem", { name: "Coffee, 1 transaction" });
  await settled();
  // The first try had moved this, and the second only the payment.
  expect(
    state.budgets[0]?.assignments.filter((row) => row.amount.minor).map((row) => row.categoryId),
  ).toEqual([f.id("Coffee")]);
});

it("says that a category was already deleted, and offers no Undo then", async () => {
  const f = await open(() => <CategoriesScreen />);
  await saveCategories(f.session, (now) => now.filter((row) => row.id !== f.id("Fun")));
  press("Delete Fun");
  await screen.findByText("“Fun” was already deleted");
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

it("words what an Undo left alone", () => {
  const none = { transactions: 0, months: [], rules: 0, rulesUnreadable: false, topLevel: false };
  expect(notBackText("Coffee", [none])).toBeUndefined();
  expect(
    notBackText("Coffee", [
      { ...none, transactions: 1200, rules: 1 },
      { ...none, months: ["2026-12", "2026-11"], rules: 1 },
    ]),
  ).toBe(
    "“Coffee” is back, except for what was changed since: 1,200 transactions, the budget for November 2026, the budget for December 2026 and 2 rules.",
  );
  const months = ["2026-09", "2026-10", "2026-11", "2026-12"];
  expect(notBackText("Coffee", [{ ...none, months, topLevel: true, rulesUnreadable: true }])).toBe(
    "“Coffee” is back, except for what was changed since: the budgets for 4 months. Your rules can't be read, so its rules were left alone. It is at the top level now, because the category it was under is gone.",
  );
});

it("asks where a budget and rules go, though no transaction uses the category", async () => {
  const f = await open(() => <CategoriesScreen />, { budget: { Fun: 20000, Coffee: 100 } });
  await act(async () => {
    await saveRules(f.session, () => [
      { id: "r", match: "contains", value: "fair", category: f.id("Fun") },
    ]);
    await state.refresh();
  });
  // It used to go at once, and its £200 stayed set aside for a category that wasn't there.
  press("Delete Fun");
  const dialog = screen.getByRole("dialog", { name: "Delete Fun?" });
  expect(dialog.textContent).toContain("It has a budget and 1 rule.");
  press("Move and delete", dialog);
  expect(within(dialog).getByRole("alert").textContent).toBe("Choose where they go.");
  await pick("Move them to", "Ready to assign, and delete its rules");
  press("Delete category", dialog);
  await screen.findByText("Deleted “Fun”");
  await settled();
  expect(state.budgets[0]?.assignments.filter((row) => row.amount.minor)).toHaveLength(1);
  expect(state.rules).toEqual([]);
  expect(state.categories.map((row) => row.label)).toEqual(["Food", "Coffee"]);
  press("Delete Coffee");
  expect(screen.getByRole("dialog").textContent).toContain("It has a budget.");
  await pick("Move them to", "Ready to assign");
});

it("asks where a rule goes when that is all a category has", async () => {
  const f = await open(() => <CategoriesScreen />);
  await act(async () => {
    await saveRules(f.session, () =>
      ["fair", "zoo"].map((value) => ({
        id: value,
        match: "contains",
        value,
        category: f.id("Fun"),
      })),
    );
    await state.refresh();
  });
  press("Delete Fun");
  expect(screen.getByRole("dialog").textContent).toContain("It has 2 rules.");
  await pick("Move them to", "Nowhere: delete its rules");
});

it("keeps the category that makes the ones under it income", async () => {
  const f = await open(() => <CategoriesScreen />, {
    names: ["Income", "Salary", "Food"],
    paid: [["Pay", "2000", TODAY, "Salary"]],
  });
  await act(async () => {
    await saveCategories(f.session, (now) =>
      now.map((row) => (row.id === f.id("Salary") ? reparent(row, f.id("Income")) : row)),
    );
    await state.refresh();
  });
  press("Delete Income");
  const kept = screen.getByRole("dialog", { name: "Delete Income?" });
  expect(kept.textContent).toContain(
    "Salary counts as income because it is under Income. Delete or merge it first.",
  );
  expect(within(kept).queryByRole("button", { name: /delete/i })).toBeNull();
  press("Close", kept);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  press("Delete Salary");
  const dialog = screen.getByRole("dialog", { name: "Delete Salary?" });
  await pick("Move them to", "Food");
  expect(dialog.textContent).toContain(
    "Food isn't income, so what came in is set aside for Food instead of being ready to assign.",
  );
  await pick("Move them to", "Income");
  expect(dialog.textContent).not.toContain("isn't income");
  press("Move and delete", dialog);
  await screen.findByText("Merged “Salary” into “Income”");
  await settled();
  expect(state.transactions[0]?.category).toBe(f.id("Income"));
});

it("covers what it can when no one place has it all, and says what stays over", async () => {
  await open(() => <BudgetScreen />, {
    paid: [
      ["Pay", "100", "2026-12-01"],
      ["Bean There", "-60", "2026-12-02", "Coffee"],
    ],
    budget: { Coffee: 1000, Food: 3000, Fun: 5900 },
  });
  press("Cover Coffee");
  const dialog = await screen.findByRole("dialog", { name: "Cover Coffee" });
  const from = () => within(dialog).getByRole("combobox", { name: "From" }).textContent;
  const amount = () => within(dialog).getByRole("textbox") as HTMLInputElement;
  expect([from(), amount().value]).toEqual(["Fun · £59.00", "50.00"]);
  expect(dialog.textContent).not.toContain("still be");
  // What the form filled in follows the place it comes from.
  await pick("From", /^Food/);
  expect(amount().value).toBe("30.00");
  expect(dialog.textContent).toContain("Coffee will still be £20.00 over.");
  fireEvent.change(amount(), { target: { value: "12" } });
  expect(dialog.textContent).toContain("Coffee will still be £38.00 over.");
  await pick("From", /^Fun/);
  expect(amount().value).toBe("12");
});

it("starts covering from the place with most, when that isn't enough", async () => {
  await open(() => <BudgetScreen />, {
    paid: [
      ["Pay", "100", "2026-12-01"],
      ["Bean There", "-60", "2026-12-02", "Coffee"],
    ],
    budget: { Coffee: 1000, Food: 4000, Fun: 4999 },
  });
  press("Cover Coffee");
  const dialog = await screen.findByRole("dialog", { name: "Cover Coffee" });
  // It used to start from the 1p that is ready to assign, with £50 to move, and then refuse.
  expect(within(dialog).getByRole("combobox", { name: "From" }).textContent).toBe("Fun · £49.99");
  expect(dialog.textContent).toContain("Coffee will still be £0.01 over.");
  press("Move money", dialog);
  await screen.findByText("Moved £49.99 from Fun to Coffee");
  await settled();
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

it.each([
  "move",
  "assignment",
] as const)("refuses Undo after a category was cleared by %s and then merged", async (kind) => {
  const f = await open(() => <BudgetScreen />, {
    paid: [["Pay", "100", "2026-11-01"]],
    budget: { Food: -5000 },
  });
  await saveBudgetAssignments(
    f.session,
    "2026-11",
    [{ categoryId: f.id("Food"), amount: amountOf("GBP", 5000) }],
    [],
  );
  await act(() => state.refresh());
  if (kind === "move") {
    press("Move money");
    const dialog = await screen.findByRole("dialog", { name: "Move money" });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "50" } });
    await pick("To", /^Food/);
    press("Move money", dialog);
    await screen.findByText("Moved £50.00 from Ready to assign to Food");
  } else assign("Food", "0");
  await settled();
  const undo = screen.getByRole("button", {
    name: kind === "move" ? "Undo" : "Undo assignment for Food (GBP)",
  });
  await mergeCategory(f.session, f.id("Food"), f.id("Fun"));
  const after = await loadBudgetHistory(f.session);
  expect(after[1]).toEqual({ month: "2026-12", assignments: [] });
  fireEvent.click(undo);
  await settled();
  expect(await loadBudgetHistory(f.session)).toEqual(after);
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
  await focusedOn("Preview");
  press("Change columns");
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

const MONZO_HEADER =
  "Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency";
const SHOP = "tx-1,01/12/2026,12:00:00,Card payment,Corner shop,,Shopping,-5.25,GBP,-6.00,EUR";
const REVOLUT = `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
CARD_PAYMENT,Current,2026-12-01 10:00:00,2026-12-01 10:00:00,Orbit,-12.50,0.20,GBP,COMPLETED,987.30
TOPUP,Current,2026-12-02 09:00:00,2026-12-02 09:00:00,Top up,40.00,0.00,EUR,COMPLETED,40.00
CARD_PAYMENT,Current,2026-12-03 09:00:00,,Waiting,-1.00,0,GBP,PENDING,
`;
const nextButton = () => screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
/** Chooses a statement, and waits until it is read. */
async function choose(text: string, ready = true) {
  fireEvent.change(screen.getByLabelText("Statement file"), {
    target: { files: [new File([text], "s.csv", { type: "text/csv" })] },
  });
  await screen.findByText("s.csv · CSV ready");
  await waitFor(() => expect(nextButton().disabled).toBe(!ready));
}
const steps = () =>
  within(screen.getByRole("list", { name: "Import steps" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent?.replace(/^\d/, ""));
const shows = (text: string) => waitFor(() => expect(document.body.textContent).toContain(text));

it("imports a bank's own file without asking about columns", async () => {
  await open(() => <ImportScreen />);
  await choose(`${MONZO_HEADER}\n${SHOP}\n`);
  expect(steps()).toEqual(["Choose file", "Preview", "Import", "Done"]);
  press("Continue");
  await shows("1 of 1 transactions selected");
  expect(screen.queryByRole("button", { name: "Change columns" })).toBeNull();
  press("Import 1 transaction");
  await shows("Money now has -£5.25 in Main.");
  expect(state.transactions.map((row) => row.description)).toEqual(["Corner shop"]);
});

it("takes one account at a time from a file that covers several, and says what it left out", async () => {
  await open(() => <ImportScreen />);
  await choose(REVOLUT);
  expect(screen.getByRole("combobox", { name: "Rows to import" }).textContent).toContain(
    "Revolut Current GBP",
  );
  expect(document.body.textContent).toContain("This file covers 2 accounts");
  press("Continue");
  await shows("1 line was left out: pending, or without a date or an amount.");
  press("Back");
  await pick("Rows to import", /Revolut Current EUR/);
  press("Continue");
  // It used to come to nothing but a refusal once everything was filled in.
  await shows("These payments are in EUR and Main is in GBP.");
  expect(screen.queryByText("Statement preview")).toBeNull();
});

it("asks what a bank's dates and amounts mean before it goes on", async () => {
  await open(() => <ImportScreen />);
  await choose(
    "Buchungstag;Verwendungszweck;Betrag\n01/12/2026;Laden;-1.234\n02/12/2026;Markt;-2.345\n",
    false,
  );
  await pick("How are the dates written?", / is Dec 1, 2026/);
  await pick("How are the amounts written?", /1234/);
  await waitFor(() => expect(nextButton().disabled).toBe(false));
  press("Continue");
  await shows("2 of 2 transactions selected");
  press("Import 2 transactions");
  await shows("Money now has -£3,579.00 in Main.");
  expect(state.transactions.map((row) => row.postingTime.slice(0, 10)).sort()).toEqual([
    "2026-12-01",
    "2026-12-02",
  ]);
});

it("turns money in and out round in the preview, and remembers it for the account", async () => {
  const f = await open(() => <ImportScreen key="first" />);
  const card = (day: number, shop: string) =>
    `Date,Description,Amount\n2026-12-0${day},${shop},4.50\n`;
  await choose(card(1, "Coffee cart"));
  press("Continue");
  await shows("Read from the columns Date, Description and Amount.");
  const turn = () =>
    screen.getByRole("checkbox", {
      name: "Money in and money out are the wrong way round",
    }) as HTMLInputElement;
  expect(document.querySelector(".mon-preview-list")?.textContent).not.toContain("-£4.50");
  fireEvent.click(turn());
  await waitFor(() =>
    expect(document.querySelector(".mon-preview-list")?.textContent).toContain("-£4.50"),
  );
  expect(turn().checked).toBe(true);
  press("Import 1 transaction");
  await shows("Money now has -£4.50 in Main.");
  f.show(<ImportScreen key="second" />);
  await choose(card(2, "Kiosk"));
  press("Continue");
  await shows("1 of 1 transactions selected");
  expect(turn().checked).toBe(true);
  expect(document.querySelector(".mon-preview-list")?.textContent).toContain("-£4.50");
});

it("checks debit and credit when the amount is matched by hand", async () => {
  await open(() => <ImportScreen />);
  await choose(
    "Date,Description,How much?,Type\n2026-12-01,Market,15,Debit\n2026-12-02,Pay,3,Credit\n",
  );
  press("Continue");
  await screen.findByRole("heading", { name: "Map columns" });
  await pick("Amount column", "How much?");
  expect(
    screen.getByRole("combobox", { name: "Column that says debit or credit" }).textContent,
  ).toBe("Type");
  press("Preview transactions");
  await shows("2 of 2 transactions selected");
  expect(screen.getByRole("region", { name: "Selected totals" }).textContent).toContain(
    "Net change-£12.00",
  );
  expect(screen.getByRole("button", { name: "Import 2 transactions" }).matches(":disabled")).toBe(
    true,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Money in and out look right" }));
  press("Import 2 transactions");
  await shows("Money now has -£12.00 in Main.");
});

it("matches the columns once: next month's file goes straight to the preview", async () => {
  const f = await open(() => <ImportScreen key="first" />);
  const month = (day: string, shop: string) => `When,Seen at,Sum,Extra\n${day},${shop},-4,x\n`;
  await choose(month("2026-11-01", "Coffee cart"));
  press("Continue");
  await screen.findByRole("heading", { name: "Map columns" });
  await pick("Description / payee column", "Seen at");
  await pick("Amount column", "Sum");
  press("Preview transactions");
  await shows("1 of 1 transactions selected");
  press("Import 1 transaction");
  await shows("Money now has -£4.00 in Main.");
  f.show(<ImportScreen key="second" />);
  await choose(month("2026-12-01", "Kiosk"));
  expect(steps()).not.toContain("Map columns");
  press("Continue");
  await shows("Read from the columns When, Seen at and Sum.");
});

it("makes a category that is missing in the preview, without starting the import again", async () => {
  await open(() => <ImportScreen />);
  await choose("Date,Description,Amount\n2026-12-01,Vet,-40\n");
  press("Continue");
  await shows("1 of 1 transactions selected");
  await pick("Category for Vet, row 1", "New category…");
  const name = await screen.findByRole("textbox", {
    name: /^Category for Vet, row 1: ?New category$/,
  });
  await waitFor(() => expect(document.activeElement).toBe(name));
  fireEvent.change(name, { target: { value: "Pets" } });
  fireEvent.keyDown(name, { key: "Enter" });
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Category for Vet, row 1" }).textContent).toBe(
      "Pets",
    ),
  );
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Category for Vet, row 1" }),
    ),
  );
  press("Import 1 transaction");
  await shows("Money now has -£40.00 in Main.");
  const pets = state.categories.find((row) => row.label === "Pets");
  expect(state.transactions[0]?.category).toBe(pets?.id);
});

/** Holds what the pod is asked for, from when it is told to until it is let go. */
function held(session: PodSession) {
  const fetch = session.fetch;
  let waiting: (() => void)[] | undefined;
  let down = false;
  Object.assign(session, {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      if (down) throw new TypeError("Failed to fetch");
      if (waiting) await new Promise<void>((go) => waiting?.push(go));
      return fetch(input, init);
    },
  });
  return {
    hold: () => {
      waiting = [];
    },
    held: () => waiting?.length ?? 0,
    release: () => {
      const all = waiting ?? [];
      waiting = undefined;
      for (const go of all) go();
    },
    lose: (lost: boolean) => {
      down = lost;
    },
  };
}
const SIMPLE = "Date,Description,Amount\n2026-12-01,Vet,-40\n2026-12-02,Kiosk,-2\n";

it("reads the file for the new account when the account is changed while it is read", async () => {
  const f = await open(() => <ImportScreen />);
  await act(async () => {
    await createAccount(f.session, "second", {
      name: "Second",
      type: "savings",
      currency: "GBP",
      openingBalance: "0",
      date: "2026-01-01",
    });
    await state.refresh();
  });
  const pod = held(f.session);
  pod.hold();
  fireEvent.change(screen.getByLabelText("Statement file"), {
    target: { files: [new File([SIMPLE], "s.csv", { type: "text/csv" })] },
  });
  await screen.findByRole("status", { name: "Reading statement" });
  await waitFor(() => expect(pod.held() + document.body.innerHTML.length).toBeGreaterThan(0));
  await pick("Import into account", "Second · GBP");
  pod.release();
  // It used to be dropped without a word.
  await screen.findByText("s.csv · CSV ready");
  await waitFor(() => expect(nextButton().disabled).toBe(false));
  press("Continue");
  await shows("Review categories before importing into Second.");
});

it("keeps what was settled in the preview, and the focus, when money is turned round", async () => {
  const f = await open(() => <ImportScreen />);
  await choose(SIMPLE);
  press("Continue");
  await shows("2 of 2 transactions selected");
  fireEvent.click(screen.getByRole("checkbox", { name: "Include Kiosk, row 2" }));
  await pick("Category for Vet, row 1", "Food");
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Category for Vet, row 1" }),
    ),
  );
  let asked = 0;
  const fetch = f.session.fetch;
  Object.assign(f.session, {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      asked++;
      return fetch(input, init);
    },
  });
  const turn = screen.getByRole("checkbox", { name: /the wrong way round$/ });
  turn.focus();
  fireEvent.click(turn);
  // The rows used to go while it worked, and the keyboard was left nowhere.
  expect(document.body.textContent).toContain("1 of 2 transactions selected");
  await waitFor(() =>
    expect(document.querySelector(".mon-preview-list")?.textContent).toContain("+£40.00"),
  );
  expect(document.activeElement).toBe(turn);
  expect(document.body.textContent).toContain("1 of 2 transactions selected");
  expect(screen.getByRole("combobox", { name: "Category for Vet, row 1" }).textContent).toBe(
    "Food",
  );
  expect(asked).toBe(0);
});

it("counts what is settled while money is being turned round", async () => {
  await open(() => <ImportScreen />);
  await choose(SIMPLE);
  press("Continue");
  await shows("2 of 2 transactions selected");
  fireEvent.click(screen.getByRole("checkbox", { name: /the wrong way round$/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Include Kiosk, row 2" }));
  await waitFor(() =>
    expect(document.querySelector(".mon-preview-list")?.textContent).toContain("+£40.00"),
  );
  expect(document.body.textContent).toContain("1 of 2 transactions selected");
});

it("says that it can't tell money in from money out, and takes a column away for good", async () => {
  await open(() => <ImportScreen />);
  await choose(
    "Date,Description,Amount,Type\n2026-12-01,Shop,5,Debit\n2026-12-02,Pay,100,Credit\n2026-12-03,Bank,2,Fee\n",
  );
  press("Continue");
  await screen.findByRole("heading", { name: "Map columns" });
  await shows("“Type” may say which payments are money in");
  press("Back");
  await choose("Date,Description,Amount,Card\n2026-12-01,Refund,5,Debit\n");
  press("Continue");
  await shows("“Card” may say which payments are money in");
  press("Preview transactions");
  await shows("Read from the columns Date, Description, Amount and Card.");
  expect(document.querySelector(".mon-preview-list")?.textContent).toContain("-£5.00");
  press("Change columns");
  await pick("Column that says debit or credit", "Not mapped");
  press("Preview transactions");
  await shows("Read from the columns Date, Description and Amount.");
  expect(document.querySelector(".mon-preview-list")?.textContent).toContain("+£5.00");
});

it("says how to turn a card statement round that counts spending as positive", async () => {
  await open(() => <ImportScreen />);
  await choose(
    "Date,Description,Amount\n2026-12-01,Shop,5.00\n2026-12-02,Kiosk,6.00\n2026-12-03,Payment received,-100.00\n",
  );
  press("Continue");
  await shows("2 rows come in as money received");
  fireEvent.click(screen.getByRole("checkbox", { name: /the wrong way round$/ }));
  await waitFor(() =>
    expect(document.querySelector(".mon-preview-list")?.textContent).toContain("+£100.00"),
  );
  expect(document.body.textContent).not.toContain("come in as money received");
});

it("tries again after a lost connection, and doesn't keep what was read for another account", async () => {
  const f = await open(() => <ImportScreen />);
  const pod = held(f.session);
  await choose(SIMPLE);
  pod.lose(true);
  press("Continue");
  await shows("Money couldn't reach your pod. Check your connection and try again.");
  pod.lose(false);
  press("Retry");
  await shows("2 of 2 transactions selected");
  press("Back");
  pod.lose(true);
  fireEvent.change(screen.getByLabelText("Statement file"), {
    target: { files: [new File([`${MONZO_HEADER}\n${SHOP}\n`], "t.csv", { type: "text/csv" })] },
  });
  await shows("Money couldn't reach your pod.");
  expect(nextButton().disabled).toBe(true);
  pod.lose(false);
  press("Retry");
  await screen.findByText("t.csv · CSV ready");
});

it("asks which account of a file is meant when none is called as the one chosen", async () => {
  await open(() => <ImportScreen />);
  await choose(
    "Date,Memo,Payee name,Amount,Account\n2026-12-01,x,Shop,-5.00,Joint\n2026-12-02,x,Kiosk,-6.00,Holiday\n",
    false,
  );
  // The first one's payments used to be taken.
  await pick("Rows to import", /^Holiday/);
  await waitFor(() => expect(nextButton().disabled).toBe(false));
  press("Continue");
  await shows("1 of 1 transactions selected");
  expect(document.querySelector(".mon-preview-list")?.textContent).toContain("-£6.00");
});

it("doesn't let go of a new category that is being saved, on Escape", async () => {
  const f = await open(() => <ImportScreen />);
  await choose(SIMPLE);
  press("Continue");
  await shows("2 of 2 transactions selected");
  await pick("Category for Vet, row 1", "New category…");
  const name = await screen.findByRole("textbox", { name: /New category$/ });
  fireEvent.change(name, { target: { value: "Pets" } });
  const pod = held(f.session);
  pod.hold();
  fireEvent.keyDown(name, { key: "Enter" });
  await waitFor(() => expect(pod.held()).toBeGreaterThan(0));
  fireEvent.keyDown(name, { key: "Escape" });
  // It used to close, and then to replace whatever was chosen meanwhile.
  expect(screen.getByRole("textbox", { name: /New category$/ })).toBeTruthy();
  pod.release();
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Category for Vet, row 1" }).textContent).toBe(
      "Pets",
    ),
  );
});

it("shows every transaction for a link without the filters that the page came with", async () => {
  navigation.query = "q=Bean";
  const f = await open(() => <TransactionsScreen />, {
    paid: [
      ["Bean There", "-3"],
      ["Kiosk", "-5"],
    ],
  });
  await waitFor(() => expect(screen.queryByText("Kiosk")).toBeNull());
  navigation.query = "";
  f.show(<TransactionsScreen />);
  // The search used to stay, as if the payments had gone.
  expect(await screen.findByText("Kiosk")).toBeTruthy();
});

it("keeps an account's filters in its address, and starts again for a link with others", async () => {
  window.history.replaceState(null, "", "/money");
  const f = await open((id) => <LedgerScreen accountId={id} />, {
    paid: [
      ["Bean There", "-3", TODAY, "Coffee"],
      ["Kiosk", "-5"],
    ],
  });
  await pick("Category", "Coffee");
  await waitFor(() => expect(window.location.search).toContain("category="));
  expect(screen.queryByText("Kiosk")).toBeNull();
  // As after a reload or Back.
  navigation.query = window.location.search.slice(1);
  cleanup();
  render(
    <MoneyProvider session={f.session}>
      <Probe />
      <AddTransactionProvider>
        <Ready>
          <LedgerScreen accountId={f.account.id} />
        </Ready>
      </AddTransactionProvider>
    </MoneyProvider>,
  );
  await screen.findByRole("combobox", { name: "Category" });
  expect(screen.getByRole("combobox", { name: "Category" }).textContent).toContain("Coffee");
  expect(screen.queryByText("Kiosk")).toBeNull();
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

it("doesn't compare with a time it has no records of", async () => {
  await open(() => <ReportsScreen />, {
    paid: [
      ["Shop", "-50", "2026-06-02", "Food"],
      ["Pay", "100", "2026-06-10"],
    ],
  });
  fireEvent.click(screen.getByRole("radio", { name: "This year" }));
  const page = () => document.body.textContent;
  // It used to say that nothing was spent then, and that spending was £0.00.
  expect(page()).toContain(
    `Money has no records from the same days last year. They start on ${dateText("2026-06-02")}.`,
  );
  expect(page()).not.toMatch(/None in|Was |more than/);
  fireEvent.click(screen.getByRole("radio", { name: "Last month" }));
  expect(page()).not.toContain("Money has no records");
});

it("says so when its records start partway through the time before", async () => {
  await open(() => <ReportsScreen />, {
    paid: [
      ["Shop", "-50", "2026-11-12", "Food"],
      ["Shop", "-70", "2026-12-12", "Food"],
      ["Fair", "-7", "2026-12-12", "Fun"],
    ],
  });
  const page = () => document.body.textContent;
  expect(page()).toContain(
    `Money's records start on ${dateText("2026-11-12")}, partway through the same days last month.`,
  );
  expect(page()).not.toMatch(/None in|£20\.00 more|Up /);
  expect(screen.getByRole("region", { name: "Spending" }).textContent).toContain(
    "Was £50.00 in the part with records",
  );
});

it("doesn't say on Overview that nothing was spent before its records start", async () => {
  await open(() => <OverviewScreen />, { paid: [["Shop", "-50", "2026-12-02", "Food"]] });
  const went = screen.getByRole("region", { name: "Where it went" });
  expect(went.textContent).toContain("Food");
  expect(went.textContent).not.toContain("None by");
});

it.each([
  [
    "2026-11-12",
    `Money's records start on ${dateText("2026-11-12")}, partway through the same days last month.`,
  ],
  [
    "2026-11-27",
    `Money has no records from the same days last month. They start on ${dateText("2026-11-27")}.`,
  ],
  ["2026-12-02", "Nothing recorded in November to compare with yet."],
] as const)("compares no spending with a November that starts on %s", async (first, says) => {
  // It used to say "£20.00 more than this point in November".
  await open(() => <OverviewScreen />, {
    paid: [
      ["Shop", "-30", first, "Food"],
      ["Shop", "-50", "2026-12-03", "Food"],
    ],
  });
  const spent = screen.getByRole("region", { name: "Spent in December" });
  expect(spent.textContent).toContain(says);
  expect(spent.textContent).not.toContain("this point");
  // The chart has no line for it either, and the categories below say as little.
  expect(spent.querySelector(".mon-line-before")).toBeNull();
  expect(screen.getByRole("region", { name: "Where it went" }).textContent).not.toContain("point");
});

it("compares with last month on Overview once all of it is recorded", async () => {
  await open(() => <OverviewScreen />, {
    paid: [
      ["Shop", "-30", "2026-11-05", "Food"],
      ["Shop", "-50", "2026-12-03", "Food"],
    ],
  });
  const text = (name: string) => screen.getByRole("region", { name }).textContent;
  expect(text("Spent in December")).toContain("£20.00 more than this point in November");
  expect(text("Where it went")).toContain("£20.00 more than this point in November");
});

it("adds up what bills will cost at the price it says they went up to", async () => {
  await open(() => <RecurringScreen />, {
    paid: ["06", "07", "08", "09", "10", "11", "12"].map(
      (month) => ["Gym", month === "12" ? "-28" : "-20", `2026-${month}-03`] as const,
    ),
  });
  const row = screen.getByRole("link", { name: "Gym" }).closest("li");
  expect(row?.textContent).toContain("Up £8.00, from £20.00 to £28.00");
  expect(row?.textContent).toContain("-£28.00");
  expect(screen.getByText(/^Bills in the next 30 days: £28\.00/)).toBeTruthy();
});

it("says what a bill counts as while one lower payment hasn't been repeated", async () => {
  await open(() => <RecurringScreen />, {
    paid: ["08", "09", "10", "11", "12"].map(
      (month) => ["Gym", month === "12" ? "-12" : "-20", `2026-${month}-03`] as const,
    ),
  });
  const row = screen.getByRole("link", { name: "Gym" }).closest("li");
  expect(row?.textContent).toContain("Down £8.00, from £20.00 to £12.00");
  expect(row?.textContent).toContain("Counted as £20.00 until it repeats.");
  expect(screen.getByText(/^Bills in the next 30 days: £20\.00/)).toBeTruthy();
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

it("offers to put an account back until it works when the signal goes during its delete", async () => {
  const f = await open((id) => <LedgerScreen accountId={id} />);
  const send = f.session.fetch;
  let lost = false;
  vi.spyOn(f.session, "fetch").mockImplementation(async (input, init) => {
    if (lost) throw new TypeError("Failed to fetch");
    const response = await send(input, init);
    if (init?.method === "DELETE") lost = true;
    return response;
  });
  press("Rename account");
  press("Delete account");
  await screen.findByText(ACCOUNT_NOT_CHECKED);
  // Still no signal: the way back stays.
  fireEvent.click(await screen.findByRole("button", { name: "Put it back" }));
  const again = await screen.findByRole("button", { name: "Try again" });
  lost = false;
  fireEvent.click(again);
  await waitFor(() => expect(state.accounts.map((row) => row.label)).toEqual(["Main"]));
  expect((await storeOf(f.session).accounts()).map((row) => row.label)).toEqual(["Main"]);
});

it("offers no Undo for an account that was already gone", async () => {
  const f = await open((id) => <LedgerScreen accountId={id} />);
  press("Rename account");
  await deleteAccount(f.session, f.account.id);
  press("Delete account");
  await screen.findByText("“Main” was already deleted");
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(state.accounts).toHaveLength(0);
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
it("waits for a direction on a card payment, and resets the answer for a new file", async () => {
  await open(() => <ImportScreen />);
  const payment = (day: string) => `Date,Description,Amount\n${day},Payment,-100.00\n`;
  await choose(payment("2026-10-12"));
  press("Continue");
  await shows("1 row comes in as money out");
  const start = () =>
    screen.getByRole<HTMLButtonElement>("button", { name: "Import 1 transaction" });
  expect(start().disabled).toBe(true);
  const keep = () => screen.getByRole("checkbox", { name: "Money in and out look right" });
  fireEvent.click(keep());
  expect(start().disabled).toBe(false);
  press("Back");
  await choose(payment("2026-11-13"));
  press("Continue");
  await shows("1 row comes in as money out");
  expect(start().disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /the wrong way round$/ }));
  await waitFor(() =>
    expect(document.querySelector(".mon-preview-list")?.textContent).toContain("+£100.00"),
  );
  expect(start().disabled).toBe(false);
  press("Import 1 transaction");
  await shows("1 transaction added to Main");
  expect(state.transactions.map(({ amount }) => amount)).toEqual(["100"]);
});
it("shows what a target needs, sets aside only what is ready, and offers Undo", async () => {
  await open(() => <BudgetScreen />, { paid: [["Pay", "35"]], budget: { Food: 500 } });
  const launch = screen.getByRole("button", { name: "Set target for Food (GBP)" });
  launch.focus();
  fireEvent.click(launch);
  const dialog = screen.getByRole("dialog", { name: "Target for Food" });
  const amount = within(dialog).getByLabelText("Target amount (GBP)");
  expect(document.activeElement).toBe(amount);
  fireEvent.change(amount, { target: { value: "180" } });
  fireEvent.click(within(dialog).getByRole("radio", { name: "By a date" }));
  const due = within(dialog).getByLabelText("Target date");
  fireEvent.change(due, { target: { value: "2026-11-30" } });
  press("Save target", dialog);
  expect(within(dialog).getByRole("alert").textContent).toContain("Choose a date");
  expect(document.activeElement).toBe(due);
  fireEvent.change(due, { target: { value: "2027-02-01" } });
  expect(dialog.textContent).toContain("£55.00 needed this month");
  press("Save target", dialog);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByText("£55.00 needed this month")).toBeTruthy();
  expect(state.targets).toHaveLength(1);
  const action = screen.getByRole("button", { name: "Set aside £30.00 for Food" });
  action.focus();
  fireEvent.click(action);
  await screen.findByText("Set aside £30.00 for Food");
  expect(screen.getByText("£25.00 needed this month")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Set aside/ })).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Edit target for Food (GBP)" }),
  );
  expect(state.budgets[0]?.assignments[0]?.amount.minor).toBe(3500);
  press("Undo");
  await waitFor(() => expect(state.budgets[0]?.assignments[0]?.amount.minor).toBe(500));
  expect(state.targets).toHaveLength(1);
});

it.each([
  true,
  false,
])("explains a competing reservation without a success toast (can restore = %s)", async (restore) => {
  const f = await open(() => <BudgetScreen />, { paid: [["Pay", "100"]] });
  const other = { ...f.session };
  await saveTarget(
    other,
    {
      categoryId: f.id("Food"),
      amount: amountOf("GBP", 10000),
      start: "2026-12",
      repeat: "P1M",
    },
    undefined,
  );
  await act(() => state.refresh());
  let reserved = false;
  const race: typeof other.fetch = async (input, init) => {
    if (!String(input).endsWith("budgets/2026-12.ttl") || init?.method !== "PUT")
      return other.fetch(input, init);
    if (reserved) return restore ? other.fetch(input, init) : new Response(null, { status: 403 });
    const response = await other.fetch(input, init);
    reserved = true;
    await saveBudgetAssignments(
      other,
      "2027-01",
      [{ categoryId: f.id("Fun"), amount: amountOf("GBP", 10000) }],
      [],
    );
    return response;
  };
  Object.assign(f.session, { fetch: race });
  press("Set aside £100.00 for Food");
  await shows(restore ? "The amount was put back" : "Couldn't confirm the amount set aside");
  await settled();
  expect(screen.queryByText("Set aside £100.00 for Food")).toBeNull();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  const history = await loadBudgetHistory(other);
  expect(history.map((file) => file.assignments[0]?.amount.minor)).toEqual([
    restore ? 0 : 10000,
    10000,
  ]);
});

it("keeps a target draft after validation, discard and failed writes, and hides unavailable targets", async () => {
  const f = await open(() => <BudgetScreen />, { paid: [["Pay", "25"]] });
  const { fetch } = f.session;
  let deny = true;
  const limited: typeof fetch = (input, init) =>
    deny && String(input).endsWith("budgets/targets.ttl")
      ? Promise.resolve(new Response(null, { status: 403 }))
      : fetch(input, init);
  Object.assign(f.session, { fetch: limited });
  press("Set target for Food (GBP)");
  const dialog = screen.getByRole("dialog", { name: "Target for Food" });
  const amount = within(dialog).getByLabelText<HTMLInputElement>("Target amount (GBP)");
  fireEvent.change(amount, { target: { value: "0" } });
  press("Save target", dialog);
  expect(within(dialog).getByRole("alert").textContent).toContain("above zero");
  fireEvent.change(amount, { target: { value: "240" } });
  fireEvent.click(within(dialog).getByRole("radio", { name: "Yearly" }));
  expect(dialog.textContent).toContain("£20.00 needed this month");
  fireEvent.keyDown(document, { key: "Escape" });
  await screen.findByText("Discard your changes?");
  press("Keep editing");
  expect(amount.value).toBe("240");
  press("Save target", dialog);
  await shows("Couldn't save the target.");
  expect(amount.value).toBe("240");
  expect(state.targets).toEqual([]);
  deny = false;
  press("Save target", dialog);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(state.targets?.[0]?.repeat).toBe("P1Y");
  expect(screen.getByRole("button", { name: "Set aside £20.00 for Food" })).toBeTruthy();
  deny = true;
  await act(() => state.refresh());
  await shows("Couldn't read your targets");
  expect(screen.queryByRole("button", { name: /^(Set target|Set aside|Edit target)/ })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Assigned to Food (GBP)" })).toBeTruthy();
});

it("updates a monthly target and removes it without changing assignments, with Undo", async () => {
  await open(() => <BudgetScreen />, { paid: [["Pay", "25"]], budget: { Coffee: 200 } });
  press("Set target for Coffee (GBP)");
  const amount = () => screen.getByLabelText<HTMLInputElement>("Target amount (GBP)");
  fireEvent.change(amount(), { target: { value: "18" } });
  press("Save target");
  await screen.findByText("£16.00 needed this month");
  press("Edit target for Coffee (GBP)");
  expect(amount().value).toBe("18.00");
  fireEvent.change(amount(), { target: { value: "15" } });
  press("Save target");
  await screen.findByText("£13.00 needed this month");
  press("Edit target for Coffee (GBP)");
  press("Remove target");
  await screen.findByText("Removed the target for Coffee");
  expect(state.targets).toEqual([]);
  expect(state.budgets[0]?.assignments[0]?.amount.minor).toBe(200);
  press("Undo");
  await waitFor(() => expect(state.targets?.[0]?.amount.minor).toBe(1500));
  await settled();
});
it("saves an expense from just the amount, preserves a note and still asks who sent income", async () => {
  await open(() => <TransactionsScreen />);
  press("Add transaction");
  const sheet = screen.getByRole("dialog", { name: "Add transaction" });
  const amount = () => within(sheet).getByLabelText("Amount (GBP)");
  fireEvent.change(amount(), { target: { value: "3.20" } });
  press("Save and add another", sheet);
  await waitFor(() => expect(state.transactions).toHaveLength(1));
  expect(state.transactions[0]).toMatchObject({ description: "Expense", amount: "-3.20" });
  fireEvent.change(amount(), { target: { value: "5" } });
  fireEvent.change(within(sheet).getByLabelText("Note (optional)"), {
    target: { value: "Coins for the meter" },
  });
  fireEvent.click(within(sheet).getByRole("radio", { name: "Received" }));
  press("Add transaction", sheet);
  await shows("Enter who it came from");
  expect(state.transactions).toHaveLength(1);
  fireEvent.click(within(sheet).getByRole("radio", { name: "Spent" }));
  press("Add transaction", sheet);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(state.transactions).toHaveLength(2);
  expect(state.transactions.find(({ amount }) => amount === "-5")?.description).toBe(
    "Expense\nCoins for the meter",
  );
});

it("doesn't offer to group unnamed expenses when one is filed", async () => {
  await open(() => <TransactionsScreen />, {
    paid: [
      ["Expense", "-3"],
      ["Expense", "-8"],
    ],
  });
  fireEvent.click(
    screen.getAllByRole("button", { name: "Category for Expense: none" })[0] as HTMLElement,
  );
  const picker = screen.getByRole("dialog", { name: "Choose a category" });
  press("Food", picker);
  await settled();
  expect(screen.queryByRole("button", { name: "File 1 more" })).toBeNull();
  expect(screen.queryByRole("button", { name: "File Expense under Food" })).toBeNull();
  expect(state.transactions.filter((row) => row.category)).toHaveLength(1);
});
it("puts a dirty shortcut expense on the Back stack even when nothing was pressed on the page", async () => {
  let back: (() => void) | undefined;
  const closed = vi.fn();
  await open(() => (
    <BackLayerProvider
      value={(close, { always }) => {
        if (!always) return;
        back = close;
        return () => {
          back = undefined;
        };
      }}
    >
      <TransactionDialog open onOpenChange={closed} />
    </BackLayerProvider>
  ));
  expect(back).toBeUndefined();
  const amount = screen.getByLabelText<HTMLInputElement>("Amount (GBP)");
  fireEvent.change(amount, { target: { value: "3.20" } });
  expect(back).toBeTypeOf("function");
  act(() => back?.());
  await screen.findByRole("alertdialog", { name: "Discard this transaction?" });
  press("Keep editing");
  expect(amount.value).toBe("3.20");
  expect(closed).not.toHaveBeenCalled();
  act(() => back?.());
  press("Discard");
  expect(closed).toHaveBeenCalledWith(false);
});
it("keeps both categories and the amount when a budget move fails, then saves once on retry", async () => {
  const f = await open(() => <BudgetScreen />, { paid: [["Pay", "100"]], budget: { Food: 4000 } });
  const { fetch } = f.session;
  let block = true;
  const intercept: typeof fetch = (input, init) =>
    block && String(input).endsWith("budgets/2026-12.ttl") && init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: 503 }))
      : fetch(input, init);
  Object.assign(f.session, { fetch: intercept });
  press("Move money");
  const dialog = screen.getByRole("dialog", { name: "Move money" });
  const amount = within(dialog).getByLabelText<HTMLInputElement>("Amount (GBP)");
  fireEvent.change(amount, { target: { value: "15.53" } });
  await pick("From", /^Food/);
  await pick("To", /^Fun/);
  press("Move money", dialog);
  await settled();
  expect(dialog.isConnected).toBe(true);
  expect(amount.value).toBe("15.53");
  expect(within(dialog).getByRole("combobox", { name: "From" }).textContent).toContain("Food");
  expect(within(dialog).getByRole("combobox", { name: "To" }).textContent).toContain("Fun");
  expect(within(dialog).getByRole("alert").textContent).toContain("Couldn't move");
  expect(state.budgets[0]?.assignments[0]?.amount.minor).toBe(4000);
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  await screen.findByRole("alertdialog");
  press("Keep editing");
  block = false;
  press("Move money", dialog);
  await screen.findByText("Moved £15.53 from Food to Fun");
  await settled();
  expect(dialog.isConnected).toBe(false);
  expect(state.budgets[0]?.assignments.map((row) => row.amount.minor).sort()).toEqual([1553, 2447]);
});

it("asks before discarding a typed category name", async () => {
  await open(() => <CategoriesScreen />);
  press("Add category");
  const name = screen.getByLabelText<HTMLInputElement>("Category name");
  fireEvent.change(name, { target: { value: "Train pass" } });
  fireEvent.keyDown(document, { key: "Escape" });
  await screen.findByRole("alertdialog");
  press("Keep editing");
  expect(name.value).toBe("Train pass");
  press("Create category");
  await waitFor(() => expect(state.categories.some((c) => c.label === "Train pass")).toBe(true));
  await settled();
});

it("keeps a new account name on Escape in Rename", async () => {
  await open((id) => <LedgerScreen accountId={id} />, { paid: [["Shop", "-3"]] });
  press("Rename account");
  const field = screen.getByLabelText<HTMLInputElement>("Account name");
  fireEvent.change(field, { target: { value: "Everyday" } });
  fireEvent.keyDown(document, { key: "Escape" });
  await screen.findByRole("alertdialog");
  press("Keep editing");
  expect(field.value).toBe("Everyday");
  press("Save name");
  await settled();
  expect(state.accounts[0]?.label).toBe("Everyday");
});
it("can refresh the saved target from an open draft after an interrupted read", async () => {
  const f = await open(() => <BudgetScreen />, { paid: [["Pay", "35"]] });
  press("Set target for Food (GBP)");
  const amount = () => screen.getByLabelText<HTMLInputElement>("Target amount (GBP)");
  fireEvent.change(amount(), { target: { value: "12" } });
  press("Save target");
  await screen.findByRole("button", { name: "Edit target for Food (GBP)" });
  press("Edit target for Food (GBP)");
  const dialog = screen.getByRole("dialog");
  fireEvent.change(amount(), { target: { value: "17" } });
  const { fetch } = f.session;
  const limited: typeof fetch = (input, init) =>
    String(input).endsWith("budgets/targets.ttl")
      ? Promise.resolve(new Response(null, { status: 403 }))
      : fetch(input, init);
  Object.assign(f.session, { fetch: limited });
  await act(() => state.refresh());
  expect(within(dialog).getByRole("button", { name: "Save target" }).hasAttribute("disabled")).toBe(
    true,
  );
  Object.assign(f.session, { fetch });
  press("Retry targets", dialog);
  await waitFor(() =>
    expect(
      within(dialog).getByRole("button", { name: "Save target" }).hasAttribute("disabled"),
    ).toBe(false),
  );
  expect(amount().value).toBe("17");
  press("Save target", dialog);
  await waitFor(() => expect(state.targets?.[0]?.amount.minor).toBe(1700));
});
it("starts a budget with common categories and records income without leaving the budget", async () => {
  await open(() => <BudgetScreen />, { names: [] });
  expect(screen.getByRole("link", { name: "Add categories" }).getAttribute("href")).toBe(
    "/money/categories",
  );
  press("Add common categories");
  const groceries = await screen.findByRole("textbox", { name: "Assigned to Groceries (GBP)" });
  await waitFor(() => expect(state.saving).toBe(false));
  expect(screen.queryByRole("button", { name: "Add common categories" })).toBeNull();
  expect(document.body.textContent).toContain("Opening balances");
  expect(screen.getByRole("link", { name: "Import a statement" }).getAttribute("href")).toBe(
    "/money/import",
  );
  press("Record income");
  const dialog = screen.getByRole("dialog", { name: "Add transaction" });
  expect(within(dialog).getByRole<HTMLInputElement>("radio", { name: "Received" }).checked).toBe(
    true,
  );
  fireEvent.change(within(dialog).getByLabelText("Amount (GBP)"), { target: { value: "120" } });
  fireEvent.change(within(dialog).getByRole("combobox", { name: "Received from" }), {
    target: { value: "Pay" },
  });
  press("Add transaction", dialog);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.querySelector(".mon-budget-ready")?.textContent).toContain("£120.00");
  expect(screen.queryByRole("button", { name: "Record income" })).toBeNull();
  press("Set an amount");
  expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Assigned to /);
  expect(groceries.isConnected).toBe(true);
});

it("shows the exact money in, money out and net change of selected statement rows", async () => {
  await open(() => <ImportScreen />);
  await choose(
    "Date,Description,Amount\n2026-12-02,Station,-12.75\n2026-12-03,Pay,205.5\n2026-12-04,Snacks,-0.15\n",
  );
  press("Continue");
  await shows("3 of 3 transactions selected");
  const summary = () => screen.getByRole("region", { name: "Selected totals" }).textContent;
  expect(summary()).toContain("Money in£205.50");
  expect(summary()).toContain("Money out£12.90");
  expect(summary()).toContain("Net change+£192.60");
  fireEvent.click(screen.getByLabelText("Include Station, row 1"));
  expect(summary()).toContain("Money out£0.15");
  expect(summary()).toContain("Net change+£205.35");
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Money in and money out are the wrong way round" }),
  );
  await waitFor(() => expect(summary()).toContain("Net change-£205.35"));
  expect(summary()).toContain("Money out£205.50");
  expect(summary()).toContain("Money in£0.15");
  fireEvent.click(screen.getByLabelText("Include Pay, row 2"));
  fireEvent.click(screen.getByLabelText("Include Snacks, row 3"));
  expect(summary()).toContain("Net change£0.00");
});

it("counts a possible duplicate in the preview totals only when explicitly selected", async () => {
  const f = await open(() => <ImportScreen key="one" />);
  const csv = `${MONZO_HEADER}\n${SHOP}\n`;
  await choose(csv);
  press("Continue");
  await shows("1 of 1 transactions selected");
  press("Import 1 transaction");
  await shows("Money now has -£5.25 in Main.");
  f.show(<ImportScreen key="two" />);
  await choose(
    csv +
      SHOP.replace("tx-1", "tx-2")
        .replace("Corner shop", "Different shop")
        .replace("-5.25", "-9.50") +
      "\n",
  );
  press("Continue");
  await shows("1 of 2 transactions selected");
  const summary = () => screen.getByRole("region", { name: "Selected totals" }).textContent;
  expect(summary()).toContain("Money out£9.50");
  fireEvent.click(screen.getByLabelText("Include Corner shop, row 1"));
  expect(summary()).toContain("Money out£14.75");
});
it("shows the amount set aside twice after reconnecting and lets the person put it back", async () => {
  navigation.query = "m=2027-01";
  const f = await open(() => <BudgetScreen />, {
    paid: [["Pay", "100"]],
    budget: { Food: 10000 },
  });
  const jan = { categoryId: f.id("Fun"), amount: amountOf("GBP", 10000) };
  await saveBudgetAssignments(f.session, "2027-01", [jan], []);
  await act(() => state.refresh());
  const ready = () => document.querySelector(".mon-budget-ready")?.textContent;
  expect(ready()).toContain("Over-assigned by £100.00");
  expect(ready()).toContain("put money back");
  fireEvent.click(screen.getByText("Review 1 category"));
  const review = screen.getByRole("button", { name: "Review Fun (GBP)" });
  expect(review.textContent).toContain("£100.00 assigned");
  fireEvent.click(review);
  const field = screen.getByRole("textbox", { name: "Assigned to Fun (GBP)" });
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: "0" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await settled();
  expect(ready()).not.toContain("Over-assigned");
  expect(ready()).toContain("Ready to assign£0.00");
  expect(
    (await loadBudgetHistory(f.session)).map(({ assignments }) => assignments[0]?.amount.minor),
  ).toEqual([10000, 0]);
});

it("reviews overspending and unfunded targets together, without double-counting a category", async () => {
  await open(() => <BudgetScreen />, {
    paid: [
      ["Pay", "200"],
      ["Lunch", "-25", TODAY, "Food"],
    ],
    budget: { Food: 1000, Coffee: 500 },
  });
  const addTarget = async (name: string, total: string) => {
    press(`Set target for ${name} (GBP)`);
    fireEvent.change(screen.getByLabelText("Target amount (GBP)"), { target: { value: total } });
    press("Save target");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  await addTarget("Food", "50");
  await addTarget("Coffee", "20");
  await addTarget("Fun", "2");
  const details = screen.getByText("Review 3 categories");
  fireEvent.click(details);
  const category = screen.getByRole("button", { name: "Review Food (GBP)" });
  expect(category.textContent).toContain("£15.00 over");
  expect(category.textContent).toContain("£40.00 to target");
  fireEvent.click(category);
  const amount = screen.getByRole("textbox", { name: "Assigned to Food (GBP)" });
  expect(document.activeElement).toBe(amount);
  fireEvent.change(amount, { target: { value: "50" } });
  fireEvent.keyDown(amount, { key: "Enter" });
  await settled();
  await screen.findByText("Review 2 categories");
  expect(screen.queryByRole("button", { name: "Review Food (GBP)" })).toBeNull();
  expect(screen.getByRole("button", { name: "Review Coffee (GBP)" }).textContent).toContain(
    "£15.00 to target",
  );
});

it("opens just the unassigned spending covered by the selected budget, including earlier months", async () => {
  const f = await open(() => <BudgetScreen />, {
    paid: [
      ["Before", "-3", "2026-10-31"],
      ["November", "-2", "2026-11-01"],
      ["Pay", "100"],
      ["Unfiled", "-1"],
      ["Next year", "-8", "2027-01-01"],
    ],
    budget: { Food: 300 },
  });
  await saveBudgetAssignments(
    f.session,
    "2026-11",
    [{ categoryId: f.id("Coffee"), amount: amountOf("GBP", 750) }],
    [],
  );
  await act(() => state.refresh());
  await shows("2 payments have no category");
  const link = screen.getByRole<HTMLAnchorElement>("link", { name: "Choose categories" });
  const url = new URL(link.href);
  expect(Object.fromEntries(url.searchParams)).toEqual({
    category: "unassigned",
    direction: "out",
    period: "custom",
    from: "2026-11-01",
    to: "2026-12-31",
  });
  navigation.query = url.search;
  f.show(<TransactionsScreen />);
  const rows = Array.from(document.querySelectorAll(".mon-tx"), (row) => row.textContent);
  expect(rows).toHaveLength(2);
  expect(rows.join(" ")).toContain("Unfiled");
  expect(rows.join(" ")).toContain("November");
});
function assign(name: string, typed: string) {
  const field = screen.getByRole<HTMLInputElement>("textbox", {
    name: `Assigned to ${name} (GBP)`,
  });
  act(() => field.focus());
  fireEvent.change(field, { target: { value: typed } });
  fireEvent.keyDown(field, { key: "Enter" });
  return field;
}

it("restores the exact failed assignment for another try, then undoes only that edit", async () => {
  const f = await open(() => <BudgetScreen />, {
    paid: [["Pay", "100"]],
    budget: { Food: 1000, Coffee: 500 },
  });
  const { fetch } = f.session;
  const deny: typeof fetch = (input, init) =>
    String(input).endsWith("budgets/2026-12.ttl") && init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: 503 }))
      : fetch(input, init);
  Object.assign(f.session, { fetch: deny });
  const amount = assign("Food", "27.4");
  await shows("Couldn't save this assignment");
  expect(amount.value).toBe("10.00");
  const warn = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  expect(warn()).toBe(true);
  Object.assign(f.session, { fetch });
  press("Restore 27.4 for Food (GBP)");
  expect(document.activeElement).toBe(amount);
  expect(amount.value).toBe("27.4");
  expect(state.saving).toBe(false);
  fireEvent.keyDown(amount, { key: "Enter" });
  await settled();
  expect(amount.value).toBe("27.40");
  const other = assign("Coffee", "8");
  await settled();
  press("Undo assignment for Food (GBP)");
  await settled();
  expect(amount.value).toBe("10.00");
  expect(other.value).toBe("8.00");
  expect(warn()).toBe(false);
  const latest = (await loadBudgetHistory(f.session))[0];
  expect(latest?.assignments.find((row) => row.categoryId === f.id("Food"))?.amount.minor).toBe(
    1000,
  );
});

it("keeps invalid typing when a saved assignment changes elsewhere", async () => {
  const f = await open(() => <BudgetScreen />, { budget: { Food: 1000 } });
  const field = assign("Food", "7.2.1");
  await screen.findByRole("alert");
  const before = state.budgets[0]?.assignments ?? [];
  const changes = [{ categoryId: f.id("Food"), amount: amountOf("GBP", 2000) }];
  await saveBudgetAssignments(f.session, "2026-12", changes, before);
  await act(() => state.refresh());
  expect(field.value).toBe("7.2.1");
  act(() => field.focus());
  fireEvent.keyDown(field, { key: "Escape" });
  expect(field.value).toBe("20.00");
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each([
  "before",
  "during",
] as const)("offers no Undo when another tab saves the same £100 %s submission", async (when) => {
  const f = await open(() => <BudgetScreen />, { paid: [["Pay", "100"]] });
  const other = { ...f.session };
  const match = () =>
    saveBudgetAssignments(
      other,
      "2026-12",
      [{ categoryId: f.id("Food"), amount: amountOf("GBP", 10000) }],
      [],
    );
  let writes = 0;
  const fetch: typeof f.session.fetch = async (input, init) => {
    if (String(input).endsWith("budgets/2026-12.ttl") && init?.method === "PUT") {
      writes++;
      if (when === "during") await match();
    }
    return other.fetch(input, init);
  };
  Object.assign(f.session, { fetch });
  if (when === "before") await match();
  const field = assign("Food", "100");
  await settled();
  expect(field.value).toBe("100.00");
  expect(writes).toBe(when === "before" ? 0 : 1);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: "Undo assignment for Food (GBP)" })).toBeNull();
  expect((await loadBudgetHistory(f.session))[0]?.assignments[0]?.amount.minor).toBe(10000);
});

it("waits for a confirmed assignment before navigating and ignores repeated input", async () => {
  await open(() => <BudgetScreen />, { paid: [["Pay", "100"]] });
  const field = assign("Food", "0");
  expect(state.saving).toBe(false);
  fireEvent.keyDown(field, { key: "Tab" });
  assign("Food", "20");
  press("Next month");
  expect(navigation.push).not.toHaveBeenCalled();
  await settled();
  await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/money/budget?m=2027-01"));
});

it("keeps a newer assignment draft through an earlier save, even when too large to store", async () => {
  await open(() => <BudgetScreen />, { paid: [["Pay", "100"]] });
  const field = assign("Food", "20");
  const typed = "9999999999999999";
  act(() => field.focus());
  fireEvent.change(field, { target: { value: typed } });
  await settled();
  expect(field.value).toBe(typed);
  fireEvent.keyDown(field, { key: "Enter" });
  expect(screen.getByRole("alert").textContent).toContain("Enter an exact amount");
  expect(field.value).toBe(typed);
  act(() => field.focus());
  fireEvent.keyDown(field, { key: "Escape" });
  expect(field.value).toBe("20.00");
});

it("keeps a failed clear until dismissed and returns focus to the saved assignment", async () => {
  const f = await open(() => <BudgetScreen />, { budget: { Food: 500 } });
  const { fetch } = f.session;
  const deny: typeof fetch = (input, init) =>
    String(input).endsWith("budgets/2026-12.ttl") && init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: 403 }))
      : fetch(input, init);
  Object.assign(f.session, { fetch: deny });
  const amount = assign("Food", "");
  await screen.findByRole("button", { name: "Restore 0 for Food (GBP)" });
  expect(leavingNeedsWarning()).toBe(true);
  press("Dismiss draft for Food (GBP)");
  expect(document.activeElement).toBe(amount);
  expect(amount.value).toBe("5.00");
  expect(leavingNeedsWarning()).toBe(false);
});

it("does not offer an impossible Undo while editing an old assignment for a removed category", async () => {
  await open(() => <BudgetScreen />, { budget: { Gone: 1000 } });
  const amount = assign("Removed category 1", "5");
  await settled();
  expect(amount.value).toBe("5.00");
  expect(
    screen.queryByRole("button", { name: "Undo assignment for Removed category 1 (GBP)" }),
  ).toBeNull();
});

it("doesn't undo a later assignment saved elsewhere", async () => {
  const f = await open(() => <BudgetScreen />, { paid: [["Pay", "100"]] });
  const amount = assign("Food", "15");
  const undo = await screen.findByRole("button", { name: "Undo assignment for Food (GBP)" });
  const before = state.budgets[0]?.assignments ?? [];
  await saveBudgetAssignments(
    f.session,
    "2026-12",
    [{ categoryId: f.id("Food"), amount: amountOf("GBP", 4200) }],
    before,
  );
  fireEvent.click(undo);
  await waitFor(() => expect(amount.value).toBe("42.00"));
  await settled();
  expect(screen.queryByRole("button", { name: "Undo assignment for Food (GBP)" })).toBeNull();
  expect((await loadBudgetHistory(f.session))[0]?.assignments[0]?.amount.minor).toBe(4200);
});
it("asks before a month change would discard invalid assignment text", async () => {
  await open(() => <BudgetScreen />);
  const confirm = vi.fn();
  const release = answerLeaving(confirm);
  try {
    const input = assign("Food", "5.2.3");
    press("Next month");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(navigation.push).not.toHaveBeenCalled();
    expect(input.value).toBe("5.2.3");
    act(() => input.focus());
    fireEvent.keyDown(input, { key: "Escape" });
    press("Next month");
    expect(navigation.push).toHaveBeenCalledWith("/money/budget?m=2027-01");
  } finally {
    release();
  }
});
it("leaves Undo available when writing it is interrupted", async () => {
  const f = await open(() => <BudgetScreen />, { paid: [["Pay", "100"]] });
  const amount = assign("Food", "12.80");
  const label = "Undo assignment for Food (GBP)";
  await screen.findByRole("button", { name: label });
  const { fetch } = f.session;
  const deny: typeof fetch = (input, init) =>
    String(input).endsWith("budgets/2026-12.ttl") && init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: 503 }))
      : fetch(input, init);
  Object.assign(f.session, { fetch: deny });
  press(label);
  await settled();
  expect(amount.value).toBe("12.80");
  Object.assign(f.session, { fetch });
  press(label);
  await settled();
  expect(amount.value).toBe("0.00");
  expect(document.activeElement).toBe(amount);
});
it("shows the cost of copying, skips removed categories and undoes only untouched amounts", async () => {
  const f = await open(() => <BudgetScreen />, {
    paid: [["Pay", "250", "2026-11-01"]],
    budget: { Food: 0 },
  });
  const old = [
    { categoryId: f.id("Food"), amount: amountOf("GBP", 10000) },
    { categoryId: f.id("Coffee"), amount: amountOf("GBP", 4000) },
    { categoryId: f.id("Gone"), amount: amountOf("GBP", 500) },
  ];
  await saveBudgetAssignments(f.session, "2026-11", old, []);
  await act(() => state.refresh());
  const button = screen.getByRole("button", { name: "Use last month's amounts" });
  const hint = () =>
    document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent;
  expect(hint()).toContain("£140.00");
  expect(hint()).toContain("£35.00 over-assigned");
  fireEvent.click(button);
  await settled();
  const current = () => state.budgets.find(({ month }) => month === "2026-12")?.assignments;
  expect(
    current()
      ?.map((row) => row.categoryId)
      .sort(),
  ).toEqual([f.id("Coffee"), f.id("Food")]);
  const coffee = assign("Coffee", "30");
  await settled();
  press("Undo copied amounts");
  await settled();
  expect(coffee.value).toBe("30.00");
  expect(current()?.find((row) => row.categoryId === f.id("Food"))?.amount.minor).toBe(0);
  expect(state.budgets.find((row) => row.month === "2026-11")?.assignments).toEqual(
    expect.arrayContaining(old),
  );
  expect(screen.queryByRole("button", { name: "Undo copied amounts" })).toBeNull();
});

it("shows the release from a negative copy but refuses it while figures are incomplete", async () => {
  function WithheldCopy() {
    const { copy } = useBudgetCopy("2026-12", [], true);
    const rows = useMoney().categories.map(({ id }) => ({
      categoryId: id,
      amount: amountOf("GBP", -8000),
    }));
    return <CopyOption label="Copy" rows={rows} currencies={[]} secondary onCopy={copy} />;
  }
  const f = await open(() => <WithheldCopy />, { names: ["Food"] });
  const button = screen.getByRole("button", { name: "Copy" });
  const note = document.getElementById(button.getAttribute("aria-describedby") ?? "");
  expect(note?.textContent).toContain("£80.00 left to assign");
  fireEvent.click(button);
  await settled();
  expect(await loadBudgetHistory(f.session)).toEqual([]);
});

it("keeps Undo after a copy reversal fails, then forgets it when someone edits the last row", async () => {
  const f = await open(() => <BudgetScreen />, {
    paid: [["Grocer", "-22.40", "2026-11-01", "Food"]],
  });
  press("Start from your usual spending");
  await settled();
  const { fetch } = f.session;
  const deny: typeof fetch = (input, init) =>
    String(input).endsWith("budgets/2026-12.ttl") && init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: 503 }))
      : fetch(input, init);
  Object.assign(f.session, { fetch: deny });
  press("Undo copied amounts");
  await settled();
  expect(screen.getByRole("button", { name: "Undo copied amounts" })).toBeTruthy();
  Object.assign(f.session, { fetch });
  assign("Food", "25");
  await settled();
  assign("Food", "23");
  await settled();
  expect(screen.queryByRole("button", { name: "Undo copied amounts" })).toBeNull();
});

it("can undo a plan made from usual spending and try it again", async () => {
  await open(() => <BudgetScreen />, { paid: [["Grocer", "-22.40", "2026-11-01", "Food"]] });
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Assigned to Food (GBP)" });
  const start = "Start from your usual spending";
  press(start);
  await settled();
  expect(field.value).toBe("23.00");
  press("Undo copied amounts");
  await settled();
  expect(field.value).toBe("0.00");
  press(start);
  await settled();
  expect(field.value).toBe("23.00");
});

it("does not offer to copy last month when only removed or zero amounts remain", async () => {
  const f = await open(() => <BudgetScreen />);
  await saveBudgetAssignments(
    f.session,
    "2026-11",
    [
      { categoryId: f.id("Food"), amount: amountOf("GBP", 0) },
      { categoryId: f.id("Removed"), amount: amountOf("GBP", 5500) },
    ],
    [],
  );
  await act(() => state.refresh());
  expect(screen.queryByRole("button", { name: "Use last month's amounts" })).toBeNull();
  expect(screen.getByRole("button", { name: "Set an amount" })).toBeTruthy();
});

it("does not claim a copied plan can be undone before it has been saved", async () => {
  const f = await open(() => <BudgetScreen />, {
    paid: [["Grocer", "-22.40", "2026-11-01", "Food"]],
  });
  const { fetch } = f.session;
  const deny: typeof fetch = (input, init) =>
    String(input).endsWith("budgets/2026-12.ttl") && init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: 503 }))
      : fetch(input, init);
  Object.assign(f.session, { fetch: deny });
  press("Start from your usual spending");
  expect(screen.queryByRole("button", { name: "Undo copied amounts" })).toBeNull();
  await settled();
  expect(screen.queryByRole("button", { name: "Undo copied amounts" })).toBeNull();
  expect(state.budgets).toEqual([]);
  Object.assign(f.session, { fetch });
  press("Start from your usual spending");
  await settled();
  expect(screen.getByRole("button", { name: "Undo copied amounts" })).toBeTruthy();
});
it("shows the result of copying for each currency without an exchange rate", async () => {
  const f = await open(() => <BudgetScreen />, { paid: [["Pay", "105", "2026-11-12"]] });
  await saveBudgetAssignments(
    f.session,
    "2026-11",
    [
      { categoryId: f.id("Food"), amount: amountOf("GBP", 5000) },
      { categoryId: f.id("Food"), amount: amountOf("USD", 7500) },
    ],
    [],
  );
  await act(() => state.refresh());
  const copy = screen.getByRole("button", { name: "Use last month's amounts" });
  const note = document.getElementById(copy.getAttribute("aria-describedby") ?? "");
  expect(note?.querySelectorAll("p")).toHaveLength(2);
  expect(note?.textContent).toContain("£50.00 · £5.00 left to assign");
  expect(note?.textContent).toMatch(/\$75\.00 · (US)?\$150\.00 over-assigned/);
  fireEvent.click(copy);
  await settled();
  expect(
    screen.getByRole<HTMLInputElement>("textbox", { name: "Assigned to Food (USD)" }).value,
  ).toBe("75.00");
  expect(
    screen.getByRole<HTMLInputElement>("textbox", { name: "Assigned to Food (GBP)" }).value,
  ).toBe("50.00");
  press("Undo copied amounts");
  await settled();
  expect(
    state.budgets
      .find((file) => file.month === "2026-12")
      ?.assignments.map((row) => row.amount.minor),
  ).toEqual([0, 0]);
});
async function startCategory(label: string, value: string) {
  await pick(label, "New category…");
  const input = await screen.findByRole<HTMLInputElement>("textbox", {
    name: new RegExp(`^${label}: ?New category$`),
  });
  fireEvent.change(input, { target: { value } });
  return input;
}

it("keeps a category draft until the expense can be saved with that category", async () => {
  await open(() => <TransactionsScreen />);
  press("Add transaction");
  const sheet = screen.getByRole("dialog");
  const name = await startCategory("Category", "Train pass");
  expect(leavingNeedsWarning()).toBe(true);
  const amount = within(sheet).getByLabelText<HTMLInputElement>("Amount (GBP)");
  fireEvent.change(amount, { target: { value: "3.20" } });
  for (const button of ["Add transaction", "Save and add another", "Split between categories"]) {
    expect(within(sheet).getByRole("button", { name: button }).matches(":disabled")).toBe(true);
  }
  expect(within(sheet).getByRole("radio", { name: "Transfer" }).matches(":disabled")).toBe(true);
  fireEvent.submit(amount.form as HTMLFormElement);
  await settled();
  expect(state.transactions).toHaveLength(0);
  expect(name.value).toBe("Train pass");
  fireEvent.keyDown(name, { key: "Enter" });
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Category" }).textContent).toBe("Train pass"),
  );
  press("Add transaction", sheet);
  await waitFor(() => expect(state.transactions).toHaveLength(1));
  expect(state.transactions[0]?.category).toBe(
    state.categories.find((c) => c.label === "Train pass")?.id,
  );
  await settled();
});

it("keeps both category drafts on a split until each is settled", async () => {
  await open(() => <TransactionsScreen />);
  press("Add transaction");
  const sheet = screen.getByRole("dialog");
  press("Split between categories");
  const main = await startCategory("Category of part 1", "Trip");
  const other = await startCategory("Category of part 2", "Taxi");
  const finish = within(sheet).getByRole("button", { name: "Add transaction" });
  expect(finish.matches(":disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Don't split" }).matches(":disabled")).toBe(true);
  const remove = screen.getByRole("button", { name: "Remove part 2" });
  expect(remove.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(remove);
  expect(other.isConnected).toBe(true);
  fireEvent.keyDown(other, { key: "Escape" });
  expect(main.value).toBe("Trip");
  expect(finish.matches(":disabled")).toBe(true);
  fireEvent.keyDown(main, { key: "Escape" });
  expect(finish.matches(":disabled")).toBe(false);
});

it("keeps a category draft on the import preview when the person goes to import or change columns", async () => {
  await open(() => <ImportScreen />);
  await choose(SIMPLE);
  press("Continue");
  await shows("2 of 2 transactions selected");
  const name = await startCategory("Category for Vet, row 1", "Pets");
  expect(leavingNeedsWarning()).toBe(true);
  const change = ["Import 2 transactions", "Back", "Change columns"].map((label) =>
    screen.getByRole("button", { name: label }),
  );
  expect(change.every((button) => button.matches(":disabled"))).toBe(true);
  fireEvent.keyDown(name, { key: "Escape" });
  expect(change.every((button) => !button.matches(":disabled"))).toBe(true);
  expect(leavingNeedsWarning()).toBe(false);
});

it("keeps a category draft on a valid rule instead of saving the category it used to have", async () => {
  await open(() => <RulesScreen />);
  fireEvent.click(screen.getAllByRole("button", { name: "Add rule" })[0] as HTMLElement);
  const text = screen.getByLabelText<HTMLInputElement>("Text");
  fireEvent.change(text, { target: { value: "Railway" } });
  await pick("File under", "Coffee");
  const name = await startCategory("File under", "Transport");
  const save = screen.getByRole("button", { name: "Save rule" });
  expect(save.matches(":disabled")).toBe(true);
  fireEvent.submit(text.form as HTMLFormElement);
  await settled();
  expect(state.rules).toHaveLength(0);
  fireEvent.keyDown(name, { key: "Enter" });
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "File under" }).textContent).toBe("Transport"),
  );
  press("Save rule");
  await waitFor(() => expect(state.rules).toHaveLength(1));
  expect(state.rules[0]?.category).toBe(state.categories.find((c) => c.label === "Transport")?.id);
  await settled();
});
it("protects a transaction date draft, then keeps that date on the next blank payment", async () => {
  await open(() => <TransactionsScreen />);
  press("Add transaction");
  const sheet = screen.getByRole("dialog");
  const date = within(sheet).getByLabelText<HTMLInputElement>("Date");
  fireEvent.change(date, { target: { value: "2026-11-28" } });
  expect(leavingNeedsWarning()).toBe(true);
  fireEvent.keyDown(document, { key: "Escape" });
  press("Keep editing");
  expect(date.value).toBe("2026-11-28");
  fireEvent.change(within(sheet).getByLabelText("Amount (GBP)"), { target: { value: "2.55" } });
  press("Save and add another", sheet);
  await waitFor(() => expect(state.transactions[0]?.postingTime).toBe("2026-11-28"));
  await settled();
  expect(date.value).toBe("2026-11-28");
  expect(leavingNeedsWarning()).toBe(false);
});

it("keeps an account draft with just a currency or opening date, even across midnight", async () => {
  const f = await open(() => <AccountsScreen />);
  press("Add account");
  const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
  fireEvent.change(field("Currency"), { target: { value: "EUR" } });
  expect(leavingNeedsWarning()).toBe(true);
  fireEvent.keyDown(document, { key: "Escape" });
  press("Keep editing");
  expect(field("Currency").value).toBe("EUR");
  fireEvent.change(field("Currency"), { target: { value: "GBP" } });
  expect(leavingNeedsWarning()).toBe(false);
  fireEvent.change(field("Opening date"), { target: { value: "2026-12-03" } });
  expect(leavingNeedsWarning()).toBe(true);
  fireEvent.change(field("Account name"), { target: { value: "Pocket" } });
  vi.setSystemTime(new Date("2026-12-25T12:00:00Z"));
  f.show(<AccountsScreen />);
  await waitFor(() => expect(state.today).toBe("2026-12-25"));
  expect(field("Opening date").value).toBe("2026-12-03");
  expect(field("Account name").value).toBe("Pocket");
});

it("keeps a closing date draft through an incoming transaction and checks it against the new date", async () => {
  const f = await open((id) => <LedgerScreen accountId={id} />, {
    paid: [["Kiosk", "-4", "2026-11-15"]],
  });
  press("Rename account");
  press("Close account");
  const field = screen.getByLabelText<HTMLInputElement>("Closing date");
  fireEvent.change(field, { target: { value: "2026-11-28" } });
  await act(async () => {
    await addTransaction(f.session, "later", {
      account: f.account.id,
      postingTime: "2026-12-07",
      amount: "-4",
      currency: "GBP",
      description: "Coffee",
    });
    await state.refresh();
  });
  expect(field.value).toBe("2026-11-28");
  expect(leavingNeedsWarning()).toBe(true);
  press("Close account");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(state.accounts[0]?.closed).toBeFalsy();
  fireEvent.keyDown(document, { key: "Escape" });
  press("Keep editing");
  expect(field.value).toBe("2026-11-28");
});

it("keeps a bank comparison draft if it doesn't match and lets a match close straight away", async () => {
  await open((id) => <LedgerScreen accountId={id} />, { paid: [["Pay", "23"]] });
  press("Compare with your bank");
  const amount = screen.getByRole<HTMLInputElement>("textbox", { name: /^What your bank says/ });
  fireEvent.change(amount, { target: { value: "42.11" } });
  expect(leavingNeedsWarning()).toBe(true);
  fireEvent.keyDown(document, { key: "Escape" });
  press("Keep editing");
  expect(amount.value).toBe("42.11");
  fireEvent.change(amount, { target: { value: "23.00" } });
  await shows("They match.");
  expect(leavingNeedsWarning()).toBe(false);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("locks a held expense until the write finishes, then returns focus to a fresh amount", async () => {
  const f = await open(() => <TransactionsScreen />);
  press("Add transaction");
  const sheet = screen.getByRole("dialog");
  const amount = within(sheet).getByLabelText<HTMLInputElement>("Amount (GBP)");
  fireEvent.change(amount, { target: { value: "3.20" } });
  const pod = held(f.session);
  pod.hold();
  press("Save and add another", sheet);
  await waitFor(() => expect(pod.held()).toBeGreaterThan(0));
  try {
    for (const name of ["Amount (GBP)", "Paid to", "Date", "Note (optional)"]) {
      const input = within(sheet).getByLabelText<HTMLInputElement>(name);
      expect(input.readOnly || input.matches(":disabled")).toBe(true);
    }
    expect(within(sheet).getByRole("combobox", { name: "Category" }).matches(":disabled")).toBe(
      true,
    );
    expect(
      within(sheet).getByRole("button", { name: "Split between categories" }).matches(":disabled"),
    ).toBe(true);
  } finally {
    pod.release();
  }
  await waitFor(() => expect(state.transactions[0]?.amount).toBe("-3.20"));
  await settled();
  await waitFor(() => expect(document.activeElement).toBe(amount));
  expect(amount.value).toBe("");
  expect(amount.readOnly || amount.matches(":disabled")).toBe(false);
});
it.each([
  ["category", "Add category", "Category name", "Create category"],
  ["rename", "Rename account", "Account name", "Save name"],
  ["rule", "Add rule", "Text", "Save rule"],
] as const)("a slow %s save cannot swallow new typing", async (kind, start, label, save) => {
  const f = await open((id) =>
    kind === "rename" ? (
      <LedgerScreen accountId={id} />
    ) : kind === "rule" ? (
      <RulesScreen />
    ) : (
      <CategoriesScreen />
    ),
  );
  fireEvent.click(screen.getAllByRole("button", { name: start })[0] as HTMLElement);
  const field = screen.getByLabelText<HTMLInputElement>(label);
  fireEvent.change(field, { target: { value: "Travel" } });
  if (kind === "rule") await pick("File under", "Coffee");
  const pod = held(f.session);
  pod.hold();
  press(save);
  await waitFor(() => expect(pod.held()).toBeGreaterThan(0));
  try {
    expect(field.readOnly).toBe(true);
    for (const select of within(screen.getByRole("dialog")).queryAllByRole("combobox"))
      expect(select.matches(":disabled")).toBe(true);
  } finally {
    pod.release();
  }
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await settled();
  if (kind === "rename") expect(state.accounts[0]?.label).toBe("Travel");
  else if (kind === "rule") expect(state.rules[0]?.value).toBe("Travel");
  else expect(state.categories.some(({ label }) => label === "Travel")).toBe(true);
});

it("a slow transfer save cannot swallow a new amount or note", async () => {
  const f = await open(() => <TransactionsScreen />);
  await act(async () => {
    await createAccount(f.session, "backup", {
      name: "Backup",
      type: "savings",
      currency: "GBP",
      openingBalance: "0",
      date: "2026-01-01",
    });
    await state.refresh();
  });
  const from = state.accounts.find((a) => a.id === f.account.id);
  const to = state.accounts.find((a) => a.label === "Backup");
  if (!from || !to) throw new Error("Test accounts are missing");
  await act(async () => {
    await createTransfer(f.session, "move", from, to, TODAY, "25");
    await state.refresh();
  });
  press(/^Main to Backup/);
  const sheet = screen.getByRole("dialog", { name: "Edit transfer" });
  fireEvent.change(within(sheet).getByLabelText("Note (optional)"), {
    target: { value: "Tickets" },
  });
  const pod = held(f.session);
  pod.hold();
  press("Save changes", sheet);
  await waitFor(() => expect(pod.held()).toBeGreaterThan(0));
  try {
    for (const label of ["Amount (GBP)", "Date", "Note (optional)"])
      expect(within(sheet).getByLabelText<HTMLInputElement>(label).readOnly).toBe(true);
    for (const account of within(sheet).getAllByRole("combobox"))
      expect(account.matches(":disabled")).toBe(true);
  } finally {
    pod.release();
  }
  await waitFor(() => expect(sheet.isConnected).toBe(false));
  await settled();
  expect(state.transactions).toHaveLength(2);
  expect(state.transactions.every((row) => row.description.includes("Tickets"))).toBe(true);
});
/** A failed directory refresh can remove the whole route, even with a healthy ledger. */
async function interruptedRead(path: string, content: ReactNode, file: string) {
  navigation.path = path;
  const { session } = await open(() => <MoneyContent>{content}</MoneyContent>, {
    paid: [["Pay", "100"]],
  });
  const { fetch } = session;
  const deny: typeof fetch = (input, init) =>
    String(input).endsWith(file)
      ? Promise.resolve(new Response(null, { status: 403 }))
      : fetch(input, init);
  return {
    fail: async () => {
      Object.assign(session, { fetch: deny });
      await act(() => state.refresh());
    },
    repair: () => Object.assign(session, { fetch }),
  };
}

it("keeps the first target draft if the budget folder disappears during editing", async () => {
  const read = await interruptedRead("/money/budget", <BudgetScreen />, "budgets/");
  press("Set target for Food (GBP)");
  const amount = screen.getByLabelText<HTMLInputElement>("Target amount (GBP)");
  fireEvent.change(amount, { target: { value: "13.50" } });
  await read.fail();
  expect(state.budgetProblem).toBeTruthy();
  expect(amount.isConnected).toBe(true);
  expect(screen.getByRole("button", { name: "Save target" }).matches(":disabled")).toBe(true);
  read.repair();
  press("Retry targets", screen.getByRole("dialog"));
  await waitFor(() => expect(state.budgetProblem).toBeUndefined());
  expect(amount.value).toBe("13.50");
  press("Save target");
  await waitFor(() => expect(state.targets?.[0]?.amount.minor).toBe(1350));
});

it("keeps the first assignment draft if the budget folder disappears during editing", async () => {
  const read = await interruptedRead("/money/budget", <BudgetScreen />, "budgets/");
  const field = assign("Food", "12.34.");
  await read.fail();
  expect(field.isConnected).toBe(true);
  expect(field.readOnly).toBe(true);
  expect(document.querySelector(".mon-budget-ready")?.textContent).toContain("Unavailable");
  expect(screen.queryByRole("button", { name: "Set target for Food (GBP)" })).toBeNull();
  read.repair();
  press("Retry");
  await waitFor(() => expect(state.budgetProblem).toBeUndefined());
  expect(field.value).toBe("12.34.");
  expect(field.readOnly).toBe(false);
  assign("Food", "12.34");
  await settled();
  expect(state.budgets[0]?.assignments[0]?.amount.minor).toBe(1234);
});

it("keeps a rule draft if the rules file disappears during editing", async () => {
  const read = await interruptedRead("/money/rules", <RulesScreen />, "rules.json");
  fireEvent.click(screen.getAllByRole("button", { name: "Add rule" })[0] as HTMLElement);
  const field = screen.getByLabelText<HTMLInputElement>("Text");
  fireEvent.change(field, { target: { value: "Baker Street" } });
  await pick("File under", "Food");
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "File under" })),
  );
  await read.fail();
  expect(state.rulesProblem).toBe("unavailable");
  expect(field.isConnected).toBe(true);
  expect(screen.getByRole("button", { name: "Save rule" }).matches(":disabled")).toBe(true);
  read.repair();
  press("Retry rules", screen.getByRole("dialog"));
  await waitFor(() => expect(state.rulesProblem).toBeUndefined());
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("Baker Street");
  press("Save rule");
  await waitFor(() => expect(state.rules[0]?.value).toBe("Baker Street"));
});
it("pauses a budget move if the budget folder disappears during editing", async () => {
  const read = await interruptedRead("/money/budget", <BudgetScreen />, "budgets/");
  assign("Food", "40");
  await settled();
  press("Move money");
  const dialog = screen.getByRole("dialog", { name: "Move money" });
  const amount = within(dialog).getByLabelText<HTMLInputElement>("Amount (GBP)");
  fireEvent.change(amount, { target: { value: "3.91" } });
  await pick("To", /^Fun/);
  await waitFor(() =>
    expect(document.activeElement).toBe(within(dialog).getByRole("combobox", { name: "To" })),
  );
  await read.fail();
  expect(state.budgetProblem).toBeTruthy();
  expect(dialog.textContent).not.toContain("£60.00");
  expect(within(dialog).getByRole("button", { name: "Move money" }).matches(":disabled")).toBe(
    true,
  );
  fireEvent.submit(amount.form as HTMLFormElement);
  expect(state.saving).toBe(false);
  read.repair();
  press("Retry budget", dialog);
  await waitFor(() => expect(state.budgetProblem).toBeUndefined());
  expect(document.activeElement).toBe(amount);
  expect(amount.value).toBe("3.91");
  press("Move money", dialog);
  await screen.findByText("Moved £3.91 from Ready to assign to Fun");
  await settled();
});
it("keeps an edit when it would remove the last search result but the write fails", async () => {
  navigation.query = "q=Kiosk";
  const f = await open(() => <TransactionsScreen />, { paid: [["Kiosk", "-7"]] });
  fireEvent.click(screen.getByText("Kiosk", { selector: ".mon-tx-title" }));
  const dialog = screen.getByRole("dialog", { name: "Edit transaction" });
  const payee = within(dialog).getByRole<HTMLInputElement>("combobox", { name: "Paid to" });
  const note = within(dialog).getByLabelText<HTMLInputElement>("Note (optional)");
  fireEvent.change(payee, { target: { value: "Station" } });
  fireEvent.change(note, { target: { value: "Weekly pass" } });
  const { fetch } = f.session;
  let attempted = false;
  const deny: typeof fetch = (input, init) => {
    if (String(input).endsWith("transactions/2026-12.ttl") && init?.method === "PUT") {
      attempted = true;
      return Promise.resolve(new Response(null, { status: 403 }));
    }
    return fetch(input, init);
  };
  Object.assign(f.session, { fetch: deny });
  const pod = held(f.session);
  pod.hold();
  press("Save changes", dialog);
  try {
    await waitFor(() => expect(pod.held()).toBeGreaterThan(0));
    expect(state.saving).toBe(true);
    expect(dialog.isConnected).toBe(true);
  } finally {
    pod.release();
  }
  await waitFor(() => expect(attempted).toBe(true));
  await settled();
  expect(state.transactions[0]?.description).toBe("Kiosk");
  expect(dialog.isConnected).toBe(true);
  expect(payee.value).toBe("Station");
  expect(note.value).toBe("Weekly pass");
  expect(within(dialog).getByRole("alert").textContent).toContain("Your changes are still here");
  Object.assign(f.session, { fetch });
  press("Save changes", dialog);
  await waitFor(() => expect(dialog.isConnected).toBe(false));
  await settled();
  expect(state.transactions[0]?.description).toBe("Station\nWeekly pass");
  expect(screen.getByText("No results for 'Kiosk'")).toBeTruthy();
});
