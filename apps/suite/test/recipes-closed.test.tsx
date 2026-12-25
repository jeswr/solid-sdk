// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// Changes to recipes that fail once the person has left Recipes.
import {
  applyMealPlanOperations,
  type Day,
  type MealPlanOperation,
  openRecipeStore,
  type PlanRecord,
  type RecipeData,
  RecipePrivacyError,
  type RecipeRecord,
  type RecipeStore,
  recipeSubject,
} from "@jeswr/solid-recipe";
import { StorageError } from "@jeswr/storage-client";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { createRecipeState, type RemovedRecipe } from "../src/apps/recipes/state/recipe-state";
import { RecipesProvider, useRecipes } from "../src/apps/recipes/state/recipes-context";
import type { PodSession } from "../src/lib/session/pod-session";
import { ownUnsaved, type Unsaved } from "../src/shell/lib/unsaved";
import { clearMessages, messages, tryAgain } from "./unsaved-toasts";

vi.mock("@jeswr/solid-recipe", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-recipe")>()),
  openRecipeStore: vi.fn(),
}));
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ app, children }: { app: string; children: ReactNode }) => (
    <main data-frame={app}>{children}</main>
  ),
  AppHeading: () => null,
}));
vi.mock("../src/apps/recipes/demo/sample", () => ({ ensureSample: vi.fn(async () => {}) }));
afterEach(() => {
  cleanup();
  clearMessages();
});

const container = "https://pod.example/recipes/";
const soup: RecipeRecord = {
  url: `${container}soup`,
  etag: '"1"',
  data: {
    name: "Soup",
    ingredients: ["2 tins beans"],
    instructions: ["Boil"],
    description: "Warm",
    image: `${container}pictures/old.webp`,
  },
};
const stew: RecipeRecord = {
  url: `${container}stew`,
  etag: '"1"',
  data: { name: "Stew", ingredients: [], instructions: [] },
};
const week = "2026-12-21";
const dinner = (day: Day, { url }: RecipeRecord, op: "addDish" | "removeDish" = "addDish") => ({
  op,
  day,
  meal: "dinner" as const,
  recipe: recipeSubject(url),
});
const refused = (url: string) => new StorageError("precondition-failed", { method: "PUT", url });

/** A pod with conditional writes, whose connection can fail before or after a write lands. */
function pod() {
  const recipes = new Map([soup, stew].map((record) => [record.url, record]));
  const plans = new Map<string, PlanRecord>();
  const at = { mode: "online" as "online" | "offline" | "answer lost" | "private?" };
  const made = new Map<string, string>();
  let version = 1;
  const send = async <T,>(write: () => T) => {
    await Promise.resolve();
    if (at.mode === "offline") throw new Error("offline");
    if (at.mode === "private?") throw new RecipePrivacyError();
    const result = write();
    if (at.mode === "answer lost") throw new Error("lost");
    return result;
  };
  const put = (url: string, data: RecipeData) => {
    const record = { url, etag: `"${++version}"`, data };
    recipes.set(url, record);
    return record;
  };
  const store = {
    container,
    list: vi.fn(async () => {
      if (at.mode !== "online") throw new Error("offline");
      return { recipes: [...recipes.values()], plans: [...plans.values()], skipped: [] };
    }),
    // Like the store's own: the same recipe tried again is the one that it had made.
    create: vi.fn((data: RecipeData, name?: string) =>
      send(() => {
        const key = JSON.stringify([name, data]);
        const url = made.get(key) ?? `${container}${name ?? `new${++version}`}`;
        made.set(key, url);
        return put(url, data);
      }),
    ),
    update: vi.fn((record: RecipeRecord, data: RecipeData) =>
      send(() => {
        if (recipes.get(record.url)?.etag !== record.etag) throw refused(record.url);
        return put(record.url, data);
      }),
    ),
    remove: vi.fn((record: RecipeRecord) =>
      send(() => {
        if (recipes.get(record.url)?.etag !== record.etag) throw refused(record.url);
        recipes.delete(record.url);
        return undefined;
      }),
    ),
    savePlan: vi.fn(),
    ownsPicture: (url: string) => url.startsWith(`${container}pictures/`),
    addPicture: vi.fn(async () => `${container}pictures/${++version}.webp`),
    readPicture: vi.fn(),
    removePicture: vi.fn(async (_url: string) => {}),
    // Like the store's own: onto whatever is there by then.
    changePlan: vi.fn((name: string, changes: readonly MealPlanOperation[]) =>
      send(() => {
        const url = `${container}plan-${name}`;
        const data = applyMealPlanOperations(plans.get(url)?.data ?? { name }, changes);
        const record = { url, etag: `"${++version}"`, data };
        plans.set(url, record);
        return record;
      }),
    ),
    readShoppingList: vi.fn(),
    changeShoppingList: vi.fn(),
  };
  const elsewhere = (url: string, change: Partial<RecipeData>) =>
    put(url, { ...(recipes.get(url) as RecipeRecord).data, ...change });
  return { store, recipes, plans, at, elsewhere };
}
async function setup() {
  const my = pod();
  const errors = vi.fn();
  const lost: Unsaved[] = [];
  const state = createRecipeState(my.store as RecipeStore, errors, undefined, (unsaved) =>
    lost.push(unsaved),
  );
  await state.refresh();
  const leave = async (count = 1) => {
    state.dispose();
    await vi.waitFor(() => expect(lost).toHaveLength(count));
  };
  return { ...my, state, errors, lost, leave };
}
const again = (unsaved: Unsaved | undefined) => {
  if (!unsaved?.retry) throw new Error("There is no way to try again");
  return unsaved.retry();
};

it("tells of an edit that failed after leaving, and saves it on another try", async () => {
  const { state, at, leave, lost, errors, recipes, store } = await setup();
  at.mode = "offline";
  const picture = new Blob(["new"], { type: "image/webp" });
  // The description was emptied, and the picture replaced.
  const { description: _, ...rest } = soup.data;
  state.save({ ...rest, name: "Bean soup" }, { opened: soup, picture });
  state.rate(soup.url, 4);
  await leave(2);
  expect(lost[0]).toEqual({
    app: "Recipes",
    what: "recipe Bean soup",
    detail: undefined,
    retry: expect.any(Function),
  });
  expect(lost[1]).toMatchObject({ what: "recipe Soup" });
  expect(errors).not.toHaveBeenCalled();
  expect(await again(lost[0])).toMatchObject({ retry: expect.any(Function) });
  at.mode = "online";
  expect(await again(lost[1])).toBeUndefined();
  expect(await again(lost[0])).toBeUndefined();
  const saved = recipes.get(soup.url)?.data;
  expect(saved).toMatchObject({ name: "Bean soup", rating: 4 });
  expect(saved?.description).toBeUndefined();
  // One picture for both tries, and the old one has gone.
  expect(store.addPicture).toHaveBeenCalledOnce();
  expect(saved?.image).toBe(await store.addPicture.mock.results[0]?.value);
  expect(store.removePicture.mock.calls).toEqual([[soup.data.image]]);
  // Saved already, whichever try it was.
  expect(await again(lost[0])).toBeUndefined();
  expect(await again(lost[1])).toBeUndefined();
  expect(store.update).toHaveBeenCalledTimes(4);
});

it("never replaces what was changed somewhere else, at first or on another try", async () => {
  const first = await setup();
  first.elsewhere(soup.url, { name: "Their soup" });
  first.state.save({ ...soup.data, name: "My soup" }, { opened: soup });
  await first.leave();
  expect(first.lost).toEqual([{ app: "Recipes", what: "recipe My soup", changed: true }]);
  const { state, at, leave, lost, elsewhere, recipes, plans, store } = await setup();
  at.mode = "offline";
  state.save({ ...soup.data, name: "My soup" }, { opened: soup });
  state.save({ ...soup.data, name: "My soup" }, { opened: soup, picture: new Blob(["new"]) });
  state.rate(soup.url, 4);
  state.remove(soup.url);
  state.changeMeals(week, [dinner("monday", soup)]);
  await leave(5);
  expect(lost.map(({ act = "save", what }) => `${act} ${what}`)).toEqual([
    "save recipe My soup",
    "save recipe My soup",
    "save recipe Soup",
    "delete recipe Soup",
    "save meal plan",
  ]);
  at.mode = "online";
  elsewhere(soup.url, { name: "Their soup", rating: 2 });
  const plan = { url: `${container}plan-${week}`, etag: '"x"' };
  plans.set(plan.url, { ...plan, data: { name: week, monday: recipeSubject(stew.url) } });
  for (const unsaved of lost.slice(0, 4))
    expect(await again(unsaved)).toMatchObject({ changed: true });
  // A meal is added beside what was planned meanwhile, so there is nothing to refuse.
  expect(await again(lost[4])).toBeUndefined();
  expect(plans.get(plan.url)?.data).toEqual({
    name: week,
    monday: recipeSubject(stew.url),
    mondayAlso: [recipeSubject(soup.url)],
  });
  expect(recipes.get(soup.url)?.data).toMatchObject({ name: "Their soup", rating: 2 });
  // Nothing points at the picture that was added for it.
  expect(store.removePicture).toHaveBeenCalledExactlyOnceWith(
    await store.addPicture.mock.results[0]?.value,
  );
  recipes.delete(soup.url);
  expect(await again(lost[0])).toMatchObject({ changed: true });
  expect(await again(lost[2])).toMatchObject({ changed: true });
  // What was to be deleted has gone.
  expect(await again(lost[3])).toBeUndefined();
});

it("keeps the newer of two changes, whichever is tried again first", async () => {
  const { state, at, leave, lost, plans, recipes } = await setup();
  at.mode = "offline";
  state.changeMeals(week, [
    dinner("monday", soup),
    {
      op: "moveDish",
      recipe: recipeSubject(soup.url),
      from: { day: "sunday", meal: "dinner" },
      to: { day: "tuesday", meal: "dinner" },
    },
  ]);
  state.changeMeals(week, [dinner("monday", soup, "removeDish"), dinner("friday", stew)]);
  state.rate(`${container}missing`, 3);
  state.remove(`${container}missing`);
  await leave(4);
  expect(lost.slice(2).map(({ what }) => what)).toEqual(["recipe", "recipe"]);
  at.mode = "online";
  expect(await again(lost[1])).toBeUndefined();
  expect(await again(lost[0])).toBeUndefined();
  expect([...plans.values()].map(({ data }) => data)).toEqual([
    { name: week, tuesday: recipeSubject(soup.url), friday: recipeSubject(stew.url) },
  ]);
  expect(await again(lost[0])).toBeUndefined();
  expect(await again(lost[2])).toMatchObject({ changed: true });
  expect(await again(lost[3])).toBeUndefined();
  expect(recipes.size).toBe(2);
});

it("says when a note has reached the pod, also after leaving, and once it is there anyway", async () => {
  // Otherwise the copy on this device would be taken for something unsaved.
  const { state } = await setup();
  const first = vi.fn();
  state.note(soup.url, "Less salt", { from: undefined, onStored: first });
  state.dispose();
  await vi.waitFor(() => expect(first).toHaveBeenCalledOnce());
  const other = await setup();
  other.at.mode = "offline";
  const stored = vi.fn();
  other.state.note(stew.url, "More salt", { from: undefined, onStored: stored });
  await other.leave();
  other.at.mode = "online";
  other.elsewhere(stew.url, { note: "More salt" });
  expect(await again(other.lost[0])).toBeUndefined();
  expect(stored).toHaveBeenCalledOnce();
});
it("does nothing for a meal that was changed again since", async () => {
  const { state, at, leave, lost, plans, store } = await setup();
  at.mode = "offline";
  state.changeMeals(week, [dinner("monday", soup)]);
  state.changeMeals(week, [dinner("monday", soup, "removeDish")]);
  await leave(2);
  at.mode = "online";
  expect(await again(lost[1])).toBeUndefined();
  vi.mocked(store.changePlan).mockClear();
  expect(await again(lost[0])).toBeUndefined();
  expect(store.changePlan).not.toHaveBeenCalled();
  expect([...plans.values()].map((plan) => plan.data)).toEqual([{ name: week }]);
});
it("adds, deletes and puts back on another try, once each", async () => {
  const { state, at, leave, lost, recipes } = await setup();
  let removed: RemovedRecipe | undefined;
  state.remove(stew.url, (value) => {
    removed = value;
  });
  await vi.waitFor(() => expect(removed).toBeDefined());
  at.mode = "answer lost";
  state.save({ name: "Bread", ingredients: [], instructions: [] });
  removed?.restore();
  state.remove(soup.url);
  await leave(3);
  expect(lost.map(({ act = "save", what }) => `${act} ${what}`)).toEqual([
    "save recipe Bread",
    "put back recipe Stew",
    "delete recipe Soup",
  ]);
  at.mode = "online";
  for (const unsaved of lost) expect(await again(unsaved)).toBeUndefined();
  expect([...recipes.values()].map(({ data }) => data.name).sort()).toEqual(["Bread", "Stew"]);
  const other = await setup();
  other.at.mode = "offline";
  other.state.remove(soup.url);
  await other.leave();
  other.at.mode = "online";
  expect(await again(other.lost[0])).toBeUndefined();
  expect(other.recipes.has(soup.url)).toBe(false);
});

it("says when it couldn't confirm that the recipes are private", async () => {
  const { state, at, leave, lost } = await setup();
  at.mode = "private?";
  state.favourite(soup.url);
  await leave();
  expect(lost[0]).toMatchObject({
    detail: expect.stringContaining("only you can see your recipes"),
    retry: expect.any(Function),
  });
});

it("shows it wherever the person is, until it is saved or the account ends", async () => {
  const session = {
    webId: "https://pod.example/profile#me",
    storageUrl: "https://pod.example/",
    subscribe: () => () => {},
  } as unknown as PodSession;
  const { store, recipes, at } = pod();
  vi.mocked(openRecipeStore).mockResolvedValue(store as RecipeStore);
  function Rate() {
    const { status, actions } = useRecipes();
    return status === "ready" ? (
      <button type="button" onClick={() => actions.rate(soup.url, 5)}>
        Rate
      </button>
    ) : null;
  }
  const loseOne = async () => {
    at.mode = "online";
    const page = render(
      <RecipesProvider session={session}>
        <Rate />
      </RecipesProvider>,
    );
    const rate = await screen.findByRole("button", { name: "Rate" });
    at.mode = "offline";
    rate.click();
    page.unmount();
    await vi.waitFor(() => expect(messages()).toEqual(["We couldn't save your recipe Soup."]));
  };
  ownUnsaved(() => session);
  await loseOne();
  at.mode = "online";
  tryAgain("recipe Soup");
  await vi.waitFor(() => expect(messages()).toEqual(["Saved your recipe Soup"]));
  expect(recipes.get(soup.url)?.data.rating).toBe(5);
  clearMessages();
  const signOut = ownUnsaved(() => session);
  await loseOne();
  signOut();
  expect(messages()).toEqual([]);
});
