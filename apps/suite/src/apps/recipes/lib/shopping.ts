// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  AISLES,
  aisleOf,
  type Meal,
  type PlanRecord,
  type RecipeRecord,
  SHOPPING_LIST_LIMITS,
  type ShoppingItem,
  type ShoppingListData,
  type ShoppingListOperation,
  shoppingLine,
  shoppingList,
} from "@jeswr/solid-recipe";
import { type Dish, dishesOfWeek } from "./meals";
import { weekDays } from "./recipes";

/** One shopping list, as this device remembers it: only a single recipe's, since weeks are in the pod. */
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

/** Something to shop for: a planned dish, or a recipe added to the week's list by hand. */
export interface PlannedMeal {
  /** What its amount is kept under. Another recipe on the same day starts afresh. */
  key: string;
  day?: string | undefined;
  meal?: Meal | undefined;
  recipe: RecipeRecord;
  factor: number;
  included: boolean;
}
type Amounts = ShoppingListData["amounts"];
const mealKey = (week: string, { date, meal, record }: Dish & { record: RecipeRecord }) =>
  `${week} ${date} ${meal === "dinner" ? "" : `${meal} `}${record.url}`;
/** The key of a recipe that is on a week's list without being planned. */
export const extraKey = (week: string, recipe: string) => `${week} extra ${recipe}`;
/** What to shop for in a week. Days that have passed start switched off. */
export function weekMeals(
  plan: PlanRecord | undefined,
  recipes: readonly RecipeRecord[],
  week: string,
  today: string,
  amounts: Amounts,
): PlannedMeal[] {
  const shop = (key: string, recipe: RecipeRecord, usual: boolean) => {
    const amount = amounts[key];
    return {
      key,
      recipe,
      factor: amount || 1,
      included: amount === undefined ? usual : amount > 0,
    };
  };
  const planned = dishesOfWeek(plan, recipes, week)
    .filter((dish): dish is Dish & { record: RecipeRecord } => !!dish.record)
    .map((dish) => ({
      ...shop(mealKey(week, dish), dish.record, dish.date >= today),
      day: dish.date,
      meal: dish.meal,
    }));
  const extras = recipes
    .filter(({ url }) => amounts[extraKey(week, url)] !== undefined)
    .sort((a, b) => a.data.name.localeCompare(b.data.name))
    .map((recipe) => shop(extraKey(week, recipe.url), recipe, true));
  return [...planned, ...extras];
}

export function itemsFor(meals: readonly PlannedMeal[]): ShoppingItem[] {
  return shoppingList(
    meals
      .filter((meal) => meal.included)
      .flatMap(({ recipe, factor }) =>
        recipe.data.ingredients.map((line) => ({ from: recipe.data.name, line, factor })),
      ),
  );
}

/** One line of the list: something the meals need, or something typed in. */
export interface ListRow extends Pick<ShoppingItem, "name" | "amount" | "aisle" | "from"> {
  id: string;
  /** What to tick it off with. */
  key: string;
  ticked: boolean;
  /** Every tick that counts for it, for taking them away. */
  ticks: string[];
  /** The recipe shows exactly the week's amount and uses the week's tick. */
  shared?: boolean;
  /** The text of something typed in, which can be changed and deleted. */
  own?: string | undefined;
}
/** A tick for something typed in holds in every week, like the thing itself. */
const ownKey = (text: string) => `own ${text}`;
const goneKey = (week: string, key: string) => `${week} |gone ${key}`;
const idOf = (key: string) => key.slice(0, key.lastIndexOf("|"));

/**
 * A week's list. `cleared` holds what was ticked off and then cleared away.
 *
 * A tick belongs to an amount, so that needing more of something shows it again. As the days
 * pass, their meals leave the list and the amounts shrink. That alone doesn't bring back what was
 * bought for the whole week.
 */
export function weekList(
  plan: PlanRecord | undefined,
  recipes: readonly RecipeRecord[],
  week: string,
  today: string,
  list: ShoppingListData,
): { meals: PlannedMeal[]; rows: ListRow[]; cleared: (ListRow & { bought: string[] })[] } {
  const got = new Set(list.got);
  const mealsOn = (day: string) => weekMeals(plan, recipes, week, day, list.amounts);
  const meals = mealsOn(today);
  const earlier = new Map<string, Set<string>>();
  for (const day of weekDays(week).filter((day) => day < today))
    for (const { key } of itemsFor(mealsOn(day)))
      earlier.set(idOf(key), (earlier.get(idOf(key)) ?? new Set()).add(key));
  const needed = itemsFor(meals).map((item) => {
    const keys = [...(earlier.get(idOf(item.key)) ?? new Set()).add(item.key)];
    const ticks = keys.map((key) => `${week} ${key}`).filter((key) => got.has(key));
    return {
      ...item,
      id: item.key,
      key: `${week} ${item.key}`,
      ticks,
      ticked: ticks.length > 0,
      gone: keys.map((key) => goneKey(week, key)).filter((key) => got.has(key)),
    };
  });
  const from = new Map(needed.map((item) => [idOf(item.id), item.from]));
  const own = list.ownItems.map((text) => {
    const [read] = shoppingList([{ from: "", line: text }]);
    const key = ownKey(text);
    return {
      id: key,
      key,
      name: text,
      amount: "",
      aisle: aisleOf(text),
      // Said beside it, since it is easily bought twice.
      from: read ? (from.get(idOf(read.key)) ?? []) : [],
      ticked: got.has(key),
      ticks: got.has(key) ? [key] : [],
      own: text,
      sort: read?.name ?? text,
    };
  });
  const rows = [
    ...needed.filter(({ gone }) => !gone.length).map((item) => ({ ...item, sort: item.name })),
    ...own,
  ].sort(
    (a, b) => AISLES.indexOf(a.aisle) - AISLES.indexOf(b.aisle) || a.sort.localeCompare(b.sort),
  );
  return {
    meals,
    rows,
    cleared: needed
      .filter(({ gone }) => gone.length)
      .map(({ gone, ...item }) => ({ ...item, bought: item.ticks, ticks: gone })),
  };
}

const untick = (key: string): ShoppingListOperation => ({ op: "untick", key });
const tick = (key: string): ShoppingListOperation => ({ op: "tick", key });
export const tickRow = (row: ListRow, ticked: boolean): ShoppingListOperation[] =>
  ticked ? [tick(row.key)] : row.ticks.map(untick);

/** Buying two carrots for one dish doesn't buy the five needed for the week. When the
 * amounts agree, both views can change the same tick, even after clearing the basket. */
export function recipeRows(
  recipe: RecipeRecord,
  factor: number,
  ticked: readonly string[],
  { meals, rows, cleared }: ReturnType<typeof weekList>,
): ListRow[] {
  const included = meals.some(
    (meal) => meal.included && meal.recipe.url === recipe.url && meal.factor === factor,
  );
  const byAmount = new Map(rows.map((row) => [row.id, row]));
  for (const row of cleared) byAmount.set(row.id, { ...row, ticks: [...row.ticks, ...row.bought] });
  return itemsFor([{ recipe, factor, included: true, key: recipe.url }]).map((item) => {
    const row = included && byAmount.get(item.key);
    return row
      ? { ...row, shared: true }
      : { ...item, id: item.key, ticks: [], ticked: ticked.includes(item.key), shared: false };
  });
}

/** Only the amount and ticks that this addition changed. For a pod write, use the
 * list the write actually replaced, which may differ from the preview. */
export function undoRecipeChange(
  before: ShoppingListData,
  change: ShoppingListOperation,
  earlier?: ShoppingListOperation,
): ShoppingListOperation[] {
  if (change.op === "tick") {
    const bought = earlier ? earlier.op === "tick" : before.got.includes(change.key);
    if (!bought) return [untick(change.key)];
  }
  if (change.op === "setAmount") {
    const amount =
      earlier?.op === "setAmount" ? earlier.amount : (before.amounts[change.key] ?? null);
    if (amount !== change.amount) return [requestedAmount(change.key, amount)];
  }
  return [];
}
const requestedAmount = (key: string, amount: number | null): ShoppingListOperation => ({
  op: "setAmount",
  key,
  amount,
});
/** Add the chosen amount and just the matching preview ticks in one change. */
export function addRecipe(
  key: string,
  factor: number,
  list: ShoppingListData,
  ticked: readonly string[],
  project: (list: ShoppingListData) => ReturnType<typeof weekList>,
) {
  const after = project({ ...list, amounts: { ...list.amounts, [key]: factor } });
  const moved = after.rows.filter((row) => !row.ticked && ticked.includes(row.id));
  const changes: ShoppingListOperation[] = [
    requestedAmount(key, factor),
    ...moved.map((row) => tick(row.key)),
  ];
  return {
    changes,
    undo: changes.flatMap((change) => undoRecipeChange(list, change)),
    moved: moved.map((row) => row.id),
  };
}
/** Take ticked things off the list, and what puts them back. */
export function clearRows(week: string, rows: readonly ListRow[]) {
  const gone = (row: ListRow) => goneKey(week, row.id);
  return {
    changes: rows.flatMap((row) =>
      row.own === undefined ? [tick(gone(row))] : removeItem(row).changes,
    ),
    undo: rows.flatMap((row) =>
      row.own === undefined ? [untick(gone(row))] : removeItem(row).undo,
    ),
  };
}
export function removeItem({ own, ticks }: ListRow) {
  const text = own as string;
  return {
    changes: [{ op: "removeItem", text } as const, ...ticks.map(untick)],
    undo: [{ op: "addItem", text } as const, ...ticks.map(tick)],
  };
}
export function renameItem({ own, ticks }: ListRow, to: string): ShoppingListOperation[] {
  return [
    { op: "renameItem", from: own as string, to },
    ...ticks.map(untick),
    ...ticks.map(() => tick(ownKey(to))),
  ];
}

/** An item as the list keeps it. */
export const tidyItem = (text: string) =>
  text.replace(/\s+/g, " ").trim().slice(0, SHOPPING_LIST_LIMITS.itemLength).trim();
/** The items of a pasted list, without its bullets, boxes and numbers. */
export const pastedItems = (text: string): string[] =>
  text
    .split(/[\r\n]+/)
    .map((line) =>
      tidyItem(
        line
          .replace(/^\s*(?:[-*•–◦]\s+)?(?:\[[ xX]?\]\s*|[☐☑✓✔]\s*)?/, "")
          .replace(/^\d+[.)]\s+/, ""),
      ),
    )
    .filter(Boolean);
/** Put things on the list. One that was ticked off is wanted again; one that is there stays. */
export function addItems(list: ShoppingListData, texts: readonly string[]) {
  const plain = (text: string) => text.toLowerCase();
  const known = new Map(list.ownItems.map((text) => [plain(text), text]));
  const got = new Set(list.got);
  const changes: ShoppingListOperation[] = [];
  const undo: ShoppingListOperation[] = [];
  const added: string[] = [];
  const already: string[] = [];
  for (const text of texts) {
    const there = known.get(plain(text));
    const key = ownKey(there ?? text);
    if (there !== undefined && !got.has(key)) {
      already.push(there);
      continue;
    }
    known.set(plain(text), there ?? text);
    added.push(there ?? text);
    if (there === undefined) {
      changes.push({ op: "addItem", text });
      undo.push({ op: "removeItem", text });
    }
    if (got.delete(key)) {
      changes.push(untick(key));
      if (there !== undefined) undo.push(tick(key));
    }
  }
  return { changes, undo, added, already };
}

const WEEK = /^\d{4}-\d{2}-\d{2}(?= )/;
/** Forgets the ticks and amounts of weeks long gone. Sent along with another change. */
export function forgetOld(list: ShoppingListData, today: string): ShoppingListOperation[] {
  const oldest = weekDays(today, -KEEP_LISTS)[0] as string;
  const weeks = [...list.got, ...Object.keys(list.amounts)].flatMap((key) => WEEK.exec(key) ?? []);
  return [...new Set(weeks)]
    .filter((week) => week < oldest)
    .map((scope) => ({ op: "forget", scope }));
}
/**
 * Earlier versions kept each week's list on the device alone. This is that memory as changes for
 * the list in the pod, and what stays on the device: the lists of single recipes.
 */
export function moveToPod(memory: ShoppingMemory): {
  changes: ShoppingListOperation[];
  kept: ShoppingMemory;
} {
  const isWeek = ([scope]: [string, unknown]) => WEEK.test(`${scope} `);
  const lists = Object.entries(memory);
  return {
    kept: Object.fromEntries(lists.filter((entry) => !isWeek(entry))),
    changes: lists.filter(isWeek).flatMap(([week, { ticked, include, factors }]) => [
      ...ticked.map((key) => tick(`${week} ${key}`)),
      ...[...new Set([...Object.keys(include), ...Object.keys(factors)])].map(
        (key): ShoppingListOperation => ({
          op: "setAmount",
          key: `${week} ${key}`,
          amount: include[key] === false ? 0 : (factors[key] ?? 1),
        }),
      ),
    ]),
  };
}

/** The list as text for a message or a note, one item to a line. */
export type Line = Pick<ShoppingItem, "name" | "amount">;
export const listText = (items: readonly Line[]) => items.map(shoppingLine).join("\n");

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
  items: readonly Line[],
  creator: string,
): Promise<{ project: Project; added: number; existing: number; failed: Line[] }> {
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
  const failed: Line[] = [];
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
