// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
const navigation = vi.hoisted(() => ({ query: "", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  usePathname: () => "/money",
  useSearchParams: () => new URLSearchParams(navigation.query),
}));

import { putBalance, putTransaction } from "@jeswr/solid-money";
import { Toaster, toast } from "@jeswr/suite-ui";
import { AddTransactionProvider } from "../src/apps/money/components/add-transaction";
import { CategoriesScreen } from "../src/apps/money/components/categories";
import { TransactionsScreen } from "../src/apps/money/components/ledger";
import { newLines, readSplit } from "../src/apps/money/components/split-editor";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import { saveCategories } from "../src/apps/money/lib/data/categories";
import { provision, storeOf } from "../src/apps/money/lib/data/container";
import { addTransaction, documentOf } from "../src/apps/money/lib/data/ledger";
import { MoneyProvider, useMoney } from "../src/apps/money/state/money-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { must } from "./money/helpers";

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
type Part = readonly [amount: string, category?: string];
type Paid = {
  readonly name: string;
  readonly amount: string;
  readonly category?: string;
  readonly parts?: readonly Part[];
};
async function open(
  paid: readonly Paid[],
  page: ReactNode = <TransactionsScreen />,
  before?: (session: PodSession) => Promise<void>,
) {
  const pod = createDemoPod({ root: `https://split-ui-${++pods}.example/`, latency: 0 });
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
  await saveCategories(session, () =>
    ["Food", "Household", "Toys"].map((label) => ({ id: id(label), label })),
  );
  for (const [index, { name, amount, category, parts }] of paid.entries())
    await addTransaction(session, `p${index}`, {
      account: account.id,
      postingTime: TODAY,
      description: name,
      amount,
      currency: "GBP",
      ...(category ? { category: id(category) } : {}),
      ...(parts
        ? {
            parts: parts.map(([value, own]) => ({
              amount: value,
              ...(own ? { category: id(own) } : {}),
            })),
          }
        : {}),
    });
  await before?.(session);
  render(
    <MoneyProvider session={session}>
      <Probe />
      <AddTransactionProvider>
        <Ready>{page}</Ready>
      </AddTransactionProvider>
      <Toaster />
    </MoneyProvider>,
  );
  await waitFor(() => expect(state.status).toBe("ready"));
  return { session, id };
}
const press = (name: string | RegExp, root: HTMLElement = document.body) =>
  fireEvent.click(within(root).getByRole("button", { name }));
const settled = () => waitFor(() => expect(state.saving).toBe(false));
async function pick(label: string, option: string | RegExp) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}
const dialog = () => screen.getByRole("dialog");
const amountOf = (part: number) =>
  within(dialog()).getByLabelText<HTMLInputElement>(`Amount of part ${part}`);
const type = (part: number, value: string) =>
  fireEvent.change(amountOf(part), { target: { value } });
const left = () => dialog().querySelector(".mon-parts-left")?.textContent;
const stored = (name = "Shop") =>
  must(state.transactions.find((row) => row.description.startsWith(name)));
const shop: Paid = {
  name: "Shop",
  amount: "-55.00",
  parts: [
    ["-40.00", "Food"],
    ["-15.00", "Household"],
  ],
};

describe("splitting a payment", () => {
  it("is done while adding one: the last part fills itself, and it can't be saved before it adds up", async () => {
    const { id } = await open([]);
    press("Add transaction");
    press("Split between categories");
    expect(left()).toBe("Enter the amount of the whole payment to split it");
    fireEvent.change(within(dialog()).getByLabelText(/^Amount \(GBP\)/), {
      target: { value: "55" },
    });
    fireEvent.change(within(dialog()).getByRole("combobox", { name: "Paid to" }), {
      target: { value: "Shop" },
    });
    expect(left()).toBe("£55.00 left to assign");
    await pick("Category of part 1", "Food");
    type(1, "4");
    expect(left()).toBe("£51.00 left to assign");
    type(1, "40");
    expect(left()).toBe("£15.00 left to assign");
    expect(amountOf(2).value).toBe("15.00");
    press("Add transaction", dialog());
    expect(await screen.findByText("Choose a category for each part")).toBeTruthy();
    expect(state.transactions).toEqual([]);
    type(1, "60");
    expect(left()).toBe("£5.00 too much");
    expect(amountOf(2).value).toBe("");
    press("Add transaction", dialog());
    expect(await screen.findByText("The parts are £5.00 too much")).toBeTruthy();
    expect(state.transactions).toEqual([]);
    type(1, "40");
    await pick("Category of part 2", "Household");
    expect(left()).toBe("All of £55.00 is assigned");
    press("Add transaction", dialog());
    await waitFor(() => expect(state.transactions).toHaveLength(1));
    await settled();
    expect(stored()).toMatchObject({
      amount: "-55",
      parts: [
        { amount: "-40", category: id("Food") },
        { amount: "-15.00", category: id("Household") },
      ],
    });
    expect(stored().category).toBeUndefined();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(/Food £40.00 · Household £15.00/)).toBeTruthy();
  });

  it("starts from the category a payment has, also money that came in", async () => {
    const { id } = await open([{ name: "Shop", amount: "30.00", category: "Toys" }]);
    press(/^Shop/);
    press("Split between categories");
    await waitFor(() => expect(document.activeElement).toBe(amountOf(1)));
    expect(screen.getByRole("combobox", { name: "Category of part 1" }).textContent).toBe("Toys");
    type(1, "10");
    await pick("Category of part 2", "Food");
    press("Save changes");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await settled();
    expect(stored().parts).toEqual([
      { amount: "20.00", category: id("Food") },
      { amount: "10", category: id("Toys") },
    ]);
    // Nothing offers to file every later one under a single category.
    expect(screen.queryByText(/Always file/)).toBeNull();
  });

  it("takes a third part, gives the last line what is left, and keeps the keyboard with it", async () => {
    const { id } = await open([shop]);
    press("Categories for Shop: Food and Household");
    expect([amountOf(1).value, amountOf(2).value]).toEqual(["40.00", "15.00"]);
    type(1, "35");
    expect(amountOf(2).value).toBe("20.00");
    press("Add a part");
    expect(document.activeElement).toBe(amountOf(3));
    expect(amountOf(2).value).toBe("20.00");
    type(2, "12.50");
    expect(amountOf(3).value).toBe("7.50");
    // The same category twice is allowed.
    await pick("Category of part 3", "Food");
    // Cleared and left, the last one fills itself again.
    type(3, "");
    fireEvent.blur(amountOf(3));
    expect(amountOf(3).value).toBe("7.50");
    press("Save changes");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await settled();
    expect(stored().parts).toEqual([
      { amount: "-35", category: id("Food") },
      { amount: "-12.50", category: id("Household") },
      { amount: "-7.50", category: id("Food") },
    ]);
  });

  it("is taken back: with the last part but one, or at once", async () => {
    const { id } = await open([shop]);
    press(/^Shop/);
    press("Remove part 1");
    // What is left is one category for all of it.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain("Split between categories"),
    );
    expect(screen.getByRole("combobox", { name: "Category" }).textContent).toBe("Household");
    press("Save changes");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await settled();
    expect(stored().parts).toBeUndefined();
    expect(stored().category).toBe(id("Household"));
    press(/^Shop/);
    press("Split between categories");
    press("Don't split");
    expect(screen.getByRole("combobox", { name: "Category" }).textContent).toBe("Household");
  });

  it("asks before it throws away parts that were typed", async () => {
    await open([shop]);
    press(/^Shop/);
    type(1, "30");
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(await screen.findByText("Discard your changes?")).toBeTruthy();
  });

  it("goes and comes back with its parts", async () => {
    await open([shop]);
    const before = stored();
    press(/^Shop/);
    press("Delete");
    await settled();
    expect(state.transactions).toEqual([]);
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(state.transactions).toHaveLength(1));
    await settled();
    expect(stored()).toEqual(before);
  });

  it("isn't offered for a transfer", async () => {
    await open([]);
    press("Add transaction");
    press("Split between categories");
    fireEvent.click(within(dialog()).getByRole("radio", { name: "Transfer" }));
    expect(screen.queryByLabelText("Amount of part 1")).toBeNull();
    expect(screen.queryByRole("button", { name: "Split between categories" })).toBeNull();
  });

  it("says so when stored parts don't add up, and lets a person put them right", async () => {
    const { id } = await open([shop], undefined, async (session) => {
      const url = documentOf(`${storeOf(session).resolve("transactions/2026-12.ttl")}#p0`);
      const loaded = await storeOf(session).read(url);
      const part = loaded.document.partNodes(`${url}#p0`).find((node) => node.amount === "-15.00");
      must(part).amount = "-5.00";
      await storeOf(session).write(url, loaded.document, loaded.condition);
    });
    expect(screen.getByText(/The parts don't add up/)).toBeTruthy();
    press("Categories for Shop: the parts don't add up");
    expect(screen.getByText(/so all of £55.00 counts as Uncategorised/)).toBeTruthy();
    expect(left()).toBe("£10.00 left to assign");
    press("Save changes");
    expect(await screen.findByText("£10.00 is still left to assign")).toBeTruthy();
    type(2, "15");
    press("Save changes");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await settled();
    expect(stored().parts).toEqual([
      { amount: "-40.00", category: id("Food") },
      { amount: "-15", category: id("Household") },
    ]);
  });
});

/** What an app that doesn't know parts does when it files a payment. */
const refiled = (category: string) => async (session: PodSession) => {
  const url = documentOf(`${storeOf(session).resolve("transactions/2026-12.ttl")}#p0`);
  const loaded = await storeOf(session).read(url);
  loaded.document.node(`${url}#p0`).category =
    `${storeOf(session).resolve("categories.ttl")}#${category}`;
  await storeOf(session).write(url, loaded.document, loaded.condition);
};
const save = async () => {
  press("Save changes");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await settled();
};
const note = (value: string) =>
  fireEvent.change(within(dialog()).getByLabelText("Note (optional)"), { target: { value } });

describe("a split that another app filed under one category", () => {
  // Saving a note put the parts back, and moved the money from Toys without a word.
  it("keeps that category and its parts while only something else changes", async () => {
    const { id } = await open([shop], undefined, refiled("Toys"));
    expect(screen.getByText(/Another app filed all of this under Toys/)).toBeTruthy();
    expect(screen.queryByText(/don't add up/)).toBeNull();
    const before = stored();
    expect(before.brokenParts).toHaveLength(2);
    press("Categories for Shop: all of it under Toys");
    expect(
      within(dialog()).getByText(/^Another app filed all of this under Toys, so that is/),
    ).toBeTruthy();
    expect(left()).toBe("All of £55.00 is assigned");
    note("for the party");
    await save();
    expect(stored()).toEqual({ ...before, description: "Shop\nfor the party" });
    expect(stored().category).toBe(id("Toys"));
    // Nor when the amount does.
    press(/^Shop/);
    fireEvent.change(within(dialog()).getByLabelText(/^Amount \(GBP\)/), {
      target: { value: "60" },
    });
    await save();
    expect(stored()).toMatchObject({ amount: "-60", category: id("Toys") });
    expect(screen.queryByText(/Always file/)).toBeNull();
  });

  it("goes back to its parts when the person says so", async () => {
    const { id } = await open([shop], undefined, refiled("Toys"));
    press(/^Shop/);
    press("Use these parts");
    expect(within(dialog()).getByText(/^These parts will replace Toys/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(amountOf(1)));
    await save();
    expect(stored().category).toBeUndefined();
    expect(stored().parts).toEqual([
      { amount: "-40.00", category: id("Food") },
      { amount: "-15.00", category: id("Household") },
    ]);
  });

  it("stays under that category when it isn't split any more", async () => {
    const { id } = await open([shop], undefined, refiled("Toys"));
    press(/^Shop/);
    press("Don't split");
    expect(screen.getByRole("combobox", { name: "Category" }).textContent).toBe("Toys");
    await save();
    expect(stored().category).toBe(id("Toys"));
    expect(stored().brokenParts).toBeUndefined();
  });
});

describe("a split with a part that has no category", () => {
  const half: Paid = { name: "Shop", amount: "-55.00", parts: [["-40.00", "Food"], ["-15.00"]] };
  // Any edit asked for a category for each part, though Money takes such a part from other apps.
  it("can have its note and date changed, and asks only once the split is", async () => {
    await open([half]);
    const { parts } = stored();
    press(/^Shop/);
    note("later");
    fireEvent.change(within(dialog()).getByLabelText("Date"), { target: { value: "2026-11-20" } });
    await save();
    expect(stored()).toMatchObject({
      postingTime: "2026-11-20",
      description: "Shop\nlater",
      parts,
    });
    press(/^Shop/);
    type(1, "41");
    press("Save changes");
    expect(await screen.findByText("Choose a category for each part")).toBeTruthy();
    // The keyboard goes to what is missing, not to an amount that is right.
    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Category of part 2" }),
    );
    expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true");
    expect(amountOf(2).getAttribute("aria-invalid")).toBe("false");
  });

  it("is asked for when the whole payment has another amount or direction", async () => {
    await open([half]);
    press(/^Shop/);
    fireEvent.change(within(dialog()).getByLabelText(/^Amount \(GBP\)/), {
      target: { value: "60" },
    });
    press("Save changes");
    expect(await screen.findByText("Choose a category for each part")).toBeTruthy();
    fireEvent.change(within(dialog()).getByLabelText(/^Amount \(GBP\)/), {
      target: { value: "55.00" },
    });
    fireEvent.click(within(dialog()).getByRole("radio", { name: "Received" }));
    press("Save changes");
    expect(await screen.findByText("Choose a category for each part")).toBeTruthy();
  });
});

describe("a payment in a currency Money doesn't know", () => {
  const inMarks = (parts?: Paid["parts"]) => async (session: PodSession) => {
    const store = storeOf(session);
    const url = store.resolve("transactions/2026-12.ttl");
    const loaded = await store.read(url);
    const category = `${store.resolve("categories.ttl")}#Food`;
    const account = await store.read(store.resolve("accounts/main.ttl"));
    const [opening] = account.document.balances();
    putBalance(account.document, { ...must(opening), currency: "DEM" });
    await store.write(account.url, account.document, account.condition);
    putTransaction(loaded.document, {
      id: `${url}#old`,
      account: `${store.resolve("accounts/main.ttl")}#account`,
      postingTime: TODAY,
      description: "Kiosk",
      amount: "-55.00",
      currency: "DEM",
      ...(parts ? { parts: parts.map(([amount]) => ({ amount, category })) } : {}),
    });
    await store.write(url, loaded.document, loaded.condition);
  };
  // Reading the amount threw while the form was drawn, which took the whole page down.
  it("opens, offers no split, and says why it can't be saved", async () => {
    await open([], undefined, inMarks());
    press(/^Kiosk/);
    expect(within(dialog()).getByLabelText<HTMLInputElement>("Amount (DEM)").value).toBe("55.00");
    expect(screen.queryByRole("button", { name: "Split between categories" })).toBeNull();
    note("old");
    press("Save changes");
    expect(
      await screen.findByText(
        "Money doesn't know the currency DEM, so it can't save amounts in it.",
      ),
    ).toBeTruthy();
    expect(stored("Kiosk").description).toBe("Kiosk");
  });

  it("shows no parts to change when it is split", async () => {
    await open([], undefined, inMarks([["-40"], ["-15"]]));
    press(/^Kiosk/);
    expect(
      within(dialog()).getByText(/^This payment is split, but Money doesn't know/),
    ).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Category" })).toBeNull();
    expect(screen.queryByLabelText("Amount of part 1")).toBeNull();
  });
});

describe("split payments among others", () => {
  it("are listed under each of their categories, which adds up only their part", async () => {
    navigation.query = "category=";
    await open([shop, { name: "Bakery", amount: "-2", category: "Food" }]);
    await pick("Category", "Food");
    expect(screen.getByText(/^2 transactions/).textContent).toBe("2 transactions · £42.00 out");
    expect(screen.getByText("-£42.00")).toBeTruthy();
    await pick("Category", "Household");
    expect(screen.getByText(/^1 transaction/).textContent).toBe("1 transaction · £15.00 out");
  });

  it("keep their parts when many are filed at once", async () => {
    const { id } = await open([shop, { name: "Bakery", amount: "-2" }]);
    press("Select");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Shop" }));
    expect(
      screen.getByRole<HTMLButtonElement>("combobox", { name: "Categorise selected as" }).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Bakery" }));
    expect(
      screen.getByText("1 split payment keeps its parts. Open it to change them."),
    ).toBeTruthy();
    const before = stored();
    await pick("Categorise selected as", "Toys");
    await settled();
    expect(stored("Bakery").category).toBe(id("Toys"));
    expect(stored()).toEqual(before);
  });

  it("aren't filed along with others of the same name", async () => {
    await open([
      { name: "Shop A", amount: "-1" },
      { name: "Shop A", amount: "-55", parts: [["-50", "Food"], ["-5"]] },
    ]);
    press("Category for Shop A: none");
    press("Toys", await screen.findByRole("dialog"));
    await settled();
    expect(screen.queryByText(/File 1 more/)).toBeNull();
  });

  it("count as using each of their categories", async () => {
    await open([shop], <CategoriesScreen />);
    expect(screen.getByRole("treeitem", { name: "Household, 1 transaction" })).toBeTruthy();
    expect(screen.getByRole("treeitem", { name: "Toys, 0 transactions" })).toBeTruthy();
  });
});

describe("reading the parts", () => {
  const line = (amount: string | undefined, category = "c") => ({ key: "k", amount, category });
  it("says what to put right", () => {
    const message = (...lines: Parameters<typeof line>[]) =>
      readSplit(
        lines.map((value) => line(...value)),
        "10",
        "GBP",
      ).problem;
    expect(message(["abc"], [undefined])).toEqual({
      message: "Enter an amount in GBP, such as 12.50",
      line: 0,
    });
    expect(message(["4"], [""])).toEqual({ message: "Enter an amount for each part", line: 1 });
    expect(message(["10"], [undefined])?.message).toMatch(/^Nothing is left for the last part/);
    expect(message(["4"], ["6", ""])).toEqual({
      message: "Choose a category for each part",
      line: 1,
      field: "category",
    });
    expect(message(["4"], ["6"])).toBeUndefined();
    expect(readSplit(newLines("c"), undefined, "GBP")).toMatchObject({
      shown: ["", ""],
      problem: { message: "Enter the amount of the whole payment first" },
    });
  });
});
