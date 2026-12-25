// AUTHORED-BY Claude Opus 5.6
import type { PlanRecord, RecipeRecord, RecipeStore } from "@jeswr/solid-recipe";
import { CapabilitiesError } from "@jeswr/storage-capabilities";
import { StorageError } from "@jeswr/storage-client";
import { dishesOfWeek } from "../lib/meals";
import { isoDay, weekDays } from "../lib/recipes";
import { extraKey } from "../lib/shopping";
import type { RecipeSnapshot } from "./recipe-state";

/**
 * What this device keeps of the recipe box, to cook and shop from when the pod can't be reached:
 * this week's and next week's plans, with their recipes and any others on the shopping list.
 */
export interface BoxCopy {
  container: string;
  shoppingListUrl?: string | undefined;
  recipes: RecipeRecord[];
  plans: PlanRecord[];
}
/** The space in a browser is shared by every app. */
const KEEP_RECIPES = 60;

export function copyOfBox(
  store: Pick<RecipeStore, "container" | "shoppingListUrl">,
  { recipes, plans }: Pick<RecipeSnapshot, "recipes" | "plans">,
  amounts: Record<string, number>,
  today = isoDay(new Date()),
): BoxCopy {
  const weeks = [0, 1].map((offset) => weekDays(today, offset)[0] as string);
  const kept = plans.filter(({ data, url }) => weeks.includes(data.name) && !isLocal(url));
  const wanted = new Set(
    weeks.flatMap((week) => [
      ...dishesOfWeek(
        kept.find(({ data }) => data.name === week),
        recipes,
        week,
      ).flatMap(({ record }) => record ?? []),
      ...recipes.filter(({ url }) => amounts[extraKey(week, url)] !== undefined),
    ]),
  );
  return {
    container: store.container,
    ...(store.shoppingListUrl && { shoppingListUrl: store.shoppingListUrl }),
    recipes: [...wanted].filter(({ url }) => !isLocal(url)).slice(0, KEEP_RECIPES),
    plans: kept,
  };
}
const isLocal = (url: string) => url.startsWith("local:");

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const texts = (value: unknown) =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const recordsIn = (value: unknown) =>
  (Array.isArray(value) ? value : []).filter(
    (item): item is { url: string; etag: string; data: Record<string, unknown> } =>
      isObject(item) &&
      typeof item.url === "string" &&
      typeof item.etag === "string" &&
      isObject(item.data) &&
      typeof item.data.name === "string",
  );
/** A stored copy, or none when it can't be used. Dates were stored as text. */
export function parseBoxCopy(stored: unknown): BoxCopy | undefined {
  if (!isObject(stored) || typeof stored.container !== "string") return undefined;
  const date = (value: unknown) => (typeof value === "string" ? new Date(value) : undefined);
  return {
    container: stored.container,
    ...(typeof stored.shoppingListUrl === "string" && { shoppingListUrl: stored.shoppingListUrl }),
    plans: recordsIn(stored.plans) as unknown as PlanRecord[],
    recipes: recordsIn(stored.recipes)
      .filter(({ data }) => texts(data.ingredients) && texts(data.instructions))
      .map((record) => ({
        ...record,
        data: {
          ...record.data,
          created: date(record.data.created),
          modified: date(record.data.modified),
        },
      })) as unknown as RecipeRecord[],
  };
}

/**
 * Whether the pod only couldn't be reached, also while its features were being looked up. A refusal
 * must not show what was kept earlier.
 */
export const isUnreachable = (error: unknown) =>
  navigator.onLine === false ||
  error instanceof TypeError ||
  (error instanceof StorageError && (error.retryable || error.code === "server")) ||
  (error instanceof CapabilitiesError && (error.code === "network" || Number(error.status) >= 500));

/** Stands in for the store until the pod answers: nothing can be read or saved. */
export function unreachableStore({ container, shoppingListUrl }: BoxCopy): RecipeStore {
  const fail = () => Promise.reject(new StorageError("network", { method: "GET", url: container }));
  return {
    container,
    ...(shoppingListUrl && { shoppingListUrl }),
    list: fail,
    create: fail,
    update: fail,
    savePlan: fail,
    remove: fail,
    // Not to be asked of another website instead.
    ownsPicture: (url) => url.startsWith(container),
    addPicture: fail,
    readPicture: fail,
    removePicture: fail,
    changePlan: fail,
    readShoppingList: fail,
    changeShoppingList: fail,
  };
}
