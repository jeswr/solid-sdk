// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  applyMealPlanOperations,
  type MealPlanOperation,
  type PlanRecord,
  type RecipeData,
  RecipePrivacyError,
  type RecipeRecord,
  type RecipeStore,
  recipeStore,
} from "@jeswr/solid-recipe";
import { StorageError, type StorageErrorCode } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import { ensureSample, SAMPLE_RECIPES } from "../src/apps/recipes/demo/sample";
import { parseNoteDraft } from "../src/apps/recipes/lib/note-draft";
import {
  copyName,
  dayAndMonth,
  facet,
  filterRecipes,
  isoDay,
  listDays,
  longDay,
  ownTotal,
  plannedDays,
  type RecipeFilter,
  recipeFromForm,
  shortDay,
  totalTime,
  weekDays,
  weekdayName,
  weekLabel,
} from "../src/apps/recipes/lib/recipes";
import {
  createRecipeState,
  type RecipeState,
  type RemovedRecipe,
} from "../src/apps/recipes/state/recipe-state";
import type { PodSession } from "../src/lib/session/pod-session";

vi.mock("@jeswr/pod-access", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access")>()),
  checkOwnerOnly: vi.fn(async () => ({ private: true })),
}));

const data: RecipeData = {
  name: "Soup",
  ingredients: ["2 tins beans"],
  instructions: ["Boil"],
  favourite: false,
};
const record: RecipeRecord = { url: "https://pod.example/recipes/a", etag: '"1"', data };
const dinner = (day: "monday" | "tuesday" | "sunday", recipe: string): MealPlanOperation => ({
  op: "addDish",
  day,
  meal: "dinner",
  recipe,
});
const PICTURE = "https://pod.example/recipes/pictures/new.webp";
const everything: RecipeFilter = {
  query: "",
  category: "",
  cuisine: "",
  tag: "",
  favourites: false,
  within: 0,
  sort: "name",
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function setup() {
  const store: RecipeStore = {
    container: "https://pod.example/recipes/",
    list: vi.fn(async () => ({ recipes: [record], plans: [], skipped: [] })),
    create: vi.fn(async (value) => ({ ...record, url: `${record.url}new`, data: value })),
    update: vi.fn(async (original, value) => ({ ...original, data: value, etag: '"2"' })),
    savePlan: vi.fn(async (value) => ({ url: `${record.url}plan`, etag: '"1"', data: value })),
    remove: vi.fn(async () => undefined),
    ownsPicture: (url) => url.startsWith("https://pod.example/recipes/pictures/"),
    addPicture: vi.fn(async () => PICTURE),
    readPicture: vi.fn(async () => new Blob()),
    removePicture: vi.fn(async () => {}),
    changePlan: vi.fn(async (week, operations, known) => ({
      url: `${record.url}plan`,
      etag: '"1"',
      ...known,
      data: applyMealPlanOperations((known as PlanRecord)?.data ?? { name: week }, operations),
    })),
    readShoppingList: vi.fn(),
    changeShoppingList: vi.fn(),
  };
  const errors = vi.fn();
  const busy = vi.fn();
  return { store, errors, busy, state: createRecipeState(store, errors, busy) };
}
describe("recipe view helpers", () => {
  it.each([
    ["0.5", "PT30S"],
    ["1.5", "PT1M30S"],
    ["60.75", "PT1H45S"],
  ])("normalises %s form minutes into valid XSD duration", (minutes, duration) => {
    const form = new FormData();
    form.set("name", "Soup");
    form.set("prepTime", minutes);
    expect(recipeFromForm(form).prepTime).toBe(duration);
  });
  it("searches terms across name, ingredients, description, author and tags with intersecting filters", () => {
    const recipes = [
      record,
      {
        ...record,
        url: "b",
        data: {
          ...data,
          name: "Pancakes",
          category: "Breakfast",
          cuisine: "British",
          description: "Fluffy",
          keywords: ["Weekend"],
          author: "Fictional Cook",
          favourite: true,
        },
      },
    ];
    const names = (filter: Partial<RecipeFilter>) =>
      filterRecipes(recipes, { ...everything, ...filter }).map((row) => row.data.name);
    expect(names({ query: "  BEANS Soup " })).toEqual(["Soup"]);
    expect(
      names({
        query: "cook weekend fluffy",
        category: "Breakfast",
        cuisine: "British",
        favourites: true,
      }),
    ).toEqual(["Pancakes"]);
    expect(names({ category: "Dinner" })).toEqual([]);
    expect(names({ cuisine: "Italian" })).toEqual([]);
    expect(names({ favourites: true })).toEqual(["Pancakes"]);
    expect(names({ tag: "Weekend" })).toEqual(["Pancakes"]);
    expect(names({})).toEqual(["Pancakes", "Soup"]);
    expect(facet(recipes, "keywords")).toEqual(["Weekend"]);
    expect(facet([...recipes, ...recipes], "category")).toEqual(["Breakfast"]);
    expect(
      facet(
        [
          { ...record, data: { ...data, cuisine: "Thai" } },
          { ...record, data: { ...data, cuisine: "Greek" } },
        ],
        "cuisine",
      ),
    ).toEqual(["Greek", "Thai"]);
  });
  it("sorts by age, time and rating, with what is unknown last and names to settle ties", () => {
    const row = (name: string, extra: Partial<RecipeData>): RecipeRecord => ({
      ...record,
      url: name,
      data: { ...data, name, ...extra },
    });
    const recipes = [
      row("Undated", {}),
      row("Old", { created: new Date("2026-01-01"), totalTime: "PT2H", rating: 3 }),
      row("New", { created: new Date("2026-06-01"), prepTime: "PT5M", cookTime: "PT10M" }),
      row("Another", { rating: 5 }),
    ];
    const names = (sort: RecipeFilter["sort"]) =>
      filterRecipes(recipes, { ...everything, sort }).map((item) => item.data.name);
    expect(names("newest")).toEqual(["New", "Old", "Another", "Undated"]);
    expect(names("quickest")).toEqual(["New", "Old", "Another", "Undated"]);
    expect(names("rating")).toEqual(["Another", "Old", "New", "Undated"]);
    // A recipe that doesn't say how long it takes can't be promised to be quick.
    const within = (minutes: number) =>
      filterRecipes(recipes, { ...everything, within: minutes }).map((item) => item.data.name);
    expect(within(15)).toEqual(["New"]);
    expect(within(120)).toEqual(["New", "Old"]);
    expect(recipes.map((item) => totalTime(item.data))).toEqual(["", "2 hr", "15 min", ""]);
  });
  it("says dates the way people do", () => {
    expect(isoDay(new Date(2026, 11, 23, 23, 59))).toBe("2026-12-23");
    const gb = "en-GB";
    expect(shortDay("2027-01-08", gb)).toBe("Fri 8 Jan");
    expect(longDay("2027-01-08", gb)).toBe("Friday 8 January");
    // Other readers get their own order, with the comma it needs.
    expect(longDay("2027-01-08", "en-US")).toBe("Friday, January 8");
    expect(weekdayName("2027-01-08", "long", gb)).toBe("Friday");
    expect(dayAndMonth("2027-01-08", gb)).toBe("8 Jan");
    // Versions of the browser differ in the spaces round the dash.
    const spaced = (text: string) => text.replace(/\s*–\s*/g, "–").replace(/\s/g, " ");
    expect(spaced(weekLabel(weekDays("2026-12-23"), gb))).toBe("21–27 Dec 2026");
    expect(spaced(weekLabel(weekDays("2026-12-31"), gb))).toBe("28 Dec 2026–3 Jan 2027");
    expect(listDays([], gb)).toBe("");
    expect(listDays(["2026-12-21"], gb)).toBe("Mon 21 Dec");
    expect(listDays(["2026-12-21", "2026-12-24"], gb)).toBe("Mon 21 Dec and Thu 24 Dec");
    const four = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"];
    expect(listDays(four, gb)).toBe("Mon 21 Dec, Tue 22 Dec, Wed 23 Dec and 1 more day");
    expect(listDays([...four, "2026-12-25"], gb)).toContain("and 2 more days");
  });
  it("finds every day a recipe is planned for, across weeks", () => {
    const subject = `${record.url}#it`;
    const plan = (name: string, days: object) => ({ url: name, etag: "", data: { name, ...days } });
    expect(
      plannedDays(
        [
          plan("2026-12-28", { sunday: subject }),
          plan("2026-12-21", { monday: subject, tuesday: "other" }),
          plan("Christmas", { monday: subject }),
        ],
        subject,
      ),
    ).toEqual(["2026-12-21", "2027-01-03"]);
  });
  it("names a copy after the recipe, and a copy of a copy too", () => {
    expect(copyName("Soup", ["Soup"])).toBe("Soup (copy)");
    expect(copyName("Soup (copy)", ["Soup", "Soup (copy)"])).toBe("Soup (copy 2)");
    expect(copyName("Soup (copy 2)", ["Soup (copy)", "Soup (copy 2)"])).toBe("Soup (copy 3)");
  });
  it("adds up the total, and shows one only when it differs", () => {
    const form = new FormData();
    form.set("name", "Bread");
    form.set("prepTime", "10");
    form.set("cookTime", "35");
    const summed = recipeFromForm(form);
    expect(summed.totalTime).toBe("PT45M");
    expect(ownTotal(summed)).toBeUndefined();
    form.set("totalTime", "180");
    const resting = recipeFromForm(form);
    expect(resting.totalTime).toBe("PT3H");
    expect(ownTotal(resting)).toBe(180);
    expect(ownTotal(undefined)).toBeUndefined();
  });
  it("uses Monday-start weeks across month, year and DST boundaries", () => {
    expect(weekDays("2026-11-11")).toEqual([
      "2026-11-09",
      "2026-11-10",
      "2026-11-11",
      "2026-11-12",
      "2026-11-13",
      "2026-11-14",
      "2026-11-15",
    ]);
    expect(weekDays("2027-01-03")[0]).toBe("2026-12-28");
    expect(weekDays("2026-03-29", 1)[0]).toBe("2026-03-30");
  });
  it("converts a raw form, preserves created/favourite and reports invalid fields", () => {
    const form = new FormData();
    form.set("name", "  Soup  ");
    form.set("ingredients", "beans\n\n water ");
    form.set("instructions", "Boil\r\nServe");
    form.set("keywords", "quick, , easy");
    form.set("rating", "4.5");
    form.set("prepTime", "10");
    const now = new Date("2026-11-11T12:00:00Z");
    expect(recipeFromForm(form, undefined, now)).toMatchObject({
      name: "Soup",
      ingredients: ["beans", "water"],
      instructions: ["Boil", "Serve"],
      keywords: ["quick", "easy"],
      rating: 4.5,
      created: now,
      modified: now,
      favourite: false,
    });
    const created = new Date("2020-01-01");
    expect(recipeFromForm(form, { ...data, favourite: true, created }, now)).toMatchObject({
      created,
      favourite: true,
    });
    form.delete("rating");
    expect(recipeFromForm(form).rating).toBeUndefined();
    form.set("image", "javascript:bad");
    expect(() => recipeFromForm(form)).toThrow();
    form.delete("image");
    form.set("prepTime", "ten minutes");
    expect(() => recipeFromForm(form)).toThrow();
    form.set("prepTime", "-1");
    expect(() => recipeFromForm(form)).toThrow();
    form.set("prepTime", "0");
    expect(recipeFromForm(form).prepTime).toBe("PT0M");
    expect(() => recipeFromForm(new FormData())).toThrow("name");
  });
});
describe("recipe optimistic state", () => {
  it("replaces an initial list invalidated by a save and retains the saved recipe", async () => {
    const { state, store } = setup();
    const old = deferred<{ recipes: RecipeRecord[]; plans: []; skipped: [] }>();
    vi.mocked(store.list).mockReturnValueOnce(old.promise);
    const initial = state.refresh();
    const saved = { ...record, data: { ...data, name: "Created during loading" } };
    vi.mocked(store.create).mockResolvedValueOnce(saved);
    vi.mocked(store.list).mockResolvedValueOnce({ recipes: [saved], plans: [], skipped: [] });
    const onSaved = vi.fn();
    state.save(saved.data, { onSaved });
    await vi.waitFor(() => expect(state.getSnapshot().status).toBe("ready"));
    old.resolve({ recipes: [], plans: [], skipped: [] });
    await initial;
    expect(state.getSnapshot()).toMatchObject({ recipes: [saved], pending: 0, status: "ready" });
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved);
  });
  it("rejects an editor save when a refresh has advanced the original version", async () => {
    const { state, store, errors } = setup();
    await state.refresh();
    const newer = { ...record, etag: '"2"', data: { ...data, instructions: ["Simmer"] } };
    vi.mocked(store.list).mockResolvedValueOnce({ recipes: [newer], plans: [], skipped: [] });
    await state.refresh();
    const onSaved = vi.fn();
    const onFailed = vi.fn();
    state.save({ ...data, name: "Stale title" }, { opened: record, onSaved, onFailed });
    expect(state.getSnapshot().recipes).toEqual([newer]);
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(store.update).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onFailed).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenCalledWith(expect.objectContaining({ code: "precondition-failed" }));
  });
  it("keeps skipped notices through mutations, replaces them on refresh and clears them on access failure", async () => {
    const { state, store } = setup();
    const skipped = [{ url: `${store.container}bad`, reason: "invalid-data" as const }];
    vi.mocked(store.list).mockResolvedValueOnce({ recipes: [record], plans: [], skipped });
    await state.refresh();
    expect(state.getSnapshot().skipped).toEqual(skipped);
    state.favourite(record.url);
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(state.getSnapshot().skipped).toEqual(skipped);
    await state.refresh();
    expect(state.getSnapshot().skipped).toEqual([]);
    vi.mocked(store.list).mockRejectedValueOnce(
      new StorageError("forbidden", { url: store.container, method: "GET" }),
    );
    await state.refresh();
    expect(state.getSnapshot()).toMatchObject({ status: "error", recipes: [], skipped: [] });
  });
  it("drops a successful write callback after disposal", async () => {
    const { state, store } = setup();
    await state.refresh();
    const pending = deferred<RecipeRecord>();
    vi.mocked(store.update).mockReturnValueOnce(pending.promise);
    state.favourite(record.url);
    state.dispose();
    const before = state.getSnapshot();
    pending.resolve({ ...record, data: { ...data, favourite: true } });
    await Promise.resolve();
    await Promise.resolve();
    expect(state.getSnapshot()).toBe(before);
  });
  // Only the first of these used to be saved; the others were dropped, unseen.
  it("finishes the changes that were waiting when Recipes closed, and takes no more", async () => {
    const { state, store, busy, errors } = setup();
    await state.refresh();
    let removed: RemovedRecipe | undefined;
    state.remove(record.url, (value) => {
      removed = value;
    });
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    busy.mockClear();
    const slow = deferred<PlanRecord>();
    vi.mocked(store.changePlan).mockReturnValueOnce(slow.promise);
    const week = "2026-12-21";
    state.changeMeals(week, [dinner("monday", "https://pod.example/recipes/b#it")]);
    state.changeMeals(week, [dinner("tuesday", "https://pod.example/recipes/c#it")]);
    removed?.restore();
    state.dispose();
    expect(busy.mock.calls).toEqual([[true]]);
    const plan = { name: week, monday: "https://pod.example/recipes/b#it" };
    const saved = { url: `${record.url}plan`, etag: '"1"', data: plan };
    slow.resolve(saved);
    await vi.waitFor(() => expect(busy.mock.calls).toEqual([[true], [false]]));
    expect(store.changePlan).toHaveBeenCalledTimes(2);
    expect(store.changePlan).toHaveBeenLastCalledWith(
      week,
      [dinner("tuesday", "https://pod.example/recipes/c#it")],
      saved,
    );
    expect(store.create).toHaveBeenCalledExactlyOnceWith(data, "a", undefined);
    state.changeMeals(week, [
      { op: "removeDish", day: "monday", meal: "dinner", recipe: `${record.url}#it` },
    ]);
    expect(store.changePlan).toHaveBeenCalledTimes(2);
    expect(errors).not.toHaveBeenCalled();
  });
  it("says that it is no longer busy after a failed change", async () => {
    const { state, store, busy } = setup();
    await state.refresh();
    vi.mocked(store.update).mockRejectedValueOnce(new Error("offline"));
    state.favourite(record.url);
    expect(busy.mock.calls).toEqual([[true]]);
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });
  it("ignores an older rejected refresh after a newer read succeeds", async () => {
    const { state, store } = setup();
    const old = deferred<{ recipes: RecipeRecord[]; plans: []; skipped: [] }>();
    vi.mocked(store.list).mockReturnValueOnce(old.promise);
    const pending = state.refresh();
    await state.refresh();
    old.reject(new Error("late"));
    await pending;
    expect(state.getSnapshot().status).toBe("ready");
  });
  it("keeps other recipes intact and rejects dependent edits of a failed create", async () => {
    const { state, store, errors } = setup();
    await state.refresh();
    state.save({ ...data, name: "Toast" });
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    state.favourite(record.url);
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(state.getSnapshot().recipes[1]?.data.name).toBe("Toast");
    const failed = deferred<RecipeRecord>();
    vi.mocked(store.create).mockReturnValueOnce(failed.promise);
    state.save(data);
    const temporary = state.getSnapshot().recipes.at(-1)?.url;
    if (!temporary) throw new Error("Missing optimistic recipe");
    state.favourite(temporary);
    failed.reject(new Error("create failed"));
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(errors).toHaveBeenCalledTimes(2);
    expect(state.getSnapshot().recipes).toHaveLength(2);
  });
  // A pod that was briefly down used to empty the box, after which an open edit could not be saved.
  it.each<[StorageErrorCode, number | null]>([
    ["network", null],
    ["rate-limited", 429],
    ["server", 500],
  ])("keeps loaded recipes available when a pod read fails with %s", async (code, status) => {
    const { state, store } = setup();
    await state.refresh();
    vi.mocked(store.list).mockRejectedValueOnce(
      new StorageError(code, { method: "GET", status, url: store.container }),
    );
    await state.refresh();
    expect(state.getSnapshot()).toMatchObject({ status: "ready", recipes: [record] });
  });
  it("keeps a recipe and a week whose own files didn't answer, so an open edit can be saved", async () => {
    const { state, store } = setup();
    const plan = { url: `${record.url}plan`, etag: '"1"', data: { name: "2026-12-21" } };
    const other = { ...record, url: `${record.url}2` };
    const bad = { url: `${store.container}bad`, reason: "unreadable" as const };
    vi.mocked(store.list)
      .mockResolvedValueOnce({ recipes: [record, other], plans: [plan], skipped: [] })
      .mockResolvedValueOnce({
        recipes: [],
        plans: [],
        skipped: [
          { url: record.url, reason: "unreadable" },
          { url: plan.url, reason: "unreadable" },
          { url: other.url, reason: "invalid-data" },
          bad,
        ],
      });
    await state.refresh();
    await state.refresh();
    expect(state.getSnapshot()).toMatchObject({
      recipes: [record],
      plans: [plan],
      skipped: [{ url: other.url }, bad],
    });
    state.save({ ...data, name: "Bean soup" }, { opened: record });
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(state.getSnapshot().recipes[0]?.data.name).toBe("Bean soup");
  });
  it("does not resurrect a failed favourite change through a later editor save", async () => {
    const { state, store } = setup();
    await state.refresh();
    const failed = deferred<RecipeRecord>();
    vi.mocked(store.update).mockReturnValueOnce(failed.promise);
    state.favourite(record.url);
    state.save({ ...data, name: "Edited soup", favourite: true }, { opened: record });
    failed.reject(new Error("failed favourite"));
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(state.getSnapshot().recipes[0]?.data).toMatchObject({
      name: "Edited soup",
      favourite: false,
    });
  });
  it("paints immediately, rolls back failure and retains a newer favourite intent", async () => {
    const { store, state, errors } = setup();
    await state.refresh();
    const failed = deferred<RecipeRecord>();
    vi.mocked(store.update).mockReturnValueOnce(failed.promise);
    const listener = vi.fn();
    const stop = state.subscribe(listener);
    state.favourite(record.url);
    expect(state.getSnapshot().recipes[0]?.data.favourite).toBe(true);
    state.favourite(record.url);
    expect(state.getSnapshot().recipes[0]?.data.favourite).toBe(false);
    expect(state.getSnapshot().pending).toBe(2);
    await state.refresh();
    expect(store.list).toHaveBeenCalledOnce();
    failed.reject(new Error("offline"));
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(state.getSnapshot().recipes[0]?.data.favourite).toBe(false);
    expect(errors).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalled();
    stop();
    const before = listener.mock.calls.length;
    await state.refresh();
    expect(listener).toHaveBeenCalledTimes(before);
  });
  it("recomputes two failed writes from the confirmed baseline", async () => {
    const { state, store } = setup();
    await state.refresh();
    vi.mocked(store.update).mockRejectedValue(new Error("no"));
    state.favourite(record.url);
    state.favourite(record.url);
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(state.getSnapshot().recipes[0]?.data.favourite).toBe(false);
  });
  it("creates and edits asynchronously and applies day changes to a single weekly plan", async () => {
    const { state, store } = setup();
    await state.refresh();
    state.save({ ...data, name: "Toast" });
    expect(state.getSnapshot().recipes).toHaveLength(2);
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    state.save({ ...data, name: "Bean soup" }, { opened: record });
    state.changeMeals("2026-11-09", [dinner("monday", `${record.url}#it`)]);
    state.changeMeals("2026-11-09", [dinner("tuesday", `${record.url}#it`)]);
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(state.getSnapshot().recipes[0]?.data.name).toBe("Bean soup");
    expect(state.getSnapshot().plans).toHaveLength(1);
    expect(state.getSnapshot().plans[0]?.data).toMatchObject({
      monday: `${record.url}#it`,
      tuesday: `${record.url}#it`,
    });
    state.changeMeals("2026-11-09", [
      { op: "removeDish", day: "monday", meal: "dinner", recipe: `${record.url}#it` },
    ]);
    await vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
    expect(state.getSnapshot().plans[0]?.data.monday).toBeUndefined();
    expect(store.changePlan).toHaveBeenCalledTimes(3);
  });
  it("ignores stale refreshes and clears data when a fresh read fails", async () => {
    const { state, store } = setup();
    const slow = deferred<{ recipes: RecipeRecord[]; plans: []; skipped: [] }>();
    vi.mocked(store.list).mockReturnValueOnce(slow.promise);
    const stale = state.refresh();
    await state.refresh();
    slow.resolve({ recipes: [], plans: [], skipped: [] });
    await stale;
    expect(state.getSnapshot().recipes).toHaveLength(1);
    vi.mocked(store.list).mockRejectedValueOnce(new Error("forbidden"));
    await state.refresh();
    expect(state.getSnapshot()).toMatchObject({
      status: "error",
      recipes: [],
      plans: [],
      skipped: [],
    });
  });
  it("does not expose old-account callbacks after disposal", async () => {
    const { state, store, errors } = setup();
    await state.refresh();
    const pending = deferred<RecipeRecord>();
    vi.mocked(store.update).mockReturnValueOnce(pending.promise);
    state.favourite(record.url);
    const listener = vi.fn();
    state.subscribe(listener);
    state.dispose();
    pending.reject(new Error("late"));
    await Promise.resolve();
    await Promise.resolve();
    expect(listener).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    state.save(data);
    await state.refresh();
    expect(store.create).not.toHaveBeenCalled();
  });
  it("ignores favourite actions for absent rows and safely rejects missing edited rows", async () => {
    const { state, errors } = setup();
    await state.refresh();
    state.favourite("absent");
    expect(state.getSnapshot().pending).toBe(0);
    state.save(data, { opened: { ...record, url: "absent" } });
    await vi.waitFor(() => expect(errors).toHaveBeenCalledOnce());
    state.remove("absent");
    await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(2));
  });
});
describe("recipe pictures and deletion", () => {
  const settled = (state: ReturnType<typeof setup>["state"]) =>
    vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
  const old = "https://pod.example/recipes/pictures/old.webp";
  const pictured = { ...record, data: { ...data, image: old } };
  it("stores a picture with the recipe and removes the one it replaces", async () => {
    const { state, store } = setup();
    vi.mocked(store.list).mockResolvedValueOnce({ recipes: [pictured], plans: [], skipped: [] });
    await state.refresh();
    state.save(pictured.data, { opened: pictured, picture: new Blob(["x"]) });
    await settled(state);
    expect(state.getSnapshot().recipes[0]?.data.image).toBe(PICTURE);
    expect(store.removePicture).toHaveBeenCalledExactlyOnceWith(old);
  });
  it("keeps a picture that another recipe still shows, and one from the web", async () => {
    const { state, store } = setup();
    const copy = { ...pictured, url: `${record.url}2` };
    const web = {
      ...record,
      url: `${record.url}3`,
      data: { ...data, image: "https://web.example/a" },
    };
    vi.mocked(store.list).mockResolvedValueOnce({
      recipes: [pictured, copy, web],
      plans: [],
      skipped: [],
    });
    await state.refresh();
    state.remove(copy.url);
    state.remove(web.url);
    await settled(state);
    expect(store.removePicture).not.toHaveBeenCalled();
    // A picture that can't be deleted is no reason to say that deleting the recipe failed.
    vi.mocked(store.removePicture).mockRejectedValueOnce(new Error("offline"));
    const onSaved = vi.fn();
    state.remove(pictured.url, onSaved);
    await settled(state);
    onSaved.mock.calls[0]?.[0].forget();
    expect(store.removePicture).toHaveBeenCalledExactlyOnceWith(old);
  });
  const failure = (code: StorageErrorCode, status: number | null, method = "PUT") =>
    new StorageError(code, { method, status, url: record.url });
  it.each([
    ["the pod says no", failure("forbidden", 403)],
    ["the pod has no room", failure("payload-too-large", 413, "POST")],
    ["the recipe changed before it was sent", failure("precondition-failed", null)],
    ["the folder is not private", new RecipePrivacyError()],
  ])("removes a new picture when its recipe was refused: %s", async (_, error) => {
    const { state, store, errors } = setup();
    await state.refresh();
    vi.mocked(store.create).mockRejectedValueOnce(error);
    state.save(data, { picture: new Blob(["x"]) });
    await settled(state);
    expect(store.removePicture).toHaveBeenCalledExactlyOnceWith(PICTURE);
    expect(errors).toHaveBeenCalledOnce();
  });
  // The picture used to be deleted after any failure, so a recipe that had been saved while the
  // answer got lost was left pointing at nothing.
  it.each([
    ["the answer was lost", failure("network", null)],
    ["the pod broke", failure("server", 502)],
    ["the pod gave up waiting", failure("bad-request", 408)],
    ["the browser may have sent it twice", failure("precondition-failed", 412)],
    ["a check after saving failed", failure("forbidden", 403, "HEAD")],
    ["anything else", new Error("offline")],
  ])("keeps a new picture when the recipe may have been saved: %s", async (_, error) => {
    const { state, store, errors } = setup();
    await state.refresh();
    vi.mocked(store.update).mockRejectedValueOnce(error);
    state.save(data, { opened: record, picture: new Blob(["x"]) });
    await settled(state);
    expect(store.removePicture).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledOnce();
  });
  it("deletes a recipe, clears it from every plan and leaves the other days", async () => {
    const { state, store } = setup();
    const subject = `${record.url}#it`;
    const plan = (name: string, days: object) => ({
      url: `https://pod.example/recipes/${name}`,
      etag: '"1"',
      data: { name, ...days },
    });
    const plans = [
      plan("2026-12-21", { monday: subject, friday: "https://pod.example/recipes/b#it" }),
      plan("2026-12-28", { tuesday: "https://pod.example/recipes/b#it" }),
      plan("2027-01-04", { sunday: subject }),
    ];
    vi.mocked(store.list).mockResolvedValueOnce({ recipes: [record], plans, skipped: [] });
    await state.refresh();
    const change = vi.mocked(store.changePlan).getMockImplementation();
    vi.mocked(store.changePlan).mockImplementation(async (week, ...rest) => {
      if (week === "2027-01-04") throw new Error("offline");
      return (change as RecipeStore["changePlan"])(week, ...rest);
    });
    state.remove(record.url);
    expect(state.getSnapshot().recipes).toEqual([]);
    await settled(state);
    expect(store.remove).toHaveBeenCalledExactlyOnceWith(record);
    expect(store.changePlan).toHaveBeenCalledTimes(2);
    expect(state.getSnapshot().plans.map((item) => item.data)).toEqual([
      { name: "2026-12-21", friday: "https://pod.example/recipes/b#it" },
      { name: "2026-12-28", tuesday: "https://pod.example/recipes/b#it" },
      { name: "2027-01-04", sunday: subject },
    ]);
  });
  it("puts a deleted recipe back into the meals it was planned for, with its picture", async () => {
    const { state, store, errors } = setup();
    const subject = `${pictured.url}#it`;
    const week = {
      url: "https://pod.example/recipes/week",
      etag: '"1"',
      data: {
        name: "2026-12-21",
        monday: subject,
        tuesdayBreakfast: [subject],
        sunday: subject,
      },
    };
    const other = { ...week, url: `${week.url}2`, data: { name: "2026-12-28", monday: subject } };
    vi.mocked(store.list).mockResolvedValueOnce({
      recipes: [pictured],
      plans: [week, other],
      skipped: [],
    });
    const kept = { url: pictured.url, body: "<#it> a <#recipe> ." };
    vi.mocked(store.remove).mockResolvedValueOnce(kept);
    await state.refresh();
    let removed: RemovedRecipe | undefined;
    state.remove(pictured.url, (value) => {
      removed = value;
    });
    await settled(state);
    // The picture waits for as long as there is a way back.
    expect(store.removePicture).not.toHaveBeenCalled();
    state.changeMeals("2026-12-21", [dinner("sunday", "https://pod.example/recipes/b#it")]);
    state.changeMeals("2026-12-28", [dinner("monday", "https://pod.example/recipes/b#it")]);
    await settled(state);
    const [onSaved, onFailed] = [vi.fn(), vi.fn()];
    vi.mocked(store.create).mockRejectedValueOnce(new Error("offline"));
    removed?.restore(onSaved, onFailed);
    expect(state.getSnapshot().recipes.map(({ data: { name } }) => name)).toEqual(["Soup"]);
    await settled(state);
    expect(onFailed).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenCalledOnce();
    expect(state.getSnapshot().recipes).toEqual([]);
    // It may have been put back after all, so the picture is left alone.
    removed?.forget();
    vi.mocked(store.create).mockResolvedValueOnce(pictured);
    removed?.restore(onSaved, onFailed);
    await settled(state);
    expect(store.create).toHaveBeenLastCalledWith(pictured.data, "a", kept);
    expect(onSaved).toHaveBeenCalledOnce();
    expect(store.removePicture).not.toHaveBeenCalled();
    expect(state.getSnapshot().recipes).toEqual([pictured]);
    const plans = () => state.getSnapshot().plans.map((plan) => plan.data);
    expect(plans()).toEqual([
      // What was planned there meanwhile stays, as another dish.
      {
        name: "2026-12-21",
        monday: subject,
        tuesdayBreakfast: [subject],
        sunday: subject,
        sundayAlso: ["https://pod.example/recipes/b#it"],
      },
      {
        name: "2026-12-28",
        monday: subject,
        mondayAlso: ["https://pod.example/recipes/b#it"],
      },
    ]);
    // A plan that can't be saved is no reason to say the recipe is lost.
    state.remove(pictured.url, (value) => {
      removed = value;
    });
    await settled(state);
    vi.mocked(store.changePlan).mockRejectedValueOnce(new Error("offline"));
    vi.mocked(store.create).mockResolvedValueOnce(pictured);
    const back = vi.fn();
    removed?.restore(back);
    await settled(state);
    expect(back).toHaveBeenCalledExactlyOnceWith({
      shared: false,
      unplanned: ["2026-12-21", "2026-12-22", "2026-12-27"],
    });
    expect(state.getSnapshot().recipes).toEqual([pictured]);
    expect(plans()[0]).toEqual({ name: "2026-12-21", sunday: "https://pod.example/recipes/b#it" });
    // A week whose plan has gone meanwhile gets a new one.
    state.remove(pictured.url, (value) => {
      removed = value;
    });
    await settled(state);
    vi.mocked(store.list).mockResolvedValueOnce({ recipes: [], plans: [], skipped: [] });
    await state.refresh();
    vi.mocked(store.create).mockResolvedValueOnce(pictured);
    removed?.restore(back);
    await settled(state);
    expect(plans()).toMatchObject([{ name: "2026-12-28", monday: subject }]);
  });
  it("deletes the picture once there is no way back, or when Recipes closes", async () => {
    const { state, store } = setup();
    const second = { ...pictured, url: `${record.url}2`, data: { ...data, image: PICTURE } };
    vi.mocked(store.list).mockResolvedValueOnce({
      recipes: [pictured, second],
      plans: [],
      skipped: [],
    });
    await state.refresh();
    state.remove(pictured.url, ({ forget }) => {
      forget();
      forget();
    });
    await settled(state);
    expect(store.removePicture).toHaveBeenCalledExactlyOnceWith(old);
    state.remove(second.url, () => {});
    await settled(state);
    expect(store.removePicture).toHaveBeenCalledOnce();
    state.dispose();
    expect(store.removePicture).toHaveBeenLastCalledWith(PICTURE);
  });
  it("deletes the picture of a recipe whose deletion ends after Recipes has closed", async () => {
    const { state, store, busy } = setup();
    vi.mocked(store.list).mockResolvedValueOnce({ recipes: [pictured], plans: [], skipped: [] });
    await state.refresh();
    state.remove(pictured.url, () => {});
    state.dispose();
    await vi.waitFor(() => expect(busy).toHaveBeenLastCalledWith(false));
    expect(store.removePicture).toHaveBeenCalledExactlyOnceWith(old);
  });
  // Undoing the second used to bring back a recipe without its picture.
  it("keeps a picture for a deleted copy that can still be put back", async () => {
    const { state, store } = setup();
    const copy = { ...pictured, url: `${record.url}2` };
    vi.mocked(store.list).mockResolvedValueOnce({
      recipes: [pictured, copy],
      plans: [],
      skipped: [],
    });
    await state.refresh();
    const removed: RemovedRecipe[] = [];
    state.remove(pictured.url, (value) => removed.push(value));
    state.remove(copy.url, (value) => removed.push(value));
    await settled(state);
    const [first, second] = removed as [RemovedRecipe, RemovedRecipe];
    vi.mocked(store.create).mockRejectedValueOnce(new Error("offline"));
    second.restore();
    first.forget();
    await settled(state);
    expect(store.removePicture).not.toHaveBeenCalled();
    vi.mocked(store.create).mockResolvedValueOnce(copy);
    second.restore();
    await settled(state);
    expect(state.getSnapshot().recipes).toEqual([copy]);
    expect(store.removePicture).not.toHaveBeenCalled();
    // Once it is back it counts like any other: its last recipe takes the picture along.
    state.remove(copy.url);
    await settled(state);
    expect(store.removePicture).toHaveBeenCalledExactlyOnceWith(old);
  });
  it("keeps a picture while the recipes that may show it can't be listed", async () => {
    const { state, store } = setup();
    const copy = { ...pictured, url: `${record.url}2` };
    vi.mocked(store.list).mockResolvedValueOnce({
      recipes: [pictured, copy],
      plans: [],
      skipped: [],
    });
    await state.refresh();
    let removed: RemovedRecipe | undefined;
    state.remove(copy.url, (value) => {
      removed = value;
    });
    await settled(state);
    vi.mocked(store.list).mockRejectedValueOnce(new RecipePrivacyError());
    await state.refresh();
    removed?.forget();
    expect(store.removePicture).not.toHaveBeenCalled();
  });
  it("brings a recipe back when the pod refuses to delete it", async () => {
    const { state, store, errors } = setup();
    await state.refresh();
    vi.mocked(store.remove).mockRejectedValueOnce(new Error("offline"));
    state.remove(record.url);
    await settled(state);
    expect(state.getSnapshot().recipes).toEqual([record]);
    expect(errors).toHaveBeenCalledOnce();
  });
  it("rates a recipe without touching anything else", async () => {
    const { state, store } = setup();
    vi.mocked(store.list).mockResolvedValueOnce({
      recipes: [record, { ...record, url: "other" }],
      plans: [],
      skipped: [],
    });
    await state.refresh();
    state.rate(record.url, 4);
    await settled(state);
    expect(state.getSnapshot().recipes.map((item) => item.data.rating)).toEqual([4, undefined]);
    expect(state.getSnapshot().recipes[0]?.data.ingredients).toEqual(data.ingredients);
  });
});
describe("recipe demo seed", () => {
  it("saves notes, and says whether it could", async () => {
    const { store, state, errors } = setup();
    await state.refresh();
    const [saved, failed] = [vi.fn(), vi.fn()];
    const heard = { onSaved: saved, onFailed: failed };
    state.note(record.url, "Less salt", { from: undefined, ...heard });
    expect(state.getSnapshot().recipes[0]?.data.note).toBe("Less salt");
    await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce());
    vi.mocked(store.update).mockRejectedValueOnce(new Error("offline"));
    const [now] = state.getSnapshot().recipes;
    vi.mocked(store.list).mockResolvedValue({ recipes: [now as never], plans: [], skipped: [] });
    state.note(record.url, undefined, { from: "Less salt", ...heard });
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(state.getSnapshot().recipes[0]?.data.note).toBe("Less salt");
    expect(saved).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/^Couldn't save your note/) }),
    );
    vi.mocked(store.update).mockRejectedValueOnce(new RecipePrivacyError());
    state.note(record.url, undefined, { from: "Less salt" });
    await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(2));
    expect(errors).toHaveBeenLastCalledWith(expect.any(RecipePrivacyError));
  });
  it("never replaces notes that weren't seen, and reads what they say now", async () => {
    // The newer ones came with a refresh, so the pod had nothing to object to.
    const { store, state, errors } = setup();
    const theirs = { ...record, etag: '"9"', data: { ...data, note: "Use the big pan" } };
    vi.mocked(store.list).mockResolvedValue({ recipes: [theirs], plans: [], skipped: [] });
    await state.refresh();
    const [onStored, onFailed] = [vi.fn(), vi.fn()];
    state.note(record.url, "Less salt", { from: undefined, onStored, onFailed });
    await vi.waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
    expect(store.update).not.toHaveBeenCalled();
    expect(errors).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/changed somewhere else/) }),
    );
    await vi.waitFor(() => expect(store.list).toHaveBeenCalledTimes(2));
    expect(state.getSnapshot().recipes[0]?.data.note).toBe("Use the big pan");
    expect(onStored).not.toHaveBeenCalled();
    state.note(record.url, "Less salt", { from: "Use the big pan \n", onStored });
    await vi.waitFor(() => expect(onStored).toHaveBeenCalledOnce());
  });
  const settled = (state: RecipeState) =>
    vi.waitFor(() => expect(state.getSnapshot().pending).toBe(0));
  it("reads only drafts that make sense", () => {
    for (const stored of [undefined, null, "x", {}, { text: 4 }])
      expect(parseNoteDraft(stored)).toBeUndefined();
    expect(parseNoteDraft({ text: "a", from: 4 })).toEqual({ text: "a" });
  });
  it("moves a dish to another week only once it is planned there", async () => {
    // It was taken off this week although the other one couldn't be saved.
    const { store, state, errors } = setup();
    const subject = `${record.url}#it`;
    const week = {
      url: "https://pod.example/recipes/week",
      etag: '"1"',
      data: { name: "2026-12-21", friday: subject },
    };
    vi.mocked(store.list).mockResolvedValue({ recipes: [record], plans: [week], skipped: [] });
    await state.refresh();
    const move = () =>
      state.changeWeeks(
        [
          { week: "2026-12-28", operations: [dinner("monday", subject)] },
          {
            week: "2026-12-21",
            operations: [{ op: "removeDish", day: "friday", meal: "dinner", recipe: subject }],
          },
        ],
        onSaved,
      );
    const onSaved = vi.fn();
    const plans = () =>
      Object.fromEntries(
        state.getSnapshot().plans.map(({ data: { name, startDate: _, ...days } }) => [name, days]),
      );
    vi.mocked(store.changePlan).mockRejectedValueOnce(new Error("offline"));
    move();
    expect(plans()).toEqual({ "2026-12-21": {}, "2026-12-28": { monday: subject } });
    await settled(state);
    expect(store.changePlan).toHaveBeenCalledOnce();
    expect(plans()).toEqual({ "2026-12-21": { friday: subject } });
    // The other way round it is in both, which is easy to put right.
    const change = vi.mocked(store.changePlan).getMockImplementation() as RecipeStore["changePlan"];
    vi.mocked(store.changePlan)
      .mockImplementationOnce(change)
      .mockRejectedValueOnce(new Error("offline"));
    move();
    await settled(state);
    expect(plans()).toEqual({
      "2026-12-21": { friday: subject },
      "2026-12-28": { monday: subject },
    });
    expect(errors).toHaveBeenCalledTimes(2);
    expect(onSaved).not.toHaveBeenCalled();
    move();
    await settled(state);
    expect(plans()).toEqual({ "2026-12-21": {}, "2026-12-28": { monday: subject } });
    expect(onSaved).toHaveBeenCalledOnce();
  });
  it("shows nothing that a full meal can't hold", async () => {
    const { store, state, errors } = setup();
    await state.refresh();
    vi.mocked(store.changePlan).mockRejectedValueOnce(new RangeError("One meal can hold 10"));
    state.changeMeals(
      "2026-12-21",
      Array.from({ length: 11 }, (_, index) => dinner("monday", `${record.url}${index}#it`)),
    );
    expect(state.getSnapshot().plans.map(({ data }) => data.name)).not.toContain("2026-12-21");
    await vi.waitFor(() => expect(errors).toHaveBeenCalledOnce());
  });
  it("seeds fictional recipes and a weekly plan into the actual data store only in demo", async () => {
    const storage = createMemoryStorage({ root: "https://pod.example/", protocol: "solid" });
    const container = (
      await storage.create(storage.root, null, { kind: "container", name: "recipes" })
    ).url;
    const store = recipeStore(storage, container, container, `${storage.root}profile#me`);
    const session = {
      mode: "demo",
      fetch: vi.fn(),
      storageUrl: storage.root,
      webId: `${storage.root}profile#me`,
    } as unknown as PodSession;
    const first = ensureSample(session, store, new Date("2026-11-11T12:00:00Z"));
    expect(ensureSample(session, store)).toBe(first);
    await first;
    const result = await store.list();
    expect(result.recipes).toHaveLength(SAMPLE_RECIPES.length);
    expect(result.plans).toHaveLength(1);
    expect(result.plans[0]?.data).toMatchObject({
      name: "2026-11-09",
      startDate: new Date("2026-11-09T00:00:00Z"),
    });
    const live = { ...session, mode: "solid" } as PodSession;
    const list = vi.spyOn(store, "list");
    await ensureSample(live, store);
    expect(list).not.toHaveBeenCalled();
    await ensureSample({ ...session, fetch: vi.fn() } as unknown as PodSession, store);
    expect((await store.list()).recipes).toHaveLength(SAMPLE_RECIPES.length);
  });
  it("retries a failed seed", async () => {
    const { store } = setup();
    vi.mocked(store.list).mockRejectedValueOnce(new Error("offline"));
    const session = { mode: "demo", fetch: vi.fn() } as unknown as PodSession;
    await expect(ensureSample(session, store)).rejects.toThrow("offline");
    await ensureSample(session, store);
    expect(store.list).toHaveBeenCalledTimes(2);
  });
});
