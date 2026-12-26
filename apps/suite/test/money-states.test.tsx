// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, click, deferred, h, mount } from "./drive-ui-dom";
import { must } from "./money/helpers";

const navigation = vi.hoisted(() => ({ path: "/money", query: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => navigation.path,
  useSearchParams: () => new URLSearchParams(navigation.query),
}));

import { BudgetScreen } from "../src/apps/money/components/budget";
import { CategoriesScreen } from "../src/apps/money/components/categories";
import { ImportScreen } from "../src/apps/money/components/import";
import { LedgerScreen, TransactionsScreen } from "../src/apps/money/components/ledger";
import { MoneyContent } from "../src/apps/money/components/money-states";
import { AccountsScreen, OverviewScreen } from "../src/apps/money/components/overview";
import { RecurringScreen } from "../src/apps/money/components/recurring";
import { ReportsScreen } from "../src/apps/money/components/reports";
import { RulesScreen } from "../src/apps/money/components/rules";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import { saveBudgetAssignments } from "../src/apps/money/lib/data/budget";
import { saveCategories } from "../src/apps/money/lib/data/categories";
import { provision, storeOf } from "../src/apps/money/lib/data/container";
import { addTransaction } from "../src/apps/money/lib/data/ledger";
import { loadRules, RulesFileError, saveRules } from "../src/apps/money/lib/data/rules";
import { MoneyDocument, parseMoney, putBalance, V } from "../src/apps/money/lib/model";
import { MoneyProvider, useMoney } from "../src/apps/money/state/money-context";
import { readMoneySnapshot } from "../src/apps/money/state/read-snapshot";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";

beforeEach(() => {
  navigation.path = "/money";
  navigation.query = "";
  for (const key of [
    "HTMLFormElement",
    "HTMLSelectElement",
    "DocumentFragment",
    "ShadowRoot",
    "SVGElement",
    "Document",
    "HTMLButtonElement",
  ] as const)
    vi.stubGlobal(key, window[key]);
  vi.stubGlobal("matchMedia", window.matchMedia.bind(window));
});

const today = "2026-11-01";
function fixture() {
  const pod = createDemoPod({ root: "https://money-states.example/", latency: 0 });
  let transport = pod.fetch;
  const fetch = vi.fn<typeof globalThis.fetch>((input, init) => transport(input, init));
  // A real session has no demo seeding; this exercises genuinely absent app containers.
  const session: PodSession = {
    mode: "solid",
    fetch,
    publicFetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}me`,
    displayName: "Example",
    subscribe: () => () => {},
  };
  return {
    pod,
    session,
    fetch,
    intercept: (next: typeof fetch) => {
      transport = next;
    },
  };
}
let money: ReturnType<typeof useMoney>;
function Probe() {
  money = useMoney();
  return null;
}
async function render(session: PodSession, children: ReactNode = h(OverviewScreen)) {
  return mount(
    h(MoneyProvider, {
      session,
      children: h("main", { className: "mon-page" }, h(Probe), h(MoneyContent, { children })),
    }),
  );
}
async function settled() {
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(money.status).not.toBe("loading");
  });
}
function button(host: HTMLElement, label: string) {
  const node = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label,
  );
  if (!node) throw new Error(`Missing button: ${label}`);
  return node;
}

const empties = [
  ["/money", h(OverviewScreen), "No accounts yet", "Add an account"],
  ["/money/accounts", h(AccountsScreen), "No accounts yet", "Add an account"],
  ["/money/budget", h(BudgetScreen), "Set your first amounts", "Add categories"],
  ["/money/categories", h(CategoriesScreen), "No categories yet", "Add category"],
  ["/money/import", h(ImportScreen), "No account to import into yet", "Create an account"],
  ["/money/recurring", h(RecurringScreen), "No recurring payments yet", "Import a statement"],
  ["/money/reports", h(ReportsScreen), "Nothing to report yet", "Import a statement"],
  ["/money/rules", h(RulesScreen), "Add a category first", "Go to categories"],
  ["/money/transactions", h(TransactionsScreen), "No transactions yet", "Import a statement"],
] as const;

it.each(
  empties,
)("%s has one first-use action for absent and empty containers", async (path, screen, heading, action) => {
  for (const present of [false, true]) {
    const f = fixture();
    if (present) await provision(f.session);
    navigation.path = path;
    const app = await render(f.session, screen);
    await settled();
    expect(app.host.querySelectorAll("h1")).toHaveLength(1);
    const state = Array.from(app.host.querySelectorAll(".suite-async-state")).find(
      (node) => node.querySelector("h2")?.textContent === heading,
    );
    expect(state).toBeDefined();
    expect(
      state?.querySelectorAll(".suite-async-actions a, .suite-async-actions button"),
    ).toHaveLength(1);
    const primary = state?.querySelector<HTMLElement>("a, button");
    expect(primary?.textContent).toBe(action);
    primary?.focus();
    expect(document.activeElement).toBe(primary);
    await app.unmount();
  }
});

it("names loading and does not flash first-use content during a delayed read", async () => {
  const f = fixture();
  const release = deferred<void>();
  f.intercept(
    vi.fn(async (input, init) => {
      await release.promise;
      return f.pod.fetch(input, init);
    }),
  );
  const app = await render(f.session);
  expect(app.host.querySelector('[role="status"][aria-label="Loading Money"]')).not.toBeNull();
  expect(app.host.textContent).not.toContain("No accounts yet");
  await act(async () => release.resolve());
  await settled();
  expect(app.host.textContent).toContain("No accounts yet");
});

it.each([
  401,
  403,
  500,
  "network",
  "turtle",
] as const)("re-reads a failed main index (%s) on Retry and restores heading focus", async (failure) => {
  const f = fixture();
  f.intercept(
    vi.fn(async (input, init) => {
      if (String(input).endsWith("money/")) {
        if (failure === "network") throw new TypeError("private network details");
        if (failure === "turtle")
          return new Response("not turtle {{{", { headers: { "content-type": "text/turtle" } });
        return new Response(null, { status: failure });
      }
      return f.pod.fetch(input, init);
    }),
  );
  const app = await render(f.session);
  await settled();
  expect(app.host.querySelector("h1")?.textContent).toBe("Couldn't open Money");
  expect(app.host.textContent).not.toContain("private network details");
  if (failure === 401 || failure === 403) expect(app.host.textContent).toContain("account menu");
  const reads = f.fetch.mock.calls.length;
  f.intercept(vi.fn(f.pod.fetch));
  await click(button(app.host, "Retry"));
  await vi.waitFor(() => expect(app.host.textContent).toContain("No accounts yet"));
  expect(f.fetch.mock.calls.length).toBeGreaterThan(reads);
  expect(document.activeElement).toBe(app.host.querySelector("h1"));
});

async function seed(f: ReturnType<typeof fixture>) {
  const account = await createAccount(f.session, "current", {
    name: "Current account",
    type: "current",
    currency: "GBP",
    openingBalance: "100",
    date: "2026-08-01",
  });
  for (const month of ["09", "10"])
    await addTransaction(f.session, `purchase-${month}`, {
      account: account.id,
      postingTime: `2026-${month}-01`,
      amount: "-5",
      currency: "GBP",
      description: `Purchase ${month}`,
    });
  return account;
}

it("keeps healthy items and last readable copies, dismisses partial problems, and retries repaired documents", async () => {
  const f = fixture();
  await seed(f);
  const app = await render(f.session, h(TransactionsScreen));
  await settled();
  const before = money.transactions;
  let broken = true;
  f.intercept(
    vi.fn(async (input, init) =>
      broken && String(input).endsWith("transactions/2026-09.ttl")
        ? new Response("bad {{{", { headers: { "content-type": "text/turtle" } })
        : f.pod.fetch(input, init),
    ),
  );
  const coldRead = await readMoneySnapshot(f.session, today);
  expect(coldRead.transactions.map((row) => row.description)).toEqual(["Purchase 10"]);
  expect(coldRead.problems).toHaveLength(1);
  await act(() => money.refresh());
  expect(money.transactions).toEqual(expect.arrayContaining(before));
  expect(app.host.textContent).toContain("1 item couldn't be read");
  expect(app.host.textContent).toContain("Purchase 10");
  // Figures from a partial transaction read cannot be dismissed into silence (F1).
  expect(app.host.querySelector('[aria-label="Dismiss read problems"]')).toBeNull();
  broken = false;
  await click(button(app.host, "Retry"));
  expect(money.problems).toEqual([]);
  expect(app.host.querySelector('[aria-label="Money read problems"]')).toBeNull();
});

it("lets a problem that leaves every figure whole be dismissed", async () => {
  const f = fixture();
  await seed(f);
  await storeOf(f.session).put("rules.json", JSON.stringify({ rules: [] }), "application/json", {
    create: true,
  });
  f.intercept(
    vi.fn(async (input, init) =>
      String(input).endsWith("rules.json")
        ? new Response(null, { status: 500 })
        : f.pod.fetch(input, init),
    ),
  );
  const app = await render(f.session, h(TransactionsScreen));
  await settled();
  expect(app.host.textContent).toContain("1 item couldn't be read");
  await click(must(app.host.querySelector('[aria-label="Dismiss read problems"]')));
  expect(app.host.querySelector('[aria-label="Money read problems"]')).toBeNull();
});

describe("partial transaction reads (F1)", () => {
  async function open(screen: (accountId: string) => ReactNode) {
    const f = fixture();
    const account = await seed(f);
    const app = await render(f.session, screen(account.id));
    await settled();
    let broken = false;
    f.intercept(
      vi.fn(async (input, init) =>
        broken && String(input).endsWith("transactions/2026-10.ttl")
          ? new Response(null, { status: 500 })
          : f.pod.fetch(input, init),
      ),
    );
    return {
      f,
      app,
      account,
      fail: async () => {
        broken = true;
        await act(() => money.refresh());
      },
      repair: async () => {
        broken = false;
        await click(button(app.host, "Retry"));
      },
    };
  }

  it("withholds overview balances and keeps the notice until the read is repaired", async () => {
    const { app, fail, repair } = await open(() => h(OverviewScreen));
    expect(app.host.textContent).not.toContain("Incomplete");
    expect(app.host.textContent).toContain("£90.00");
    await fail();
    expect(money.incomplete?.transactions).toBe(true);
    expect(app.host.textContent).not.toContain("£90.00");
    expect(app.host.textContent).not.toContain("£95.00");
    expect(app.host.textContent).toContain("Unavailable (incomplete data)");
    expect(app.host.textContent).toContain("Incomplete: some of your Money data couldn't be read");
    expect(app.host.querySelector('[aria-label="Dismiss read problems"]')).toBeNull();
    await repair();
    expect(app.host.textContent).toContain("£90.00");
    expect(app.host.textContent).not.toContain("Incomplete");
  });

  it("withholds the ledger's current balance, as the overview does", async () => {
    const { app, fail, repair } = await open((id) => h(LedgerScreen, { accountId: id }));
    expect(app.host.textContent).toContain("Current balance £90.00");
    await fail();
    expect(app.host.textContent).not.toContain("£90.00");
    expect(app.host.textContent).toContain("Current balance Unavailable (incomplete data)");
    expect(app.host.textContent).toContain("Incomplete: some of your Money data couldn't be read");
    await repair();
    expect(app.host.textContent).toContain("Current balance £90.00");
  });

  it("marks reports and budget figures incomplete", async () => {
    const reports = await open(() => h(ReportsScreen));
    await reports.fail();
    expect(reports.app.host.textContent).toContain("report figures may be wrong");
    const budget = await open(() => h(BudgetScreen));
    await budget.fail();
    expect(budget.app.host.textContent).toContain("budget figures may be wrong");
  });
});

describe("partial reads, Integration 14 follow-ups", () => {
  it("withholds the ledger's running balance (F1 remainder)", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-20T12:00:00Z") });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const f = fixture();
    const account = await seed(f);
    const app = await render(f.session, h(LedgerScreen, { accountId: account.id }));
    await settled();
    const cards = () =>
      Array.from(app.host.querySelectorAll(".mon-card-balance")).map((n) => n.textContent);
    expect(cards()).toEqual(["Balance £90.00", "Balance £95.00"]);
    f.intercept(
      vi.fn(async (input, init) =>
        String(input).endsWith("transactions/2026-10.ttl")
          ? new Response(null, { status: 500 })
          : f.pod.fetch(input, init),
      ),
    );
    await act(() => money.refresh());
    // The retained October row is still listed, but no running balance is shown for any row.
    expect(cards()).toEqual(Array(2).fill("Balance Unavailable (incomplete data)"));
    expect(app.host.textContent).not.toContain("£90.00");
  });

  it("withholds amounts available to budget while budget figures are partial (M-C)", async () => {
    const f = fixture();
    await seed(f);
    navigation.path = "/money/budget";
    const app = await render(f.session, h(BudgetScreen));
    await settled();
    const ready = () => must(app.host.querySelector(".mon-budget-ready")).textContent;
    expect(ready()).toContain("£");
    f.intercept(
      vi.fn(async (input, init) =>
        String(input).endsWith("transactions/2026-10.ttl")
          ? new Response(null, { status: 500 })
          : f.pod.fetch(input, init),
      ),
    );
    await act(() => money.refresh());
    expect(ready()).toContain("Unavailable (incomplete data)");
    expect(ready()).not.toContain("£");
    expect(app.host.textContent).toContain("amounts available to spend are not shown");
  });

  it("marks reports and budgets incomplete when categories are unreadable on first load (M-A)", async () => {
    const f = fixture();
    await seed(f);
    await storeOf(f.session).put("categories.ttl", "", "text/turtle", { create: true });
    f.intercept(
      vi.fn(async (input, init) =>
        String(input).endsWith("categories.ttl")
          ? new Response(null, { status: 500 })
          : f.pod.fetch(input, init),
      ),
    );
    const snapshot = await readMoneySnapshot(f.session, today);
    expect(snapshot.incomplete.categories).toBe(true);
    navigation.path = "/money/reports";
    const app = await render(f.session, h(ReportsScreen));
    await settled();
    expect(app.host.textContent).toContain("report figures may be wrong");
    expect(app.host.querySelector('[aria-label="Dismiss read problems"]')).toBeNull();
  });

  it("names spending on the overview and counts unreadable accounts for budgets (M-B)", async () => {
    const f = fixture();
    await seed(f);
    await createAccount(f.session, "savings", {
      name: "Savings",
      type: "savings",
      currency: "EUR",
      openingBalance: "10",
      date: "2026-08-01",
    });
    f.intercept(
      vi.fn(async (input, init) =>
        String(input).endsWith("accounts/savings.ttl")
          ? new Response(null, { status: 500 })
          : f.pod.fetch(input, init),
      ),
    );
    const app = await render(f.session, h(OverviewScreen));
    await settled();
    expect(money.incomplete?.accounts).toBe(true);
    expect(app.host.textContent).toContain(
      "balances are not shown and spending totals may be wrong",
    );
    // The overview's budget summary withholds its figure too: a currency may be missing.
    const summary = must(app.host.querySelector('[aria-label="Budget this month"]'));
    expect(summary.textContent).toContain("budget figures may be wrong");
  });

  it("derives status from the retained accounts on refresh, as mutate does (F8)", async () => {
    const f = fixture();
    await seed(f);
    await render(f.session, h(TransactionsScreen));
    await settled();
    expect(money.status).toBe("ready");
    f.intercept(
      vi.fn(async (input, init) =>
        /\/accounts\/[^/]+\.ttl$/.test(String(input))
          ? new Response(null, { status: 500 })
          : f.pod.fetch(input, init),
      ),
    );
    await act(() => money.refresh());
    expect(money.accounts).toHaveLength(1);
    expect(money.status).toBe("ready");
  });

  it("keeps a dismissed notice dismissed across refreshes while the same problem persists (F11)", async () => {
    const f = fixture();
    await seed(f);
    await storeOf(f.session).put("rules.json", JSON.stringify({ rules: [] }), "application/json", {
      create: true,
    });
    let failing = "rules.json";
    f.intercept(
      vi.fn(async (input, init) =>
        String(input).endsWith(failing)
          ? new Response(null, { status: 500 })
          : f.pod.fetch(input, init),
      ),
    );
    const app = await render(f.session, h(TransactionsScreen));
    await settled();
    await click(must(app.host.querySelector('[aria-label="Dismiss read problems"]')));
    await act(() => money.refresh());
    expect(money.problems).toHaveLength(1);
    expect(app.host.querySelector('[aria-label="Money read problems"]')).toBeNull();
    // A different problem brings the notice back.
    await storeOf(f.session).put("categories.ttl", "", "text/turtle", { create: true });
    failing = "categories.ttl";
    await act(() => money.refresh());
    expect(app.host.querySelector('[aria-label="Money read problems"]')).not.toBeNull();
  });

  it("brings a dismissed notice back when the same item fails for a different reason", async () => {
    const f = fixture();
    await seed(f);
    await storeOf(f.session).put("rules.json", JSON.stringify({ rules: [] }), "application/json", {
      create: true,
    });
    let status = 500;
    f.intercept(
      vi.fn(async (input, init) =>
        String(input).endsWith("rules.json")
          ? new Response(null, { status })
          : f.pod.fetch(input, init),
      ),
    );
    const app = await render(f.session, h(TransactionsScreen));
    await settled();
    await click(must(app.host.querySelector('[aria-label="Dismiss read problems"]')));
    status = 503;
    await act(() => money.refresh());
    expect(app.host.querySelector('[aria-label="Money read problems"]')).toBeNull();
    // An access refusal asks for something else (sign in), so it is not the dismissed notice.
    status = 401;
    await act(() => money.refresh());
    expect(money.problems).toHaveLength(1);
    const notice = must(app.host.querySelector('[aria-label="Money read problems"]'));
    expect(notice.textContent).toContain("Check your sign-in");
  });

  it("warns on Import that rules are not applied while they are unreadable (M-D)", async () => {
    const f = fixture();
    await seed(f);
    await storeOf(f.session).put("rules.json", JSON.stringify({ rules: [] }), "application/json", {
      create: true,
    });
    f.intercept(
      vi.fn(async (input, init) =>
        String(input).endsWith("rules.json")
          ? new Response(null, { status: 500 })
          : f.pod.fetch(input, init),
      ),
    );
    navigation.path = "/money/import";
    const app = await render(f.session, h(ImportScreen));
    await settled();
    expect(app.host.textContent).toContain(
      "Your rules couldn't be loaded, so this import files transactions by category name",
    );
  });
});

it("shows records with unreadable links as read-only and warns before deleting them (int6 money F3)", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-20T12:00:00Z") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const f = fixture();
  const account = await seed(f);
  const store = storeOf(f.session);
  const shard = await store.read("transactions/2026-10.ttl");
  const id = must(shard.document.transactions()[0]).id;
  const extra = await parseMoney(`<${id}> <${V.derivedFrom}> <#stmtA>, <#stmtB> .`, shard.url);
  for (const quad of extra.dataset) shard.document.dataset.add(quad);
  await store.write(shard.url, shard.document, shard.condition);
  const app = await render(f.session, h(LedgerScreen, { accountId: account.id }));
  await settled();
  await click(button(app.host, "Select"));
  const card = must(
    Array.from(app.host.querySelectorAll(".mon-tx")).find((node) =>
      node.textContent?.includes("Purchase 10"),
    ),
  );
  const open = must(card.querySelector<HTMLButtonElement>(".mon-row-open"));
  expect(open.disabled).toBe(true);
  expect(open.textContent).toContain("Read-only");
  await click(must(card.querySelector<HTMLInputElement>('input[type="checkbox"]')));
  expect(app.host.textContent).toContain("Deselect read-only transactions");
  // Said before the button is pressed, which now deletes at once.
  expect(document.body.textContent).toContain(
    "Some selected transactions hold links Money can't read; deleting removes them too.",
  );
  const { toast } = await import("@jeswr/suite-ui");
  const told = vi.spyOn(toast, "success");
  onTestFinished(() => told.mockRestore());
  const links = async () =>
    [...(await store.read(shard.url)).document.dataset].filter(
      (quad) => quad.subject.value === id && quad.predicate.value === V.derivedFrom,
    ).length;
  await click(button(app.host, "Delete selected"));
  await vi.waitFor(() => expect(told).toHaveBeenCalled());
  expect(await links()).toBe(0);
  // Undo brings those links back too.
  const { action } = must(told.mock.calls[0]?.[1]) as unknown as { action: { onClick(): void } };
  await act(async () => action.onClick());
  await vi.waitFor(async () => expect(await links()).toBe(2));
});

it("a listed document's 404 is a read problem, while an absent app is empty", async () => {
  const f = fixture();
  await seed(f);
  f.intercept(
    vi.fn(async (input, init) =>
      String(input).endsWith("accounts/current.ttl")
        ? new Response(null, { status: 404 })
        : f.pod.fetch(input, init),
    ),
  );
  const snapshot = await readMoneySnapshot(f.session, today);
  expect(snapshot.problems).toEqual([
    expect.objectContaining({ kind: "accounts", error: expect.objectContaining({ status: 404 }) }),
  ]);
  const app = await render(f.session);
  await settled();
  expect(app.host.textContent).toContain("Couldn't open Money");
  expect(app.host.textContent).not.toContain("No accounts yet");
});

it.each([
  "accounts/",
  "transactions/",
])("a required %s index's 404 is a whole-view failure", async (path) => {
  const f = fixture();
  await seed(f);
  f.intercept(
    vi.fn(async (input, init) =>
      String(input).endsWith(`money/${path}`)
        ? new Response(null, { status: 404 })
        : f.pod.fetch(input, init),
    ),
  );
  const app = await render(f.session);
  await settled();
  expect(money.status).toBe("error");
  expect(app.host.querySelector("h1")?.textContent).toBe("Couldn't open Money");
  expect(app.host.textContent).not.toContain("No accounts yet");
});

it("retains the visible snapshot if the main container fails on refresh", async () => {
  const f = fixture();
  await seed(f);
  const app = await render(f.session);
  await settled();
  f.intercept(vi.fn(async () => new Response(null, { status: 500 })));
  await act(() => money.refresh());
  expect(app.host.textContent).toContain("Money couldn't be refreshed");
  expect(app.host.textContent).toContain("Current account");
});

it("uses the latest balance across readable account documents", async () => {
  const f = fixture();
  const account = await seed(f);
  const store = storeOf(f.session);
  const document = new MoneyDocument();
  putBalance(document, {
    id: `${store.resolve("accounts/snapshot.ttl")}#balance`,
    account: account.id,
    amount: "120",
    currency: "GBP",
    asOf: "2026-10-31",
  });
  await store.write("accounts/snapshot.ttl", document, { create: true });
  const snapshot = await readMoneySnapshot(f.session, today);
  expect(snapshot.accounts[0]?.currentBalance).toBe("120");
  expect(snapshot.problems).toEqual([]);
});

it("requires a readable folder before opening an empty budget for the first time", async () => {
  const f = fixture();
  await seed(f);
  navigation.path = "/money/budget";
  f.intercept(
    vi.fn(async (input, init) =>
      String(input).endsWith("budgets/")
        ? new Response(null, { status: 403 })
        : f.pod.fetch(input, init),
    ),
  );
  const app = await render(f.session, h(BudgetScreen));
  await settled();
  expect(app.host.querySelector("h1")?.textContent).toBe("Couldn't open your budget");
  expect(app.host.textContent).not.toContain("Set your first amounts");
  f.intercept(vi.fn(f.pod.fetch));
  await click(button(app.host, "Retry"));
  expect(app.host.textContent).toContain("Set your first amounts");
});

it("retains readable budget history if its listing becomes unavailable", async () => {
  const f = fixture();
  await seed(f);
  await saveBudgetAssignments(
    f.session,
    "2026-10",
    [
      {
        categoryId: `${storeOf(f.session).resolve("categories.ttl")}#food`,
        amount: { currency: "GBP", minor: 100 },
      },
    ],
    [],
  );
  const app = await render(f.session, h(BudgetScreen));
  await settled();
  const before = money.budgets;
  expect(before).toHaveLength(1);
  f.intercept(
    vi.fn(async (input, init) =>
      String(input).endsWith("budgets/")
        ? new Response(null, { status: 500 })
        : f.pod.fetch(input, init),
    ),
  );
  await act(() => money.refresh());
  expect(money.budgets).toEqual(before);
  expect(app.host.textContent).toContain("1 item couldn't be read");
});

it("offers the shell's Sign in action for a denied read and re-reads after sign-in", async () => {
  const f = fixture();
  let denied = true;
  f.intercept(
    vi.fn(async (input, init) =>
      denied ? new Response(null, { status: 401 }) : f.pod.fetch(input, init),
    ),
  );
  const reauth = vi.fn(async () => {
    denied = false;
    return { id: "test" };
  });
  const app = await mount(
    h(AccountsContext, {
      value: { reauth } as unknown as AccountsContextValue,
      children: h(MoneyProvider, {
        session: f.session,
        children: h(
          "main",
          { className: "mon-page" },
          h(Probe),
          h(MoneyContent, { children: h(AccountsScreen) }),
        ),
      }),
    }),
  );
  await settled();
  await click(button(app.host, "Sign in"));
  expect(reauth).toHaveBeenCalledOnce();
  expect(app.host.textContent).toContain("No accounts yet");
});

it("a listed singleton's 404 is an error rather than first use", async () => {
  const f = fixture();
  await seed(f);
  await storeOf(f.session).put("rules.json", JSON.stringify({ rules: [] }), "application/json", {
    create: true,
  });
  f.intercept(
    vi.fn(async (input, init) =>
      String(input).endsWith("rules.json")
        ? new Response(null, { status: 404 })
        : f.pod.fetch(input, init),
    ),
  );
  const snapshot = await readMoneySnapshot(f.session, today);
  expect(snapshot.rulesProblem).toBe("unavailable");
  expect(snapshot.problems).toEqual([
    expect.objectContaining({ kind: "rules", error: expect.objectContaining({ status: 404 }) }),
  ]);
});

it("keeps the existing reset flow reachable when the rules file is corrupt", async () => {
  const f = fixture();
  await provision(f.session);
  await storeOf(f.session).put("rules.json", "broken JSON", "application/json", { create: true });
  navigation.path = "/money/rules";
  const app = await render(f.session, h(RulesScreen));
  await settled();
  expect(app.host.textContent).toContain("Couldn't read your rules");
  expect(button(app.host, "Retry")).toBeDefined();
  await click(button(app.host, "Start again with no rules"));
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
});

it("distinguishes a searched empty from first use and an empty ledger from a filtered ledger", async () => {
  const f = fixture();
  const account = await createAccount(f.session, "cash", {
    name: "Cash",
    type: "cash",
    currency: "GBP",
    openingBalance: "0",
    date: today,
  });
  const ledger = await render(f.session, h(LedgerScreen, { accountId: account.id }));
  await settled();
  expect(ledger.host.textContent).toContain("No transactions yet");
  await addTransaction(f.session, "old", {
    account: account.id,
    postingTime: "2020-01-01",
    amount: "1",
    currency: "GBP",
    description: "Old",
  });
  await act(() => money.refresh());
  // Every transaction shows at first, however old.
  expect(ledger.host.querySelector(".mon-tx")?.textContent).toContain("Old");
  await ledger.unmount();
  navigation.query = "q=missing";
  const searched = await render(f.session, h(TransactionsScreen));
  await settled();
  expect(searched.host.textContent).toContain("No results for 'missing'");
  await searched.unmount();
  navigation.query = "period=2026-10";
  const filtered = await render(f.session, h(TransactionsScreen));
  await settled();
  expect(filtered.host.textContent).toContain("No transactions match this view");
  await click(button(filtered.host, "Clear filters"));
  expect(filtered.host.querySelector(".mon-tx")?.textContent).toContain("Old");
});

it.each([
  "categories",
  "rules",
] as const)("%s failures have a route error and Retry, not a first-run empty", async (kind) => {
  const f = fixture();
  await provision(f.session);
  navigation.path = `/money/${kind}`;
  f.intercept(
    vi.fn(async (input, init) =>
      String(input).endsWith(kind === "rules" ? "rules.json" : "categories.ttl")
        ? new Response(null, { status: 403 })
        : f.pod.fetch(input, init),
    ),
  );
  const app = await render(f.session, kind === "rules" ? h(RulesScreen) : h(CategoriesScreen));
  await settled();
  expect(app.host.querySelector("h1")?.textContent).toBe(`Couldn't open your ${kind}`);
  f.intercept(vi.fn(f.pod.fetch));
  await click(button(app.host, "Retry"));
  expect(app.host.querySelector("h1")?.textContent).toBe(kind === "rules" ? "Rules" : "Categories");
});

it("skips an out-of-scope budgets/ member without fetching it (F5)", async () => {
  const f = fixture();
  await seed(f);
  await saveBudgetAssignments(
    f.session,
    "2026-10",
    [
      {
        categoryId: `${storeOf(f.session).resolve("categories.ttl")}#food`,
        amount: { currency: "GBP", minor: 100 },
      },
    ],
    [],
  );
  const foreign = "https://elsewhere.example/budgets/2026-09.ttl";
  const requested: string[] = [];
  f.intercept(
    vi.fn(async (input, init) => {
      const url = String(input);
      requested.push(url);
      const response = await f.pod.fetch(input, init);
      if (!url.endsWith("money/budgets/")) return response;
      const text = await response.text();
      return new Response(
        `${text}\n<${url}> <http://www.w3.org/ns/ldp#contains> <${foreign}> .\n`,
        { status: 200, headers: { "content-type": "text/turtle" } },
      );
    }),
  );
  const snapshot = await readMoneySnapshot(f.session, today);
  expect(snapshot.budgetProblem).toBeUndefined();
  expect(snapshot.budgets.map((file) => file.month)).toEqual(["2026-10"]);
  expect(requested.some((url) => url.startsWith("https://elsewhere.example/"))).toBe(false);
});

it("never applies in-memory rules while the rules file is unreadable (F6)", async () => {
  const f = fixture();
  await seed(f);
  await storeOf(f.session).put(
    "rules.json",
    JSON.stringify({ rules: [{ id: "r1", match: "contains", value: "Purchase", category: "x" }] }),
    "application/json",
    { create: true },
  );
  await render(f.session, h(TransactionsScreen));
  await settled();
  expect(money.rules).toHaveLength(1);
  f.intercept(
    vi.fn(async (input, init) =>
      String(input).endsWith("rules.json")
        ? new Response(null, { status: 500 })
        : f.pod.fetch(input, init),
    ),
  );
  await act(() => money.refresh());
  expect(money.rulesProblem).toBe("unavailable");
  expect(money.rules).toEqual([]);
});

it("reads rules.json through a streaming byte cap (F7)", async () => {
  const f = fixture();
  await provision(f.session);
  let pulled = 0;
  const chunk = new Uint8Array(64 * 1024).fill(32);
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (++pulled > 1000) controller.close();
      else controller.enqueue(chunk);
    },
  });
  const client = {
    ...f.session,
    fetch: vi.fn(async () => new Response(body, { status: 200 })),
  };
  await expect(loadRules(client)).rejects.toBeInstanceOf(RulesFileError);
  expect(pulled).toBeLessThan(50);
});

it("tells the user how many matching transactions a rule run skipped (int6 money F2)", async () => {
  const f = fixture();
  const G = `${f.pod.root}money/categories.ttl#groceries`;
  await provision(f.session);
  await saveCategories(f.session, () => [{ id: G, label: "Groceries" }]);
  await saveRules(f.session, () => [{ id: "r1", match: "contains", value: "tesco", category: G }]);
  const account = await createAccount(f.session, "cash", {
    name: "Cash",
    type: "cash",
    currency: "GBP",
    openingBalance: "0",
    date: today,
  });
  const add = (key: string, description: string) =>
    addTransaction(f.session, key, {
      account: account.id,
      postingTime: "2026-10-01",
      amount: "-1",
      currency: "GBP",
      description,
    });
  await add("ok", "Tesco 1");
  const legacy = await add("legacy", "Tesco transfer");
  // An older producer's standalone transfer node, with no account links.
  const store = storeOf(f.session);
  const shard = await store.read(legacy.id.slice(0, legacy.id.indexOf("#")));
  const extra = await parseMoney(`<${legacy.id}> a <${V.transferClass}> .`, shard.url);
  for (const quad of extra.dataset) shard.document.dataset.add(quad);
  await store.write(shard.url, shard.document, shard.condition);
  navigation.path = "/money/rules";
  const app = await render(f.session, h(RulesScreen));
  await settled();
  await click(button(app.host, "Categorise 2 transactions"));
  await vi.waitFor(() =>
    expect(app.host.textContent).toContain(
      "Categorised 1 transaction. Skipped 1 matching transaction that Money can't change",
    ),
  );
});
