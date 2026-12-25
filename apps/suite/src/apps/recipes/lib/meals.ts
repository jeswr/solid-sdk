// AUTHORED-BY Claude Opus 5.6
import {
  applyMealPlanOperations,
  DAYS,
  MEALS,
  type Meal,
  type MealPlanData,
  type MealPlanOperation,
  meals,
  type PlannedDish,
  type PlanRecord,
  type RecipeRecord,
} from "@jeswr/solid-recipe";
import { isoDay, longDay, subjectOf, weekDays } from "./recipes";

export const MEAL_NAMES: Record<Meal, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
};
/** The meal a recipe is most likely for: the one its category names, or dinner. */
export const mealFor = ({ category }: { category?: string | undefined }): Meal =>
  MEALS.find((meal) => meal === category?.trim().toLowerCase()) ?? "dinner";

/** "Friday 25 December" for dinner, and "breakfast on Friday 25 December" for another meal. */
export const placeName = (date: string, meal: Meal) =>
  meal === "dinner" ? longDay(date) : mealOn(date, meal);
export const mealOn = (date: string, meal: Meal) =>
  `${MEAL_NAMES[meal].toLowerCase()} on ${longDay(date)}`;

const same = (a: PlannedDish, b: PlannedDish) =>
  a.day === b.day && a.meal === b.meal && a.recipe === b.recipe;
/**
 * What puts a week back as it was before some changes, and leaves alone what they didn't touch.
 * Work it out before the changes are made.
 */
export function undoOf(
  before: MealPlanData,
  changes: readonly MealPlanOperation[],
): MealPlanOperation[] {
  const then = meals(before);
  const now = meals(applyMealPlanOperations(before, changes));
  const only = (dishes: PlannedDish[], others: PlannedDish[]) =>
    dishes.filter((dish) => !others.some((other) => same(other, dish)));
  return [
    ...only(now, then).map((dish) => ({ op: "removeDish" as const, ...dish })),
    ...only(then, now).map((dish) => addBack(before, dish)),
  ];
}
/** Adds a dish of `plan` as it was there: the first dinner dish is first again. */
export const addBack = (
  plan: MealPlanData,
  dish: PlannedDish,
): Extract<MealPlanOperation, { op: "addDish" }> => ({
  op: "addDish",
  ...dish,
  ...(dish.meal === "dinner" && plan[dish.day] === dish.recipe && { first: true }),
});

/** A dish of a week with the recipe it stands for, or none once that has gone from the box. */
export interface Dish extends PlannedDish {
  /** "2026-12-24" */
  date: string;
  record: RecipeRecord | undefined;
}
/** A week's dishes in the order they are eaten; dishes of one meal by name, the first one first. */
export function dishesOfWeek(
  plan: Pick<PlanRecord, "data"> | undefined,
  recipes: readonly RecipeRecord[],
  week: string,
): Dish[] {
  if (!plan) return [];
  const dates = weekDays(week);
  const known = new Map(recipes.map((record) => [subjectOf(record), record]));
  const place = ({ day, meal }: PlannedDish) => DAYS.indexOf(day) * 3 + MEALS.indexOf(meal);
  const first = ({ day, meal, recipe }: PlannedDish) =>
    meal === "dinner" && plan.data[day] === recipe ? 0 : 1;
  const name = ({ record }: Dish) => record?.data.name ?? "";
  return meals(plan.data)
    .map((dish) => ({
      ...dish,
      date: dates[DAYS.indexOf(dish.day)] as string,
      record: known.get(dish.recipe),
    }))
    .sort((a, b) => place(a) - place(b) || first(a) - first(b) || name(a).localeCompare(name(b)));
}
/** Today's dishes, in the order they are eaten. */
export function todaysDishes(
  plans: readonly PlanRecord[],
  recipes: readonly RecipeRecord[],
  today = isoDay(new Date()),
): (Dish & { record: RecipeRecord })[] {
  const week = weekDays(today)[0] as string;
  const plan = plans.find(({ data }) => data.name === week);
  return dishesOfWeek(plan, recipes, week).filter(
    (dish): dish is Dish & { record: RecipeRecord } => dish.date === today && !!dish.record,
  );
}
