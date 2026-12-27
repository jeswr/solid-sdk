// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import type { Transaction } from "@jeswr/solid-money";
import { BackLayerProvider, type OpenBackLayer } from "@jeswr/suite-ui";
import { Fragment } from "react";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";
import { must } from "./money/helpers";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
const navigation = vi.hoisted(() => ({ query: "q=Market" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/money",
  useSearchParams: () => new URLSearchParams(navigation.query),
}));

import {
  AddTransactionProvider,
  useAddTransaction,
} from "../src/apps/money/components/add-transaction";
import { BudgetScreen } from "../src/apps/money/components/budget";
import { CategoriesScreen } from "../src/apps/money/components/categories";
import { dateText } from "../src/apps/money/components/format";
import { ImportScreen } from "../src/apps/money/components/import";
import { LedgerScreen, TransactionsScreen } from "../src/apps/money/components/ledger";
import { AccountDialog, Amount, typedAmount } from "../src/apps/money/components/money-forms";
import { OverviewScreen } from "../src/apps/money/components/overview";
import { ReportsScreen } from "../src/apps/money/components/reports";
import { TransactionDialog } from "../src/apps/money/components/transaction-dialog";
import { parseMoney as budgetAmount } from "../src/apps/money/lib/budget";
import {
  type AccountType,
  createAccount,
  deleteAccount,
} from "../src/apps/money/lib/data/accounts";
import { loadBudgetHistory, saveBudgetAssignments } from "../src/apps/money/lib/data/budget";
import { saveCategories } from "../src/apps/money/lib/data/categories";
import { provision, storeOf } from "../src/apps/money/lib/data/container";
import { commitImport, previewImport, suggestMapping } from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  bulkCategorise,
  categorised,
  createTransfer,
  deleteTransaction,
} from "../src/apps/money/lib/data/ledger";
import { importRules, loadRules } from "../src/apps/money/lib/data/rules";
import {
  MoneyDocument,
  parseMoney,
  putBalance,
  putTransaction,
  V,
} from "../src/apps/money/lib/model";
import { MoneyProvider, useMoney } from "../src/apps/money/state/money-context";
import { formatDay } from "../src/lib/dates";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { openExtensionSession, STORAGE_CLASS } from "../src/lib/session/extension-pod-session";
import type { PodSession } from "../src/lib/session/pod-session";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";

afterEach(() => {
  vi.useRealTimers();
  navigation.query = "q=Market";
});

const requireSuite = createRequire(import.meta.url);
const axe = createRequire(requireSuite.resolve("@axe-core/playwright"))("axe-core") as {
  run(node: Element, options: unknown): Promise<{ violations: unknown[] }>;
};
vi.stubGlobal("matchMedia", window.matchMedia.bind(window));
for (const key of [
  "HTMLFormElement",
  "HTMLSelectElement",
  "HTMLOptionElement",
  "DocumentFragment",
  "ShadowRoot",
  "SVGElement",
  "Document",
  "HTMLButtonElement",
  "HTMLTextAreaElement",
] as const)
  vi.stubGlobal(key, window[key]);
HTMLElement.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;
Element.prototype.setPointerCapture = () => {};
Element.prototype.releasePointerCapture = () => {};
let money: ReturnType<typeof useMoney>;
function Probe() {
  money = useMoney();
  return h("p", { "data-testid": "money-status" }, money.status);
}
async function setup(
  empty = false,
  root = "https://money-ui.example/",
  subscribe?: PodSession["subscribe"],
) {
  const pod = createDemoPod({ root, latency: 0 });
  let broken = false;
  let transport = pod.fetch;
  const session: PodSession = {
    mode: "demo",
    storageUrl: pod.root,
    webId: `${pod.root}me`,
    displayName: "Example",
    fetch: async (input, init) =>
      broken ? new Response(null, { status: 500 }) : transport(input, init),
    subscribe: subscribe ?? pod.subscribe,
    reset: async () => {},
  };
  await provision(session);
  await storeOf(session).put(".sample-complete", "", "text/plain", { create: true });
  const base = storeOf(session).resolve("categories.ttl");
  const cats = [
    { id: `${base}#food`, label: "Food" },
    { id: `${base}#market`, label: "Groceries", parent: `${base}#food` },
    { id: `${base}#fun`, label: "Fun" },
  ];
  let id = "";
  let rowId = "";
  if (!empty) {
    id = (
      await createAccount(session, "current", {
        name: "Daily spending",
        type: "current",
        currency: "GBP",
        openingBalance: "1000",
        date: "2026-01-01",
      })
    ).id;
    await saveCategories(session, () => cats);
    rowId = (
      await addTransaction(session, "market", {
        account: id,
        postingTime: new Date().toISOString().slice(0, 10),
        description: "Market",
        amount: "-20",
        currency: "GBP",
      })
    ).id;
  }
  const app = await mount(h(MoneyProvider, { session, children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.status).toBe(empty ? "empty" : "ready");
  });
  return {
    app,
    pod,
    intercept: (fetch: typeof globalThis.fetch) => {
      transport = fetch;
    },
    session,
    id,
    rowId,
    cats,
    breakStorage: (value: boolean) => {
      broken = value;
    },
  };
}
async function screen(f: Awaited<ReturnType<typeof setup>>, node: ReturnType<typeof h>) {
  await f.app.render(
    h(MoneyProvider, {
      session: f.session,
      children: h(Fragment, null, h(Probe), h(AddTransactionProvider, { children: node })),
    }),
  );
}
it("opens the category tree to the left in Arabic, and returns to the right", async () => {
  const { DirectionProvider } = await import("@jeswr/suite-ui");
  const f = await setup();
  await screen(f, h(DirectionProvider, { dir: "rtl", children: h(CategoriesScreen) }));
  const food = must(
    f.app.host.querySelector<HTMLElement>('[role="treeitem"][aria-label^="Food,"]'),
  );
  await act(() => food.focus());
  await key(food, "ArrowLeft");
  expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Groceries,/);
  await key(document.activeElement as Element, "ArrowRight");
  expect(document.activeElement).toBe(food);
  await key(food, "ArrowRight");
  expect(food.getAttribute("aria-expanded")).toBe("false");
  await key(food, "ArrowLeft");
  expect(food.getAttribute("aria-expanded")).toBe("true");
});
it("renders overview, ledger, cards, category tree and search with named controls", async () => {
  const f = await setup();
  await screen(f, h(OverviewScreen));
  expect(f.app.host.querySelector("h1")?.textContent).toBe("Overview");
  expect(f.app.host.textContent).toContain("£980.00");
  expect(f.app.host.textContent).toContain("Market");
  await screen(f, h(LedgerScreen, { accountId: f.id }));
  expect(f.app.host.querySelector("h1")?.textContent).toBe("Daily spending");
  expect(f.app.host.querySelector(".mon-tx")?.textContent).toContain("Market");
  expect(f.app.host.querySelector('[aria-label="Today"] h3')?.textContent).toBe("Today");
  expect(categoryOf("Market")).toBe("Category for Market: none");
  await screen(f, h(CategoriesScreen));
  const food = f.app.host.querySelector<HTMLElement>('[role="treeitem"][aria-label^="Food,"]');
  expect(food).not.toBeNull();
  food?.focus();
  await key(food as HTMLElement, "ArrowRight");
  expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Groceries,/);
  await key(document.activeElement as Element, "ArrowLeft");
  expect(document.activeElement).toBe(food);
  await key(food as HTMLElement, "ArrowLeft");
  expect(food?.getAttribute("aria-expanded")).toBe("false");
  await key(food as HTMLElement, "ArrowRight");
  expect(food?.getAttribute("aria-expanded")).toBe("true");
  for (const shortcut of ["Enter", "F2"]) {
    food?.focus();
    await key(food as HTMLElement, shortcut);
    const input = document.activeElement as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    expect(input.value).toBe("Food");
    await key(input, "Escape");
  }
  await screen(f, h(TransactionsScreen));
  expect(f.app.host.querySelector("h1")?.textContent).toBe("Transactions");
  expect(f.app.host.textContent).toContain("Results for “Market”");
  // The one search box is the header's.
  expect(f.app.host.querySelector('input[type="search"]')).toBeNull();
  expect(f.app.host.querySelector(".mon-row-open")?.textContent).toContain("Market");
});
it("keeps newer optimistic edits after an older failure, rolls back failures and refreshes notifications", async () => {
  const f = await setup();
  const gate = deferred<void>();
  const first = () =>
    money.mutate(
      () => gate.promise,
      (snapshot) => ({
        ...snapshot,
        transactions: snapshot.transactions.map((row) => categorised(row, must(f.cats[0]).id)),
      }),
    );
  let a!: Promise<boolean>;
  let b!: Promise<boolean>;
  await act(async () => {
    a = first();
    b = money.mutate(
      () => bulkCategorise(f.session, [f.rowId], must(f.cats[2]).id),
      (snapshot) => ({
        ...snapshot,
        transactions: snapshot.transactions.map((row) => categorised(row, must(f.cats[2]).id)),
      }),
    );
  });
  expect(money.transactions[0]?.category).toBe(must(f.cats[2]).id);
  expect(money.saving).toBe(true);
  await act(async () => {
    gate.reject(new Error("First write failed"));
    await Promise.all([a, b]);
  });
  expect(money.transactions[0]?.category).toBe(must(f.cats[2]).id);
  expect(money.saving).toBe(false);
  await act(async () => {
    await money.mutate(
      async () => {
        throw { status: 412 };
      },
      (snapshot) => ({
        ...snapshot,
        transactions: snapshot.transactions.map((row) => categorised(row, must(f.cats[0]).id)),
      }),
    );
  });
  expect(money.transactions[0]?.category).toBe(must(f.cats[2]).id);
  await act(() => bulkCategorise(f.session, [f.rowId], must(f.cats[1]).id));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.transactions[0]?.category).toBe(must(f.cats[1]).id);
  });
  f.breakStorage(true);
  await act(() => money.refresh());
  expect(money.status).toBe("error");
  expect(money.transactions.some((row) => row.id === f.rowId)).toBe(true);
  f.breakStorage(false);
  await act(() => money.refresh());
  expect(money.status).toBe("ready");
});
it("renders first-use actions and validates a transaction dialog without writing empty records", async () => {
  const empty = await setup(true);
  await screen(empty, h(OverviewScreen));
  expect(empty.app.host.textContent).toContain("Add an account");
  expect(empty.app.host.textContent).toContain("No accounts yet");
  await empty.app.unmount();
  const f = await setup();
  await screen(f, h(LedgerScreen, { accountId: f.id }));
  const add = Array.from(f.app.host.querySelectorAll("button")).find(
    (button) => button.textContent === "Add transaction",
  );
  await click(add as Element);
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  await act(async () => {
    dialog
      ?.querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(dialog?.textContent).toContain("Enter who you paid");
  expect(money.transactions).toHaveLength(1);
  // Run the installed axe engine on the actual form and tree semantics. jsdom
  // has no layout, so browser colour contrast remains in the Playwright matrix.
  const result = await axe.run(document.body, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
    rules: { "color-contrast": { enabled: false } },
  });
  expect(result.violations).toEqual([]);
});

it("imports the 100-row fixture through mapping and preview, updating balances and provenance", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-01T12:00:00Z"));
  const f = await setup();
  await screen(f, h(ImportScreen));
  const text = await readFile(
    new URL("../e2e/money/fixtures/statement.csv", import.meta.url),
    "utf8",
  );
  const input = f.app.host.querySelector<HTMLInputElement>('[aria-label="Statement file"]');
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File([text], "statement.csv", { type: "text/csv" })],
  });
  await act(async () => {
    input?.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(f.app.host.textContent).toContain("CSV ready");
  });
  await click(button("Continue"));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(f.app.host.querySelector("h2")?.textContent).toBe("Preview");
  });
  await click(button("Change columns"));
  expect(f.app.host.querySelector("h2")?.textContent).toBe("Map columns");
  await click(button("Preview transactions"));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(f.app.host.textContent).toContain("100 of 100 transactions selected");
  });
  expect(f.app.host.querySelectorAll(".mon-preview-list tbody tr")).toHaveLength(100);
  await click(button("Import 100 transactions"));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(f.app.host.textContent).toContain("100 transactions added to Daily spending");
  });
  expect(money.transactions.filter((row) => row.derivedFrom)).toHaveLength(100);
  expect(money.accounts[0]?.currentBalance).toBe("-2520");
  navigation.query = "";
  await screen(f, h(LedgerScreen, { accountId: f.id }));
  await select("Period", "Last 90 days");
  for (const name of ["Merchant 100", "Merchant 099", "Merchant 098"]) {
    await click(must(document.querySelector(`[aria-label="Category for ${name}: none"]`)));
    await click(button("Groceries", must(document.querySelector('[role="dialog"]'))));
    await saved();
  }
  expect(money.transactions.filter((row) => row.category === must(f.cats[1]).id)).toHaveLength(3);
  await click(button("Select", f.app.host));
  for (const name of ["Merchant 100", "Merchant 099", "Merchant 098"])
    await click(f.app.host.querySelector(`input[aria-label="Select ${name}"]`) as Element);
  expect(
    f.app.host.querySelector('[role="toolbar"][aria-label="Selection actions"]')?.textContent,
  ).toContain("3 selected");
  await select("Categorise selected as", "Fun");
  await saved();
  expect(money.transactions.filter((row) => row.category === must(f.cats[2]).id)).toHaveLength(3);
}, 120_000);

it("asks at the date format what the dates mean, marks guesses, and undoes the import", async () => {
  const f = await setup();
  await screen(f, h(ImportScreen));
  const text = "Date,Description,Amount\n01/12/2025,Fun fair,-4\n02/12/2025,Refund,2\n";
  const input = f.app.host.querySelector<HTMLInputElement>('[aria-label="Statement file"]');
  Object.defineProperty(input, "files", { configurable: true, value: [new File([text], "s.csv")] });
  const shows = (part: string) =>
    vi.waitFor(async () => {
      await act(async () => {});
      expect(f.app.host.textContent).toContain(part);
    });
  await act(async () => {
    input?.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await shows("CSV ready");
  await click(button("Continue"));
  await click(button("Preview transactions"));
  await shows(
    `Is 01/12/2025 ${formatDay("2025-12-01")} or ${formatDay("2025-01-12")}? Choose the format`,
  );
  const format = must(f.app.host.querySelector<HTMLElement>('[aria-label="Date format"]'));
  expect(document.activeElement).toBe(format);
  expect(format.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(format.getAttribute("aria-describedby") ?? "")).not.toBeNull();
  expect(f.app.host.textContent).not.toContain("Retry");
  await select("Date format", "DD/MM/YYYY");
  expect(f.app.host.textContent).not.toContain("Choose the format");
  await click(button("Preview transactions"));
  await shows("2 of 2 transactions selected");
  const row = (index: number) =>
    must(f.app.host.querySelectorAll<HTMLElement>(".mon-preview-list tbody tr")[index]);
  expect(row(0).textContent).toContain(formatDay("2025-12-01"));
  expect(row(0).textContent).not.toContain("2025-12-01");
  // "Fun" is a word in the first text, and only part of one in the second.
  expect(row(0).textContent).toContain("Suggested");
  expect(row(1).textContent).toContain("Uncategorised");
  expect(row(1).textContent).not.toContain("Suggested");
  await select("Category for Fun fair, row 1", "Groceries");
  expect(row(0).textContent).not.toContain("Suggested");
  await click(button("Import 2 transactions"));
  await shows("2 transactions added to Daily spending.");
  expect(money.transactions).toHaveLength(3);
  await click(button("Undo this import"));
  await shows("2 transactions removed from Daily spending.");
  expect(money.transactions.map((transaction) => transaction.id)).toEqual([f.rowId]);
  expect(f.app.host.textContent).not.toContain("Undo this import");
});

it("displays large balances and negative fractions without floating-point rounding", async () => {
  const app = await mount(
    h(
      Fragment,
      null,
      h(Amount, { amount: "90071992547409.93", currency: "GBP" }),
      h(Amount, { amount: "-0.01", currency: "GBP" }),
      h(Amount, { amount: "12", currency: "JPY" }),
    ),
  );
  expect(app.host.textContent).toBe("£90,071,992,547,409.93-£0.01JP¥12");
});

it("reconciles notifications received during a mutation reload after its debounce expires", async () => {
  const f = await setup();
  const entered = deferred<void>();
  const release = deferred<void>();
  let intercept = true;
  f.intercept(async (input, init) => {
    const response = await f.pod.fetch(input, init);
    if (intercept && !init?.method && String(input).endsWith("categories.ttl")) {
      intercept = false;
      entered.resolve();
      await release.promise;
    }
    return response;
  });
  let task!: Promise<boolean>;
  await act(async () => {
    task = money.mutate(async () => {});
    await entered.promise;
  });
  const added = { id: `${must(f.cats[0]).id}-new`, label: "External category" };
  await act(async () => {
    await saveCategories({ ...f.session, fetch: f.pod.fetch }, (current) => [...current, added]);
    // Let the notification debounce fire while the captured stale response is still pending.
    await new Promise((resolve) => setTimeout(resolve, 150));
  });
  expect(money.categories).not.toContainEqual(added);
  await act(async () => {
    release.resolve();
    await task;
  });
  expect(money.categories).toContainEqual(added);
  expect(money.saving).toBe(false);
});
it("generation-fences mutation reloads when another write is queued and defers manual refresh while saving", async () => {
  const f = await setup();
  const entered = deferred<void>();
  const release = deferred<void>();
  let intercept = true;
  f.intercept(async (input, init) => {
    const response = await f.pod.fetch(input, init);
    if (intercept && !init?.method && String(input).endsWith("categories.ttl")) {
      intercept = false;
      entered.resolve();
      await release.promise;
    }
    return response;
  });
  let first!: Promise<boolean>;
  let second!: Promise<boolean>;
  const added = { id: `${must(f.cats[0]).id}-queued`, label: "Queued category" };
  await act(async () => {
    first = money.mutate(async () => {});
    await entered.promise;
  });
  await act(async () => {
    second = money.mutate(
      () => saveCategories(f.session, (current) => [...current, added]),
      (snapshot) => ({ ...snapshot, categories: [...snapshot.categories, added] }),
    );
    await money.refresh();
  });
  expect(money.categories).toContainEqual(added);
  await act(async () => {
    release.resolve();
    await Promise.all([first, second]);
  });
  expect(money.categories.filter((c) => c.id === added.id)).toEqual([added]);
  expect(money.status).toBe("ready");
});

it("offers resume after reopening an import whose rows saved but completion marker failed", async () => {
  const f = await setup();
  const text = `Date,Payee,Amount\n${money.today},Recovery purchase,-3`;
  const options = suggestMapping(text).options;
  const preview = await previewImport(f.session, f.id, "GBP", text, "csv", options);
  await expect(
    commitImport(
      {
        ...f.session,
        fetch: async (input, init) => {
          if (
            init?.method === "PUT" &&
            String(input).endsWith(".json") &&
            String(init.body).includes('"completed"')
          )
            return new Response(null, { status: 500 });
          return f.pod.fetch(input, init);
        },
      },
      f.id,
      "GBP",
      text,
      "csv",
      options,
      preview,
      () => {},
    ),
  ).rejects.toMatchObject({ status: 500 });
  await act(() => money.refresh());
  await screen(f, h(ImportScreen));
  const input = must(f.app.host.querySelector<HTMLInputElement>('[aria-label="Statement file"]'));
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File([text], "retry.csv", { type: "text/csv" })],
  });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const button = (label: string) =>
    must(
      Array.from(f.app.host.querySelectorAll("button")).find((node) => node.textContent === label),
    );
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(f.app.host.textContent).toContain("CSV ready");
  });
  await click(button("Continue"));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(f.app.host.textContent).toContain("1 of 1 transactions selected");
  });
  expect(button("Resume import").disabled).toBe(false);
  expect(f.app.host.textContent).toContain("original mapping and row selection");
  await click(button("Resume import"));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(f.app.host.textContent).toContain("1 transaction added to Daily spending");
  });
  expect(money.transactions.filter((row) => row.description === "Recovery purchase")).toHaveLength(
    1,
  );
});

it("renames the account heading and saves a category name entirely from the keyboard", async () => {
  const f = await setup();
  await screen(f, h(LedgerScreen, { accountId: f.id }));
  await click(must(f.app.host.querySelector('[aria-label="Rename account"]')));
  const input = must(document.querySelector<HTMLInputElement>("#mon-account-name"));
  await act(async () => {
    must(must(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")).set).call(
      input,
      "Everyday account",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    must(input.closest("form")).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(f.app.host.querySelector("h1")?.textContent).toBe("Everyday account");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  await screen(f, h(CategoriesScreen));
  const food = must(
    f.app.host.querySelector<HTMLElement>('[role="treeitem"][aria-label^="Food,"]'),
  );
  food.focus();
  await key(food, "Enter");
  const rename = document.activeElement as HTMLInputElement;
  await act(async () => {
    must(must(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")).set).call(
      rename,
      "Meals",
    );
    rename.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await key(rename, "Enter");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.saving).toBe(false);
  });
  await act(() => money.refresh());
  expect(money.categories.find((c) => c.id === must(f.cats[0]).id)?.label).toBe("Meals");
});

/** The name of a row's category control, which says the category it has. */
const categoryOf = (title: string) =>
  document.querySelector(`[aria-label^="Category for ${title}: "]`)?.getAttribute("aria-label");
async function saved() {
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.saving).toBe(false);
  });
}
function button(label: string, root: ParentNode = document) {
  return must(
    Array.from(root.querySelectorAll("button")).find((node) => node.textContent === label),
  );
}
function field(label: string) {
  const labelNode = must(
    Array.from(document.querySelectorAll("label")).find(
      (node) => node.textContent?.trim() === label,
    ),
  );
  return must(document.getElementById(labelNode.htmlFor)) as HTMLInputElement;
}
async function fill(label: string, value: string) {
  const input = field(label);
  await act(async () => {
    must(must(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")).set).call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  const form = must(document.querySelector('[role="dialog"] form'));
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.saving).toBe(false);
    expect(
      document.querySelector('[role="dialog"] button[type="submit"]')?.hasAttribute("disabled"),
    ).toBe(false);
  });
}
async function select(label: string, value: string) {
  await key(must(document.querySelector(`[role="combobox"][aria-label="${label}"]`)), "Enter");
  await click(
    must(
      Array.from(document.querySelectorAll('[role="option"]')).find(
        (node) => node.textContent === value,
      ),
    ),
  );
}
const waitForEnabled = (label: string) =>
  vi.waitFor(async () => {
    await act(async () => {});
    expect(button(label).disabled).toBe(false);
  });
async function pickFile(host: HTMLElement, file: File) {
  const input = must(host.querySelector<HTMLInputElement>('[aria-label="Statement file"]'));
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function waitForText(host: HTMLElement, text: string) {
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.textContent).toContain(text);
  });
}

it.each([
  "account",
  "transaction",
  "transfer",
] as const)("reuses the %s draft operation after a lost successful response", async (kind) => {
  const f = await setup();
  await createAccount(f.session, "savings", {
    name: "Savings",
    type: "savings",
    currency: "GBP",
    openingBalance: "0",
    date: money.today,
  });
  await act(() => money.refresh());
  const account = must(money.accounts.find((a) => a.id === f.id));
  const close = vi.fn();
  await screen(
    f,
    kind === "account"
      ? h(AccountDialog, { open: true, onOpenChange: close })
      : kind === "transaction"
        ? h(TransactionDialog, { account, open: true, onOpenChange: close })
        : h(TransactionDialog, { account, kind: "transfer", open: true, onOpenChange: close }),
  );
  if (kind === "account") await fill("Account name", "Retry account");
  else {
    if (kind === "transaction") await fill("Paid to", "Retry purchase");
    else await select("To account", "Savings");
    await fill("Amount (GBP)", "10");
  }
  let once = true;
  const writes: string[] = [];
  f.intercept(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (init?.method === "PUT" && String(url).endsWith(".ttl") && response.ok) {
      writes.push(String(url));
      if (once) {
        once = false;
        throw new Error("Lost successful response");
      }
    }
    return response;
  });
  await submit();
  expect(close).not.toHaveBeenCalled();
  await submit();
  expect(close).toHaveBeenCalledWith(false);
  expect(writes).toHaveLength(1);
  expect(money.accounts.filter((a) => a.label === "Retry account")).toHaveLength(
    kind === "account" ? 1 : 0,
  );
  const rows = await allTransactions(f.session);
  expect(rows.filter((r) => r.description === "Retry purchase")).toHaveLength(
    kind === "transaction" ? 1 : 0,
  );
  expect(rows.filter((r) => r.debitAccount)).toHaveLength(kind === "transfer" ? 2 : 0);
});

it("preserves the posting instant on description edits and uses the selected date when changed", async () => {
  const f = await setup();
  const store = storeOf(f.session);
  const loaded = await store.read("accounts/current.ttl");
  putBalance(loaded.document, {
    id: `${loaded.url}#midday`,
    account: f.id,
    amount: "900",
    currency: "GBP",
    asOf: `${money.today}T12:00:00Z`,
  });
  await store.write(loaded.url, loaded.document, loaded.condition);
  const row = await addTransaction(f.session, "afternoon", {
    account: f.id,
    description: "Afternoon purchase",
    amount: "-10",
    currency: "GBP",
    postingTime: `${money.today}T13:45:06.123Z`,
  });
  await act(() => money.refresh());
  const close = vi.fn();
  await screen(
    f,
    h(TransactionDialog, {
      account: must(money.accounts[0]),
      open: true,
      onOpenChange: close,
      transaction: row,
    }),
  );
  await fill("Paid to", "Edited purchase");
  await submit();
  expect(close).toHaveBeenCalledWith(false);
  expect(money.transactions.find((r) => r.id === row.id)?.postingTime).toBe(row.postingTime);
  expect(money.accounts[0]?.currentBalance).toBe("890");
  await screen(
    f,
    h(TransactionDialog, {
      account: must(money.accounts[0]),
      open: true,
      onOpenChange: close,
      transaction: must(money.transactions.find((r) => r.id === row.id)),
    }),
  );
  await fill("Date", "2026-01-02");
  await submit();
  expect(money.transactions.find((r) => r.description === "Edited purchase")?.postingTime).toBe(
    "2026-01-02",
  );
});

it.each([
  "success",
  "error",
])("ignores a stale file read %s after a newer statement reaches Preview", async (outcome) => {
  const f = await setup();
  await screen(f, h(ImportScreen));
  const old = deferred<string>();
  const oldFile = new File(["old"], "old.csv");
  // Read as bytes, because banks write other encodings than UTF-8.
  const stream = () =>
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        controller.enqueue(new TextEncoder().encode(await old.promise));
        controller.close();
      },
    });
  Object.defineProperty(oldFile, "stream", { value: stream });
  await pickFile(f.app.host, oldFile);
  const text = `Date,Payee,Amount\n${money.today},Reviewed café,-7`;
  await pickFile(f.app.host, new File([Buffer.from(text, "latin1")], "reviewed.csv"));
  await waitForText(f.app.host, "reviewed.csv · CSV ready");
  await click(button("Continue", f.app.host));
  await waitForText(f.app.host, "1 of 1 transactions selected");
  await act(async () => {
    if (outcome === "success")
      old.resolve(`Date,Payee,Amount\n${money.today},Unreviewed purchase,-99`);
    else old.reject(new Error("Old read failed"));
  });
  expect(f.app.host.textContent).not.toContain("Unreviewed purchase");
  expect(f.app.host.textContent).not.toContain("Old read failed");
  await click(button("Import 1 transaction", f.app.host));
  await waitForText(f.app.host, "1 transaction added to Daily spending");
  expect(money.transactions.filter((r) => r.derivedFrom).map((r) => r.description)).toEqual([
    "Reviewed café",
  ]);
});

it.each([
  "mapping",
  "account",
] as const)("invalidates an in-flight preview when the %s changes", async (change) => {
  const f = await setup();
  await createAccount(f.session, "savings", {
    name: "Savings",
    type: "savings",
    currency: "GBP",
    openingBalance: "0",
    date: money.today,
  });
  await act(() => money.refresh());
  await screen(f, h(ImportScreen));
  await pickFile(
    f.app.host,
    new File([`Date,Payee,Amount,Alternative\n${money.today},Purchase,-1,-2`], "mapping.csv"),
  );
  await waitForText(f.app.host, "CSV ready");
  await click(button("Continue", f.app.host));
  await waitForText(f.app.host, "1 of 1 transactions selected");
  await click(button("Change columns", f.app.host));
  const entered = deferred<void>();
  const release = deferred<void>();
  let once = true;
  f.intercept(async (url, init) => {
    const response = await f.pod.fetch(url, init);
    if (once && !init?.method && String(url).endsWith("transactions/")) {
      once = false;
      entered.resolve();
      await release.promise;
    }
    return response;
  });
  await click(button("Preview transactions", f.app.host));
  await entered.promise;
  if (change === "mapping") await select("Amount column", "Alternative");
  else {
    await click(button("Back", f.app.host));
    await select("Import into account", "Savings · GBP");
    await waitForEnabled("Continue");
    // The columns were looked at before, but this account's are read afresh.
    await click(button("Continue", f.app.host));
  }
  if (change === "mapping") await click(button("Preview transactions", f.app.host));
  await waitForText(f.app.host, "1 of 1 transactions selected");
  await act(async () => {
    release.resolve();
  });
  expect(f.app.host.querySelector(".mon-preview-list")?.textContent).toContain(
    change === "mapping" ? "-£2.00" : "-£1.00",
  );
  await click(button("Import 1 transaction", f.app.host));
  await waitForText(
    f.app.host,
    `1 transaction added to ${change === "account" ? "Savings" : "Daily spending"}`,
  );
  const saved = must(money.transactions.find((r) => r.derivedFrom));
  expect(saved.amount).toBe(change === "mapping" ? "-2" : "-1");
  expect(saved.account).toBe(
    change === "account" ? money.accounts.find((a) => a.label === "Savings")?.id : f.id,
  );
});

it("lets a quick expense choose the one remaining account when the selected one goes away", async () => {
  const f = await setup();
  const spare = await createAccount(f.session, "spare", {
    name: "Spare",
    type: "savings",
    currency: "GBP",
    openingBalance: "0",
    date: money.today,
  });
  await act(() => money.refresh());
  const close = vi.fn();
  await screen(f, h(TransactionDialog, { quick: true, open: true, onOpenChange: close }));
  await fill("Amount (GBP)", "7.20");
  await fill("Note (optional)", "Bus fare");
  await select("Account", "Spare");
  await deleteAccount(f.session, spare.id);
  await act(() => money.refresh());
  expect(money.accounts.map(({ id }) => id)).toEqual([f.id]);
  await submit();
  expect(close).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "can't read that account",
  );
  expect(field("Account").textContent).toBe("Choose an account");
  expect(await allTransactions(f.session)).toHaveLength(1);
  await select("Account", "Daily spending");
  expect(field("Account").textContent).toBe("Daily spending");
  expect(field("Amount (GBP)").value).toBe("7.20");
  expect(field("Note (optional)").value).toBe("Bus fare");
  await submit();
  expect(close).toHaveBeenCalledWith(false);
  expect(await allTransactions(f.session)).toContainEqual(
    expect.objectContaining({ account: f.id, amount: "-7.20", description: "Expense\nBus fare" }),
  );
});

it("locks a pending quick expense and reopens every field after a refused save", async () => {
  const f = await setup();
  const close = vi.fn();
  await screen(f, h(TransactionDialog, { quick: true, open: true, onOpenChange: close }));
  await fill("Amount (GBP)", "7.20");
  await fill("Note (optional)", "My last words");
  const entered = deferred<void>();
  const release = deferred<void>();
  f.intercept(async (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith(".ttl")) {
      entered.resolve();
      await release.promise;
      return new Response(null, { status: 403 });
    }
    return f.pod.fetch(input, init);
  });
  await act(async () => {
    must(document.querySelector('[role="dialog"] form')).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await entered.promise;
  });
  const locked = () =>
    ["Amount (GBP)", "Paid to (optional)", "Note (optional)"].every((label) =>
      field(label).closest("[inert], :disabled"),
    );
  const pending = locked();
  await act(async () => release.resolve());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.saving).toBe(false);
  });
  expect(close).not.toHaveBeenCalled();
  expect(field("Note (optional)").value).toBe("My last words");
  expect(locked()).toBe(false);
  expect(pending).toBe(true);
});

it.each([
  "account",
  "transaction",
  "transfer",
] as const)("keeps a reopened %s draft when an earlier save completes", async (kind) => {
  const f = await setup();
  await createAccount(f.session, "savings", {
    name: "Savings",
    type: "savings",
    currency: "GBP",
    openingBalance: "0",
    date: money.today,
  });
  await act(() => money.refresh());
  const account = must(money.accounts.find((a) => a.id === f.id));
  const close = vi.fn();
  const created = vi.fn();
  const dialog = (open: boolean) =>
    kind === "account"
      ? h(AccountDialog, { open, onOpenChange: close, onCreated: created })
      : kind === "transaction"
        ? h(TransactionDialog, { account, open, onOpenChange: close })
        : h(TransactionDialog, { account, kind: "transfer", open, onOpenChange: close });
  await screen(f, dialog(true));
  if (kind === "account") await fill("Account name", "First account");
  else {
    if (kind === "transaction") await fill("Paid to", "First purchase");
    else await select("To account", "Savings");
    await fill("Amount (GBP)", "10");
  }
  const entered = deferred<void>();
  const release = deferred<void>();
  let once = true;
  f.intercept(async (input, init) => {
    const response = await f.pod.fetch(input, init);
    if (once && init?.method === "PUT" && String(input).endsWith(".ttl")) {
      once = false;
      entered.resolve();
      await release.promise;
    }
    return response;
  });
  await act(async () => {
    must(document.querySelector('[role="dialog"] form')).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await entered.promise;
  });
  await screen(f, dialog(false));
  await screen(f, dialog(true));
  if (kind === "account") await fill("Account name", "Second account draft");
  else {
    if (kind === "transaction") await fill("Paid to", "Second purchase draft");
    else await select("To account", "Savings");
    await fill("Amount (GBP)", "27");
  }
  await act(async () => {
    release.resolve();
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.saving).toBe(false);
  });
  expect(close).not.toHaveBeenCalled();
  expect(created).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  const draft = field(
    kind === "account" ? "Account name" : kind === "transaction" ? "Paid to" : "Amount (GBP)",
  );
  expect(draft.value).toBe(
    kind === "account"
      ? "Second account draft"
      : kind === "transaction"
        ? "Second purchase draft"
        : "27",
  );
  await submit();
  expect(close).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledWith(false);
  if (kind === "account") expect(created).toHaveBeenCalledOnce();
});

it("shows a pending import as it was reviewed, and doesn't offer other columns for it", async () => {
  const f = await setup();
  const text = `Date,Payee,Amount,Alternative\n${money.today},First,-1,-100\n${money.today},Second,-2,-200`;
  const options = suggestMapping(text).options;
  const rows = (await previewImport(f.session, f.id, "GBP", text, "csv", options)).map(
    (row, index) => ({
      ...row,
      include: index === 1,
      category: must(f.cats[1]).id,
      duplicate: index === 0,
    }),
  );
  await expect(
    commitImport(
      {
        ...f.session,
        fetch: async (input, init) => {
          if (
            init?.method === "PUT" &&
            String(input).endsWith(".json") &&
            String(init.body).includes('"completed"')
          )
            return new Response(null, { status: 500 });
          return f.pod.fetch(input, init);
        },
      },
      f.id,
      "GBP",
      text,
      "csv",
      options,
      rows,
      () => {},
    ),
  ).rejects.toMatchObject({ status: 500 });
  await act(() => money.refresh());
  await screen(f, h(ImportScreen));
  await pickFile(f.app.host, new File([text], "recovery.csv"));
  await waitForText(f.app.host, "CSV ready");
  await click(button("Continue", f.app.host));
  await waitForText(f.app.host, "1 of 2 transactions selected");
  const preview = must(f.app.host.querySelector(".mon-preview-list"));
  expect(preview.textContent).toContain("-£1.00");
  expect(preview.textContent).toContain("-£2.00");
  expect(preview.textContent).not.toContain("-£100.00");
  const checks = Array.from(preview.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
  expect(checks.map((input) => input.checked)).toEqual([false, true]);
  expect(checks.every((input) => input.disabled)).toBe(true);
  expect(f.app.host.textContent).not.toContain("Change columns");
  expect(f.app.host.textContent).not.toContain("the wrong way round");
  expect(
    Array.from(preview.querySelectorAll('[role="combobox"]')).map((select) => select.textContent),
  ).toEqual(["Groceries", "Groceries"]);
  await click(button("Resume import", f.app.host));
  await waitForText(f.app.host, "1 transaction added to Daily spending");
  expect(money.transactions.filter((row) => row.derivedFrom).map((row) => row.amount)).toEqual([
    "-2",
  ]);
});

it("routes initialization Retry through the resumable sample writer", async () => {
  // The sample's size depends on the date, so pin it.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-01T12:00:00Z") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const pod = createDemoPod({ root: "https://retry-sample.example/", latency: 0 });
  let fail = true;
  const session: PodSession = {
    mode: "demo",
    storageUrl: pod.root,
    webId: `${pod.root}me`,
    displayName: "Example",
    subscribe: () => () => {},
    reset: async () => {},
    fetch: async (input, init) => {
      if (fail && init?.method === "PUT" && String(input).endsWith("accounts/current.ttl")) {
        fail = false;
        return new Response(null, { status: 500 });
      }
      return pod.fetch(input, init);
    },
  };
  await mount(h(MoneyProvider, { session, children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.status).toBe("error");
  });
  expect(pod.has(storeOf(session).resolve(".sample-complete"))).toBe(false);
  await act(() => money.refresh());
  expect(money.status).toBe("ready");
  expect(money.accounts).toHaveLength(3);
  expect(money.transactions.length).toBeGreaterThan(65);
  expect(pod.has(storeOf(session).resolve(".sample-complete"))).toBe(true);
});

it("shows orphaned categories as Uncategorised in ledger cards, filters and search, then bulk repairs them", async () => {
  const f = await setup();
  await bulkCategorise(f.session, [f.rowId], must(f.cats[1]).id);
  await saveCategories(f.session, (tree) =>
    tree.filter((category) => category.id !== must(f.cats[1]).id),
  );
  await act(() => money.refresh());
  await screen(f, h(LedgerScreen, { accountId: f.id }));
  expect(categoryOf("Market")).toBe("Category for Market: none");
  await select("Category", "Uncategorised");
  expect(f.app.host.querySelector(".mon-tx")?.textContent).toContain("Market");
  await screen(f, h(TransactionsScreen));
  expect(f.app.host.querySelector(".mon-tx")?.textContent).toContain("Add category");
  await screen(f, h(LedgerScreen, { accountId: f.id }));
  await click(button("Select", f.app.host));
  await click(must(f.app.host.querySelector('input[aria-label="Select Market"]')));
  await select("Categorise selected as", "Fun");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.saving).toBe(false);
  });
  expect(money.transactions.find((row) => row.id === f.rowId)?.category).toBe(must(f.cats[2]).id);
});

it.each([
  "failed first",
  "partially deleted",
  "lost response",
  "lost connection",
] as const)("deletes a selection at once, and offers Undo for what went after %s", async (phase) => {
  navigation.query = "";
  const f = await setup();
  const { toast } = await import("@jeswr/suite-ui");
  const [told, spare, failed] = (["success", "message", "error"] as const).map((kind) => {
    const spy = vi.spyOn(toast, kind);
    onTestFinished(() => spy.mockRestore());
    return spy;
  }) as [ReturnType<typeof vi.spyOn>, ReturnType<typeof vi.spyOn>, ReturnType<typeof vi.spyOn>];
  // In another month, so that it takes two writes.
  await addTransaction(f.session, "second", {
    account: f.id,
    postingTime: "2026-02-03",
    description: "Second purchase",
    currency: "GBP",
    amount: "-5",
  });
  await act(() => money.refresh());
  const before = await allTransactions(f.session);
  await screen(f, h(LedgerScreen, { accountId: f.id }));
  await click(button("Select", f.app.host));
  for (const label of ["Market", "Second purchase"])
    await click(must(f.app.host.querySelector(`input[aria-label="Select ${label}"]`)));
  let writes = 0;
  let down = false;
  const entered = deferred<void>();
  const release = deferred<void>();
  f.intercept(async (input, init) => {
    if (down) throw new TypeError("Failed to fetch");
    if (init?.method === "PUT" && String(input).includes("transactions/")) {
      writes++;
      if (writes === (phase === "failed first" ? 1 : 2)) {
        if (phase.startsWith("lost")) await f.pod.fetch(input, init);
        down = phase === "lost connection";
        entered.resolve();
        await release.promise;
        throw new TypeError("Failed to fetch");
      }
    }
    return f.pod.fetch(input, init);
  });
  await click(button("Delete selected"));
  // No question: this used to ask first, and to have no way back.
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await entered.promise;
  expect(money.transactions).toHaveLength(0);
  await act(async () => release.resolve());
  await saved();
  f.intercept(f.pod.fetch);
  await act(() => money.refresh());
  const said = {
    "failed first": "Failed to fetch",
    "partially deleted": "Deleted 1 of 2 transactions. The rest are still there.",
    "lost response": "Deleted 2 transactions",
    "lost connection":
      "Deleted 1 of 2 transactions. The connection dropped, so Money can't tell whether 1 more was deleted.",
  }[phase];
  const spy = phase === "lost response" ? told : failed;
  expect(spy.mock.calls[0]?.[0]).toBe(said);
  expect(await allTransactions(f.session)).toHaveLength(
    { "failed first": 2, "partially deleted": 1, "lost response": 0, "lost connection": 0 }[phase],
  );
  const offered = (phase === "lost response" ? told : spare).mock.calls[0]?.[1] as
    | { action: { label: string; onClick(): void } }
    | undefined;
  if (phase === "failed first") return expect(offered).toBeUndefined();
  expect(offered?.action.label).toBe("Undo");
  await act(async () => offered?.action.onClick());
  await saved();
  expect(await allTransactions(f.session)).toEqual(before);
  expect(money.transactions).toHaveLength(2);
});

it("deletes a transaction at once and brings the same one back with Undo", async () => {
  const f = await setup();
  const { toast } = await import("@jeswr/suite-ui");
  const told = vi.spyOn(toast, "success");
  // Another app's own statement about it. Undo used to bring back only what Money knows.
  const store = storeOf(f.session);
  const order = async () =>
    [...(await store.read(must(f.rowId.split("#")[0]))).document.dataset].filter(
      (quad) => quad.object.value === "ORD-7",
    ).length;
  const month = await store.read(must(f.rowId.split("#")[0]));
  const extra = await parseMoney(
    `<${f.rowId}> <https://schema.org/orderNumber> "ORD-7" .`,
    month.url,
  );
  for (const quad of extra.dataset) month.document.dataset.add(quad);
  await store.write(month.url, month.document, month.condition);
  await act(() => money.refresh());
  const before = (await allTransactions(f.session)).find((row) => row.id === f.rowId);
  await screen(f, h(TransactionsScreen));
  await click(f.app.host.querySelector(".mon-row-open") as HTMLElement);
  await click(button("Delete"));
  await vi.waitFor(async () => expect(await allTransactions(f.session)).toHaveLength(0));
  await vi.waitFor(() => expect(told).toHaveBeenCalled());
  expect(told.mock.calls[0]?.[0]).toBe("Deleted “Market”");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  const { action } = must(told.mock.calls[0]?.[1]) as unknown as { action: { onClick(): void } };
  await act(async () => action.onClick());
  await vi.waitFor(async () =>
    expect((await allTransactions(f.session)).find((row) => row.id === f.rowId)).toEqual(before),
  );
  await vi.waitFor(() => expect(money.transactions).toHaveLength(1));
  expect(await order()).toBe(1);
  told.mockRestore();
});

it("refreshes Money through the actual extension session's storage-root notification on focus", async () => {
  const f = await setup();
  await f.app.unmount();
  const api = { webId: f.session.webId, fetch: f.pod.fetch };
  const session = await openExtensionSession(api, {
    window: {
      solid: api,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
    },
    grant: {
      grantId: "money-test",
      dataClass: STORAGE_CLASS,
      modes: ["read", "write"],
      purpose: null,
      expiresAt: Date.now() + 60_000,
      targets: [{ kind: "container", url: f.session.storageUrl }],
    },
    fetchRdf: async () => ({ dataset: new MoneyDocument().dataset }),
  });
  const app = await mount(h(MoneyProvider, { session, children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.status).toBe("ready");
  });
  await bulkCategorise(f.session, [f.rowId], must(f.cats[1]).id);
  expect(money.transactions[0]?.category).toBeUndefined();
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.transactions[0]?.category).toBe(must(f.cats[1]).id);
  });
  await app.unmount();
});

it("accepts ancestor container notifications and ignores unrelated URLs and path prefixes", async () => {
  let notify!: (url: string) => void;
  const unsubscribe = vi.fn();
  const f = await setup(false, "https://money-ui.example/storage/alice/", (listener) => {
    notify = listener;
    return unsubscribe;
  });
  for (const url of [
    "https://money-ui.example/",
    "https://money-ui.example/storage/",
    f.session.storageUrl,
    `${f.session.storageUrl}money/`,
    `${f.session.storageUrl}money/transactions/`,
    `${f.session.storageUrl}money/transactions/2026-11.ttl`,
  ]) {
    const category = money.transactions[0]?.category ? undefined : must(f.cats[0]).id;
    await bulkCategorise(f.session, [f.rowId], category);
    await act(async () => notify(url));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(money.transactions[0]?.category).toBe(category);
    });
  }
  const fetches = vi.fn(f.pod.fetch);
  f.intercept(fetches);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await act(async () => {
    for (const url of [
      "https://money-ui.example/storage",
      "https://money-ui.example/stor",
      "https://other.example/",
      `${f.session.storageUrl}music/`,
      `${f.session.storageUrl}money-other/`,
      `${f.session.storageUrl}money`,
      "invalid",
    ])
      notify(url);
    await vi.advanceTimersByTimeAsync(101);
  });
  expect(fetches).not.toHaveBeenCalled();
  vi.useRealTimers();
  await f.app.unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

// AUTHORED-BY Codex GPT-6.1-Sol
async function budgetDraft(host: HTMLElement, label: string, text: string) {
  const input = must(
    host.querySelector<HTMLInputElement>(`input[aria-label="Assigned to ${label} (GBP)"]`),
  );
  await act(async () => {
    input.focus();
    must(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set).call(
      input,
      text,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}
it("budgets by keyboard, cancels drafts, validates money, persists and announces overspending with no accessibility violations", async () => {
  const f = await setup();
  const month = money.today.slice(0, 7);
  await addTransaction(f.session, "pay", {
    account: f.id,
    postingTime: money.today,
    currency: "GBP",
    amount: "100",
    description: "Pay",
  });
  await bulkCategorise(f.session, [f.rowId], must(f.cats[1]).id);
  await act(() => money.refresh());
  await screen(f, h(BudgetScreen));
  expect(f.app.host.querySelectorAll("h1")).toHaveLength(1);
  expect(f.app.host.textContent).toContain("Set your first amounts");
  const groceries = await budgetDraft(f.app.host, "Groceries", "10");
  await key(groceries, "Enter");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.saving).toBe(false);
    expect(money.budgets[0]?.assignments[0]?.amount.minor).toBe(1000);
  });
  expect(f.app.host.querySelector(".mon-budget-ready")?.textContent).toContain("£90.00");
  const row = must(
    Array.from(f.app.host.querySelectorAll(".mon-envelope")).find((row) =>
      row.textContent?.includes("Groceries"),
    ),
  );
  expect(row.textContent).toContain("£20.00 of");
  expect(row.textContent).toContain("£10.00 over");
  expect((await loadBudgetHistory(f.session))[0]?.month).toBe(month);
  await key(await budgetDraft(f.app.host, "Groceries", "500"), "Escape");
  expect(groceries.value).toBe("10.00");
  await key(await budgetDraft(f.app.host, "Groceries", "1.001"), "Enter");
  expect(f.app.host.querySelector('[role="alert"]')?.textContent).toBe(
    "Is this 1001 or 1.00? Type the one you mean.",
  );
  await key(await budgetDraft(f.app.host, "Groceries", "200"), "Enter");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.budgets[0]?.assignments[0]?.amount.minor).toBe(20000);
  });
  expect(f.app.host.textContent).toContain("Over-assigned");
  expect(
    (await axe.run(f.app.host, { rules: { "color-contrast": { enabled: false } } })).violations,
  ).toEqual([]);
  await screen(f, h(OverviewScreen));
  expect(f.app.host.querySelector('[aria-label="Budget this month"]')?.textContent).toContain(
    "Over-assigned",
  );
  await f.app.unmount();
  const remount = await mount(h(MoneyProvider, { session: f.session, children: h(BudgetScreen) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(
      remount.host.querySelector<HTMLInputElement>(
        'input[aria-label="Assigned to Groceries (GBP)"]',
      )?.value,
    ).toBe("200.00");
  });
});
it("rolls back a failed budget assignment and keeps a retry path", async () => {
  const f = await setup();
  await screen(f, h(BudgetScreen));
  f.intercept(async (input, init) =>
    init?.method === "PUT" && String(input).endsWith(".ttl")
      ? new Response(null, { status: 500 })
      : f.pod.fetch(input, init),
  );
  await key(await budgetDraft(f.app.host, "Groceries", "30"), "Enter");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(f.app.host.querySelector('[role="alert"]')?.textContent).toContain("Couldn't save");
  });
  expect(money.budgets).toEqual([]);
  expect(
    f.app.host.querySelector<HTMLInputElement>('input[aria-label="Assigned to Groceries (GBP)"]')
      ?.value,
  ).toBe("0.00");
  f.intercept(f.pod.fetch);
  const input = await budgetDraft(f.app.host, "Groceries", "30");
  await act(async () => input.blur());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.budgets[0]?.assignments[0]?.amount.minor).toBe(3000);
  });
});
it("copies the previous month's assignments into an empty month", async () => {
  const f = await setup();
  const date = new Date(`${money.today.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 1);
  await saveBudgetAssignments(
    f.session,
    date.toISOString().slice(0, 7),
    [{ categoryId: must(f.cats[1]).id, amount: budgetAmount("GBP", "80") }],
    [],
  );
  await act(() => money.refresh());
  await screen(f, h(BudgetScreen));
  await click(button("Use last month's amounts", f.app.host));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(
      f.app.host.querySelector<HTMLInputElement>('input[aria-label="Assigned to Groceries (GBP)"]')
        ?.value,
    ).toBe("80.00");
  });
  // Once the month has amounts, there is nothing to fill in.
  expect(f.app.host.textContent).not.toContain("Use last month's amounts");
});
it("copies last month's amounts after assignments have been cleared to zero", async () => {
  const f = await setup();
  const month = money.today.slice(0, 7);
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 1);
  const row = { categoryId: must(f.cats[1]).id, amount: budgetAmount("GBP", "80") };
  await saveBudgetAssignments(f.session, date.toISOString().slice(0, 7), [row], []);
  await saveBudgetAssignments(f.session, month, [{ ...row, amount: budgetAmount("GBP", "0") }], []);
  await act(() => money.refresh());
  await screen(f, h(BudgetScreen));
  expect(button("Use last month's amounts", f.app.host).disabled).toBe(false);
  await click(button("Use last month's amounts", f.app.host));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.budgets.find((file) => file.month === month)?.assignments[0]?.amount.minor).toBe(
      8000,
    );
  });
});
it("gives removed categories unique assignment names", async () => {
  const f = await setup();
  const month = money.today.slice(0, 7);
  await saveBudgetAssignments(
    f.session,
    month,
    ["one", "two"].map((id) => ({
      categoryId: `${f.session.storageUrl}money/categories.ttl#${id}`,
      amount: budgetAmount("GBP", "10"),
    })),
    [],
  );
  await act(() => money.refresh());
  await screen(f, h(BudgetScreen));
  const removed = Array.from(
    f.app.host.querySelectorAll<HTMLInputElement>(
      'input[aria-label^="Assigned to Removed category"]',
    ),
  );
  expect(removed).toHaveLength(2);
  expect(new Set(removed.map((input) => input.getAttribute("aria-label"))).size).toBe(2);
});
it("doesn't list a removed category with no money left under it", async () => {
  const f = await setup();
  await saveBudgetAssignments(
    f.session,
    money.today.slice(0, 7),
    [
      {
        categoryId: `${f.session.storageUrl}money/categories.ttl#merged`,
        amount: budgetAmount("GBP", "0"),
      },
    ],
    [],
  );
  await act(() => money.refresh());
  await screen(f, h(BudgetScreen));
  expect(f.app.host.textContent).not.toContain("Removed category");
  expect(f.app.host.textContent).not.toContain("Other and removed categories");
});
it("shows retained income-category assignments so they can be cleared", async () => {
  const f = await setup();
  const month = money.today.slice(0, 7);
  const income = { id: `${f.session.storageUrl}money/categories.ttl#income`, label: "Income" };
  const salary = {
    id: `${f.session.storageUrl}money/categories.ttl#salary`,
    label: "Salary",
    parent: income.id,
  };
  await saveCategories(f.session, () => [...f.cats, income, salary]);
  await saveBudgetAssignments(
    f.session,
    month,
    [{ categoryId: salary.id, amount: budgetAmount("GBP", "30") }],
    [],
  );
  await act(() => money.refresh());
  await screen(f, h(BudgetScreen));
  expect(
    f.app.host.querySelector<HTMLInputElement>('input[aria-label="Assigned to Salary (GBP)"]')
      ?.value,
  ).toBe("30.00");
  await key(await budgetDraft(f.app.host, "Salary", "0"), "Enter");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(
      money.budgets[0]?.assignments.find((row) => row.categoryId === salary.id)?.amount.minor,
    ).toBe(0);
  });
  expect(f.app.host.querySelector(".mon-budget-ready")?.textContent).toContain("£0.00");
});
it("reflects future reservations and over-assignment in both the budget and Overview", async () => {
  const f = await setup();
  const future = new Date(`${money.today.slice(0, 7)}-01T00:00:00Z`);
  future.setUTCMonth(future.getUTCMonth() + 1);
  await addTransaction(f.session, "pay", {
    account: f.id,
    postingTime: money.today,
    currency: "GBP",
    amount: "500",
    description: "Pay",
  });
  await saveBudgetAssignments(
    f.session,
    future.toISOString().slice(0, 7),
    [{ categoryId: must(f.cats[1]).id, amount: budgetAmount("GBP", "600") }],
    [],
  );
  await act(() => money.refresh());
  await screen(f, h(BudgetScreen));
  expect(f.app.host.querySelector(".mon-budget-ready")?.textContent).toContain("-£100.00");
  expect(f.app.host.textContent).toContain("Over-assigned");
  await screen(f, h(OverviewScreen));
  const summary = f.app.host.querySelector('[aria-label="Budget this month"]');
  expect(summary?.textContent).toContain("£100.00 more than has come in");
  expect(summary?.textContent).toContain("Over-assigned");
});
it.each([
  "9999-12",
  "0001-01",
  "invalid",
])("rejects out-of-range or invalid month %s and explains the fallback", async (month) => {
  const f = await setup();
  navigation.query = `m=${month}`;
  await screen(f, h(BudgetScreen));
  expect(f.app.host.textContent).toContain("Showing this month");
  expect(f.app.host.querySelector('[aria-label="Budget month"]')?.textContent).toContain(
    new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(
      new Date(`${money.today.slice(0, 7)}-01T00:00:00Z`),
    ),
  );
});
it("isolates budget load errors from the ledger and retries the budget", async () => {
  const f = await setup();
  f.intercept(async (input, init) =>
    String(input).endsWith("budgets/")
      ? new Response(null, { status: 500 })
      : f.pod.fetch(input, init),
  );
  await act(() => money.refresh());
  expect(money.status).toBe("ready");
  await screen(f, h(BudgetScreen));
  expect(f.app.host.textContent).toContain("Couldn't calculate your budget");
  f.intercept(f.pod.fetch);
  await act(() => money.refresh());
  expect(f.app.host.textContent).toContain("Set your first amounts");
});

// AUTHORED-BY Claude Opus 5.6
it("adds a payment from anywhere: the name brings its category, and the account is the last used", async () => {
  const f = await setup();
  await createAccount(f.session, "card", {
    name: "Card",
    type: "credit card",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-01-01",
  });
  await bulkCategorise(f.session, [f.rowId], must(f.cats[1]).id);
  await act(() => money.refresh());
  await screen(f, h(OpenAdd));
  await click(button("Open"));
  const name = field("Paid to");
  // The amount is where typing starts, and the account is the one used last.
  expect(document.activeElement).toBe(field("Amount (GBP)"));
  expect(document.querySelector('[role="combobox"][aria-label="Account"]')?.textContent).toBe(
    "Daily spending",
  );
  await fill("Amount (GBP)", "0");
  await submit();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("amount above zero");
  await fill("Amount (GBP)", "4.20");
  await fill("Paid to", "mar");
  await act(async () => name.focus());
  expect(name.getAttribute("aria-expanded")).toBe("true");
  await key(name, "ArrowDown");
  await key(name, "Enter");
  expect(name.value).toBe("Market");
  expect(name.getAttribute("aria-expanded")).toBe("false");
  expect(document.querySelector('[role="combobox"][aria-label="Category"]')?.textContent).toBe(
    "Groceries",
  );
  await select("Account", "Card");
  await fill("Note (optional)", "Two lemons");
  await click(button("Save and add another"));
  await saved();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(field("Amount (GBP)").value).toBe("");
  });
  const row = must(money.transactions.find((item) => item.amount === "-4.20"));
  expect(row).toMatchObject({
    description: "Market\nTwo lemons",
    category: must(f.cats[1]).id,
    postingTime: money.today,
  });
  expect(money.accounts.find((item) => item.id === row.account)?.label).toBe("Card");
  // The sheet stays open for the next one; money received is entered without a sign.
  await click(must(document.querySelector('input[type="radio"][value="in"]')));
  await fill("Amount (GBP)", "12.50");
  await fill("Received from", "Bo");
  await click(button("Add transaction"));
  await saved();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(money.transactions.find((item) => item.description === "Bo")?.amount).toBe("12.50");
});
function OpenAdd() {
  const add = useAddTransaction();
  return h("button", { type: "button", onClick: () => add() }, "Open");
}

it("asks before Back loses an amount in an expense opened from Home", async () => {
  const f = await setup();
  navigation.query = "create=transaction";
  let back: (() => void) | undefined;
  const host: OpenBackLayer = (close, options) => {
    // A dialog opened by its own address normally has no entry over that page.
    if (options.page && !options.always) return;
    back = close;
    return () => {
      back = undefined;
    };
  };
  await f.app.render(
    h(MoneyProvider, {
      session: f.session,
      children: h(BackLayerProvider, {
        value: host,
        children: h(AddTransactionProvider, { children: h(TransactionsScreen) }),
      }),
    }),
  );
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
  expect(back).toBeUndefined();
  await fill("Amount (GBP)", "10");
  expect(back).toBeDefined();
  await act(() => back?.());
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "Discard this transaction?",
  );
  await click(button("Keep editing"));
  expect(field("Amount (GBP)").value).toBe("10");
  expect(leavingNeedsWarning()).toBe(true);
  await key(must(dialog()), "Escape");
  await click(button("Discard"));
  expect(dialog()).toBeNull();
  expect(leavingNeedsWarning()).toBe(false);
});
it("can save just the amount on a quick expense, while income still asks for its source", async () => {
  const f = await setup();
  navigation.query = "create=transaction";
  await screen(f, h(TransactionsScreen));
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
  await fill("Amount (GBP)", "15.45");
  await click(must(document.querySelector('input[type="radio"][value="in"]')));
  await submit();
  expect(dialog()?.textContent).toContain("Enter who it came from");
  await click(must(document.querySelector('input[type="radio"][value="out"]')));
  await click(button("Add transaction", must(dialog())));
  await saved();
  expect(dialog()).toBeNull();
  expect(money.transactions.find((row) => row.amount === "-15.45")).toMatchObject({
    description: "Expense",
    currency: "GBP",
  });
  const stored = await allTransactions(f.session);
  expect(stored.find((row) => row.amount === "-15.45")?.description).toBe("Expense");
});

it("asks for a first account before a first transaction", async () => {
  const f = await setup(true);
  await screen(f, h(OpenAdd));
  await click(button("Open"));
  expect(field("Account name")).toBeDefined();
});

it("files a payment with one tap when its payee is known, and changes one from its category", async () => {
  const f = await setup();
  await bulkCategorise(f.session, [f.rowId], must(f.cats[1]).id);
  const row = await addTransaction(f.session, "again", {
    account: f.id,
    postingTime: money.today,
    description: "Market",
    amount: "-3",
    currency: "GBP",
  });
  await act(() => money.refresh());
  navigation.query = "category=uncategorised";
  await screen(f, h(TransactionsScreen));
  expect(f.app.host.querySelectorAll(".mon-tx")).toHaveLength(1);
  await click(must(document.querySelector('[aria-label="File Market under Groceries"]')));
  await saved();
  expect(money.transactions.find((item) => item.id === row.id)?.category).toBe(must(f.cats[1]).id);
  expect(f.app.host.textContent).toContain("No transactions match this view");
  await click(button("Clear filters", f.app.host));
  expect(f.app.host.querySelector('[role="status"]')?.textContent).toBe(
    "2 transactions · £23.00 out",
  );
  await click(must(document.querySelector('[aria-label="Category for Market: Groceries"]')));
  await click(button("Remove category"));
  await saved();
  expect(money.transactions.filter((item) => item.category)).toHaveLength(1);
});

it("shows a transfer once across accounts, on both sides within them, and never as spending", async () => {
  const f = await setup();
  const savings = await createAccount(f.session, "savings", {
    name: "Savings",
    type: "savings",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-01-01",
  });
  await act(() => money.refresh());
  const find = (id: string) => must(money.accounts.find((account) => account.id === id));
  await createTransfer(f.session, "move", find(f.id), find(savings.id), money.today, "50");
  await act(() => money.refresh());
  navigation.query = "";
  await screen(f, h(TransactionsScreen));
  const moves = () =>
    Array.from(f.app.host.querySelectorAll(".mon-tx"))
      .map((node) => node.textContent)
      .filter((text) => text?.includes("Transfer"));
  expect(moves()).toEqual(["Daily spending to SavingsTransfer£50.00"]);
  expect(f.app.host.querySelector('[role="status"]')?.textContent).toBe(
    "2 transactions · £20.00 out",
  );
  await screen(f, h(LedgerScreen, { accountId: savings.id }));
  expect(moves()).toEqual(["From Daily spendingTransfer+£50.00Balance £50.00"]);
  await screen(f, h(OverviewScreen));
  expect(f.app.host.querySelector('[aria-label^="Spent in "] .mon-big')?.textContent).toBe(
    "£20.00",
  );
});

it("starts a first budget from usual spending", async () => {
  const f = await setup();
  const last = new Date(`${money.today.slice(0, 7)}-01T00:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() - 1);
  await addTransaction(f.session, "before", {
    account: f.id,
    postingTime: last.toISOString().slice(0, 10),
    description: "Market",
    amount: "-41.10",
    currency: "GBP",
    category: must(f.cats[1]).id,
  });
  await act(() => money.refresh());
  navigation.query = "";
  await screen(f, h(BudgetScreen));
  await click(button("Start from your usual spending", f.app.host));
  await saved();
  expect(money.budgets.at(-1)?.assignments).toEqual([
    { categoryId: must(f.cats[1]).id, amount: { currency: "GBP", minor: 4200 } },
  ]);
  expect(f.app.host.querySelector(".mon-envelope")?.textContent).toContain("£42.00 left");
});

it("saves an edit in its own account when that account can't be read, and says why it can't add to one", async () => {
  const f = await setup();
  await f.app.unmount();
  f.intercept(async (input, init) =>
    String(input).endsWith("accounts/current.ttl") && !init?.method
      ? new Response(null, { status: 500 })
      : f.pod.fetch(input, init),
  );
  const app = await mount(h(MoneyProvider, { session: f.session, children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.transactions).toHaveLength(1);
  });
  expect(money.accounts).toEqual([]);
  navigation.query = "";
  await screen({ ...f, app }, h(TransactionsScreen));
  await click(must(app.host.querySelector<HTMLElement>(".mon-row-open")));
  await fill("Amount (GBP)", "21.50");
  // This used to do nothing at all.
  await click(button("Save changes"));
  await vi.waitFor(async () =>
    expect(await allTransactions(f.session)).toMatchObject([
      { id: f.rowId, account: f.id, currency: "GBP", amount: "-21.50" },
    ]),
  );
  await saved();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  const gone = {
    id: f.id,
    label: "Daily spending",
    type: "current",
    currency: "GBP",
    currentBalance: "0",
    asOf: "2026-01-01",
    balance: { id: `${f.id}-b`, account: f.id, amount: "0", currency: "GBP", asOf: "2026-01-01" },
  };
  const close = vi.fn();
  await screen(
    { ...f, app },
    h(TransactionDialog, { account: gone, open: true, onOpenChange: close }),
  );
  await fill("Paid to", "Kiosk");
  await fill("Amount (GBP)", "2");
  await click(button("Add transaction"));
  await waitForText(
    must(document.querySelector<HTMLElement>('[role="dialog"]')),
    "Money can't read that account right now.",
  );
  expect(close).not.toHaveBeenCalled();
  expect(await allTransactions(f.session)).toHaveLength(1);
});

it("never says over-assigned to someone with only spending and no plan", async () => {
  const f = await setup();
  const last = new Date(`${money.today.slice(0, 7)}-01T00:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() - 1);
  await addTransaction(f.session, "card-spending", {
    account: f.id,
    postingTime: last.toISOString().slice(0, 10),
    description: "Market",
    amount: "-600",
    currency: "GBP",
    category: must(f.cats[1]).id,
  });
  await act(() => money.refresh());
  navigation.query = "";
  await screen(f, h(OverviewScreen));
  expect(f.app.host.querySelector('[aria-label="Budget this month"]')?.textContent).toContain(
    "Set an amount for each category",
  );
  expect(f.app.host.textContent).not.toContain("Over-assigned");
  await screen(f, h(BudgetScreen));
  expect(f.app.host.querySelector(".mon-budget-ready .mon-big")?.textContent).toBe("£0.00");
  expect(f.app.host.textContent).not.toContain("Over-assigned");
});

it("says on the overview how many transactions spending leaves out", async () => {
  const f = await setup();
  const month = await storeOf(f.session).read(must(f.rowId.split("#")[0]));
  // Another app may store more decimal places than the currency has.
  for (const key of ["finer", "finest"])
    putTransaction(month.document, {
      id: `${month.url}#${key}`,
      account: f.id,
      postingTime: money.today,
      description: "Fuel",
      amount: "-4.999",
      currency: "GBP",
    });
  await screen(f, h(OverviewScreen));
  const spent = () => must(f.app.host.querySelector('[aria-label^="Spent in "]')).textContent;
  expect(spent()).not.toContain("counted exactly");
  await storeOf(f.session).write(month.url, month.document, month.condition);
  await act(() => money.refresh());
  expect(f.app.host.querySelector('[aria-label^="Spent in "] .mon-big')?.textContent).toBe(
    "£20.00",
  );
  expect(spent()).toContain(
    "2 transactions this month have amounts that can't be counted exactly in GBP, so they aren't included.",
  );
});

/** Daily spending and two more accounts, one of them in euros, and a list of every transaction. */
async function withTransfers() {
  const f = await setup();
  for (const [key, currency] of [
    ["Savings", "GBP"],
    ["Card", "GBP"],
    ["Euros", "EUR"],
  ] as const)
    await createAccount(f.session, key.toLowerCase(), {
      name: key,
      type: "savings",
      currency,
      openingBalance: "0",
      date: "2026-01-01",
    });
  await act(() => money.refresh());
  navigation.query = "";
  await screen(f, h(TransactionsScreen));
  const { toast } = await import("@jeswr/suite-ui");
  const told = vi.spyOn(toast, "success");
  const failed = vi.spyOn(toast, "error");
  onTestFinished(() => {
    told.mockRestore();
    failed.mockRestore();
  });
  const account = (label: string) => must(money.accounts.find((row) => row.label === label));
  return {
    ...f,
    told,
    failed,
    account,
    balance: (label: string) => account(label).currentBalance,
    transfers: async () => (await allTransactions(f.session)).filter((row) => row.debitAccount),
    /** Opens the row with this title. */
    open: (title: string) =>
      click(
        must(
          Array.from(f.app.host.querySelectorAll<HTMLElement>(".mon-row-open")).find((node) =>
            node.textContent?.startsWith(title),
          ),
        ),
      ),
    undo: async () => {
      const options = must(told.mock.calls.at(-1)?.[1]) as unknown as {
        action: { onClick(): void };
      };
      await act(async () => options.action.onClick());
      await saved();
    },
    /** Two payments from statements, paired as a transfer by another app. */
    paired: async (amount = "40", days = ["2026-05-04", "2026-05-05"]) => {
      const store = storeOf(f.session);
      const sides = [
        [f.id, "out", `-40`],
        [account("Savings").id, "in", amount],
      ] as const;
      for (const [index, [owner, key, value]] of sides.entries()) {
        const row = await addTransaction(f.session, key, {
          account: owner,
          postingTime: must(days[index]),
          description: `TFR ${key}`,
          amount: value,
          currency: "GBP",
          derivedFrom: store.resolve("statements/other.csv"),
        });
        const month = await store.read(must(row.id.split("#")[0]));
        const node = month.document.node(row.id);
        node.types.add(V.transferClass);
        node.debitAccount = f.id;
        node.creditAccount = account("Savings").id;
        await store.write(month.url, month.document, month.condition);
      }
      await act(() => money.refresh());
    },
  };
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
async function save() {
  await click(button("Save changes"));
  await saved();
}
const picker = (label: string) =>
  must(document.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${label}"]`));

it("edits a transfer from either side, and both sides and both balances change together", async () => {
  const f = await withTransfers();
  await click(button("Add transaction", f.app.host));
  await click(must(document.querySelector('input[type="radio"][value="transfer"]')));
  await select("To account", "Savings");
  await fill("Amount (GBP)", "50");
  await fill("Note (optional)", "Roof");
  await click(button("Move money"));
  await saved();
  expect((await f.transfers()).map((row) => row.description)).toEqual([
    "Transfer\nRoof",
    "Transfer\nRoof",
  ]);
  await f.open("Daily spending to Savings");
  // This used to say that a transfer can't be edited.
  expect(dialog()?.textContent).toContain("Edit transfer");
  expect([
    field("Amount (GBP)").value,
    field("Date").value,
    field("Note (optional)").value,
  ]).toEqual(["50", money.today, "Roof"]);
  expect([picker("From account").textContent, picker("To account").textContent]).toEqual([
    "Daily spending",
    "Savings",
  ]);
  const found = await axe.run(document.body, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
    rules: { "color-contrast": { enabled: false } },
  });
  expect(found.violations).toEqual([]);
  await fill("Amount (GBP)", "0");
  await submit();
  expect(dialog()?.textContent).toContain("amount above zero");
  await fill("Amount (GBP)", "75.50");
  await save();
  expect(dialog()).toBeNull();
  expect([f.balance("Daily spending"), f.balance("Savings")]).toEqual(["904.5", "75.5"]);
  // Now from the side it arrived on.
  await screen(f, h(LedgerScreen, { accountId: f.account("Savings").id }));
  await f.open("From Daily spending");
  await select("From account", "Savings");
  // It can't go to where it came from, so that has to be chosen again.
  await submit();
  expect(dialog()?.textContent).toContain("Choose where it went");
  await select("To account", "Card");
  await save();
  expect(dialog()).toBeNull();
  expect(["Daily spending", "Savings", "Card"].map(f.balance)).toEqual(["980", "-75.5", "75.5"]);
  // A change of currency needs another account in that currency, as when adding one.
  await f.open("To Card");
  await select("From account", "Euros");
  expect(picker("To account").textContent).toBe("Choose an account");
  expect(dialog()?.textContent).toContain("Amount (EUR)");
  await click(button("Save changes"));
  await saved();
  expect(dialog()?.textContent).toContain("Choose where it went");
  expect(await f.transfers()).toHaveLength(2);
});

it("deletes a transfer at once and brings both sides back with Undo", async () => {
  const f = await withTransfers();
  await createTransfer(
    f.session,
    "move",
    f.account("Daily spending"),
    f.account("Savings"),
    money.today,
    "50",
  );
  await act(() => money.refresh());
  const before = await f.transfers();
  await f.open("Daily spending to Savings");
  await click(button("Delete"));
  await saved();
  expect(dialog()).toBeNull();
  expect(await f.transfers()).toEqual([]);
  expect(f.told.mock.calls.map(([message]) => message)).toEqual([
    "Deleted “Daily spending to Savings”",
  ]);
  expect([f.balance("Daily spending"), f.balance("Savings")]).toEqual(["980", "0"]);
  await f.undo();
  expect(await f.transfers()).toEqual(before);
  expect([f.balance("Daily spending"), f.balance("Savings")]).toEqual(["930", "50"]);
});

it("finds a transfer by its accounts, and says when an amount is more exact than the currency", async () => {
  const f = await withTransfers();
  const [from, to] = [f.account("Daily spending"), f.account("Savings")];
  await createTransfer(f.session, "move", from, to, money.today, "50");
  await act(() => money.refresh());
  // Searching for an account used to find none of the transfers that name it.
  navigation.query = "q=spending to sav";
  await screen(f, h(TransactionsScreen));
  expect(f.app.host.querySelectorAll(".mon-row-open")).toHaveLength(1);
  await f.open("Daily spending to Savings");
  await fill("Amount (GBP)", "1.234");
  await submit();
  expect(dialog()?.textContent).toContain("Is this 1234 or 1.23? Type the one you mean.");
  await fill("Amount (GBP)", "1.2345");
  await submit();
  // This used to be the raw "Money reports: invalid-amount".
  expect(dialog()?.textContent).toContain("Enter an amount in GBP with 2 decimal places at most");
  expect(f.failed).not.toHaveBeenCalled();
  expect(typedAmount("JPY", "1.5").message).toBe("Enter an amount in JPY without decimals");
  expect(typedAmount("JPY", "15")).toEqual({ value: "15" });
});

it("takes amounts the way people write them, and asks when one could mean two", async () => {
  expect(typedAmount("GBP", "£1,234.56")).toEqual({ value: "1234.56" });
  expect(typedAmount("GBP", "five").message).toBe("Enter an amount in GBP, such as 12.50");
  expect(typedAmount("JPY", "five").message).toBe("Enter an amount in JPY, such as 1250");
  expect(typedAmount("GBP", "-5").message).toBe("Enter an amount above zero");
  expect(typedAmount("GBP", "-5", { anySign: true })).toEqual({ value: "-5" });
  // What the form filled in from the pod is certain, however it looks.
  expect(typedAmount("KWD", "1.234", { known: "1.234" })).toEqual({ value: "1.234" });
  expect(typedAmount("KWD", "1.235", { known: "1.234" }).message).toContain("1235 or 1.2350");

  const f = await withTransfers();
  const add = async (amount: string) => {
    await screen(f, h(TransactionDialog, { key: amount, open: true, onOpenChange: () => {} }));
    await fill("Amount (GBP)", amount);
    await fill("Paid to", "Garage");
    await submit();
    return (await allTransactions(f.session))
      .filter((row) => row.description === "Garage")
      .map((row) => row.amount);
  };
  expect(await add("1,234")).toEqual([]);
  expect(dialog()?.textContent).toContain("Is this 1234 or 1.23? Type the one you mean.");
  expect(await add("£1,234.56")).toEqual(["-1234.56"]);
  expect((await add("12,50")).sort()).toEqual(["-12.50", "-1234.56"]);
});

it("asks before a half-filled form is lost", async () => {
  const f = await withTransfers();
  const question = () => document.querySelector('[role="alertdialog"]');
  const note = () => dialog()?.querySelector<HTMLInputElement>('[id$="-note"]')?.value;
  // Untouched, it closes at once.
  await f.open("Market");
  await key(must(dialog()), "Escape");
  expect(dialog()).toBeNull();
  expect(leavingNeedsWarning()).toBe(false);
  await f.open("Market");
  await fill("Note (optional)", "Half a thought");
  expect(leavingNeedsWarning()).toBe(true);
  await key(must(dialog()), "Escape");
  expect(question()?.textContent).toContain("Discard your changes?");
  await click(button("Keep editing"));
  expect(note()).toBe("Half a thought");
  await key(must(dialog()), "Escape");
  await click(button("Discard"));
  expect(dialog()).toBeNull();
  expect(leavingNeedsWarning()).toBe(false);
  // The same for a new account and a transfer.
  const close = vi.fn();
  await screen(f, h(AccountDialog, { open: true, onOpenChange: close }));
  await fill("Account name", "Rainy day");
  await key(must(dialog()), "Escape");
  expect(question()?.textContent).toContain("Discard this account?");
  expect(close).not.toHaveBeenCalled();
  await click(button("Discard"));
  expect(close).toHaveBeenCalledWith(false);
  await screen(f, h(TransactionsScreen));
  await createTransfer(f.session, "m", f.account("Savings"), f.account("Card"), money.today, "5");
  await act(() => money.refresh());
  await f.open("Savings to Card");
  await fill("Amount (GBP)", "6");
  await key(must(dialog()), "Escape");
  expect(question()).not.toBeNull();
});

it("refuses an opening date that is still to come", async () => {
  const f = await setup();
  await screen(f, h(AccountDialog, { open: true, onOpenChange: () => {} }));
  await fill("Account name", "Later");
  await fill("Opening date", "2999-01-01");
  await submit();
  expect(dialog()?.textContent).toContain("Choose today or an earlier day as the opening date");
});

it("offers to file a corrected payment the same way from now on", async () => {
  const f = await setup();
  const { Toaster } = await import("@jeswr/suite-ui");
  navigation.query = "";
  await screen(f, h(Fragment, null, h(TransactionsScreen), h(Toaster)));
  const pick = async (from: string, to: string) => {
    await click(must(document.querySelector(`[aria-label="Category for Market: ${from}"]`)));
    await click(button(to, must(dialog())));
    await saved();
  };
  const offer = () =>
    Array.from(document.querySelectorAll("button")).find((node) => node.textContent === "Always");
  // Typed in by hand and never filed: only imports use rules, so there is nothing to offer.
  await pick("none", "Fun");
  expect(offer()).toBeUndefined();
  await pick("Fun", "Groceries");
  expect(document.body.textContent).toContain("Always file “Market” under Groceries?");
  await click(must(offer()));
  await saved();
  const groceries = must(f.cats[1]).id;
  expect((await loadRules(f.session)).rules).toMatchObject([
    { match: "equals", value: "Market", category: groceries },
  ]);
  // The next statement is filed by that rule, for certain and not as a guess.
  const text = "Date,Description,Amount\n2026-01-02,MARKET,-1\n";
  const preview = await previewImport(
    f.session,
    f.id,
    "GBP",
    text,
    "csv",
    suggestMapping(text).options,
    importRules(money.rules, money.categories),
  );
  expect(preview).toMatchObject([{ category: groceries, suggested: undefined }]);
});

it("offers to put back the side that went when the other couldn't be deleted", async () => {
  const f = await withTransfers();
  const { toast } = await import("@jeswr/suite-ui");
  const spare = vi.spyOn(toast, "message");
  onTestFinished(() => spare.mockRestore());
  await f.paired("40", ["2026-04-30", "2026-05-01"]);
  const before = await f.transfers();
  let writes = 0;
  f.intercept(async (input, init) =>
    init?.method === "PUT" && String(input).includes("/transactions/") && ++writes > 1
      ? new Response(null, { status: 500 })
      : f.pod.fetch(input, init),
  );
  await f.open("Daily spending to Savings");
  await click(button("Delete"));
  await saved();
  f.intercept(f.pod.fetch);
  expect(await f.transfers()).toHaveLength(1);
  const [message, options] = must(spare.mock.calls[0]) as unknown as [
    string,
    { action: { label: string; onClick(): void } },
  ];
  expect([message, options.action.label]).toEqual(["Only part of this was deleted", "Put it back"]);
  await act(async () => options.action.onClick());
  await saved();
  expect(await f.transfers()).toEqual(before);
});

it("offers Undo again when it didn't finish, unless something else took the place", async () => {
  const f = await withTransfers();
  const { toast } = await import("@jeswr/suite-ui");
  const spare = vi.spyOn(toast, "message");
  onTestFinished(() => spare.mockRestore());
  await f.open("Market");
  await click(button("Delete"));
  await saved();
  f.breakStorage(true);
  await f.undo();
  f.breakStorage(false);
  await act(() => money.refresh());
  expect(money.transactions).toEqual([]);
  const { action } = must(spare.mock.calls[0]?.[1]) as unknown as {
    action: { label: string; onClick(): void };
  };
  expect([spare.mock.calls[0]?.[0], action.label]).toEqual(["Undo didn't finish", "Try again"]);
  await act(async () => action.onClick());
  await saved();
  expect(money.transactions.map((row) => row.id)).toEqual([f.rowId]);
  // The ID now belongs to an edited copy: trying again could never work.
  await f.open("Market");
  await click(button("Delete"));
  await saved();
  await addTransaction(f.session, "market", {
    account: f.id,
    postingTime: money.today,
    description: "Another",
    amount: "-1",
    currency: "GBP",
  });
  await f.undo();
  expect(f.failed.mock.calls.at(-1)?.[0]).toContain("can't be brought back");
  expect(spare).toHaveBeenCalledOnce();
});

it("keeps the form and changes nothing when a side changed after it was opened", async () => {
  const f = await withTransfers();
  await createTransfer(
    f.session,
    "move",
    f.account("Daily spending"),
    f.account("Savings"),
    money.today,
    "50",
  );
  await act(() => money.refresh());
  await f.open("Daily spending to Savings");
  await fill("Amount (GBP)", "60");
  const store = storeOf(f.session);
  const month = await store.read(must(f.rowId.split("#")[0]));
  month.document.node(`${month.url}#move-credit`).description = "Changed elsewhere";
  await act(() => store.write(month.url, month.document, month.condition));
  await submit();
  expect(f.failed.mock.calls[0]?.[0]).toContain("This item changed elsewhere.");
  expect(field("Amount (GBP)").value).toBe("60");
  expect((await f.transfers()).map((row) => row.amount)).toEqual(["-50", "50"]);
});

it("says what a transfer from statements can change, and can keep its rows as payments", async () => {
  const f = await withTransfers();
  await f.paired("39");
  await f.open("Daily spending to Savings");
  const said = must(dialog()?.textContent);
  expect(said).toContain("£40.00 left and £39.00 arrived. Saving makes both the same.");
  expect(said).toContain(
    `It left on ${dateText("2026-05-04")} and arrived on ${dateText("2026-05-05")}.`,
  );
  expect(said).toContain("Both sides came from statements, so their accounts can't change.");
  expect([picker("From account").disabled, picker("To account").disabled]).toEqual([true, true]);
  await save();
  expect((await f.transfers()).map((row) => [row.amount, row.postingTime])).toEqual([
    ["-40", "2026-05-04"],
    ["40", "2026-05-05"],
  ]);
  await f.open("Daily spending to Savings");
  await click(button("Keep as two transactions"));
  await saved();
  expect(await f.transfers()).toEqual([]);
  expect(f.told.mock.calls.at(-1)?.[0]).toBe("Now two separate transactions");
  const titles = () =>
    Array.from(f.app.host.querySelectorAll(".mon-tx-title")).map((node) => node.textContent);
  expect(titles()).toEqual(["Market", "TFR in", "TFR out"]);
  await f.undo();
  expect(titles()).toEqual(["Market", "Daily spending to Savings"]);
});

it("names what is wrong when the other side is missing, unread or not certain", async () => {
  const f = await withTransfers();
  // In two months, so one side can be out of reach.
  await f.paired("40", ["2026-04-30", "2026-05-01"]);
  f.intercept(async (input, init) =>
    String(input).endsWith("2026-05.ttl") && !init?.method
      ? new Response(null, { status: 500 })
      : f.pod.fetch(input, init),
  );
  await f.app.unmount();
  const app = await mount(h(MoneyProvider, { session: f.session, children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.transactions).toHaveLength(2);
  });
  const g = { ...f, app };
  await screen(g, h(TransactionsScreen));
  const openTransfer = () =>
    click(
      must(
        Array.from(app.host.querySelectorAll<HTMLElement>(".mon-row-open")).find((node) =>
          node.textContent?.startsWith("Daily spending to Savings"),
        ),
      ),
    );
  await openTransfer();
  expect(dialog()?.textContent).toContain("Money can't read all your transactions right now");
  expect(dialog()?.textContent).not.toContain("Delete");
  await click(button("Done"));
  expect(dialog()).toBeNull();
  // Two that fit.
  f.intercept(f.pod.fetch);
  const store = storeOf(f.session);
  const twin = await store.read("transactions/2026-05.ttl");
  const row = must(twin.document.transactions()[0]);
  putTransaction(twin.document, { ...row, id: `${twin.url}#twin` });
  twin.document.node(`${twin.url}#twin`).types.add(V.transferClass);
  await store.write(twin.url, twin.document, twin.condition);
  await act(() => money.refresh());
  await openTransfer();
  expect(dialog()?.textContent).toContain("More than one transaction could be the other side");
  expect(dialog()?.textContent).not.toContain("Delete");
  await click(button("Done"));
  // None at all: the side that is left can go, or stay as a payment.
  await f.pod.fetch(twin.url, { method: "DELETE" });
  await act(() => money.refresh());
  await openTransfer();
  expect(dialog()?.textContent).toContain("Money can't find the other side of this transfer");
  await click(button("Keep as a transaction"));
  await saved();
  expect(f.told.mock.calls.at(-1)?.[0]).toBe("Now a transaction of its own");
  await f.undo();
  await openTransfer();
  await click(button("Delete"));
  await saved();
  expect((await allTransactions(f.session)).map((item) => item.id)).toEqual([f.rowId]);
});

it("edits a transfer when one of its accounts can't be read", async () => {
  const f = await withTransfers();
  await createTransfer(
    f.session,
    "move",
    f.account("Daily spending"),
    f.account("Savings"),
    money.today,
    "50",
  );
  f.intercept(async (input, init) =>
    String(input).endsWith("accounts/savings.ttl")
      ? new Response(null, { status: 500 })
      : f.pod.fetch(input, init),
  );
  await f.app.unmount();
  const app = await mount(h(MoneyProvider, { session: f.session, children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.transactions).toHaveLength(3);
  });
  await screen({ ...f, app }, h(TransactionsScreen));
  await click(
    must(
      Array.from(app.host.querySelectorAll<HTMLElement>(".mon-row-open")).find((node) =>
        node.textContent?.startsWith("Daily spending to"),
      ),
    ),
  );
  expect(picker("To account").textContent).toBe("Another account");
  await fill("Amount (GBP)", "60");
  await save();
  expect(dialog()).toBeNull();
  expect((await f.transfers()).map((row) => row.amount)).toEqual(["-60", "60"]);
});

it("deletes a transfer in a selection from both accounts, and moves the focus on", async () => {
  const f = await withTransfers();
  await createTransfer(
    f.session,
    "move",
    f.account("Daily spending"),
    f.account("Savings"),
    money.today,
    "50",
  );
  await act(() => money.refresh());
  const before = await allTransactions(f.session);
  await click(button("Select", f.app.host));
  await click(must(f.app.host.querySelector('input[aria-label="Select Market"]')));
  expect(f.app.host.textContent).not.toContain("deleted from both its accounts");
  await click(must(f.app.host.querySelector(".mon-select-all input")));
  expect(f.app.host.textContent).toContain("deleted from both its accounts");
  await click(button("Delete selected"));
  await saved();
  expect(await allTransactions(f.session)).toEqual([]);
  expect(f.told.mock.calls.at(-1)?.[0]).toBe("Deleted 2 transactions");
  await f.undo();
  const byId = (rows: Transaction[]) => rows.sort((a, b) => a.id.localeCompare(b.id));
  expect(byId(await allTransactions(f.session))).toEqual(byId(before));
  // One is named.
  await click(button("Select", f.app.host));
  await click(must(f.app.host.querySelector('input[aria-label="Select Market"]')));
  await click(button("Delete selected"));
  await saved();
  expect(f.told.mock.calls.at(-1)?.[0]).toBe("Deleted “Market”");
});

/** What is saved as a file, with its name. */
function downloads() {
  const files: { name: string; blob: Blob }[] = [];
  let blob: Blob | undefined;
  const create = vi.spyOn(URL, "createObjectURL").mockImplementation((value) => {
    blob = value as Blob;
    return "blob:money";
  });
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const press = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    files.push({ name: this.download, blob: must(blob) });
  });
  onTestFinished(() => {
    for (const spy of [create, revoke, press]) spy.mockRestore();
  });
  const text = async () =>
    new TextDecoder("utf-8", { ignoreBOM: true }).decode(
      await must(files.at(-1)).blob.arrayBuffer(),
    );
  return { files, text };
}

it("downloads what the filters show or the rows selected, and imports it back as duplicates", async () => {
  const f = await withTransfers();
  await createTransfer(
    f.session,
    "move",
    f.account("Daily spending"),
    f.account("Savings"),
    money.today,
    "50",
    "Roof",
  );
  await addTransaction(f.session, "formula", {
    account: f.account("Savings").id,
    postingTime: money.today,
    description: "=1+1",
    amount: "3",
    currency: "GBP",
  });
  await act(() => money.refresh());
  const { files, text } = downloads();
  const { toast } = await import("@jeswr/suite-ui");
  const spoken = vi.spyOn(toast, "message");
  onTestFinished(() => spoken.mockRestore());
  await click(button("Download", f.app.host));
  await vi.waitFor(() => expect(files).toHaveLength(1));
  expect(files[0]?.name).toBe(`money-transactions-${money.today}.csv`);
  const all = await text();
  expect(
    all.startsWith("\uFEFFDate,Account,Payee,Category,Amount,Currency,Transfer partner,Notes\r\n"),
  ).toBe(true);
  expect(all.split("\r\n").slice(1, -1).sort()).toEqual(
    [
      `${money.today},Daily spending,Market,,-20.00,GBP,,`,
      `${money.today},Daily spending,Transfer,,-50.00,GBP,Savings,Roof`,
      // Without this one, the rows of Savings didn't add up to what it has.
      `${money.today},Savings,Transfer,,50.00,GBP,Daily spending,Roof`,
      `${money.today},Savings,'=1+1,,3.00,GBP,,`,
    ].sort(),
  );
  // The list shows the transfer once, so the difference is said.
  expect(f.app.host.textContent).toContain("3 transactions");
  await vi.waitFor(() =>
    expect(spoken.mock.calls.map(([words]) => words)).toEqual([
      "Saved 4 rows for 3 transactions: a transfer has one for each of its accounts",
    ]),
  );
  await click(button("Select", f.app.host));
  await click(must(f.app.host.querySelector('input[aria-label="Select Market"]')));
  await click(button("Download selected"));
  await vi.waitFor(() => expect(files).toHaveLength(2));
  expect((await text()).split("\r\n")).toHaveLength(3);
  expect(spoken).toHaveBeenCalledOnce();
  await click(must(f.app.host.querySelector('input[aria-label="Select Market"]')));
  await click(
    must(f.app.host.querySelector('input[aria-label="Select Daily spending to Savings"]')),
  );
  await click(button("Download selected"));
  await vi.waitFor(() => expect(files).toHaveLength(3));
  expect((await text()).split("\r\n")).toHaveLength(4);
  await vi.waitFor(() =>
    expect(spoken.mock.calls.at(-1)?.[0]).toContain("Saved 2 rows for 1 transaction:"),
  );
  // One account's list has its balance after each row, as its page does.
  await screen(f, h(LedgerScreen, { accountId: f.account("Savings").id }));
  await click(button("Download", f.app.host));
  await vi.waitFor(() => expect(files).toHaveLength(4));
  expect(files[3]?.name).toBe(`money-savings-${money.today}.csv`);
  expect(await text()).toContain("Currency,Balance,Transfer partner,Notes");
  expect(await text()).toContain(",53.00,");
  // The whole file, back into one of its accounts.
  await screen(f, h(ImportScreen));
  await select("Import into account", "Savings · GBP");
  const input = must(
    document.querySelector<HTMLInputElement>('input[aria-label="Statement file"]'),
  );
  Object.defineProperty(input, "files", {
    value: [new File([all], "money.csv", { type: "text/csv" })],
    configurable: true,
  });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await vi.waitFor(() => expect(f.app.host.textContent).toContain("CSV ready"));
  await click(button("Continue"));
  await vi.waitFor(() =>
    expect(f.app.host.textContent).toContain(", only the rows of Savings. Change columns"),
  );
  const transfers =
    "1 row is one side of transfers between your accounts. They come in as ordinary payments";
  expect(f.app.host.textContent).toContain(transfers);
  await click(button("Change columns"));
  expect(picker("Rows to import").textContent).toBe("Only Savings");
  expect(f.app.host.textContent).toContain("This file covers 2 accounts");
  expect(f.app.host.textContent).toContain(transfers);
  await click(button("Preview transactions"));
  await vi.waitFor(() =>
    expect(f.app.host.textContent).toContain(
      "0 of 2 transactions selected · 2 possible duplicates",
    ),
  );
});

it("says so when a file can't be saved", async () => {
  const f = await withTransfers();
  const create = vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    throw new Error("No room");
  });
  onTestFinished(() => create.mockRestore());
  await click(button("Download", f.app.host));
  await saved();
  expect(f.failed.mock.calls[0]?.[0]).toBe("Couldn't save the file. Try again.");
});

it("downloads a report, and says when it leaves something out", async () => {
  const f = await setup();
  const { toast } = await import("@jeswr/suite-ui");
  const spare = vi.spyOn(toast, "message");
  onTestFinished(() => spare.mockRestore());
  const { files, text } = downloads();
  await screen(f, h(ReportsScreen));
  await click(button("Download"));
  await vi.waitFor(() => expect(files).toHaveLength(1));
  expect(files[0]?.name).toMatch(/^money-report-gbp-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(await text()).toContain("Spending by category,Uncategorised,,");
  expect(spare).not.toHaveBeenCalled();
  const store = storeOf(f.session);
  await store.saveTransactions([
    {
      id: store.transactionId("odd", money.today),
      account: f.id,
      postingTime: money.today,
      description: "Odd",
      amount: "-1.234",
      currency: "GBP",
    },
  ]);
  await act(() => money.refresh());
  await click(button("Download"));
  await vi.waitFor(() => expect(spare).toHaveBeenCalled());
});

it("asks which accounts an old transfer was between, and saves both sides", async () => {
  const f = await withTransfers();
  const store = storeOf(f.session);
  const old = async (key: string) => {
    const row = await addTransaction(f.session, key.replace(" ", "-"), {
      account: f.id,
      postingTime: money.today,
      description: key,
      amount: "-40",
      currency: "GBP",
    });
    const month = await store.read(must(row.id.split("#")[0]));
    month.document.node(row.id).types.add(V.transferClass);
    await store.write(month.url, month.document, month.condition);
    return row;
  };
  await old("Old move");
  await addTransaction(f.session, "arrived", {
    account: f.account("Savings").id,
    postingTime: money.today,
    description: "Arrived",
    amount: "40",
    currency: "GBP",
  });
  await act(() => money.refresh());
  expect(f.app.host.textContent).toContain("Which accounts? Open it to say");
  await f.open("Old move");
  // This used to open a form whose every save was refused.
  expect(dialog()?.textContent).toContain("Transfer without its accounts");
  await click(button("Save transfer"));
  expect(dialog()?.textContent).toContain("Choose where it went");
  await select("To account", "Card");
  expect(dialog()?.textContent).toContain("One is added to Card. Its balance goes up by £40.00.");
  await select("To account", "Savings");
  expect(dialog()?.textContent).toContain("The two become one transfer. No balance changes");
  const found = await axe.run(document.body, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
    rules: { "color-contrast": { enabled: false } },
  });
  expect(found.violations).toEqual([]);
  await click(button("Save transfer"));
  await saved();
  expect(dialog()).toBeNull();
  expect((await f.transfers()).map((row) => row.amount).sort()).toEqual(["-40", "40"]);
  expect(money.transactions).toHaveLength(3);
  // The next one: nothing fits, so its other side is added.
  await old("Older move");
  await act(() => money.refresh());
  await f.open("Older move");
  await select("To account", "Card");
  await click(button("Save transfer"));
  await saved();
  expect(f.balance("Card")).toBe("40");
  // And one that wasn't a transfer.
  await old("Oldest move");
  await act(() => money.refresh());
  await f.open("Oldest move");
  await click(button("It isn't a transfer"));
  await saved();
  expect(money.unnamedTransfers).toEqual([]);
  await f.open("Oldest move");
  expect(dialog()?.textContent).toContain("Edit transaction");
});

it("asks which payment is the other side when several fit an old transfer", async () => {
  const f = await withTransfers();
  const store = storeOf(f.session);
  for (const [key, account, amount] of [
    ["Old", f.id, "40"],
    ["First", f.account("Savings").id, "-40"],
    ["Second", f.account("Savings").id, "-40"],
  ] as const)
    await addTransaction(f.session, key, {
      account,
      postingTime: money.today,
      description: key,
      amount,
      currency: "GBP",
    });
  const month = await store.read(must(f.rowId.split("#")[0]));
  month.document.node(`${month.url}#Old`).types.add(V.transferClass);
  await store.write(month.url, month.document, month.condition);
  await act(() => money.refresh());
  await f.open("Old");
  await click(button("Save transfer"));
  expect(dialog()?.textContent).toContain("Choose where it came from");
  await select("From account", "Savings");
  await click(button("Save transfer"));
  expect(dialog()?.textContent).toContain("Choose which payment in Savings belongs to it");
  await select("Its other side in Savings", `Second, ${dateText(money.today)}`);
  // It goes on another device before the save.
  const rows = await allTransactions(f.session);
  await deleteTransaction(f.session, must(rows.find((row) => row.description === "Second")));
  await click(button("Save transfer"));
  await saved();
  expect(dialog()?.textContent).toContain("The payment you chose has changed or isn't there");
  // This used to add a payment instead, though the dialog had said that no balance changes.
  await click(button("Save transfer"));
  await saved();
  expect(await f.transfers()).toEqual([]);
  expect(await allTransactions(f.session)).toHaveLength(3);
  expect(f.balance("Savings")).toBe("-40");
  await select("Its other side in Savings", `First, ${dateText(money.today)}`);
  expect(dialog()?.textContent).not.toContain("The payment you chose");
  await click(button("Save transfer"));
  await saved();
  expect(dialog()).toBeNull();
  expect((await f.transfers()).map((row) => row.description).sort()).toEqual(["First", "Old"]);
});

it("finds a payment by its amount, and shows a category month by month", async () => {
  const f = await setup();
  await bulkCategorise(f.session, [f.rowId], must(f.cats[1]).id);
  await act(() => money.refresh());
  navigation.query = "q=£20";
  await screen(f, h(TransactionsScreen));
  expect(f.app.host.querySelectorAll(".mon-row-open")).toHaveLength(1);
  navigation.query = "q=21";
  await screen(f, h(TransactionsScreen));
  expect(f.app.host.querySelectorAll(".mon-row-open")).toHaveLength(0);
  navigation.query = "";
  await screen(f, h(TransactionsScreen));
  const toggle = () =>
    Array.from(f.app.host.querySelectorAll("button")).find((node) =>
      node.textContent?.includes("Month by month"),
    );
  expect(toggle()).toBeUndefined();
  // The parent's months hold what is in the categories under it.
  navigation.query = `category=${encodeURIComponent(must(f.cats[0]).id)}`;
  await screen(f, h(TransactionsScreen));
  await click(must(toggle()));
  expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
  const months = f.app.host.querySelectorAll(".mon-months li");
  expect(months).toHaveLength(6);
  expect(months[5]?.textContent).toContain("£20.00 out");
});

it("compares an account with the bank, and can put its opening balance right", async () => {
  const f = await withTransfers();
  await screen(f, h(LedgerScreen, { accountId: f.id }));
  const type = async (amount: string) => {
    await fill("What your bank says, with pending payments (GBP)", amount);
    return must(dialog()?.querySelector('[role="status"]')?.textContent);
  };
  await click(button("Compare with your bank"));
  expect(dialog()?.textContent).toContain("Money has £980.00 in Daily spending, up to today.");
  expect(await type("980")).toBe("They match.");
  expect(await type("five")).toContain("Enter an amount in GBP");
  expect(await type("1,000.50")).toContain("Your bank has £20.50 more than Money.");
  expect(await type("975")).toContain("Your bank has £5.00 less than Money.");
  expect(dialog()?.textContent).toContain("It would change from £1,000.00 to £995.00.");
  await click(button("Correct the opening balance"));
  await saved();
  expect(dialog()).toBeNull();
  expect(f.balance("Daily spending")).toBe("975");
  await f.undo();
  expect(f.balance("Daily spending")).toBe("980");
});

/** An account of its own type and currency, opened on its page with the bank check up. */
async function checking(type: AccountType, openingBalance: string, currency = "GBP") {
  const f = await withTransfers();
  const { id } = await createAccount(f.session, "checked", {
    name: "Checked",
    type,
    currency,
    openingBalance,
    date: "2026-01-01",
  });
  await act(() => money.refresh());
  await screen(f, h(LedgerScreen, { accountId: id }));
  await click(button("Compare with your bank"));
  const result = () => must(dialog()?.querySelector('[role="status"]')?.textContent);
  const correction = () => dialog()?.textContent?.includes("Correct the opening balance");
  return { ...f, id, result, correction };
}

it("asks what is owed on a card, says it back in words, and allows for one in credit", async () => {
  const f = await checking("credit card", "-250");
  const owed = "What you owe, with pending payments (GBP)";
  expect(dialog()?.textContent).toContain("Money has £250.00 owed in Checked, up to today.");
  await fill(owed, "250");
  // This used to say that the bank has £500 more, and to turn the debt into money.
  expect(f.result()).toBe("You owe £250.00.They match.");
  expect(f.correction()).toBe(false);
  await fill(owed, "-250");
  expect(f.result()).toContain("Leave out the minus sign");
  expect(f.correction()).toBe(false);
  await fill(owed, "0");
  expect(f.result()).toContain("You owe nothing.That is £250.00 less owed than in Money.");
  await fill(owed, "270");
  expect(f.result()).toContain("You owe £270.00.That is £20.00 more owed than in Money.");
  expect(f.result()).toContain("It would change from £250.00 owed to £270.00 owed.");
  await click(button("Correct the opening balance"));
  await saved();
  expect(f.balance("Checked")).toBe("-270");
  // More was paid than was owed.
  await click(button("Compare with your bank"));
  const [, credit] = must(dialog()).querySelectorAll<HTMLInputElement>('input[type="radio"]');
  await click(must(credit));
  await fill(owed, "10");
  expect(f.result()).toContain("You are £10.00 in credit.That is £280.00 less owed than in Money.");
  await click(button("Correct the opening balance"));
  await saved();
  expect(f.balance("Checked")).toBe("10");
  await click(button("Compare with your bank"));
  expect(dialog()?.textContent).toContain("Money has £10.00 in credit in Checked");
  const found = await axe.run(document.body, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
    rules: { "color-contrast": { enabled: false } },
  });
  expect(found.violations).toEqual([]);
});

it("doesn't take an overdraft written without its sign for money", async () => {
  const f = await checking("current", "-50");
  const says = "What your bank says, with pending payments (GBP)";
  await fill(says, "50");
  expect(f.result()).toContain("Money has you £50.00 below zero.");
  expect(f.correction()).toBe(false);
  await fill(says, "-50");
  expect(f.result()).toBe("They match.");
  await fill(says, "51");
  expect(f.correction()).toBe(true);
});

it("counts what is entered up to today, and not what is still to come", async () => {
  const f = await checking("current", "100");
  for (const [key, date] of [
    ["now", money.today],
    ["later", "2099-01-01"],
  ] as const)
    await addTransaction(f.session, key, {
      account: f.id,
      postingTime: date,
      description: key,
      amount: "-10",
      currency: "GBP",
    });
  await act(() => money.refresh());
  await fill("What your bank says, with pending payments (GBP)", "90");
  expect(f.result()).toBe("They match.");
  await fill("What your bank says, with pending payments (GBP)", "100");
  expect(f.result()).toContain("One that your bank still has as pending may not be in its figure");
});

it("says why it can't correct or compare, where it used to show an internal message", async () => {
  const f = await checking("current", "100");
  await addTransaction(f.session, "exact", {
    account: f.id,
    postingTime: money.today,
    description: "Exact",
    amount: "-1",
    currency: "GBP",
  });
  const store = storeOf(f.session);
  const month = await store.read(`transactions/${money.today.slice(0, 7)}.ttl`);
  const row = must((await allTransactions(f.session)).find((item) => item.id.endsWith("#exact")));
  putTransaction(month.document, { ...row, amount: "-1.234" });
  await store.write(month.url, month.document, month.condition);
  await act(() => money.refresh());
  await fill("What your bank says, with pending payments (GBP)", "90");
  expect(f.result()).toContain("more decimals than GBP has, so Money can't correct");
  expect(f.correction()).toBe(false);
  // A currency that only another app knows.
  const account = await store.read("accounts/checked.ttl");
  const balance = must(account.document.balances()[0]);
  putBalance(account.document, { ...balance, currency: "ZZZ" });
  await store.write(account.url, account.document, account.condition);
  const own = await store.read(month.url);
  own.document.node(row.id).types.clear();
  await store.write(own.url, own.document, own.condition);
  await act(() => money.refresh());
  expect(dialog()?.textContent).toContain("Money doesn't know the currency ZZZ");
  expect(dialog()?.querySelector("input")).toBeNull();
});

it("closes once an old transfer is saved though the answer was lost, or shows the transfer", async () => {
  for (const blind of [false, true]) {
    const f = await withTransfers();
    const store = storeOf(f.session);
    const row = await addTransaction(f.session, "Old", {
      account: f.id,
      postingTime: money.today,
      description: "Old",
      amount: "-40",
      currency: "GBP",
    });
    const month = await store.read(must(row.id.split("#")[0]));
    month.document.node(row.id).types.add(V.transferClass);
    await store.write(month.url, month.document, month.condition);
    await act(() => money.refresh());
    await f.open("Old");
    await select("To account", "Savings");
    // The write lands and its answer is lost; when blind, so is the look at what became of it.
    let left = blind ? 2 : 1;
    let landed = false;
    f.intercept(async (url, init) => {
      if (init?.method === "PUT") {
        await f.pod.fetch(url, init);
        landed = true;
      }
      if (landed && left > 0) {
        left -= 1;
        throw new TypeError("Failed to fetch");
      }
      return f.pod.fetch(url, init);
    });
    await click(button("Save transfer"));
    await saved();
    expect(await f.transfers()).toHaveLength(2);
    // It used to become the form for an ordinary payment, whose every save was refused.
    if (blind) expect(dialog()?.textContent).toContain("Edit transfer");
    else expect(dialog()).toBeNull();
    await f.app.unmount();
  }
});

it("asks before the page closes while a deletion or its Undo is being saved", async () => {
  const f = await withTransfers();
  for (const step of ["delete", "undo"] as const) {
    const gate = deferred<void>();
    f.intercept(async (url, init) => {
      if (init?.method === "PUT") await gate.promise;
      return f.pod.fetch(url, init);
    });
    expect(leavingNeedsWarning()).toBe(false);
    if (step === "delete") {
      await f.open("Market");
      await click(button("Delete"));
    } else {
      const { action } = must(f.told.mock.calls.at(-1)?.[1]) as unknown as {
        action: { onClick(): void };
      };
      await act(async () => action.onClick());
    }
    // The list looks finished by now, but closing the page would stop it half-way.
    expect(money.transactions).toHaveLength(step === "delete" ? 0 : 1);
    expect(leavingNeedsWarning()).toBe(true);
    gate.resolve();
    await saved();
    await vi.waitFor(() => expect(leavingNeedsWarning()).toBe(false));
    expect(await allTransactions(f.session)).toHaveLength(step === "delete" ? 0 : 1);
  }
});

it("gives more time to take back a large deletion", async () => {
  const f = await withTransfers();
  for (let index = 0; index < 10; index++)
    await addTransaction(f.session, `more-${index}`, {
      account: f.id,
      postingTime: money.today,
      description: `More ${index}`,
      amount: "-1",
      currency: "GBP",
    });
  await act(() => money.refresh());
  await click(button("Select", f.app.host));
  await click(must(f.app.host.querySelector(".mon-select-all input")));
  await click(must(f.app.host.querySelector('input[aria-label="Select Market"]')));
  await click(button("Delete selected"));
  await saved();
  expect(f.told.mock.calls.at(-1)).toMatchObject(["Deleted 10 transactions", { duration: 8000 }]);
  await f.undo();
  await click(must(f.app.host.querySelector(".mon-select-all input")));
  await click(button("Delete selected"));
  await saved();
  expect(f.told.mock.calls.at(-1)).toMatchObject(["Deleted 11 transactions", { duration: 20_000 }]);
});

it("shows a category's months in each of its currencies, and says what they leave out", async () => {
  const f = await withTransfers();
  const food = must(f.cats[0]).id;
  for (const [key, account, currency, amount] of [
    ["a", f.id, "GBP", "-5"],
    ["b", f.id, "GBP", "-5.001"],
    ["c", f.account("Euros").id, "EUR", "-7"],
  ] as const) {
    const row = await addTransaction(f.session, key, {
      account,
      postingTime: money.today,
      description: key,
      amount: "-1",
      currency,
      category: food,
    });
    const month = await storeOf(f.session).read(must(row.id.split("#")[0]));
    putTransaction(month.document, { ...row, amount });
    await storeOf(f.session).write(month.url, month.document, month.condition);
  }
  await act(() => money.refresh());
  navigation.query = `category=${encodeURIComponent(food)}`;
  await screen(f, h(TransactionsScreen));
  const toggle = Array.from(f.app.host.querySelectorAll("button")).find((node) =>
    node.textContent?.includes("Month by month"),
  );
  await click(must(toggle));
  const history = () => must(f.app.host.querySelector(".mon-ledger-history")?.textContent);
  expect(history()).toContain("£5.00 out");
  expect(history()).toContain(
    "1 transaction in this category has an amount that can't be counted exactly in GBP",
  );
  await select("Currency", "EUR");
  expect(history()).toContain("€7.00 out");
  expect(history()).not.toContain("counted exactly");
});

it("tells accounts of one name apart when it asks where a file goes", async () => {
  const f = await withTransfers();
  await createAccount(f.session, "savings-2", {
    name: "Savings",
    type: "savings",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-01-01",
  });
  await act(() => money.refresh());
  await screen(f, h(ImportScreen));
  await key(picker("Import into account"), "Enter");
  const options = Array.from(document.querySelectorAll('[role="option"]'), (n) => n.textContent);
  expect(options).toContain("Savings · GBP");
  expect(options).toContain("Savings (2) · GBP");
});

it("moves a payment to the account it belongs in", async () => {
  const f = await withTransfers();
  await f.open("Market");
  expect(dialog()?.textContent).toContain("In Daily spending.");
  // The list behind the dialog has a filter of that name.
  const account = () =>
    dialog()?.querySelector<HTMLElement>('[role="combobox"][aria-label="Account"]');
  await key(must(account()), "Enter");
  const options = Array.from(document.querySelectorAll('[role="option"]'), (n) => n.textContent);
  // Its amount is in pounds, so an account in euros is no place for it.
  expect(options).toEqual(["Card", "Daily spending", "Savings"]);
  await click(must(document.querySelectorAll('[role="option"]')[2]) as HTMLElement);
  await save();
  expect(dialog()).toBeNull();
  expect(f.told.mock.calls.at(-1)?.[0]).toBe("Moved to Savings");
  expect([f.balance("Daily spending"), f.balance("Savings")]).toEqual(["1000", "-20"]);
  expect((await allTransactions(f.session)).map((row) => row.id)).toEqual([f.rowId]);
  // Together with another month.
  await f.open("Market");
  await key(must(account()), "Enter");
  await click(must(document.querySelectorAll('[role="option"]')[0]) as HTMLElement);
  await fill("Date", "2026-02-03");
  await save();
  expect(await allTransactions(f.session)).toMatchObject([
    { account: f.account("Card").id, postingTime: "2026-02-03", amount: "-20" },
  ]);
  // A bank wrote this one down for its account.
  await addTransaction(f.session, "bank", {
    account: f.id,
    postingTime: money.today,
    description: "Imported",
    amount: "-2",
    currency: "GBP",
    derivedFrom: storeOf(f.session).resolve("statements/other.csv"),
  });
  await act(() => money.refresh());
  await f.open("Imported");
  expect(account()).toBeNull();
  expect(dialog()?.textContent).toContain("came from a statement, so its account can't change");
});
