// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  DAYS,
  MAX_DISHES,
  type Meal,
  type MealSlot,
  type RecipeRecord,
  recipeSubject,
} from "@jeswr/solid-recipe";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  toast,
} from "@jeswr/suite-ui";
import { useState } from "react";
import { HOME } from "../lib/address";
import { type Dish, dishesOfWeek, mealFor, placeName } from "../lib/meals";
import {
  filterRecipes,
  isoDay,
  longDay,
  shortDay,
  subjectOf,
  totalTime,
  weekDays,
} from "../lib/recipes";
import { useRecipes } from "../state/recipes-context";
import { MealChoice } from "./bits";
import { RecipeImage } from "./recipe-image";

/**
 * Choose the day to cook a recipe: today or later in the two weeks from Monday, or for a dish that
 * moves, any day of its own week and the next.
 */
export function PlanDialog({
  record,
  moving,
  onMove,
  onClose,
}: {
  record: RecipeRecord;
  /** The dish that gets another day or meal. */
  moving?: Dish | undefined;
  onMove?: (week: string, to: MealSlot & { date: string }) => void;
  onClose: () => void;
}) {
  const { recipes, plans, actions } = useRecipes();
  const [meal, setMeal] = useState<Meal>(() => moving?.meal ?? mealFor(record.data));
  const today = isoDay(new Date());
  const recipe = recipeSubject(record.url);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="recipes-dialog">
        <DialogHeader>
          <DialogTitle>{moving ? "Move to which day?" : "Which day?"}</DialogTitle>
          <DialogDescription>
            {moving
              ? `Now planned for ${placeName(moving.date, moving.meal)}: “${record.data.name}”.`
              : `Add “${record.data.name}” to your meal plan.`}
          </DialogDescription>
        </DialogHeader>
        <MealChoice value={meal} onChange={setMeal} focused />
        <ul className="recipes-days-list">
          {[0, 1].flatMap((offset) => {
            const days = weekDays(moving?.date ?? today, offset);
            const week = days[0] as string;
            const dishes = dishesOfWeek(
              plans.find((item) => item.data.name === week),
              recipes,
              week,
            );
            return DAYS.flatMap((day, index) => {
              const date = days[index] as string;
              if (!moving && date < today) return [];
              const there = dishes.filter((dish) => dish.day === day);
              const same = there.filter((dish) => dish.meal === meal);
              const planned = same.some((dish) => dish.recipe === recipe);
              const here = moving?.date === date && moving.meal === meal;
              const names = there.map((dish) => dish.record?.data.name ?? "a deleted recipe");
              return [
                <li key={date}>
                  <Button
                    variant="ghost"
                    disabled={planned || same.length >= MAX_DISHES}
                    onClick={() => {
                      if (moving) {
                        onMove?.(week, { day, meal, date });
                        return;
                      }
                      actions.changeMeals(week, [{ op: "addDish", day, meal, recipe }], () =>
                        toast.success(
                          `${record.data.name} is planned for ${placeName(date, meal)}`,
                        ),
                      );
                      onClose();
                    }}
                  >
                    <span>{date === today ? "Today" : shortDay(date)}</span>
                    <small>
                      {planned
                        ? here
                          ? "Here now"
                          : "Already planned"
                        : same.length >= MAX_DISHES
                          ? "Full"
                          : names.join(", ") || "Free"}
                    </small>
                  </Button>
                </li>,
              ];
            });
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/** From a day: choose the meal, then find the recipe. Favourites come first until one types. */
export function RecipePicker({
  day,
  planned,
  instead,
  onChoose,
  onClose,
}: {
  /** "2026-12-24" */
  day: string;
  /** What is on that day already. */
  planned: readonly Dish[];
  /** The dish that the chosen recipe takes the place of. */
  instead?: Dish | undefined;
  onChoose: (record: RecipeRecord, subject: string, meal: Meal) => void;
  onClose: () => void;
}) {
  const { recipes } = useRecipes();
  const [query, setQuery] = useState("");
  const [meal, setMeal] = useState<Meal>(instead?.meal ?? "dinner");
  const there = planned.filter(
    (dish) => dish.meal === meal && !(instead?.meal === meal && instead.recipe === dish.recipe),
  );
  const full = there.length >= MAX_DISHES;
  const saved = recipes.filter((item) => subjectOf(item));
  // For breakfast, the breakfasts first.
  const fits = ({ data }: RecipeRecord) => Number(meal !== "dinner" && mealFor(data) === meal);
  const shown = filterRecipes(saved, { ...HOME, query, sort: "name" }).sort(
    (a, b) =>
      fits(b) - fits(a) || Number(b.data.favourite ?? false) - Number(a.data.favourite ?? false),
  );
  const taken = (record: RecipeRecord) =>
    [...there, ...(instead?.meal === meal ? [instead] : [])].some(
      (dish) => dish.recipe === subjectOf(record),
    );
  const choose = (record: RecipeRecord) => onChoose(record, recipeSubject(record.url), meal);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="recipes-dialog">
        <DialogHeader>
          <DialogTitle>{longDay(day)}</DialogTitle>
          <DialogDescription>
            {instead?.record
              ? `Choose a recipe instead of “${instead.record.data.name}”.`
              : "Choose a recipe to cook."}
          </DialogDescription>
        </DialogHeader>
        <MealChoice value={meal} onChange={setMeal} />
        <Input
          type="search"
          aria-label="Search recipes"
          placeholder="Name, ingredient or tag"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const [first] = shown;
            if (event.key === "Enter" && query.trim() && first && !full && !taken(first))
              choose(first);
          }}
          autoFocus
        />
        {full && (
          <p role="status" className="recipes-muted">
            This meal has {MAX_DISHES} recipes, which is as many as it can hold.
          </p>
        )}
        {shown.length ? (
          <ul className="recipes-picker">
            {shown.map((record) => (
              <li key={record.url}>
                <button
                  type="button"
                  disabled={full || taken(record)}
                  onClick={() => choose(record)}
                >
                  <RecipeImage recipe={record.data} />
                  <span>
                    {record.data.name}
                    <small>
                      {taken(record)
                        ? "Already planned"
                        : [totalTime(record.data), record.data.category]
                            .filter(Boolean)
                            .join(" · ")}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            variant="no-results"
            title="No recipes match"
            body="Try another word, or clear the search."
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
