// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// r2 review A findings 3 and 4: every Money write proves its folder owner-only (cached per
// session), and a container whose seal failed is sealed again later instead of refused for good.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const mocks = vi.hoisted(() => ({ ensure: vi.fn(), open: vi.fn() }));
vi.mock("@jeswr/pod-access/roles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/pod-access/roles")>()),
  ensurePrivateContainerAccess: mocks.ensure,
}));
vi.mock("@jeswr/storage-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/storage-client")>()),
  createPodClient: mocks.open,
}));
const { createAccount } = await import("../src/apps/money/lib/data/accounts");
const { saveBudgetAssignments } = await import("../src/apps/money/lib/data/budget");
const { saveTarget } = await import("../src/apps/money/lib/data/targets");
const { saveCategories } = await import("../src/apps/money/lib/data/categories");
const { provision } = await import("../src/apps/money/lib/data/container");
const imports = await import("../src/apps/money/lib/data/import");
const { addTransaction } = await import("../src/apps/money/lib/data/ledger");
const { parseMoney } = await import("../src/apps/money/lib/budget");
const { OWNER_ONLY_TRUST_MS, PrivateContainerError, privateContainerCheck } = await import(
  "../src/lib/private-container"
);

beforeEach(() => {
  mocks.ensure.mockReset();
  mocks.open.mockReset();
  mocks.open.mockResolvedValue({ storage: {} });
});

/** A demo pod read in "solid" mode, so the mocked owner-only check decides. */
function pod(root: string) {
  const demo = createDemoPod({ root, latency: 0 });
  const writes: string[] = [];
  /** A new session over the same pod: a new transport, so nothing is verified yet. */
  const session = () => ({
    storageUrl: root,
    webId: `${root}profile#me`,
    mode: "solid" as const,
    fetch: (async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "GET" && request.method !== "HEAD") writes.push(request.url);
      return demo.fetch(input, init);
    }) as typeof globalThis.fetch,
  });
  return { demo, writes, session };
}
const checked = () =>
  mocks.ensure.mock.calls.map(([, url, { created }]) => [String(url), created as boolean]);
const privateUnless =
  (...shared: string[]) =>
  async (_: unknown, url: string) =>
    shared.includes(url) ? { private: false, reasons: [] } : { private: true };

async function seeded(root: string) {
  const p = pod(root);
  mocks.ensure.mockResolvedValue({ private: true });
  const owner = p.session();
  const account = await createAccount(owner, "current", {
    name: "Current",
    type: "current",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-08-31",
  });
  mocks.ensure.mockReset();
  p.writes.length = 0;
  return { ...p, account };
}

describe("Money writes prove their folder owner-only", () => {
  it("stops target writes when the budget folder is shared", async () => {
    const root = "https://targets-shared.test/alice/";
    const { session, writes } = await seeded(root);
    mocks.ensure.mockImplementation(privateUnless(`${root}money/budgets/`));
    const client = session();
    const id = `${root}money/categories.ttl#food`;
    await saveCategories(client, () => [{ id, label: "Food" }]);
    const target = {
      categoryId: id,
      amount: parseMoney("GBP", "5"),
      start: "2026-11",
      repeat: "P1M" as const,
    };
    await expect(saveTarget(client, target, undefined)).rejects.toBeInstanceOf(
      PrivateContainerError,
    );
    expect(checked().at(-1)).toEqual([`${root}money/budgets/`, true]);
    expect(writes).not.toContain(`${root}money/budgets/targets.ttl`);
  });
  it("verifies each folder once per session, never rewriting it", async () => {
    const root = "https://writes-cached.test/alice/";
    const { session, account } = await seeded(root);
    mocks.ensure.mockResolvedValue({ private: true });
    const client = session();
    await saveCategories(client, () => [{ id: `${root}money/categories.ttl#food`, label: "Food" }]);
    await saveCategories(client, (rows) => [
      ...rows,
      { id: `${root}money/categories.ttl#rent`, label: "Rent" },
    ]);
    const tx = { account: account.id, description: "Shop", amount: "-1", currency: "GBP" };
    await addTransaction(client, "a", { ...tx, postingTime: "2026-11-01" });
    await addTransaction(client, "b", { ...tx, postingTime: "2026-11-02" });
    expect(checked()).toEqual([
      [`${root}money/`, false],
      [`${root}money/transactions/`, false],
    ]);
    // A new session verifies again.
    await saveCategories(session(), (rows) => rows);
    expect(checked()).toHaveLength(3);
  });

  it("checks a proven folder again once its trust window passes, refusing it if shared since", async () => {
    const root = "https://writes-expiry.test/alice/";
    const { session } = await seeded(root);
    mocks.ensure.mockResolvedValue({ private: true });
    const client = session();
    const category = (label: string) => () => [
      { id: `${root}money/categories.ttl#${label}`, label },
    ];
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
      await saveCategories(client, category("food"));
      vi.setSystemTime(Date.now() + OWNER_ONLY_TRUST_MS - 1);
      await saveCategories(client, category("rent"));
      expect(checked()).toEqual([[`${root}money/`, false]]);
      // The folder is shared later in the session; after the window the next write sees it.
      mocks.ensure.mockImplementation(privateUnless(`${root}money/`));
      vi.setSystemTime(Date.now() + 1);
      await expect(saveCategories(client, category("fuel"))).rejects.toBeInstanceOf(
        PrivateContainerError,
      );
      expect(checked()).toEqual([
        [`${root}money/`, false],
        [`${root}money/`, false],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses category, budget and import writes into a folder that is not owner-only", async () => {
    const root = "https://writes-shared.test/alice/";
    const { session, account, writes } = await seeded(root);
    mocks.ensure.mockImplementation(privateUnless(`${root}money/`));
    const client = session();
    await expect(
      saveCategories(client, () => [{ id: `${root}money/categories.ttl#food`, label: "Food" }]),
    ).rejects.toBeInstanceOf(PrivateContainerError);
    // The refusal is not cached: the next write checks again and still refuses.
    await expect(
      saveCategories(client, () => [{ id: `${root}money/categories.ttl#food`, label: "Food" }]),
    ).rejects.toBeInstanceOf(PrivateContainerError);
    expect(checked()).toEqual([
      [`${root}money/`, false],
      [`${root}money/`, false],
    ]);

    mocks.ensure.mockImplementation(privateUnless(`${root}money/budgets/`));
    const food = { categoryId: `${root}money/categories.ttl#food`, amount: parseMoney("GBP", "5") };
    await expect(saveBudgetAssignments(client, "2026-11", [food], [])).rejects.toBeInstanceOf(
      PrivateContainerError,
    );
    // The budgets folder this call created was sealed, not just verified.
    expect(checked().at(-1)).toEqual([`${root}money/budgets/`, true]);

    mocks.ensure.mockImplementation(privateUnless(`${root}money/statements/`));
    const text = "Date,Payee,Amount\n2026-11-01,Shop,-10";
    const options = imports.suggestMapping(text).options;
    const preview = await imports.previewImport(client, account.id, "GBP", text, "csv", options);
    await expect(
      imports.commitImport(client, account.id, "GBP", text, "csv", options, preview, () => {}),
    ).rejects.toBeInstanceOf(PrivateContainerError);
    expect(writes).toEqual([`${root}money/budgets/`]);
  });
});

describe("a container whose seal failed (seal pending)", () => {
  it("is sealed again on a later run while it is still empty", async () => {
    const root = "https://seal-retry.test/alice/";
    const { session } = pod(root);
    mocks.ensure.mockRejectedValueOnce(new Error("ACL write failed"));
    await expect(provision(session())).rejects.toBeInstanceOf(PrivateContainerError);
    expect(checked()).toEqual([[`${root}money/`, true]]);
    // A later run sees the folder exists (412) but retries the seal, then carries on.
    mocks.ensure.mockResolvedValue({ private: true });
    await provision(session());
    expect(checked().slice(1, 3)).toEqual([
      [`${root}money/`, true],
      [`${root}money/accounts/`, true],
    ]);
    // Once proven, it is only verified.
    mocks.ensure.mockClear();
    await provision(session());
    expect(checked()[0]).toEqual([`${root}money/`, false]);
  });

  it("is only verified once something is stored in it", async () => {
    const root = "https://seal-full.test/alice/";
    const { demo, session } = pod(root);
    const owner = session();
    const check = privateContainerCheck(owner, "Money");
    await demo.fetch(`${root}money/`, {
      method: "PUT",
      headers: {
        "content-type": "text/turtle",
        link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      },
      body: "",
    });
    mocks.ensure.mockResolvedValueOnce({ private: false, reasons: [] });
    await expect(check(`${root}money/`, true)).rejects.toBeInstanceOf(PrivateContainerError);
    await demo.fetch(`${root}money/note.ttl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: "",
    });
    mocks.ensure.mockResolvedValueOnce({ private: false, reasons: [] });
    await expect(check(`${root}money/`, false)).rejects.toBeInstanceOf(PrivateContainerError);
    expect(checked()).toEqual([
      [`${root}money/`, true],
      [`${root}money/`, false],
    ]);
  });

  it("is never resealed in a demo session", async () => {
    const root = "https://seal-demo.test/alice/";
    const { session } = pod(root);
    const check = privateContainerCheck({ ...session(), mode: "demo" }, "Money");
    await check(`${root}money/`, false).catch(() => {});
    expect(mocks.ensure).not.toHaveBeenCalled();
  });
});
