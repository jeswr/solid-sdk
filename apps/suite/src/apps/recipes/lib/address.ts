// AUTHORED-BY Claude Opus 5.6
import { decodeRef, encodeRef } from "@/lib/refs";
import type { RecipeFilter, RecipeSort } from "./recipes";

export const SORTS: Record<RecipeSort, string> = {
  newest: "Newest first",
  name: "Name",
  quickest: "Quickest first",
  rating: "Highest rated",
};
/** Minutes, as in "ready in". */
export const TIMES: Record<number, string> = {
  15: "15 min or less",
  30: "30 min or less",
  45: "45 min or less",
  60: "1 hour or less",
};
export interface RecipesRoute extends RecipeFilter {
  view: "box" | "plan" | "shopping";
  /** The open recipe or, on the shopping list, the one recipe it is for. */
  recipe?: string | undefined;
  cook: boolean;
  /** How much of the recipe to make, as a multiple of what it was written for. */
  factor: number;
  /** Any day of the week to show, "YYYY-MM-DD"; this week when absent. */
  week?: string | undefined;
}
export const HOME: RecipesRoute = {
  view: "box",
  cook: false,
  factor: 1,
  query: "",
  category: "",
  cuisine: "",
  tag: "",
  favourites: false,
  within: 0,
  sort: "newest",
};

function reference(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    return decodeRef(value);
  } catch {
    return undefined;
  }
}
export function parseRoute(params: Pick<URLSearchParams, "get">): RecipesRoute {
  const get = (key: string) => params.get(key) ?? "";
  const view = get("view");
  const sort = get("sort");
  const factor = Number(get("x"));
  const week = get("week");
  const recipe = reference(params.get("recipe"));
  return {
    view: view === "plan" || view === "shopping" ? view : "box",
    recipe,
    cook: !!recipe && get("cook") === "1",
    factor: factor > 0 && factor <= 100 ? factor : 1,
    week:
      /^\d{4}-\d{2}-\d{2}$/.test(week) && !Number.isNaN(Date.parse(`${week}T00:00:00Z`))
        ? week
        : undefined,
    query: get("q"),
    category: get("category"),
    cuisine: get("cuisine"),
    tag: get("tag"),
    favourites: get("favourites") === "1",
    within: Object.hasOwn(TIMES, get("time")) ? Number(get("time")) : HOME.within,
    sort: Object.hasOwn(SORTS, sort) ? (sort as RecipeSort) : HOME.sort,
  };
}
/** The address of a route within the app, leaving out everything at its usual value. */
export function routeHref(route: RecipesRoute, path = "/recipes"): string {
  const params = new URLSearchParams();
  const set = (key: string, value: string | undefined | false) => {
    if (value) params.set(key, value);
  };
  set("view", route.view !== "box" && route.view);
  // A recipe that is still being saved has only a temporary address, which nobody can open.
  set("recipe", !!route.recipe?.startsWith("http") && encodeRef(route.recipe));
  set("cook", route.cook && "1");
  set("x", route.factor !== 1 && String(Number(route.factor.toFixed(4))));
  set("week", route.week);
  set("q", route.query);
  set("category", route.category);
  set("cuisine", route.cuisine);
  set("tag", route.tag);
  set("favourites", route.favourites && "1");
  set("time", route.within > 0 && String(route.within));
  set("sort", route.sort !== HOME.sort && route.sort);
  return `${path}${params.size ? `?${params}` : ""}`;
}
