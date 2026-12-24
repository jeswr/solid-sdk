// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  DAYS,
  type Day,
  MEALS,
  type MealPlanOperation,
  type MealSlot,
} from "@jeswr/solid-recipe";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import {
  ArrowRightLeft,
  ChefHat,
  CopyPlus,
  GripVertical,
  MoreHorizontal,
  Plus,
  Replace,
  Trash2,
  Utensils,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import type { RecipesRoute } from "../lib/address";
import { type Dish, dishesOfWeek, MEAL_NAMES, mealOn, placeName, undoOf } from "../lib/meals";
import { dayAndMonth, isoDay, longDay, totalTime, weekDays, weekdayName } from "../lib/recipes";
import { useRecipes } from "../state/recipes-context";
import { WeekNav } from "./bits";
import { RecipePicker } from "./plan-dialog";
import { RecipeImage } from "./recipe-image";
import { type Go, RouteLink } from "./use-route";

const DRAG_TYPE = "application/x-recipes-dish";
const count = (n: number) => `${n} ${n === 1 ? "meal" : "meals"}`;
const idOf = ({ day, meal, recipe }: MealSlot & { recipe: string }) => `${day} ${meal} ${recipe}`;

export function MealPlan({
  route,
  go,
  offline,
  onAdd,
}: {
  route: RecipesRoute;
  go: Go;
  offline: boolean;
  onAdd: () => void;
}) {
  const { recipes, plans, actions } = useRecipes();
  const today = isoDay(new Date());
  const days = weekDays(route.week ?? today);
  const week = days[0] as string;
  const lastWeek = weekDays(week, -1)[0] as string;
  const planOf = (monday: string) => plans.find((item) => item.data.name === monday);
  const plan = planOf(week);
  const dishes = dishesOfWeek(plan, recipes, week);
  const before = dishesOfWeek(planOf(lastWeek), recipes, lastWeek).filter(({ record }) => record);
  /** The day to choose a recipe for, and the dish that it replaces. */
  const [choosing, setChoosing] = useState<{ index: number; instead?: Dish }>();
  const [over, setOver] = useState<number>();
  const list = useRef<HTMLUListElement>(null);
  /** What to focus once a change has redrawn the control that was pressed. */
  const [focus, setFocus] = useState<{ target: string }>();
  useEffect(() => {
    if (!focus) return;
    // After the menu has closed: it looks for its own button, which may have gone.
    const timer = setTimeout(() => {
      const targets = list.current?.querySelectorAll<HTMLElement>("[data-focus]") ?? [];
      [...targets].find((item) => item.dataset.focus === focus.target)?.focus();
    });
    return () => clearTimeout(timer);
  }, [focus]);
  /** Makes changes, says so, and offers the way back. */
  const change = (operations: MealPlanOperation[], said: string, target: string) => {
    const undo = undoOf(plan?.data ?? { name: week }, operations);
    actions.changeMeals(week, operations);
    setFocus({ target });
    toast(said, {
      action: { label: "Undo", onClick: () => actions.changeMeals(week, undo) },
    });
  };
  const move = (dish: Dish, to: MealSlot) => {
    if (!dish.record || offline || (dish.day === to.day && dish.meal === to.meal)) return;
    const { day, meal, recipe } = dish;
    const date = days[DAYS.indexOf(to.day)] as string;
    change(
      [{ op: "moveDish", recipe, from: { day, meal }, to }],
      `Moved ${dish.record.data.name} to ${
        meal === to.meal ? placeName(date, meal) : mealOn(date, to.meal)
      }`,
      idOf({ ...to, recipe }),
    );
  };
  const remove = (dish: Dish) => {
    const { day, meal, recipe, record, date } = dish;
    if (record)
      change(
        [{ op: "removeDish", day, meal, recipe }],
        `Took ${record.data.name} off ${placeName(date, meal)}`,
        day,
      );
    else {
      // A deleted recipe can't be planned again.
      actions.changeMeals(week, [{ op: "removeDish", day, meal, recipe }]);
      setFocus({ target: day });
      toast(`Took a deleted recipe off ${placeName(date, meal)}`);
    }
  };
  const row = (dish: Dish, others: Dish[], index: number) => {
    const { day, meal, record, date } = dish;
    const id = idOf(dish);
    // Dinner needs no name until there is something else to tell it from.
    const label = others.some((other) => other.meal !== "dinner") && MEAL_NAMES[meal];
    return (
      <li
        key={id}
        className="recipes-dish"
        draggable={!!record && !offline}
        onDragStart={(event) => {
          event.dataTransfer.setData(DRAG_TYPE, id);
          event.dataTransfer.effectAllowed = "move";
        }}
      >
        {record ? (
          <RouteLink
            className="recipes-meal"
            draggable={false}
            route={route}
            to={{ view: "box", recipe: record.url }}
            go={go}
          >
            <RecipeImage recipe={record.data} />
            <span>
              {record.data.name}
              <small>
                {[label, totalTime(record.data), record.data.recipeYield]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </span>
          </RouteLink>
        ) : (
          <p className="recipes-muted">This recipe is no longer in your box.</p>
        )}
        {record && !offline && <GripVertical className="recipes-grip" aria-hidden="true" />}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              variant="ghost"
              label={`Change ${longDay(date)}: ${record?.data.name ?? "deleted recipe"}`}
              data-focus={id}
              disabled={offline}
            >
              <MoreHorizontal aria-hidden="true" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {record && (
              <DropdownMenuItem
                onSelect={() => go({ view: "box", recipe: record.url, cook: true })}
              >
                <ChefHat aria-hidden="true" />
                Start cooking
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => setChoosing({ index, instead: dish })}>
              <Replace aria-hidden="true" />
              Choose another recipe
            </DropdownMenuItem>
            {record && (
              <>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <ArrowRightLeft aria-hidden="true" />
                    Move to
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {DAYS.map((to, at) => {
                      if (to === day) return null;
                      const there = dishes
                        .filter((other) => other.day === to && other.meal === meal && other.record)
                        .map((other) => other.record?.data.name);
                      return (
                        <DropdownMenuItem key={to} onSelect={() => move(dish, { day: to, meal })}>
                          {longDay(days[at] as string)}
                          {there.length > 0 && (
                            <small className="recipes-muted">with {there.join(", ")}</small>
                          )}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Utensils aria-hidden="true" />
                    Have it for
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {MEALS.filter((to) => to !== meal).map((to) => (
                      <DropdownMenuItem key={to} onSelect={() => move(dish, { day, meal: to })}>
                        {MEAL_NAMES[to]}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => remove(dish)}>
              <Trash2 aria-hidden="true" />
              Take off {weekdayName(date, "long")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </li>
    );
  };
  return (
    <>
      <header className="recipes-header">
        <AppHeading>Meal plan</AppHeading>
      </header>
      <WeekNav days={days} onWeek={(monday) => go({ week: monday })} />
      {!recipes.length ? (
        <EmptyState
          headingLevel={2}
          title="No recipes to plan yet"
          body="Write one down, then choose which day to cook it."
          primaryAction={
            <Button disabled={offline} onClick={onAdd}>
              New recipe
            </Button>
          }
        />
      ) : (
        <>
          {!dishes.length && before.length > 0 && (
            <Button
              variant="outline"
              className="recipes-copy-week"
              disabled={offline}
              onClick={() =>
                change(
                  before.map(({ day, meal, recipe }) => ({ op: "addDish", day, meal, recipe })),
                  `Copied ${count(before.length)} from last week`,
                  idOf(before[0] as Dish),
                )
              }
            >
              <CopyPlus aria-hidden="true" />
              Copy last week
            </Button>
          )}
          <ul className="recipes-plan" ref={list}>
            {DAYS.map((day, index) => {
              const date = days[index] as string;
              const planned = dishes.filter((dish) => dish.day === day);
              return (
                <li
                  key={day}
                  className="recipes-day"
                  data-open={!planned.length || undefined}
                  aria-current={date === today ? "date" : undefined}
                  data-past={date < today || undefined}
                  data-over={over === index || undefined}
                  onDragOver={(event) => {
                    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
                    event.preventDefault();
                    setOver(index);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                      setOver(undefined);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    setOver(undefined);
                    const id = event.dataTransfer.getData(DRAG_TYPE);
                    const dish = dishes.find((item) => idOf(item) === id);
                    if (dish) move(dish, { day, meal: dish.meal });
                  }}
                >
                  <h3>
                    <span>{weekdayName(date, "short")}</span> <span>{dayAndMonth(date)}</span>
                    {date === today && <small>Today</small>}
                  </h3>
                  {planned.length > 0 && (
                    <ul className="recipes-dishes">
                      {planned.map((dish) => row(dish, planned, index))}
                    </ul>
                  )}
                  <Button
                    variant="ghost"
                    className="recipes-add-meal"
                    disabled={offline}
                    aria-label={`Add a meal on ${longDay(date)}`}
                    data-focus={day}
                    onClick={() => setChoosing({ index })}
                  >
                    <Plus aria-hidden="true" />
                    {!planned.length && "Add a meal"}
                  </Button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {choosing && (
        <RecipePicker
          day={days[choosing.index] as string}
          instead={choosing.instead}
          planned={dishes.filter((dish) => dish.day === DAYS[choosing.index])}
          onClose={() => setChoosing(undefined)}
          onChoose={({ data }, recipe, meal) => {
            const { index, instead } = choosing;
            const slot = { day: DAYS[index] as Day, meal };
            const add: MealPlanOperation = { op: "addDish", ...slot, recipe };
            setChoosing(undefined);
            if (!instead) {
              actions.changeMeals(week, [add]);
              return;
            }
            const { day, meal: from, recipe: old } = instead;
            change(
              [
                { op: "removeDish", day, meal: from, recipe: old },
                { ...add, ...(plan?.data[day] === old && meal === "dinner" && { first: true }) },
              ],
              `${data.name} is planned for ${placeName(days[index] as string, meal)}`,
              idOf({ ...slot, recipe }),
            );
          }}
        />
      )}
    </>
  );
}
