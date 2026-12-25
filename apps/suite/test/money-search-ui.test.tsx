// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
const navigation = vi.hoisted(() => ({ query: "", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  usePathname: () => "/money/transactions",
  useSearchParams: () => new URLSearchParams(navigation.query),
}));

import { Toaster, toast } from "@jeswr/suite-ui";
import {
  AskedTransaction,
  useMoneySuggestions,
} from "../src/apps/money/components/search-suggestions";
import {
  accountHref,
  categoryHref,
  payeeHref,
  transactionHref,
} from "../src/apps/money/lib/address";
import { closeAccount, createAccount } from "../src/apps/money/lib/data/accounts";
import { saveCategories } from "../src/apps/money/lib/data/categories";
import { provision, storeOf } from "../src/apps/money/lib/data/container";
import {
  addTransaction,
  allTransactions,
  createTransfer,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import type { Transaction } from "../src/apps/money/lib/model";
import { MoneyProvider, useMoney } from "../src/apps/money/state/money-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import type { SearchResult } from "../src/shell/lib/search-results";
import { must } from "./money/helpers";

const TODAY = "2026-12-24";
const ask = (href: string) => {
  navigation.query = href.split("?")[1] ?? "";
  window.history.replaceState(null, "", href);
};
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.matchMedia ??= ((media: string) => ({
    matches: false,
    media,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  ask("/money/transactions");
});
afterEach(() => {
  toast.dismiss();
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

let suggest: (query: string) => readonly SearchResult[];
let state: ReturnType<typeof useMoney>;
function Probe() {
  state = useMoney();
  suggest = useMoneySuggestions();
  return null;
}
let pods = 0;
async function setup() {
  const pod = createDemoPod({ root: `https://money-search-${++pods}.example/`, latency: 0 });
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
  await saveCategories(session, () => [
    { id: id("food"), label: "Food" },
    { id: id("coffee"), label: "Coffee", parent: id("food") },
  ]);
  const open = (key: string, name: string) =>
    createAccount(session, key, {
      name,
      type: "current",
      currency: "GBP",
      openingBalance: "100",
      date: "2026-01-01",
    });
  const main = await open("main", "Main");
  const pot = await open("pot", "Rainy day");
  const add = (key: string, description: string, amount: string, date = "2026-12-03") =>
    addTransaction(session, key, {
      account: main.id,
      postingTime: date,
      description,
      amount,
      currency: "GBP",
    });
  return { session, id, main, pot, add };
}
const app = (session: PodSession) => (
  <MoneyProvider session={session}>
    <Probe />
    <AskedTransaction />
    <Toaster />
  </MoneyProvider>
);
const ready = () => waitFor(() => expect(state.status).toBe("ready"));

it("leads each suggestion to the thing itself, and says what it is", async () => {
  const { session, id, main, pot, add } = await setup();
  const first = await add("a", "Kiosk", "-3.40");
  const second = await add("b", "Kiosk", "-4", "2026-12-20");
  const pay = await add("c", "Refund", "20");
  const accounts = [main, pot].map((row) => ({ ...row, currency: "GBP" }));
  await createTransfer(
    session,
    "t",
    accounts[0] as never,
    accounts[1] as never,
    "2026-12-05",
    "10",
    "",
  );
  render(app(session));
  await ready();
  const found = (query: string) =>
    suggest(query).map(({ title, detail, href }) => ({ title, detail, href }));
  expect(found("kiosk")).toEqual([
    { title: "Kiosk", detail: "2 transactions", href: payeeHref("Kiosk") },
    { title: "Kiosk", detail: "-£4.00 · Main", href: transactionHref(second.id, "Kiosk") },
    { title: "Kiosk", detail: "-£3.40 · Main", href: transactionHref(first.id, "Kiosk") },
  ]);
  expect(suggest("kiosk")[1]?.modified?.getDate()).toBe(20);
  expect(suggest("kiosk")[0]?.modified).toBeUndefined();
  expect(found("refund")).toEqual([
    { title: "Refund", detail: "+£20.00 · Main", href: transactionHref(pay.id, "Refund") },
  ]);
  expect(found("coffee")).toEqual([
    { title: "Coffee", detail: "Category in Food", href: categoryHref(id("coffee")) },
  ]);
  expect(found("food")[0]?.detail).toBe("Category");
  const [account, transfer] = found("rainy");
  expect(account).toEqual({
    title: "Rainy day",
    detail: "Account · £110.00",
    href: accountHref(pot.id),
  });
  expect(transfer).toMatchObject({ title: "Main to Rainy day", detail: "Transfer · £10.00" });
  expect(new Set(suggest("kiosk").map((row) => row.id)).size).toBe(3);
  await act(async () => {
    await closeAccount(session, pot.id, TODAY, TODAY);
    await state.refresh();
  });
  expect(suggest("rainy")[0]?.detail).toMatch(/^Closed on /);
});

it("withholds a balance that can't be added up, and has no sheet for what it can't change", async () => {
  const { session, main, add } = await setup();
  const kiosk = await add("a", "Kiosk", "-3");
  const store = storeOf(session);
  const month = await store.read("transactions/2026-12.ttl");
  const { document } = month;
  // Two categories where there can be one: Money can read it, and won't write it.
  const twice = document.node(kiosk.id);
  twice.category = "https://example.org/one";
  const other = document.node("https://example.org/x");
  other.category = "https://example.org/two";
  const [quad] = [...document.dataset.match(null, null, null)].filter(
    ({ object }) => object.value === "https://example.org/two",
  );
  const { DataFactory } = await import("n3");
  document.dataset.add(
    DataFactory.quad(DataFactory.namedNode(kiosk.id), must(quad).predicate, must(quad).object),
  );
  await store.write(month.url, document, month.condition);
  await store.put("transactions/2026-11.ttl", "not turtle <", "text/turtle", { create: true });
  render(app(session));
  await ready();
  expect(suggest("main")[0]).toMatchObject({ detail: "Account", href: accountHref(main.id) });
  expect(suggest("kiosk").map((row) => row.href)).toEqual([payeeHref("Kiosk")]);
  ask(transactionHref(kiosk.id, "Kiosk"));
  await act(async () => state.refresh());
  await waitFor(() => expect(window.location.search).toBe("?q=Kiosk"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("opens the transaction that was chosen, once, and leaves its address for the list", async () => {
  const { session, add } = await setup();
  const kiosk = await add("a", "Kiosk", "-3.40");
  // It is asked for before anything is loaded, as from a bookmark.
  ask(transactionHref(kiosk.id, "Kiosk"));
  const view = render(app(session));
  const dialog = await screen.findByRole("dialog", { name: "Edit transaction" });
  expect(dialog.querySelector<HTMLInputElement>("input[inputmode=decimal]")?.value).toBe("3.40");
  expect(window.location.search).toBe("?q=Kiosk");
  ask("/money/transactions?q=Kiosk");
  view.rerender(app(session));
  screen.getByRole("button", { name: "Close" }).click();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(async () => state.refresh());
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("opens one that has moved to another month, and says when it is gone", async () => {
  const { session, add } = await setup();
  const kiosk = await add("a", "Kiosk", "-3.40");
  await add("b", "Bakery", "-1");
  await updateTransaction(session, kiosk, { ...kiosk, postingTime: "2026-11-30" } as Transaction);
  expect((await allTransactions(session)).some(({ id }) => id === kiosk.id)).toBe(false);
  ask(transactionHref(kiosk.id, "Kiosk"));
  const view = render(app(session));
  expect(await screen.findByRole("dialog", { name: "Edit transaction" })).toBeTruthy();
  for (const open of [encodeRef(`${kiosk.id}-gone`), "%%"]) {
    ask(`/money/transactions?${new URLSearchParams({ open })}`);
    view.rerender(app(session));
    await screen.findByText("That transaction isn't in Money any more.");
    expect(window.location.search).toBe("");
    act(() => void toast.dismiss());
    await waitFor(() =>
      expect(screen.queryByText("That transaction isn't in Money any more.")).toBeNull(),
    );
  }
});
