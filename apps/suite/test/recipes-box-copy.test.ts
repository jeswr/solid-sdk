// AUTHORED-BY Claude Opus 5.6
// What a device keeps of the recipe box for when the pod can't be reached.
import type { PlanRecord, RecipeRecord } from "@jeswr/solid-recipe";
import { CapabilitiesError } from "@jeswr/storage-capabilities";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, expect, it, vi } from "vitest";
import {
  copyOfBox,
  isUnreachable,
  parseBoxCopy,
  unreachableStore,
} from "../src/apps/recipes/state/box-copy";

afterEach(() => vi.unstubAllGlobals());
const container = "https://pod.example/recipes/";
const recipe = (name: string): RecipeRecord => ({
  url: name.startsWith("local:") ? name : `${container}${name}`,
  etag: '"1"',
  data: { name, ingredients: ["1 egg"], instructions: [], created: new Date(5) },
});
const plan = (name: string, monday: string): PlanRecord => ({
  url: `${container}plan-${name}`,
  etag: '"1"',
  data: { name, monday: `${container}${monday}#it` },
});
const recipes = ["soup", "stew", "cake", "pie", "old", "local:new"].map(recipe);
const deleted = plan("2026-12-28", "stew");
deleted.data.tuesday = `${container}gone#it`;
const plans = [plan("2026-12-21", "soup"), deleted, plan("2026-12-14", "old")];
const list = "https://pod.example/recipes/shopping/list";

it("keeps this week and next, with what is on the shopping list", () => {
  const amounts = {
    [`2026-12-21 extra ${container}cake`]: 1,
    "2026-12-21 extra local:new": 1,
  };
  const store = { container, shoppingListUrl: list };
  const copy = copyOfBox(store, { recipes, plans }, amounts, "2026-12-24");
  expect(copy.recipes.map(({ data }) => data.name)).toEqual(["soup", "cake", "stew"]);
  expect(copy.plans.map(({ data }) => data.name)).toEqual(["2026-12-21", "2026-12-28"]);
  expect(parseBoxCopy(JSON.parse(JSON.stringify(copy)))).toEqual(copy);
  expect(copyOfBox({ container }, { recipes: [], plans: [] }, {})).toEqual({
    container,
    recipes: [],
    plans: [],
  });
});
it("reads only what makes sense", () => {
  for (const stored of [undefined, null, [], "x", {}, { container: 3 }])
    expect(parseBoxCopy(stored)).toBeUndefined();
  const { url, etag } = recipe("soup");
  const data = { name: "soup", ingredients: [], instructions: [] };
  const odd = [
    null,
    { url },
    { url, etag, data: [] },
    { url, etag, data: { name: 4 } },
    { url, etag, data: { ...data, ingredients: [4] } },
    { url, etag, data: { ...data, instructions: "x" } },
    { url, etag, data },
  ];
  expect(parseBoxCopy({ container, recipes: odd, plans: "x" })).toEqual({
    container,
    recipes: [{ url, etag, data }],
    plans: [],
  });
});
it("is only for a pod that can't be reached, not for one that refuses", () => {
  const error = (code: ConstructorParameters<typeof StorageError>[0]) =>
    new StorageError(code, { method: "GET", url: container });
  const looking = (code: "network" | "no-storage-link", status?: number) =>
    new CapabilitiesError(code, container, code, status);
  for (const reason of [
    new TypeError("fetch"),
    error("network"),
    error("server"),
    looking("network"),
    looking("no-storage-link", 503),
  ])
    expect(isUnreachable(reason)).toBe(true);
  for (const reason of [new Error("x"), error("forbidden"), looking("no-storage-link", 403)])
    expect(isUnreachable(reason)).toBe(false);
  vi.stubGlobal("navigator", { onLine: false });
  expect(isUnreachable(new Error("x"))).toBe(true);
});
it("stands in for the store without reading or saving anything", async () => {
  const store = unreachableStore({ container, shoppingListUrl: list, recipes: [], plans: [] });
  await expect(store.list()).rejects.toMatchObject({ code: "network" });
  expect(store.shoppingListUrl).toBe(list);
  expect(store.ownsPicture(`${container}pictures/a.png`)).toBe(true);
  expect(store.ownsPicture("https://food.example/a.png")).toBe(false);
  expect(unreachableStore({ container, recipes: [], plans: [] }).shoppingListUrl).toBeUndefined();
});
