// AUTHORED-BY Claude Opus 5.6
import { checkOwnerOnly } from "@jeswr/pod-access";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyMealPlanOperations,
  MAX_DISHES,
  type MealPlanData,
  type MealPlanOperation,
  meals,
  type PlannedDish,
  parseMealPlan,
  recipeStore,
  recipeSubject,
  serializeMealPlan,
} from "../src/index.js";

vi.mock("@jeswr/pod-access", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access")>()),
  checkOwnerOnly: vi.fn(),
}));
beforeEach(() => {
  vi.mocked(checkOwnerOnly).mockReset().mockResolvedValue({ private: true });
});
const url = "https://pod.example/meal-plans/w.ttl";
const at = (name: string) => `https://pod.example/recipes/${name}.ttl#it`;
const [soup, toast, salad] = ["soup", "toast", "salad"].map(at) as [string, string, string];
const week = "2026-12-21";
const dish = (day: PlannedDish["day"], meal: PlannedDish["meal"], recipe: string) => ({
  day,
  meal,
  recipe,
});
const add = (...place: Parameters<typeof dish>): MealPlanOperation => ({
  op: "addDish",
  ...dish(...place),
});
const remove = (...place: Parameters<typeof dish>): MealPlanOperation => ({
  op: "removeDish",
  ...dish(...place),
});

describe("a week with several meals a day", () => {
  it("writes a week of single dinners exactly as version 0.1 did", async () => {
    const data = { name: week, wednesday: toast, monday: soup };
    const before = `@prefix schema: <http://schema.org/>.
@prefix recipe: <https://jeswr.org/ns/recipe#>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.

<https://pod.example/meal-plans/w.ttl#it> a recipe:MealPlan;
    schema:name "2026-12-21";
    schema:startDate "2026-12-21Z"^^xsd:date;
    recipe:monday <https://pod.example/recipes/soup.ttl#it>;
    recipe:wednesday <https://pod.example/recipes/toast.ttl#it>.
`;
    expect(await serializeMealPlan(url, data)).toBe(before);
    expect(await parseMealPlan(url, before)).toEqual({ ...data, startDate: new Date(week) });
  });
  it("keeps breakfast, lunch and every dinner dish, and lists them in the order of the day", async () => {
    const data: MealPlanData = {
      name: week,
      tuesday: toast,
      tuesdayAlso: [soup, salad],
      mondayLunch: [soup],
      mondayBreakfast: [toast],
    };
    const saved = await parseMealPlan(url, await serializeMealPlan(url, data));
    expect(saved && meals(saved)).toEqual([
      dish("monday", "breakfast", toast),
      dish("monday", "lunch", soup),
      dish("tuesday", "dinner", toast),
      dish("tuesday", "dinner", salad),
      dish("tuesday", "dinner", soup),
    ]);
  });
  it("reads a dish once in a meal, and ignores a link that isn't a web address", async () => {
    const plan = await parseMealPlan(
      url,
      `@prefix r: <https://jeswr.org/ns/recipe#>.
      <#it> a r:MealPlan; <http://schema.org/name> "${week}"; r:monday <${soup}>;
        r:mondayAlso <${soup}>, <javascript:alert(1)>, "text", <${toast}>.`,
    );
    expect(plan && meals(plan)).toEqual([
      dish("monday", "dinner", soup),
      dish("monday", "dinner", toast),
    ]);
  });
  it("makes another dish the first when a plan has none", async () => {
    const plan = await parseMealPlan(
      url,
      await serializeMealPlan(url, { name: week, mondayAlso: [toast, soup] }),
    );
    expect(plan).toMatchObject({ monday: soup, mondayAlso: [toast] });
  });
  it("shows at most ten dishes of one meal", () => {
    const many = Array.from({ length: 12 }, (_, index) => at(`dish-${index}`));
    expect(meals({ name: week, fridayLunch: many })).toHaveLength(MAX_DISHES);
  });
});

describe("changing the dishes of a week", () => {
  const plan: MealPlanData = { name: week, monday: soup, mondayAlso: [toast] };
  it("adds a dish beside the others, once", () => {
    const changes = [add("monday", "dinner", salad), add("monday", "lunch", salad)];
    const next = applyMealPlanOperations(plan, [...changes, ...changes]);
    expect(next).toEqual({ ...plan, mondayAlso: [salad, toast], mondayLunch: [salad] });
    expect(plan.mondayAlso).toEqual([toast]);
  });
  it("puts a dish first when asked, also one that is planned already", () => {
    const first = { ...add("monday", "dinner", toast), first: true } as MealPlanOperation;
    expect(applyMealPlanOperations(plan, [first])).toEqual({
      name: week,
      monday: toast,
      mondayAlso: [soup],
    });
  });
  it("promotes another dish when the first is removed", () => {
    const next = applyMealPlanOperations(plan, [remove("monday", "dinner", soup)]);
    expect(next).toEqual({ name: week, monday: toast });
    expect(applyMealPlanOperations(next, [remove("monday", "dinner", toast)])).toEqual({
      name: week,
    });
  });
  it("moves a dish between meals, and leaves it alone when it is there already", () => {
    const move: MealPlanOperation = {
      op: "moveDish",
      recipe: soup,
      from: { day: "monday", meal: "dinner" },
      to: { day: "tuesday", meal: "breakfast" },
    };
    const moved = { name: week, monday: toast, tuesdayBreakfast: [soup] };
    expect(applyMealPlanOperations(plan, [move])).toEqual(moved);
    expect(applyMealPlanOperations(moved, [move])).toEqual(moved);
    const still = { ...move, to: move.from };
    expect(applyMealPlanOperations(plan, [still])).toEqual(plan);
    const elsewhere = { ...move, from: { day: "monday", meal: "lunch" } } as MealPlanOperation;
    expect(applyMealPlanOperations(plan, [elsewhere])).toMatchObject({ monday: soup });
  });
  it("refuses an eleventh dish, and a meal or change it doesn't know", () => {
    const full = Array.from({ length: MAX_DISHES }, (_, index) =>
      add("sunday", "lunch", at(`dish-${index}`)),
    );
    const next = applyMealPlanOperations(plan, full);
    expect(applyMealPlanOperations(next, full)).toEqual(next);
    expect(() => applyMealPlanOperations(next, [add("sunday", "lunch", soup)])).toThrow(
      "One meal can hold 10 recipes",
    );
    for (const [change, message] of [
      [{ ...add("monday", "lunch", soup), day: "someday" }, "Unknown meal"],
      [{ ...add("monday", "lunch", soup), meal: "tea" }, "Unknown meal"],
      [{ ...add("monday", "lunch", soup), op: "eat" }, "Unknown change"],
    ] as const)
      expect(() => applyMealPlanOperations(plan, [change as never])).toThrow(message);
  });
});

async function setup(protocol: "solid" | "lws" = "solid") {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol });
  const folder = async (name: string) =>
    (await storage.create(storage.root, null, { kind: "container", name })).url;
  const [box, plans] = [await folder("recipes"), await folder("meal-plans")];
  const open = async () => {
    const store = recipeStore(storage, box, plans, "https://pod.example/profile#me");
    await store.list();
    return store;
  };
  const store = await open();
  const make = async (name: string) =>
    recipeSubject((await store.create({ name, ingredients: [], instructions: [] })).url);
  const [stew, eggs] = [await make("Stew"), await make("Eggs")];
  return { storage, box, plans, open, store, stew, eggs };
}

describe("saving changes to a week", () => {
  it("makes the week, changes it and writes nothing when there is nothing new", async () => {
    const { store, storage, plans, stew, eggs } = await setup();
    const first = await store.changePlan(week, [add("monday", "dinner", stew)]);
    expect(first).toMatchObject({
      url: `${plans}week-${week}.ttl`,
      data: { name: week, startDate: new Date(week), monday: stew },
    });
    const second = await store.changePlan(week, [add("monday", "breakfast", eggs)], first);
    expect(meals(second.data)).toHaveLength(2);
    const write = vi.spyOn(storage, "write");
    expect(await store.changePlan(week, [add("monday", "breakfast", eggs)], first)).toEqual(second);
    expect(write).not.toHaveBeenCalled();
    expect((await store.list()).plans).toEqual([second]);
  });
  it("keeps what two devices change in one new week at the same time", async () => {
    const { store, open, stew, eggs } = await setup();
    const phone = await open();
    await Promise.all([
      store.changePlan(week, [add("monday", "dinner", stew)]),
      phone.changePlan(week, [add("monday", "dinner", eggs)]),
      phone.changePlan(week, [add("tuesday", "lunch", eggs)]),
      store.changePlan(week, [add("sunday", "breakfast", stew)]),
    ]);
    const [plan] = (await store.list()).plans;
    expect(new Set(plan && meals(plan.data).map(({ day, recipe }) => `${day} ${recipe}`))).toEqual(
      new Set([`monday ${stew}`, `monday ${eggs}`, `tuesday ${eggs}`, `sunday ${stew}`]),
    );
  });
  it("puts its change onto what the other device saved in the meantime", async () => {
    const { store, open, stew, eggs, storage } = await setup();
    const plan = await store.changePlan(week, [add("monday", "dinner", stew)]);
    const phone = await open();
    const write = storage.write.bind(storage);
    vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
      await phone.changePlan(week, [add("monday", "dinner", eggs)], plan);
      return write(...args);
    });
    const saved = await store.changePlan(week, [remove("monday", "dinner", stew)], plan);
    expect(saved.data).toMatchObject({ monday: eggs });
    expect(saved.data.mondayAlso).toBeUndefined();
  });
  it("changes an older week that is kept beside the recipes", async () => {
    const { store, storage, box, stew, eggs } = await setup();
    const file = await storage.create(box, null, { contentType: "text/turtle" });
    await storage.write(file.url, await serializeMealPlan(file.url, { name: week, monday: stew }), {
      contentType: "text/turtle",
      ifMatch: file.etag as string,
    });
    const saved = await store.changePlan(week, [add("monday", "lunch", eggs)], file);
    expect(saved).toMatchObject({ url: file.url, data: { monday: stew, mondayLunch: [eggs] } });
    await expect(store.changePlan("2026-12-28", [], file)).rejects.toThrow("Couldn't read");
  });
  it("gives up after several saves by others, and at once on any other failure", async () => {
    const { store, storage, stew, eggs } = await setup();
    const plan = await store.changePlan(week, [add("monday", "dinner", stew)]);
    const change = () => store.changePlan(week, [add("monday", "dinner", eggs)], plan);
    const taken = new StorageError("precondition-failed", { method: "PUT", url: plan.url });
    const write = vi.spyOn(storage, "write").mockRejectedValue(taken);
    await expect(change()).rejects.toBe(taken);
    expect(write).toHaveBeenCalledTimes(6);
    write.mockReset().mockRejectedValue(new Error("offline"));
    await expect(change()).rejects.toThrow("offline");
    expect(write).toHaveBeenCalledOnce();
    // Without the plan's address, the week is found where plans are kept.
    write.mockRestore();
    const same = await store.changePlan(week, [remove("sunday", "lunch", eggs)]);
    expect(same).toEqual(plan);
    // A failed change doesn't stop the next one.
    expect((await change()).data.mondayAlso).toHaveLength(1);
  });
  it("only plans recipes from the box, but can move one that has gone", async () => {
    const { store, storage, stew } = await setup();
    const create = vi.spyOn(storage, "create");
    const other = "https://evil.example/a#it";
    await expect(store.changePlan(week, [add("monday", "dinner", other)])).rejects.toThrow(
      "Choose a recipe",
    );
    await expect(store.changePlan("2026-12-22", [])).rejects.toThrow("Monday of a week");
    expect(create).not.toHaveBeenCalled();
    const plan = await store.changePlan(week, [add("monday", "dinner", stew)]);
    await expect(store.changePlan(week, [add("monday", "lunch", other)], plan)).rejects.toThrow(
      "Choose a recipe",
    );
    const [record] = (await store.list()).recipes.filter(({ url: at }) => `${at}#it` === stew);
    await store.remove(record as NonNullable<typeof record>);
    const move: MealPlanOperation = {
      op: "moveDish",
      recipe: stew,
      from: { day: "monday", meal: "dinner" },
      to: { day: "friday", meal: "lunch" },
    };
    const { data } = await store.changePlan(week, [move], plan);
    expect(meals(data)).toEqual([dish("friday", "lunch", stew)]);
  });
  it("saves nothing where others can look, or where a week can't be reserved", async () => {
    const { store, plans, stew } = await setup();
    vi.mocked(checkOwnerOnly).mockImplementation(async ({ url: checked }) =>
      checked === plans ? { private: false, reasons: [] } : { private: true },
    );
    await expect(store.changePlan(week, [add("monday", "dinner", stew)])).rejects.toThrow(
      "owner-only",
    );
    vi.mocked(checkOwnerOnly).mockResolvedValue({ private: true });
    const lws = await setup("lws");
    await expect(lws.store.changePlan(week, [add("monday", "dinner", lws.stew)])).rejects.toThrow(
      "does not support reserving",
    );
  });
  it("saves a whole week with the other meals, and reports a change made in between", async () => {
    const { store, stew, eggs } = await setup();
    const plan = await store.savePlan({ name: week, monday: stew, mondayLunch: [eggs] });
    const next = await store.savePlan({ ...plan.data, monday: eggs, mondayAlso: [stew] }, plan);
    expect(next.data).toMatchObject({ monday: eggs, mondayAlso: [stew], mondayLunch: [eggs] });
    await expect(store.savePlan({ ...plan.data, mondayLunch: [] }, plan)).rejects.toMatchObject({
      code: "precondition-failed",
    });
    const cleared = await store.savePlan({ ...next.data, mondayLunch: [] }, next);
    expect(cleared.data.mondayLunch).toBeUndefined();
    await expect(
      store.savePlan({ ...cleared.data, fridayLunch: ["https://evil.example/a"] }, cleared),
    ).rejects.toThrow("Choose a recipe");
    const many = Array.from({ length: 11 }, (_, index) => at(`dish-${index}`));
    await expect(store.savePlan({ name: week, fridayLunch: many })).rejects.toThrow(RangeError);
  });
});
