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
import { CategoriesScreen } from "../src/apps/money/components/categories";
import { useNewCategories } from "../src/apps/money/components/new-categories";
import { incomeCategoryIds } from "../src/apps/money/lib/data/budget";
import { saveCategories } from "../src/apps/money/lib/data/categories";
import { provision, storeOf } from "../src/apps/money/lib/data/container";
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
const id = (name: string) => `https://income-ui-${pods}.example/money/categories.ttl#${name}`;
async function open(page: () => ReactNode = () => <CategoriesScreen />) {
  const pod = createDemoPod({ root: `https://income-ui-${++pods}.example/`, latency: 0 });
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
  await saveCategories(session, () => [
    { id: id("income"), label: "Income" },
    { id: id("salary"), label: "Salary", parent: id("income") },
    { id: id("food"), label: "Food" },
  ]);
  render(
    <MoneyProvider session={session}>
      <Probe />
      <AddTransactionProvider>
        <Ready>{page()}</Ready>
      </AddTransactionProvider>
      <Toaster />
    </MoneyProvider>,
  );
  await waitFor(() => expect(state.status).toBe("empty"));
}
const press = (name: string | RegExp, root: HTMLElement = document.body) =>
  fireEvent.click(within(root).getByRole("button", { name }));
const settled = () => waitFor(() => expect(state.saving).toBe(false));
async function pick(label: string, option: string | RegExp) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}
const box = () => screen.queryByRole<HTMLInputElement>("checkbox", { name: "Counts as income" });
/** What counts as income once it is read again, so not only on screen. */
async function income() {
  await settled();
  await act(() => state.refresh());
  const ids = incomeCategoryIds(state.categories);
  return state.categories.filter((row) => ids.has(row.id)).map((row) => row.label);
}

it("keeps counting a category as income under another name", async () => {
  await open();
  expect(screen.getByRole("treeitem", { name: "Income, 0 transactions, income" })).toBeTruthy();
  expect(screen.getByRole("treeitem", { name: "Food, 0 transactions" })).toBeTruthy();
  press("Rename Income: Income");
  const field = screen.getByRole("textbox", { name: "Rename Income" });
  fireEvent.change(field, { target: { value: "Money in" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await screen.findByRole("treeitem", { name: "Money in, 0 transactions, income" });
  expect(await income()).toEqual(["Money in", "Salary"]);
});

// The name is what sets it, and it stays when the name goes, so the person has to be told.
it("says so when a new name makes a category income", async () => {
  await open();
  const rename = async (from: string, to: string) => {
    press(`Rename ${from}: ${from}`);
    const field = screen.getByRole("textbox", { name: `Rename ${from}` });
    fireEvent.change(field, { target: { value: to } });
    fireEvent.keyDown(field, { key: "Enter" });
    await screen.findByRole("treeitem", { name: new RegExp(`^${to},`) });
    await settled();
  };
  await rename("Income", "Money in");
  await rename("Salary", "Pay");
  expect(screen.queryByText(/now counts as income/)).toBeNull();
  await rename("Food", "Income");
  expect(
    await screen.findByText(
      "“Income” now counts as income, also under another name, and its spending leaves the budget. Use Move to change that.",
    ),
  ).toBeTruthy();
  await rename("Income", "Food");
  expect(await income()).toContain("Food");
  // As the message says.
  press("Move Food");
  fireEvent.click(box() as HTMLInputElement);
  press("Move category");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await income()).toEqual(["Money in", "Pay"]);
  toast.dismiss();
  await waitFor(() => expect(screen.queryByText(/now counts as income/)).toBeNull());
  // Said once that it isn't, it isn't, whatever it is called.
  await rename("Food", "Income");
  expect(screen.queryByText(/now counts as income/)).toBeNull();
  expect(await income()).toEqual(["Money in", "Pay"]);
});

it("keeps income that is moved out, unless the person says otherwise", async () => {
  await open();
  press("Move Salary");
  // Under income there is nothing to choose.
  expect(box()).toBeNull();
  expect(screen.getByText("Counts as income, like the category it is under.")).toBeTruthy();
  await pick("Parent category", "Top level");
  expect(box()?.checked).toBe(true);
  press("Move category");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await income()).toEqual(["Income", "Salary"]);
  press("Move Salary");
  fireEvent.click(box() as HTMLInputElement);
  press("Move category");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await income()).toEqual(["Income"]);
  // Back under income it is income again, as the dialog says.
  press("Move Salary");
  expect(box()?.checked).toBe(false);
  await pick("Parent category", "Income");
  expect(box()).toBeNull();
  press("Move category");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await income()).toEqual(["Income", "Salary"]);
});

it("lets a new category be income whatever it is called", async () => {
  await open();
  const add = async (name: string, choose: () => void) => {
    press("Add category");
    fireEvent.change(screen.getByLabelText("Category name"), { target: { value: name } });
    choose();
    press("Create category");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  await add("Freelance", () => {
    expect(box()?.checked).toBe(false);
    fireEvent.click(box() as HTMLInputElement);
  });
  await add("Fun", () => expect(box()?.checked).toBe(false));
  expect(await income()).toEqual(["Income", "Salary", "Freelance"]);
});

it("states it on an Income made while filing a payment", async () => {
  function Make() {
    const { create } = useNewCategories();
    return (
      <button type="button" onClick={() => void create("income")}>
        Make
      </button>
    );
  }
  await open(() => <Make />);
  press("Make");
  await waitFor(() => expect(state.categories).toHaveLength(4));
  expect(state.categories.at(-1)?.income).toBe(true);
  expect(await income()).toEqual(["Income", "Salary", "income"]);
});
