// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import {
  applyShoppingListOperations,
  EMPTY_SHOPPING_LIST,
  RecipePrivacyError,
  type RecipeStore,
  SHOPPING_LIST_LIMITS,
  type ShoppingListData,
  ShoppingListFullError,
} from "@jeswr/solid-recipe";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copyKey, deviceKey, readDevice, writeDevice } from "../src/apps/recipes/state/device";
import { createShoppingState } from "../src/apps/recipes/state/shopping-state";
import { discardUnsavedKeys } from "../src/lib/session/device-storage";

const session = { webId: "https://pod.example/profile#me", storageUrl: "https://pod.example/" };
const QUEUE = `recipes:list-changes:${session.webId}:${session.storageUrl}`;
const COPY = copyKey(session.webId, `list:${session.storageUrl}`);
const milk = { op: "addItem", text: "Milk" } as const;
const eggs = { op: "addItem", text: "Eggs" } as const;
const things = Array.from({ length: SHOPPING_LIST_LIMITS.items }, (_, index) => ({
  op: "addItem" as const,
  text: `Thing ${index}`,
}));
const tick = (key: string) => ({ op: "tick", key }) as const;
const untick = (key: string) => ({ op: "untick", key }) as const;

type Store = Pick<RecipeStore, "shoppingListUrl" | "readShoppingList" | "changeShoppingList">;
/** A pod that takes changes in the order they arrive. */
function pod(list: ShoppingListData = EMPTY_SHOPPING_LIST) {
  const store = {
    readShoppingList: vi.fn(async () => list),
    changeShoppingList: vi.fn(async (changes: Parameters<RecipeStore["changeShoppingList"]>[0]) => {
      list = applyShoppingListOperations(
        list,
        typeof changes === "function" ? changes(list) : changes,
      );
      return list;
    }),
  };
  return {
    store: Object.assign<typeof store, Pick<RecipeStore, "shoppingListUrl">>(store, {
      shoppingListUrl: "https://pod.example/shopping/list",
    }),
    now: () => list,
    put: (next: ShoppingListData) => (list = next),
  };
}
const amount = (key: string, amount: number) => ({ op: "setAmount", key, amount }) as const;
const open: ReturnType<typeof createShoppingState>[] = [];
function start(store: Store, onBusy: (busy: boolean) => void = vi.fn()) {
  const state = createShoppingState(store, session, onBusy);
  open.push(state);
  return state;
}
const rest = (ms = 700) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-24T10:00:00Z") });
  localStorage.clear();
});
afterEach(async () => {
  for (const state of open.splice(0)) state.dispose();
  await rest();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("shows a change at once and sends quick ones together", async () => {
  const { store, now } = pod();
  const state = start(store);
  const heard = vi.fn();
  const stop = state.subscribe(heard);
  expect(state.getSnapshot()).toMatchObject({ status: "loading", waiting: 0, place: "pod" });
  state.open();
  state.open();
  await rest(0);
  expect(store.readShoppingList).toHaveBeenCalledOnce();
  expect(state.getSnapshot().status).toBe("ready");
  expect(state.change([milk])).toBe(true);
  state.change([tick("own Milk")]);
  state.change([untick("own Milk")]);
  expect(state.getSnapshot()).toMatchObject({ list: { ownItems: ["Milk"], got: [] }, waiting: 2 });
  expect(store.changeShoppingList).not.toHaveBeenCalled();
  await rest();
  // The last word on one tick is the only one that is sent.
  expect(store.changeShoppingList).toHaveBeenCalledExactlyOnceWith([milk, untick("own Milk")]);
  expect(now().ownItems).toEqual(["Milk"]);
  expect(state.getSnapshot()).toMatchObject({ waiting: 0, problem: undefined });
  expect(localStorage.getItem(QUEUE)).toBeNull();
  state.change([amount("2026-12-21 a", 2)]);
  state.change([amount("2026-12-21 a", 3)]);
  await rest();
  expect(store.changeShoppingList).toHaveBeenLastCalledWith([amount("2026-12-21 a", 3)]);
  stop();
  heard.mockClear();
  state.change([eggs]);
  expect(heard).not.toHaveBeenCalled();
});

it("sends what is changed while something else is being sent", async () => {
  const { store } = pod();
  const send = store.changeShoppingList.getMockImplementation() as typeof store.changeShoppingList;
  let arrive = () => {};
  store.changeShoppingList.mockImplementationOnce(async (changes) => {
    await new Promise<void>((resolve) => {
      arrive = resolve;
    });
    return send(changes);
  });
  const state = start(store);
  state.change([milk]);
  await rest();
  state.change([eggs]);
  await rest();
  // Reading now could show the list from before the change that is on its way.
  await state.retry();
  expect(store.readShoppingList).not.toHaveBeenCalled();
  arrive();
  await rest();
  expect(store.changeShoppingList.mock.calls).toEqual([[[milk]], [[eggs]]]);
  expect(state.getSnapshot()).toMatchObject({ list: { ownItems: ["Eggs", "Milk"] }, waiting: 0 });
});

it("keeps changes without a connection, also over a reload, and sends them once it is back", async () => {
  const { store, now } = pod({ ...EMPTY_SHOPPING_LIST, ownItems: ["Bread"] });
  const first = start(store);
  first.open();
  await rest(0);
  store.changeShoppingList.mockRejectedValue(new TypeError("offline"));
  store.readShoppingList.mockRejectedValue(new TypeError("offline"));
  first.change([milk, tick("own Milk")]);
  await rest();
  expect(first.getSnapshot()).toMatchObject({
    waiting: 2,
    problem: "unreachable",
    status: "ready",
  });
  first.dispose();
  first.dispose();
  await rest(0);

  const second = start(store);
  second.open();
  await rest();
  expect(second.getSnapshot()).toMatchObject({
    list: { ownItems: ["Bread", "Milk"], got: ["own Milk"] },
    status: "ready",
    waiting: 2,
  });
  // Slower and slower, but it keeps trying.
  const tries = () => store.changeShoppingList.mock.calls.length;
  const before = tries();
  await rest(15_000);
  expect(tries()).toBe(before + 1);
  await rest(15_000);
  expect(tries()).toBe(before + 1);
  await rest(15_000);
  expect(tries()).toBe(before + 2);
  store.changeShoppingList.mockReset().mockImplementation(async (changes) => {
    const list = applyShoppingListOperations(
      now(),
      typeof changes === "function" ? changes(now()) : changes,
    );
    return list;
  });
  store.readShoppingList.mockReset().mockImplementation(async () => now());
  dispatchEvent(new Event("online"));
  await rest(0);
  await rest(0);
  expect(store.changeShoppingList).toHaveBeenCalledExactlyOnceWith([milk, tick("own Milk")]);
  expect(second.getSnapshot()).toMatchObject({ waiting: 0, problem: undefined });
});

it("shows another device's changes under its own", async () => {
  const { store, put } = pod();
  const state = start(store);
  await state.refresh();
  expect(store.readShoppingList).not.toHaveBeenCalled();
  state.open();
  await rest(0);
  store.changeShoppingList.mockRejectedValueOnce(new TypeError("offline"));
  state.change([milk]);
  await rest();
  put({ ...EMPTY_SHOPPING_LIST, ownItems: ["Tea"] });
  await state.refresh();
  expect(state.getSnapshot().list.ownItems).toEqual(["Milk", "Tea"]);
  await rest(0);
  expect(state.getSnapshot()).toMatchObject({ waiting: 0, list: { ownItems: ["Milk", "Tea"] } });
});

const meal = "2026-12-21 extra soup";
const carrots = "2026-12-21 carrots|2";
const onion = "2026-12-21 onion|1";
const addition = [amount(meal, 2), tick(carrots), tick(onion)];

it.each([
  "empty",
  "refused",
])("keeps a saved Undo when another tab's earlier read finishes %s", async (late) => {
  const { store, now } = pod();
  const [one, two] = [start(store), start(store)];
  const read = Promise.withResolvers<ShoppingListData>();
  store.readShoppingList.mockImplementationOnce(() => read.promise);
  two.open();
  expect(store.readShoppingList).toHaveBeenCalledOnce();
  const undo = one.addRecipe(addition);
  await rest();
  expect(now().amounts[meal]).toBe(2);
  if (late === "empty") read.resolve(EMPTY_SHOPPING_LIST);
  else read.reject(new StorageError("forbidden", { method: "GET", url: session.storageUrl }));
  await rest(0);
  expect(undo?.()).toBe(true);
  await rest();
  expect(now()).toEqual(EMPTY_SHOPPING_LIST);
  expect(two.getSnapshot().list).toEqual(EMPTY_SHOPPING_LIST);
});

it.each([
  "each",
  "together",
  "device",
])("undoes two saved servings edits newest first (%s)", async (when) => {
  const { store } = pod();
  if (when === "device") delete store.shoppingListUrl;
  const state = start(store);
  const undoTwo = state.addRecipe(addition);
  await rest();
  const undoThree = state.addRecipe([amount(meal, 3)]);
  await rest();
  expect(state.getSnapshot().list.amounts[meal]).toBe(3);
  expect(undoThree?.()).toBe(true);
  if (when === "each") await rest();
  expect(state.getSnapshot().list.amounts[meal]).toBe(2);
  expect(undoTwo?.()).toBe(true);
  await rest();
  expect(state.getSnapshot().list).toEqual(EMPTY_SHOPPING_LIST);
  if (when !== "device") expect(await store.readShoppingList()).toEqual(EMPTY_SHOPPING_LIST);
});

it("cancels the unsent recipe alone, even after an offline attempt", async () => {
  const { store, now } = pod({ ...EMPTY_SHOPPING_LIST, got: [carrots] });
  const state = start(store);
  store.changeShoppingList.mockRejectedValueOnce(new TypeError("offline"));
  state.change([milk, amount(meal, 3)]);
  const undo = state.addRecipe(addition);
  await rest();
  expect(localStorage.getItem(COPY)).toBeNull();
  state.change([eggs]);
  expect(undo?.()).toBe(true);
  expect(state.getSnapshot().list.amounts[meal]).toBe(3);
  await rest();
  expect(now()).toEqual({ got: [carrots], amounts: { [meal]: 3 }, ownItems: ["Eggs", "Milk"] });
});

it("keeps a failed Add queued when its local copy was cleared mid-write", async () => {
  const { store, now } = pod();
  const state = start(store);
  const wait = Promise.withResolvers<never>();
  store.changeShoppingList.mockImplementationOnce(() => wait.promise);
  state.addRecipe(addition);
  await rest();
  expect(store.changeShoppingList).toHaveBeenCalledOnce();
  localStorage.removeItem(COPY);
  wait.reject(new TypeError("offline"));
  await rest();
  expect(localStorage.getItem(COPY)).toBeNull();
  expect(state.getSnapshot().waiting).toBe(3);
  await state.retry();
  expect(now()).toEqual({ ownItems: [], got: [carrots, onion], amounts: { [meal]: 2 } });
});

it("restores the servings before the successful write, including when another tab sent it", async () => {
  const { store, now, put } = pod();
  const [one, two] = [start(store), start(store)];
  const undo = one.addRecipe(addition);
  const before = { ownItems: ["Biscuits"], got: [carrots], amounts: { [meal]: 4 } };
  put(before);
  await two.retry();
  expect(now().amounts[meal]).toBe(2);
  expect(undo?.()).toBe(true);
  await rest();
  expect(now()).toEqual(before);
});

it("doesn't mistake a second sender for Undo when two tabs lack locks", async () => {
  vi.stubGlobal("navigator", {});
  const before = { ownItems: [], got: [carrots], amounts: { [meal]: 3 } };
  const { store, now } = pod(before);
  const save = store.changeShoppingList.getMockImplementation() as typeof store.changeShoppingList;
  const wait = Promise.withResolvers<void>();
  store.changeShoppingList.mockImplementationOnce(async (changes) => {
    const result = await save(changes);
    await wait.promise;
    return result;
  });
  const [one, two] = [start(store), start(store)];
  const undo = one.addRecipe(addition);
  await rest();
  await two.retry();
  wait.resolve();
  await rest();
  expect(now().amounts[meal]).toBe(2);
  expect(now().got).toContain(onion);
  expect(undo?.()).toBe(true);
  await rest();
  expect(now()).toEqual(before);
});

it("keeps the first sender's receipt when a second sender finishes an unchanged retry", async () => {
  vi.stubGlobal("navigator", {});
  const before = { ownItems: [], got: [carrots], amounts: { [meal]: 3 } };
  const { store, now } = pod(before);
  const save = store.changeShoppingList.getMockImplementation() as typeof store.changeShoppingList;
  const wait = Promise.withResolvers<void>();
  store.changeShoppingList.mockImplementationOnce(async (changes) => {
    await wait.promise;
    return save(changes);
  });
  const [one, two] = [start(store), start(store)];
  const undo = one.addRecipe(addition);
  await rest();
  await two.retry();
  wait.resolve();
  await rest();
  expect(undo?.()).toBe(true);
  await rest();
  expect(now()).toEqual(before);
});

it.each([
  { locks: true, close: false },
  { locks: true, close: true },
  { locks: false, close: false },
  { locks: false, close: true },
])("undoes the other tab's in-flight write (locks $locks, close $close)", async ({
  locks,
  close,
}) => {
  let turn = Promise.resolve();
  const request = (_name: string, work: () => Promise<void>) => (turn = turn.then(work));
  vi.stubGlobal("navigator", locks ? { locks: { request } } : {});
  const before = { ownItems: [], got: [carrots], amounts: { [meal]: 3 } };
  const { store, now } = pod(before);
  const save = store.changeShoppingList.getMockImplementation() as typeof store.changeShoppingList;
  const wait = Promise.withResolvers<void>();
  store.changeShoppingList.mockImplementationOnce(async (changes) => {
    await wait.promise;
    return save(changes);
  });
  const [one, two] = [start(store), start(store)];
  const undo = one.addRecipe(addition);
  const sent = two.retry();
  await rest(0);
  expect(store.changeShoppingList).toHaveBeenCalledOnce();
  expect(undo?.()).toBe(true);
  if (close) one.dispose();
  wait.resolve();
  await sent;
  await rest();
  expect(now()).toEqual(before);
  expect(readDevice(COPY)).not.toHaveProperty("adding");
});

it("sees a receipt in storage even before the other tab's storage event arrives", async () => {
  const wait = Promise.withResolvers<void>();
  const request = (_name: string, work: () => Promise<void>) => wait.promise.then(work);
  vi.stubGlobal("navigator", { locks: { request } });
  const before = { ownItems: [], got: [carrots], amounts: { [meal]: 3 } };
  const { store, now } = pod(before);
  const one = start(store);
  const undo = one.addRecipe(addition);
  const [{ id }] = JSON.parse(localStorage.getItem(QUEUE) ?? "[]");
  expect(undo?.()).toBe(true);
  const saved = await store.changeShoppingList(addition);
  localStorage.setItem(
    COPY,
    JSON.stringify({
      ...saved,
      undo: [
        { id, ...amount(meal, 3), expected: 2 },
        { id, ...untick(onion) },
      ],
    }),
  );
  wait.resolve();
  await rest(0);
  await rest();
  expect(now()).toEqual(before);
});

it("keeps a change made just before the addition in the same save", async () => {
  const { store, now } = pod();
  const state = start(store);
  state.change([tick(carrots), amount(meal, 3)]);
  const undo = state.addRecipe(addition);
  await rest();
  expect(now().amounts[meal]).toBe(2);
  expect(undo?.()).toBe(true);
  await rest();
  expect(now()).toEqual({ ownItems: [], got: [carrots], amounts: { [meal]: 3 } });
});

it("undo during the write reverses only the fields that actually changed", async () => {
  const before = { ownItems: [], got: [carrots], amounts: { [meal]: 2 } };
  const { store, now } = pod(before);
  const save = store.changeShoppingList.getMockImplementation() as typeof store.changeShoppingList;
  const wait = Promise.withResolvers<void>();
  store.changeShoppingList.mockImplementationOnce(async (changes) => {
    await wait.promise;
    return save(changes);
  });
  const state = start(store);
  const undo = state.addRecipe(addition);
  await rest();
  expect(store.changeShoppingList).toHaveBeenCalledOnce();
  expect(undo?.()).toBe(true);
  expect(state.getSnapshot().waiting).toBe(0);
  state.change([milk]);
  wait.resolve();
  await rest();
  expect(now()).toEqual({ ...before, ownItems: ["Milk"] });
  expect(store.changeShoppingList).toHaveBeenCalledTimes(2);
  expect(state.getSnapshot().waiting).toBe(0);
});

it("undoing a second recipe uses the current amount when the first undo became stale", async () => {
  const { store, now, put } = pod();
  const state = start(store);
  const undo = state.addRecipe(addition);
  await rest();
  expect(undo?.()).toBe(true);
  put({ ...now(), amounts: { [meal]: 4 } });
  const next = state.addRecipe([amount(meal, 5)]);
  await rest();
  expect(now().amounts[meal]).toBe(5);
  expect(next?.()).toBe(true);
  await rest();
  expect(now().amounts[meal]).toBe(4);
});

it("leaves later serving changes alone even between Undo and the next write", async () => {
  const { store, now, put } = pod();
  const state = start(store);
  const undo = state.addRecipe(addition);
  await rest();
  state.change([untick(onion)]);
  expect(undo?.()).toBe(true);
  put({ ...now(), amounts: { [meal]: 4 } });
  await state.retry();
  expect(now()).toEqual({ ownItems: [], got: [], amounts: { [meal]: 4 } });
});

it("doesn't restore servings someone took off the list while Undo waited", async () => {
  const { store, put, now } = pod({ ...EMPTY_SHOPPING_LIST, amounts: { [meal]: 3 } });
  const state = start(store);
  const undo = state.addRecipe(addition);
  await rest();
  expect(undo?.()).toBe(true);
  put({ ...now(), amounts: {} });
  await rest();
  expect(now()).toEqual(EMPTY_SHOPPING_LIST);
});

it("can undo a recipe on a device-only list, also after a later edit", () => {
  const { store } = pod();
  delete store.shoppingListUrl;
  const state = start(store);
  state.change([amount(meal, 3), tick(carrots)]);
  const undo = state.addRecipe(addition);
  state.change([amount(meal, 4)]);
  expect(undo?.()).toBe(true);
  expect(state.getSnapshot().list).toEqual({
    ownItems: [],
    got: [carrots],
    amounts: { [meal]: 4 },
  });
});

it("offers no undo if the recipe did not fit", () => {
  const { store } = pod();
  const state = start(store);
  expect(
    state.change(Array.from({ length: SHOPPING_LIST_LIMITS.keys }, (_, i) => tick(`w key ${i}`))),
  ).toBe(true);
  expect(state.addRecipe(addition)).toBeUndefined();
});

it("ignores a reading that a save or a later reading has overtaken", async () => {
  const { store } = pod();
  const readings: { resolve(list: ShoppingListData): void; reject(error: unknown): void }[] = [];
  store.readShoppingList.mockImplementation(
    () => new Promise((resolve, reject) => readings.push({ resolve, reject })),
  );
  const state = start(store);
  state.open();
  const later = state.refresh();
  readings[0]?.reject(new Error("late"));
  readings[1]?.resolve({ ...EMPTY_SHOPPING_LIST, ownItems: ["Tea"] });
  await later;
  expect(state.getSnapshot()).toMatchObject({ status: "ready", list: { ownItems: ["Tea"] } });
  const slow = state.refresh();
  state.change([milk]);
  await rest();
  readings[2]?.resolve(EMPTY_SHOPPING_LIST);
  await slow;
  expect(state.getSnapshot().list.ownItems).toEqual(["Milk"]);
});

it("says why the list can't be shown or saved", async () => {
  const { store } = pod();
  store.readShoppingList.mockRejectedValueOnce(new TypeError("offline"));
  const state = start(store);
  state.open();
  await rest(0);
  expect(state.getSnapshot().status).toBe("error");
  await state.retry();
  expect(state.getSnapshot().status).toBe("ready");
  const saving = [
    [new ShoppingListFullError(), "full"],
    [new RecipePrivacyError(), "access"],
    [new Error("500"), "unreachable"],
  ] as const;
  for (const [error, problem] of saving) {
    store.changeShoppingList.mockRejectedValueOnce(error);
    state.change([milk]);
    await rest();
    expect(state.getSnapshot()).toMatchObject({ problem, list: { ownItems: ["Milk"] } });
  }
  await state.retry();
  expect(state.getSnapshot()).toMatchObject({ problem: undefined, waiting: 0 });
  // Access that was taken away leaves no copy to look at.
  store.readShoppingList.mockRejectedValueOnce(
    new StorageError("forbidden", { method: "GET", url: session.storageUrl }),
  );
  await state.refresh();
  expect(state.getSnapshot().status).toBe("error");
  expect(localStorage.getItem(COPY)).toBeNull();
});

it("refuses only the change that would make the list too long", async () => {
  const { store } = pod();
  const state = start(store);
  state.open();
  await rest(0);
  expect(state.change(things)).toBe(true);
  expect(state.change([milk])).toBe(false);
  expect(state.getSnapshot().list.ownItems).not.toContain("Milk");
  expect(state.change([tick("own Milk")])).toBe(true);
});

it("shows what still fits when the pod's list has grown meanwhile", async () => {
  const { store, put } = pod();
  const state = start(store);
  state.open();
  await rest(0);
  store.changeShoppingList.mockRejectedValue(new ShoppingListFullError());
  state.change([milk, tick("own Milk")]);
  put({ ...EMPTY_SHOPPING_LIST, ownItems: things.map(({ text }) => text) });
  await state.refresh();
  const { list, waiting } = state.getSnapshot();
  expect(list.ownItems).toHaveLength(things.length);
  expect(list.got).toEqual(["own Milk"]);
  expect(waiting).toBe(2);
});

it("moves what this device kept into the pod once, and keeps single recipes here", async () => {
  const key = deviceKey(session.webId, "shopping");
  const single = { ticked: ["b"], include: {}, factors: {}, at: 2 };
  writeDevice(key, {
    "2026-12-21": { ticked: ["a"], include: {}, factors: {}, at: 1 },
    "https://pod.example/recipes/soup": single,
  });
  const { store, now } = pod();
  start(store);
  expect(readDevice(key)).toEqual({ "https://pod.example/recipes/soup": single });
  await rest();
  expect(now().got).toEqual(["2026-12-21 a"]);
  start(store);
  await rest();
  expect(store.changeShoppingList).toHaveBeenCalledOnce();
});

/** A browser whose storage takes nothing more, but keeps what is there. */
function full() {
  const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  return () => refuse.mockRestore();
}
it("shows and sends a change that the browser has no room for", async () => {
  // The older list in the browser's storage hid it, although it had been taken.
  const { store, now } = pod();
  store.changeShoppingList.mockRejectedValueOnce(new Error("offline"));
  const onBusy = vi.fn();
  const state = start(store, onBusy);
  state.change([milk]);
  await rest();
  const more = full();
  try {
    expect(state.change([eggs])).toBe(true);
    expect(state.getSnapshot()).toMatchObject({ list: { ownItems: ["Eggs", "Milk"] }, waiting: 2 });
    expect(state.getSnapshot().temporary).toBe(true);
    expect(onBusy).toHaveBeenLastCalledWith(true);
    await state.retry();
    expect(now().ownItems).toEqual(["Eggs", "Milk"]);
    expect(state.getSnapshot().temporary).toBe(false);
    expect(onBusy).toHaveBeenLastCalledWith(false);
  } finally {
    more();
  }
});
it("leaves an old list where it is until there is room for it in its new place", async () => {
  const key = deviceKey(session.webId, "shopping");
  const old = { "2026-12-21": { ticked: ["a"], include: {}, factors: {}, at: 1 } };
  writeDevice(key, old);
  const { store } = pod();
  const more = full();
  try {
    start(store);
  } finally {
    more();
  }
  expect(readDevice(key)).toEqual(old);
});

it("forgets old weeks only along with another change", async () => {
  const { store, now } = pod({ ...EMPTY_SHOPPING_LIST, got: ["2026-08-03 a", "2026-12-21 a"] });
  const state = start(store);
  state.open();
  await rest();
  expect(store.changeShoppingList).not.toHaveBeenCalled();
  state.change([milk]);
  expect(state.getSnapshot().waiting).toBe(1);
  await rest();
  expect(now()).toEqual({ ownItems: ["Milk"], got: ["2026-12-21 a"], amounts: {} });
});

it("keeps the list on this device where the pod can't have one", async () => {
  const { store } = pod();
  delete store.shoppingListUrl;
  const state = start(store);
  state.open();
  state.change([milk, { op: "setAmount", key: "2026-12-21 x", amount: 2 }, tick("own Milk")]);
  await state.retry();
  await rest();
  expect(state.getSnapshot()).toMatchObject({ status: "ready", waiting: 0, place: "device" });
  expect(store.readShoppingList).not.toHaveBeenCalled();
  expect(store.changeShoppingList).not.toHaveBeenCalled();
  expect(start(store).getSnapshot().list).toEqual({
    ownItems: ["Milk"],
    got: ["own Milk"],
    amounts: { "2026-12-21 x": 2 },
  });
});

it("warns about a device-only list while it cannot outlive the tab", () => {
  const { store } = pod();
  delete store.shoppingListUrl;
  const busy = vi.fn();
  const state = start(store, busy);
  const allow = full();
  try {
    state.change([milk]);
    expect(state.getSnapshot().temporary).toBe(true);
    expect(busy).toHaveBeenLastCalledWith(true);
    const reopened = vi.fn();
    const sameTab = start(store, reopened);
    expect(sameTab.getSnapshot().list.ownItems).toEqual(["Milk"]);
    expect(reopened).toHaveBeenCalledWith(true);
  } finally {
    allow();
  }
  state.change([eggs]);
  expect(state.getSnapshot().temporary).toBe(false);
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(start(store).getSnapshot().list.ownItems).toEqual(["Eggs", "Milk"]);
});

it("reads only what makes sense from this device", () => {
  const { store } = pod();
  for (const stored of ["x", null, {}, { ownItems: [], got: [], amounts: 3 }]) {
    writeDevice(COPY, stored);
    expect(start(store).getSnapshot().status).toBe("loading");
  }
  writeDevice(COPY, { ownItems: ["Tea", 4], got: [], amounts: null });
  writeDevice(QUEUE, [{ id: "a", ...milk }, { ...eggs }, { id: "b", op: "burn" }]);
  expect(start(store).getSnapshot()).toMatchObject({
    status: "ready",
    list: { ownItems: ["Milk", "Tea"] },
    waiting: 1,
  });
});

it("sends at once when the page is put away", async () => {
  const { store } = pod();
  const state = start(store);
  state.change([milk]);
  document.dispatchEvent(new Event("visibilitychange"));
  await rest(0);
  expect(store.changeShoppingList).not.toHaveBeenCalled();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await rest(0);
  expect(store.changeShoppingList).toHaveBeenCalledOnce();
});

it("sends the rest when Recipes closes, and leaves no copy after signing out", async () => {
  const { store, now } = pod();
  const state = start(store);
  state.open();
  await rest(0);
  expect(localStorage.getItem(COPY)).not.toBeNull();
  state.change([milk]);
  localStorage.removeItem(COPY);
  state.forget();
  state.dispose();
  await rest(0);
  expect(now().ownItems).toEqual(["Milk"]);
  expect(localStorage.getItem(COPY)).toBeNull();
  await state.refresh();
  expect(store.readShoppingList).toHaveBeenCalledOnce();
});

it("tries again by itself after a change that arrived during a failed try", async () => {
  const { store, now } = pod();
  let fail = () => {};
  store.changeShoppingList.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = () => reject(new TypeError("offline"));
      }),
  );
  const state = start(store);
  state.change([milk]);
  await rest();
  state.change([eggs]);
  await rest();
  fail();
  await rest(1);
  expect(now().ownItems).toEqual(["Eggs", "Milk"]);
});

it("ignores a reading that arrives after Recipes closed", async () => {
  const { store } = pod();
  const state = start(store);
  state.open();
  state.dispose();
  await rest(0);
  expect(localStorage.getItem(COPY)).toBeNull();
  store.readShoppingList.mockRejectedValueOnce(new Error("late"));
  const other = start(store);
  other.open();
  other.dispose();
  await rest(0);
  expect(other.getSnapshot().status).toBe("loading");
});

it("drops unsent changes when the person chooses to, for their account alone", async () => {
  const { store } = pod();
  store.changeShoppingList.mockRejectedValue(new TypeError("offline"));
  const state = start(store);
  state.change([milk]);
  discardUnsavedKeys("https://someone.example/#me");
  expect(state.getSnapshot().waiting).toBe(1);
  discardUnsavedKeys(session.webId);
  expect(state.getSnapshot()).toMatchObject({ waiting: 0, list: { ownItems: [] } });
});

it("asks before closing only when this browser can't keep the changes", async () => {
  const { store } = pod();
  const busy = vi.fn();
  const state = start(store, busy);
  state.change([milk]);
  await rest();
  expect(busy).not.toHaveBeenCalled();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  state.change([eggs]);
  expect(busy.mock.calls).toEqual([[true]]);
  await rest();
  expect(busy.mock.calls).toEqual([[true], [false]]);
});

it("follows another tab and takes turns with it", async () => {
  const request = vi.fn(async (_name: string, work: () => Promise<void>) => work());
  vi.stubGlobal("navigator", { locks: { request } });
  const { store } = pod();
  const [one, two] = [start(store), start(store)];
  one.open();
  await rest(0);
  one.change([milk]);
  expect(two.getSnapshot()).toMatchObject({ list: { ownItems: ["Milk"] }, waiting: 1 });
  await rest();
  expect(request).toHaveBeenCalledWith(QUEUE, expect.any(Function));
  expect(two.getSnapshot()).toMatchObject({ list: { ownItems: ["Milk"] }, waiting: 0 });
});

it("also saves in a browser without locks", async () => {
  vi.stubGlobal("navigator", {});
  const { store, now } = pod();
  start(store).change([milk]);
  await rest();
  expect(now().ownItems).toEqual(["Milk"]);
});
