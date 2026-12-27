// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { checkOwnerOnly } from "@jeswr/pod-access";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyShoppingListOperations,
  EMPTY_SHOPPING_LIST,
  parseShoppingListOperations,
  recipeStore,
  SHOPPING_LIST_LIMITS,
  ShoppingListFullError,
  type ShoppingListOperation,
} from "../src/index.js";

vi.mock("@jeswr/pod-access", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access")>()),
  checkOwnerOnly: vi.fn(),
}));
beforeEach(() => {
  vi.mocked(checkOwnerOnly).mockReset().mockResolvedValue({ private: true });
});
const week = "2026-12-21";
const milk: ShoppingListOperation = { op: "addItem", text: "2 pints milk" };
const banana: ShoppingListOperation = { op: "tick", key: `${week} banana|` };
const all: ShoppingListOperation[] = [
  milk,
  { op: "addItem", text: "  washing \n up liquid " },
  { op: "renameItem", from: "2 pints milk", to: "4 pints milk" },
  banana,
  { op: "tick", key: `${week} onion|2` },
  { op: "untick", key: `${week} onion|2` },
  { op: "setAmount", key: `${week} soup`, amount: 1.5 },
  { op: "setAmount", key: `${week} soup`, amount: 0 },
  { op: "setAmount", key: `${week} toast`, amount: 2 },
  { op: "setAmount", key: `${week} toast`, amount: null },
];
const result = {
  ownItems: ["4 pints milk", "washing up liquid"],
  got: [`${week} banana|`],
  amounts: { [`${week} soup`]: 0 },
};

describe("changes to a shopping list", () => {
  it("are applied in order, and give the same list when applied again", () => {
    const once = applyShoppingListOperations(EMPTY_SHOPPING_LIST, all);
    expect(once).toEqual(result);
    expect(applyShoppingListOperations(once, all)).toEqual(result);
    expect(applyShoppingListOperations(once, [milk, { ...milk, op: "removeItem" }])).toBe(once);
    expect(EMPTY_SHOPPING_LIST).toEqual({ ownItems: [], got: [], amounts: {} });
  });
  it("give the same list twice when items swap names", () => {
    const start = applyShoppingListOperations(EMPTY_SHOPPING_LIST, [
      { op: "addItem", text: "a" },
      { op: "addItem", text: "c" },
    ]);
    const swap: ShoppingListOperation[] = [
      { op: "renameItem", from: "a", to: "b" },
      { op: "renameItem", from: "c", to: "a" },
    ];
    const once = applyShoppingListOperations(start, swap);
    expect(once.ownItems).toEqual(["a", "b"]);
    expect(applyShoppingListOperations(once, swap)).toEqual(once);
  });
  it("keep a renamed item that another device removed", () => {
    const renamed = { op: "renameItem", from: "milk", to: "oat milk" } as const;
    expect(applyShoppingListOperations(EMPTY_SHOPPING_LIST, [renamed]).ownItems).toEqual([
      "oat milk",
    ]);
  });
  it("forget one scope and nothing that only starts like it", () => {
    const list = applyShoppingListOperations(EMPTY_SHOPPING_LIST, [
      milk,
      banana,
      { op: "tick", key: "2026-12-210 banana|" },
      { op: "setAmount", key: `${week} soup`, amount: 2 },
      { op: "setAmount", key: "2026-12-28 soup", amount: 3 },
    ]);
    expect(applyShoppingListOperations(list, [{ op: "forget", scope: week }])).toEqual({
      ownItems: ["2 pints milk"],
      got: ["2026-12-210 banana|"],
      amounts: { "2026-12-28 soup": 3 },
    });
  });
  it("are refused together when the list would be too long, but can always shorten it", () => {
    const fill = (count: number) =>
      Array.from(
        { length: count },
        (_, index) => ({ op: "addItem", text: `item ${index}` }) as const,
      );
    const full = applyShoppingListOperations(EMPTY_SHOPPING_LIST, fill(SHOPPING_LIST_LIMITS.items));
    expect(() => applyShoppingListOperations(full, [milk])).toThrow(ShoppingListFullError);
    expect(
      applyShoppingListOperations(full, [milk, { op: "removeItem", text: "item 0" }]).ownItems,
    ).toHaveLength(SHOPPING_LIST_LIMITS.items);
    const keys = Array.from({ length: SHOPPING_LIST_LIMITS.keys + 1 }, (_, index) => `w ${index}`);
    expect(() =>
      applyShoppingListOperations(
        full,
        keys.map((key) => ({ op: "tick", key })),
      ),
    ).toThrow("The shopping list is full");
    expect(() =>
      applyShoppingListOperations(
        full,
        keys.map((key) => ({ op: "setAmount", key, amount: 1 })),
      ),
    ).toThrow(ShoppingListFullError);
  });
  it("survive being kept as JSON, and leave out what isn't a change", () => {
    const kept: unknown[] = JSON.parse(JSON.stringify([...all, { op: "forget", scope: week }]));
    expect(parseShoppingListOperations(kept)).toEqual(kept);
    const long = "a".repeat(201);
    const wrong = [
      null,
      "tick",
      {},
      { op: "buy", text: "milk" },
      { op: "addItem", text: "  " },
      { op: "addItem", text: 2 },
      { op: "removeItem", text: long },
      { op: "renameItem", from: "a", to: long },
      { op: "renameItem", to: "a" },
      { op: "tick", key: "" },
      { op: "tick", key: "a".repeat(1001) },
      { op: "setAmount", key: "a" },
      { op: "setAmount", amount: 1 },
      { op: "setAmount", key: "a", amount: -1 },
      { op: "setAmount", key: "a", amount: 0.0001 },
      { op: "setAmount", key: "a", amount: 1001 },
      { op: "setAmount", key: "a", amount: Number.NaN },
      { op: "forget" },
    ];
    expect(parseShoppingListOperations(wrong)).toEqual([]);
    expect(parseShoppingListOperations({ op: "tick" })).toEqual([]);
    for (const change of wrong)
      expect(() => applyShoppingListOperations(EMPTY_SHOPPING_LIST, [change as never])).toThrow(
        "Unknown change to the shopping list",
      );
  });
});

const ROOT = "https://pod.example/";
const address = `${ROOT}recipes/shopping/list.ttl`;
async function setup(protocol: "solid" | "lws" = "solid") {
  const storage = createMemoryStorage({ root: ROOT, protocol });
  const { url: box } = await storage.create(ROOT, null, { kind: "container", name: "recipes" });
  const open = () => recipeStore(storage, box, box, `${ROOT}profile#me`);
  /** What another app stored. */
  const put = async (body: string) => {
    const { url: folder } = await storage.create(box, null, {
      kind: "container",
      name: "shopping",
    });
    await storage.create(folder, body, { name: "list.ttl", contentType: "text/turtle" });
  };
  const text = async () => (await storage.read(address)).text();
  return { storage, box, open, store: open(), put, text };
}
const turtle = (statements: string) =>
  `@prefix r: <https://jeswr.org/ns/recipe#>. <#it> a r:ShoppingList; ${statements}.`;

describe("the shopping list of a recipe box", () => {
  it("is empty and makes no file until something is on it", async () => {
    const { store, storage } = await setup();
    const create = vi.spyOn(storage, "create");
    expect(store.shoppingListUrl).toBe(address);
    expect(await store.readShoppingList()).toEqual(EMPTY_SHOPPING_LIST);
    const nothing = await store.changeShoppingList([{ op: "removeItem", text: "milk" }]);
    expect(nothing).toEqual(EMPTY_SHOPPING_LIST);
    expect(create).not.toHaveBeenCalled();
  });
  it("is the same on another device, and isn't listed as a recipe", async () => {
    const { store, open } = await setup();
    const saved = await store.changeShoppingList(all);
    expect(saved).toEqual({ ...result, modified: expect.any(Date) });
    const phone = open();
    expect(await phone.readShoppingList()).toEqual(saved);
    expect(await phone.list()).toEqual({ recipes: [], plans: [], skipped: [] });
  });
  it("isn't written again when the same changes are sent twice", async () => {
    const { store, storage, text } = await setup();
    const saved = await store.changeShoppingList(all);
    const before = await text();
    const write = vi.spyOn(storage, "write");
    expect(await store.changeShoppingList(all)).toMatchObject(result);
    expect(await store.changeShoppingList([banana])).toMatchObject({ got: saved.got });
    expect(await store.changeShoppingList([])).toMatchObject(result);
    expect(write).not.toHaveBeenCalled();
    expect(await text()).toBe(before);
  });
  it("keeps what two devices add when neither has a list yet", async () => {
    const { open } = await setup();
    const [laptop, phone] = [open(), open()];
    await Promise.all([
      laptop.changeShoppingList([milk]),
      phone.changeShoppingList([{ op: "addItem", text: "eggs" }]),
      laptop.changeShoppingList([banana]),
      phone.changeShoppingList([{ op: "setAmount", key: `${week} soup`, amount: 2 }]),
    ]);
    expect(await phone.readShoppingList()).toMatchObject({
      ownItems: ["2 pints milk", "eggs"],
      got: [`${week} banana|`],
      amounts: { [`${week} soup`]: 2 },
    });
  });
  it("gets the changes again after another device saved first", async () => {
    const { store, open, storage } = await setup();
    await store.changeShoppingList([milk]);
    const phone = open();
    const write = storage.write.bind(storage);
    vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
      await phone.changeShoppingList([{ op: "removeItem", text: "2 pints milk" }]);
      return write(...args);
    });
    expect(await store.changeShoppingList([banana])).toMatchObject({
      ownItems: [],
      got: [`${week} banana|`],
    });
  });
  it("bases Undo on the version actually changed, including a tick added during a conflict", async () => {
    const { store, open, storage } = await setup();
    await store.changeShoppingList([milk]);
    const phone = open();
    const write = storage.write.bind(storage);
    vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
      await phone.changeShoppingList([banana]);
      return write(...args);
    });
    const before: string[][] = [];
    const saved = await store.changeShoppingList((list) => {
      before.push(list.got);
      return [banana, { op: "setAmount", key: `${week} soup`, amount: 2 }];
    });
    expect(before).toEqual([[], [banana.key]]);
    expect(saved).toMatchObject({ got: [banana.key], amounts: { [`${week} soup`]: 2 } });
  });
  it("can be changed on a server that sends no version with a save", async () => {
    const { store, storage } = await setup();
    const write = storage.write.bind(storage);
    vi.spyOn(storage, "write").mockImplementation(async (...args) => ({
      ...(await write(...args)),
      etag: null,
      etagSource: "follow-up",
    }));
    await store.changeShoppingList([milk]);
    expect(await store.changeShoppingList([banana])).toMatchObject({
      ownItems: ["2 pints milk"],
      got: [`${week} banana|`],
    });
  });
  it("gives up after several saves by others, and at once on any other failure", async () => {
    const { store, storage } = await setup();
    await store.changeShoppingList([milk]);
    const taken = new StorageError("precondition-failed", { method: "PUT", url: address });
    const write = vi.spyOn(storage, "write").mockRejectedValue(taken);
    await expect(store.changeShoppingList([banana])).rejects.toMatchObject({
      code: "precondition-failed",
    });
    expect(write).toHaveBeenCalledTimes(6);
    write.mockReset().mockRejectedValue(new Error("offline"));
    await expect(store.changeShoppingList([banana])).rejects.toThrow("offline");
    expect(write).toHaveBeenCalledOnce();
    write.mockRestore();
    expect((await store.changeShoppingList([banana])).got).toHaveLength(1);
  });
  it("stays usable when another app wrote values that make no sense", async () => {
    const { store, put, text } = await setup();
    const long = "a".repeat(201);
    await put(
      turtle(
        `r:ownItem "eggs", " eggs ", " ", "${long}", 5; r:gotItem "", "w a"; ` +
          `r:mealAmount "x w a", "2 w a", "-1 w b", "5000 w c", "0.5 w d", "1 "`,
      ),
    );
    expect(await store.readShoppingList()).toEqual({
      ownItems: ["eggs"],
      got: ["w a"],
      amounts: { "w a": 2, "w d": 0.5 },
    });
    const saved = await store.changeShoppingList([
      { op: "setAmount", key: "w a", amount: 1 },
      { op: "removeItem", text: "eggs" },
    ]);
    expect(saved).toMatchObject({ ownItems: [], amounts: { "w a": 1, "w d": 0.5 } });
    // What this version can't use is still there for the app that wrote it.
    expect(await text()).toContain(long);
  });
  it("shows no more than its limits", async () => {
    const { store, put } = await setup();
    const many = (count: number, make: (index: number) => string) =>
      Array.from({ length: count }, (_, index) => `"${make(index)}"`).join();
    await put(
      turtle(
        `r:ownItem ${many(510, (index) => `item ${index}`)}; ` +
          `r:gotItem ${many(2010, (index) => `w ${index}`)}; ` +
          `r:mealAmount ${many(2010, (index) => `1 w ${index}`)}`,
      ),
    );
    const list = await store.readShoppingList();
    expect(list.ownItems).toHaveLength(500);
    expect(list.got).toHaveLength(2000);
    expect(Object.keys(list.amounts)).toHaveLength(2000);
    await store.changeShoppingList([{ op: "forget", scope: "w" }]);
    expect(await store.readShoppingList()).toMatchObject({ got: [], amounts: {} });
  });
  it("is never saved over a file that holds something else", async () => {
    for (const body of ["<#a> <#b> <#c>.", "not turtle <<"]) {
      const { store, put, text } = await setup();
      await put(body);
      await expect(store.readShoppingList()).rejects.toThrow("Couldn't read the shopping list");
      await expect(store.changeShoppingList([milk])).rejects.toThrow("Couldn't read");
      expect(await text()).toBe(body);
    }
  });
  it("reports a failed read instead of showing an empty list", async () => {
    const { store, storage } = await setup();
    vi.spyOn(storage, "read").mockRejectedValue(new Error("offline"));
    await expect(store.readShoppingList()).rejects.toThrow("offline");
  });
  it("stops when its file keeps disappearing", async () => {
    const { store, storage } = await setup();
    vi.spyOn(storage, "read").mockRejectedValue(
      new StorageError("not-found", { method: "GET", url: address }),
    );
    await expect(store.changeShoppingList([milk])).rejects.toMatchObject({
      code: "precondition-failed",
    });
  });
  it.each([
    ["the recipes folder", `${ROOT}recipes/`],
    ["the shopping folder", `${ROOT}recipes/shopping/`],
    ["the list", address],
  ])("holds nothing while others can open %s", async (_what, open) => {
    const { store, storage } = await setup();
    vi.mocked(checkOwnerOnly).mockImplementation(async ({ url }) =>
      url === open ? { private: false, reasons: [] } : { private: true },
    );
    const write = vi.spyOn(storage, "write");
    await expect(store.changeShoppingList([milk])).rejects.toThrow("owner-only");
    expect(write).not.toHaveBeenCalled();
    // Making it private is enough to go on.
    vi.mocked(checkOwnerOnly).mockResolvedValue({ private: true });
    expect((await store.changeShoppingList([milk])).ownItems).toEqual(["2 pints milk"]);
  });
  it("is left to the app where a pod can't keep one", async () => {
    const { store } = await setup("lws");
    expect(store.shoppingListUrl).toBeUndefined();
    expect(await store.readShoppingList()).toEqual(EMPTY_SHOPPING_LIST);
    await expect(store.changeShoppingList([milk])).rejects.toThrow("does not support");
  });
  it("is only made where it belongs", async () => {
    const folder = `${ROOT}recipes/shopping/`;
    const failing = async (
      change: (storage: Awaited<ReturnType<typeof setup>>["storage"]) => void,
      expected: object,
    ) => {
      const { store, storage } = await setup();
      change(storage);
      const write = vi.spyOn(storage, "write");
      await expect(store.changeShoppingList([milk])).rejects.toMatchObject(expected);
      expect(write).not.toHaveBeenCalled();
    };
    // Something else is at the folder's address.
    await failing(
      (storage) => {
        const head = storage.head.bind(storage);
        vi.spyOn(storage, "head").mockImplementation(async (url, options) =>
          url === folder
            ? { ...(await head(`${ROOT}recipes/`, options)), url }
            : head(url, options),
        );
      },
      { code: "scope" },
    );
    for (const [at, code] of [
      [`${ROOT}recipes/`, "forbidden"],
      [folder, "forbidden"],
    ] as const)
      await failing(
        (storage) => {
          const create = storage.create.bind(storage);
          vi.spyOn(storage, "create").mockImplementation(async (parent, ...rest) => {
            if (parent === at) throw new StorageError(code, { method: "PUT", url: at });
            return create(parent, ...rest);
          });
        },
        { code },
      );
    // The server put the file somewhere else.
    await failing(
      (storage) => {
        const create = storage.create.bind(storage);
        vi.spyOn(storage, "create").mockImplementation(async (parent, ...rest) => ({
          ...(await create(parent, ...rest)),
          ...(parent === folder && { url: `${folder}other.ttl` }),
        }));
      },
      { code: "invalid-response" },
    );
  });
});
