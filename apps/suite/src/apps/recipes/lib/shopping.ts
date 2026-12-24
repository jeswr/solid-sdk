// AUTHORED-BY Claude Opus 5.6
import {
  DAYS,
  type PlanRecord,
  type RecipeRecord,
  recipeSubject,
  type ShoppingItem,
  shoppingLine,
  shoppingList,
} from "@jeswr/solid-recipe";
import { weekDays } from "./recipes";

/** One shopping list, as this device remembers it. */
export interface ListMemory {
  ticked: string[];
  /** Meals switched on or off by hand, by `PlannedMeal.key`. */
  include: Record<string, boolean>;
  /** How much of each meal to cook, by `PlannedMeal.key`. */
  factors: Record<string, number>;
  at: number;
}
export type ShoppingMemory = Record<string, ListMemory>;
export const EMPTY_LIST: ListMemory = { ticked: [], include: {}, factors: {}, at: 0 };
const KEEP_LISTS = 12;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const pick = <T>(value: unknown, test: (item: unknown) => item is T): Record<string, T> =>
  Object.fromEntries(
    Object.entries(isRecord(value) ? value : {}).filter((entry): entry is [string, T] =>
      test(entry[1]),
    ),
  );
export function parseShopping(stored: unknown): ShoppingMemory {
  return Object.fromEntries(
    Object.entries(isRecord(stored) ? stored : {}).flatMap(([scope, value]) =>
      isRecord(value)
        ? [
            [
              scope,
              {
                ticked: (Array.isArray(value.ticked) ? value.ticked : []).filter(
                  (key) => typeof key === "string",
                ),
                include: pick(value.include, (item) => typeof item === "boolean"),
                factors: pick(
                  value.factors,
                  (item): item is number => typeof item === "number" && item > 0 && item <= 100,
                ),
                at: typeof value.at === "number" ? value.at : 0,
              },
            ],
          ]
        : [],
    ),
  );
}
/** Change one list, and forget the oldest ones: a tick is no use after the week has gone. */
export function changeList(
  memory: ShoppingMemory,
  scope: string,
  change: (list: ListMemory) => ListMemory,
  now = Date.now(),
): ShoppingMemory {
  const next = { ...memory, [scope]: { ...change(memory[scope] ?? EMPTY_LIST), at: now } };
  return Object.fromEntries(
    Object.entries(next)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, KEEP_LISTS),
  );
}

export interface PlannedMeal {
  /** The day and the recipe, so that choosing another recipe starts afresh. */
  key: string;
  day?: string | undefined;
  recipe: RecipeRecord;
  factor: number;
  included: boolean;
}
/** The week's meals to shop for. Days that have passed start switched off. */
export function weekMeals(
  plan: PlanRecord | undefined,
  recipes: readonly RecipeRecord[],
  week: string,
  today: string,
  list: ListMemory,
): PlannedMeal[] {
  const days = weekDays(week);
  return DAYS.flatMap((name, index) => {
    const subject = plan?.data[name];
    const recipe = subject && recipes.find((item) => subjectOf(item) === subject);
    if (!recipe) return [];
    const day = days[index] as string;
    const key = `${day} ${recipe.url}`;
    return [
      {
        key,
        day,
        recipe,
        factor: list.factors[key] ?? 1,
        included: list.include[key] ?? day >= today,
      },
    ];
  });
}
/** A recipe still being saved has no address yet, so no plan can point at it. */
export const subjectOf = ({ url }: Pick<RecipeRecord, "url">): string | undefined =>
  url.startsWith("local:") ? undefined : recipeSubject(url);

export function itemsFor(meals: readonly PlannedMeal[]): ShoppingItem[] {
  return shoppingList(
    meals
      .filter((meal) => meal.included)
      .flatMap(({ recipe, factor }) =>
        recipe.data.ingredients.map((line) => ({ line, factor, from: recipe.data.name })),
      ),
  );
}
/** The list as text for a message or a note, one item to a line. */
export const listText = (items: readonly ShoppingItem[]) => items.map(shoppingLine).join("\n");

interface ShoppingProject {
  tracker: {
    title?: string | undefined;
    stateStore?: string | undefined;
    archivedAt?: Date | undefined;
  };
}
/** The part of the Tasks store that a shopping list needs. */
export interface ShoppingTasks<Project extends ShoppingProject> {
  listProjects(onError: () => void): Promise<Project[]>;
  createProject(title: string): Promise<Project>;
  listTasks(stateStore: string): Promise<
    readonly {
      task: { title?: string | undefined; isOpen: boolean; rank?: number | undefined };
    }[]
  >;
  createTask(
    project: Project,
    data: { title: string; state: "open"; creator: string; rank: number },
  ): Promise<unknown>;
}
export const SHOPPING_PROJECT = "Shopping";
/**
 * Add the items as tasks in the "Shopping" project, making the project the first time. An item
 * that is already an open task there is left alone, so sending twice adds nothing twice.
 */
export async function sendToShopping<Project extends ShoppingProject>(
  store: ShoppingTasks<Project>,
  items: readonly ShoppingItem[],
  creator: string,
): Promise<{ project: Project; added: number; existing: number; failed: ShoppingItem[] }> {
  let unread = false;
  const projects = await store.listProjects(() => {
    unread = true;
  });
  const found = projects.find(
    ({ tracker }) =>
      tracker.title === SHOPPING_PROJECT && tracker.stateStore && !tracker.archivedAt,
  );
  // An unreadable project could be the one: better to stop than to make a second.
  if (!found && unread) throw new Error("Some Tasks projects could not be read");
  const project = found ?? (await store.createProject(SHOPPING_PROJECT));
  const current = await store.listTasks(project.tracker.stateStore as string);
  const open = new Set(current.filter(({ task }) => task.isOpen).map(({ task }) => task.title));
  let rank = Math.max(0, ...current.map(({ task }) => task.rank ?? 0));
  let added = 0;
  let existing = 0;
  const failed: ShoppingItem[] = [];
  for (const item of items) {
    const title = shoppingLine(item);
    if (open.has(title)) {
      existing++;
      continue;
    }
    try {
      await store.createTask(project, { title, state: "open", creator, rank: ++rank });
      added++;
    } catch {
      failed.push(item);
    }
  }
  return { project, added, existing, failed };
}
