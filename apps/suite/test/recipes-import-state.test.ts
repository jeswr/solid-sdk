// AUTHORED-BY Claude Opus 5.6
import {
  RecipeBoxFullError,
  type RecipeData,
  RecipePrivacyError,
  type RecipeRecord,
  type RecipeStore,
} from "@jeswr/solid-recipe";
import { StorageError, type StorageErrorCode } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import {
  type AddResult,
  type NewRecipe,
  PRIVACY_REASON,
  TOGETHER,
} from "../src/apps/recipes/state/import-recipes";
import { createRecipeState } from "../src/apps/recipes/state/recipe-state";
import { countedPod } from "./open-round-trips";

const BOX = "https://pod.example/recipes/";
const item = (name: string, more: Partial<NewRecipe> = {}): NewRecipe => ({
  data: { name, ingredients: [name], instructions: [], favourite: false },
  ...more,
});
const items = (count: number) => Array.from({ length: count }, (_, index) => item(`R${index}`));
const failure = (code: StorageErrorCode, status: number | null = null, method = "PUT") =>
  new StorageError(code, { method, url: BOX, status });

function setup(plans: { url: string; etag: string; data: { name: string } }[] = []) {
  const box = new Map<string, RecipeRecord>();
  let next = 0;
  const create = vi.fn(async (data: RecipeData) => {
    const url = `${BOX}${next++}`;
    const record = { url, etag: '"1"', data };
    box.set(url, record);
    return record;
  });
  const store = {
    container: BOX,
    list: vi.fn(async () => ({ recipes: [...box.values()], plans, skipped: [] })),
    create,
    remove: vi.fn(async ({ url }: RecipeRecord) => {
      box.delete(url);
      return undefined;
    }),
    ownsPicture: (url: string) => url.startsWith(`${BOX}pictures/`),
    addPicture: vi.fn(async () => `${BOX}pictures/${next++}.webp`),
    removePicture: vi.fn(async () => {}),
  };
  const state = createRecipeState(store as unknown as RecipeStore, vi.fn());
  const add = (
    recipes: NewRecipe[],
    signal = new AbortController().signal,
    onProgress?: (done: number) => void,
  ) => state.addAll(recipes, { signal, ...(onProgress && { onProgress }) });
  const names = () => state.getSnapshot().recipes.map(({ data }) => data.name);
  return { state, store, add, names };
}
const records = (results: AddResult[]) =>
  results.flatMap((result) => (result.status === "added" ? [result.record] : []));
const picture = async () => new Blob(["photo"], { type: "image/webp" });

describe("adding a collection", () => {
  it("adds a few at a time, shows them as it goes and reads the box again once, at the end", async () => {
    const { state, store, add, names } = setup();
    await state.refresh();
    store.list.mockClear();
    let atOnce = 0;
    let most = 0;
    const create = store.create.getMockImplementation() as typeof store.create;
    store.create.mockImplementation(async (data) => {
      most = Math.max(most, ++atOnce);
      await new Promise((resolve) => setTimeout(resolve));
      // Each new file is a change in the pod, which asks for a refresh.
      await state.refresh();
      atOnce--;
      return create(data);
    });
    const shown = new Set<number>();
    state.subscribe(() => shown.add(names().length));
    const progress: number[] = [];
    const results = await add(items(60), undefined, (done) => progress.push(done));
    expect(results.every(({ status }) => status === "added")).toBe(true);
    expect(most).toBe(TOGETHER);
    expect(progress).toEqual(Array.from({ length: 60 }, (_, index) => index + 1));
    expect(new Set(names()).size).toBe(60);
    expect(shown.size).toBeGreaterThan(2);
    expect(store.list).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(store.list).toHaveBeenCalledOnce());
  });
  it("keeps when a recipe was written down, and dates the others today", async () => {
    const { add, store } = setup();
    const created = new Date("2020-01-02");
    await add([item("Old", { data: { ...item("Old").data, created } }), item("New")]);
    const [old, fresh] = store.create.mock.calls.map(([data]) => data);
    expect(old?.created).toEqual(created);
    expect(fresh?.created).toEqual(fresh?.modified);
    expect(Date.now() - (old?.modified?.getTime() ?? 0)).toBeLessThan(60_000);
  });
  it("goes on after a failure, and trying again neither repeats the photo nor renews the date", async () => {
    const { add, store } = setup();
    const recipes = [item("A"), item("B", { picture }), item("C")];
    const create = store.create.getMockImplementation() as typeof store.create;
    let down = true;
    store.create.mockImplementation(async (data) => {
      if (down && data.name === "B") throw failure("network");
      return create(data);
    });
    const first = await add(recipes);
    expect(first.map(({ status }) => status)).toEqual(["added", "failed", "added"]);
    expect(first[1]).toEqual({ status: "failed", reason: "Your pod couldn't be reached." });
    expect(store.removePicture).not.toHaveBeenCalled();
    down = false;
    const [again] = await add(recipes.slice(1, 2));
    expect(again).toMatchObject({ status: "added", withoutPicture: false });
    expect(store.addPicture).toHaveBeenCalledOnce();
    const [before, after] = store.create.mock.calls
      .map(([data]) => data)
      .filter(({ name }) => name === "B");
    expect(after).toEqual(before);
  });
  it("adds a recipe without a photo that can't be opened", async () => {
    const { add, store } = setup();
    const data = { ...item("A").data, image: "https://pictures.example/a.jpg" };
    const broken = async () => {
      throw new Error("not a picture");
    };
    expect(await add([{ data, picture: broken }])).toMatchObject([
      { status: "added", withoutPicture: true, record: { data: { image: data.image } } },
    ]);
    expect(store.addPicture).not.toHaveBeenCalled();
  });
  it.each<[string, Error]>([
    ["Your pod refused it.", failure("forbidden", 403)],
    [`${new RecipeBoxFullError().message}.`, new RecipeBoxFullError()],
  ])("deletes the photo of a recipe that wasn't saved: %s", async (reason, error) => {
    const { add, store } = setup();
    store.create.mockRejectedValueOnce(error);
    const recipe = item("A", { picture });
    expect(await add([recipe])).toEqual([{ status: "failed", reason }]);
    expect(store.removePicture).toHaveBeenCalledExactlyOnceWith(`${BOX}pictures/0.webp`);
    await add([recipe]);
    expect(store.addPicture).toHaveBeenCalledTimes(2);
  });
  it.each<[string, unknown]>([
    ["Your pod was too busy.", failure("server", 500)],
    ["It is too large.", new RangeError("1 MiB")],
    ["It is too large.", failure("payload-too-large", 413)],
    ["Your pod didn't save it.", new Error("odd")],
  ])("says of one failure: %s", async (reason, error) => {
    const { add, store } = setup();
    store.create.mockRejectedValueOnce(error);
    expect(await add([item("A")])).toEqual([{ status: "failed", reason }]);
  });
  it.each<[string, unknown]>([
    [PRIVACY_REASON, new RecipePrivacyError()],
    [`${new RecipeBoxFullError().message}.`, new RecipeBoxFullError()],
    ["Your pod is full.", failure("insufficient-storage", 507)],
    ["Your pod refused it.", failure("unauthenticated", 401)],
  ])("stops when nothing after it can work either: %s", async (reason, error) => {
    const { add, store } = setup();
    store.create.mockRejectedValue(error);
    const results = await add(items(30));
    expect(results[0]).toEqual({ status: "failed", reason });
    expect(results.at(-1)).toEqual({ status: "left" });
    expect(store.create.mock.calls.length).toBeLessThanOrEqual(TOGETHER);
  });
  it("stops when the pod stays out of reach", async () => {
    const { add, store } = setup();
    store.create.mockRejectedValue(failure("network"));
    const results = await add(items(100));
    expect(store.create.mock.calls.length).toBeLessThan(TOGETHER * 3);
    expect(results.at(-1)).toEqual({ status: "left" });
  });
  it("waits as long as a busy pod asks, and then tries once more", async () => {
    vi.useFakeTimers();
    try {
      const { add, store } = setup();
      store.create
        .mockRejectedValueOnce(
          new StorageError("rate-limited", {
            method: "POST",
            url: BOX,
            status: 429,
            retryAfterMs: 5_000,
          }),
        )
        .mockRejectedValueOnce(failure("rate-limited", 429));
      const adding = add([item("A")]);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(store.create).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(await adding).toEqual([{ status: "failed", reason: "Your pod was too busy." }]);
      store.create.mockRejectedValueOnce(failure("rate-limited", 429));
      const other = add([item("B")]);
      await vi.advanceTimersByTimeAsync(2_000);
      expect((await other)[0]?.status).toBe("added");
    } finally {
      vi.useRealTimers();
    }
  });
  it("finishes what it has begun when it is cancelled or Recipes closes, and starts nothing more", async () => {
    for (const how of ["cancel", "close"]) {
      const { state, add, store, names } = setup();
      const controller = new AbortController();
      const results = await add(items(20), controller.signal, (done) => {
        if (done < 3) return;
        if (how === "cancel") controller.abort();
        else state.dispose();
      });
      const added = records(results).length;
      expect(added).toBe(store.create.mock.calls.length);
      expect(added).toBeLessThan(20);
      expect(results.at(-1)).toEqual({ status: "left" });
      if (how === "cancel") expect(names()).toHaveLength(added);
    }
  });
});

describe("taking a collection back", () => {
  it("removes the recipes with their photos, and leaves the others", async () => {
    const { state, add, store, names } = setup();
    await add([item("Mine")]);
    const added = records(await add([item("A", { picture }), item("B")]));
    await vi.waitFor(() => expect(store.list).toHaveBeenCalledTimes(2));
    store.list.mockClear();
    const [stayed] = await Promise.all([state.removeAll(added), add(items(9))]);
    expect(stayed).toBe(0);
    expect(names()).toHaveLength(10);
    expect(names()).not.toContain("A");
    expect(names()).toContain("Mine");
    await vi.waitFor(() => expect(store.list).toHaveBeenCalledOnce());
    expect(store.removePicture).toHaveBeenCalledExactlyOnceWith(added[0]?.data.image);
  });
  it("keeps a recipe that was changed or planned meanwhile", async () => {
    const plans: { url: string; etag: string; data: { name: string; monday: string } }[] = [];
    const { state, add, store, names } = setup(plans);
    const added = records(await add([item("A"), item("B"), item("C", { picture })]));
    plans.push({
      url: `${BOX}plan`,
      etag: '"1"',
      data: { name: "2026-12-21", monday: `${added[0]?.url}#it` },
    });
    await state.refresh();
    store.remove.mockImplementationOnce(async () => undefined);
    store.remove.mockRejectedValueOnce(failure("precondition-failed", 412, "DELETE"));
    expect(await state.removeAll(added)).toBe(2);
    expect(names()).toEqual(["A", "C"]);
    expect(store.removePicture).not.toHaveBeenCalled();
  });
});

it("adds each recipe in a bounded number of requests, whatever is in the box", async () => {
  const { openRecipeStore } = await import("@jeswr/solid-recipe");
  const { counted, session } = await countedPod();
  const store = await openRecipeStore({ ...session(), protocol: "solid" });
  await store.registration;
  const state = createRecipeState(store, vi.fn());
  const each = async (count: number, more: Partial<NewRecipe> = {}) => {
    counted.reset();
    const results = await state.addAll(
      Array.from({ length: count }, (_, index) => item(`${Math.random()} ${index}`, more)),
      { signal: new AbortController().signal },
    );
    expect(results.every(({ status }) => status === "added")).toBe(true);
    const cost = { requests: counted.requests / count, trips: counted.trips.length / count };
    await new Promise((resolve) => setTimeout(resolve, 300));
    return cost;
  };
  await each(1, { picture });
  // The checks before and after each file stay; reading the same thing at the same time is shared.
  const plain = await each(16);
  expect(plain.requests).toBeLessThan(11);
  expect(plain.trips).toBeLessThan(3.5);
  const pictured = await each(16, { picture });
  expect(pictured.requests).toBeLessThan(23);
  expect(pictured.trips).toBeLessThan(7);
});
