// AUTHORED-BY Claude Opus 5.6
import type { MealPlanData } from "./generated/model.js";

export const DAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
export type Day = (typeof DAYS)[number];
export const MEALS = ["breakfast", "lunch", "dinner"] as const;
export type Meal = (typeof MEALS)[number];
/** The most dishes one meal can hold. */
export const MAX_DISHES = 10;

export interface MealSlot {
  day: Day;
  meal: Meal;
}
/** One dish of a week: a recipe subject, as `recipeSubject(record.url)` gives it. */
export interface PlannedDish extends MealSlot {
  recipe: string;
}
/** Changes to a week. Plain JSON, and the same after being applied twice. */
export type MealPlanOperation =
  /** `first` makes it the dish that apps knowing one dish a day show. Dinner only. */
  | ({ op: "addDish"; first?: boolean } & PlannedDish)
  | ({ op: "removeDish" } & PlannedDish)
  /** Takes the dish out of one meal and puts it in another, wherever it is by then. */
  | { op: "moveDish"; recipe: string; from: MealSlot; to: MealSlot };

const unique = (values: readonly string[]) => [...new Set(values)].sort();
/** Where a meal's dishes are kept, apart from the first of a dinner. */
const fieldOf = ({ day, meal }: MealSlot) =>
  ({
    breakfast: `${day}Breakfast` as const,
    lunch: `${day}Lunch` as const,
    dinner: `${day}Also` as const,
  })[meal];

/** The dishes of one meal: the first of a dinner, then the others in a fixed order. */
export function dishesOf(plan: MealPlanData, slot: MealSlot): string[] {
  const dishes = unique(plan[fieldOf(slot)] ?? []);
  const first = slot.meal === "dinner" ? plan[slot.day] : undefined;
  return first === undefined ? dishes : [first, ...dishes.filter((recipe) => recipe !== first)];
}
/** Give one meal these dishes, the first dinner dish first. */
export function setDishes(plan: MealPlanData, slot: MealSlot, dishes: readonly string[]) {
  let rest = dishes;
  if (slot.meal === "dinner") {
    const [first, ...also] = dishes;
    if (first === undefined) delete plan[slot.day];
    else plan[slot.day] = first;
    rest = also;
  }
  const field = fieldOf(slot);
  if (rest.length) plan[field] = unique(rest);
  else delete plan[field];
}

export const sameDishes = (a: MealPlanData, b: MealPlanData, slot: MealSlot): boolean =>
  JSON.stringify(dishesOf(a, slot)) === JSON.stringify(dishesOf(b, slot));

export const SLOTS: readonly MealSlot[] = DAYS.flatMap((day) =>
  MEALS.map((meal) => ({ day, meal })),
);

/** Each dish once in a meal, and never a second dinner dish without a first. */
export function tidyMeals(data: MealPlanData): MealPlanData {
  const plan = { ...data };
  for (const slot of SLOTS) setDishes(plan, slot, dishesOf(data, slot));
  return plan;
}

/** Everything planned for a week, by day, then breakfast, lunch and dinner. */
export function meals(plan: MealPlanData): PlannedDish[] {
  return SLOTS.flatMap((slot) =>
    dishesOf(plan, slot)
      .slice(0, MAX_DISHES)
      .map((recipe) => ({ ...slot, recipe })),
  );
}

/** What a week looks like after some changes. `store.changePlan` saves them. */
export function applyMealPlanOperations(
  plan: MealPlanData,
  operations: readonly MealPlanOperation[],
): MealPlanData {
  const next = tidyMeals(plan);
  const add = (slot: MealSlot, recipe: string, first = false) => {
    const dishes = dishesOf(next, slot);
    const others = dishes.filter((dish) => dish !== recipe);
    if (others.length === dishes.length && dishes.length >= MAX_DISHES)
      throw new RangeError(`One meal can hold ${MAX_DISHES} recipes`);
    if (first) setDishes(next, slot, [recipe, ...others]);
    else if (others.length === dishes.length) setDishes(next, slot, [...dishes, recipe]);
  };
  const remove = (slot: MealSlot, recipe: string) =>
    setDishes(
      next,
      slot,
      dishesOf(next, slot).filter((dish) => dish !== recipe),
    );
  const check = ({ day, meal }: MealSlot) => {
    if (!DAYS.includes(day) || !MEALS.includes(meal)) throw new TypeError("Unknown meal");
  };
  for (const operation of operations) {
    for (const slot of operation.op === "moveDish" ? [operation.from, operation.to] : [operation])
      check(slot);
    if (operation.op === "addDish") add(operation, operation.recipe, operation.first);
    else if (operation.op === "removeDish") remove(operation, operation.recipe);
    else if (operation.op === "moveDish") {
      const { recipe, from, to } = operation;
      // First the target: a full one refuses the move before anything is taken away.
      add(to, recipe);
      if (from.day !== to.day || from.meal !== to.meal) remove(from, recipe);
    } else throw new TypeError("Unknown change to a meal plan");
  }
  return next;
}
