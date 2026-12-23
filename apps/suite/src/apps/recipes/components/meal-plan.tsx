// AUTHORED-BY Claude Opus 5.6
"use client";
import { DAYS, type Day, type RecipeRecord, recipeSubject } from "@jeswr/solid-recipe";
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
  Ellipsis,
  GripVertical,
  Plus,
  Replace,
  ShoppingBasket,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { isoDay, longDay, shortDay, totalTime, weekDays } from "../lib/recipes";
import type { RecipesRoute } from "../lib/route";
import { subjectOf } from "../lib/shopping";
import { useRecipes } from "../state/recipes-context";
import { WeekNav } from "./bits";
import { RecipePicker } from "./plan-dialog";
import { RecipeImage } from "./recipe-image";
import { type Go, RouteLink } from "./use-route";

const DRAG_TYPE = "application/x-recipes-day";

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
  const plan = plans.find((item) => item.data.name === week);
  const [choosing, setChoosing] = useState<number>();
  const [over, setOver] = useState<number>();
  const find = (index: number): RecipeRecord | undefined => {
    const subject = plan?.data[DAYS[index] as Day];
    return subject ? recipes.find((item) => subjectOf(item) === subject) : undefined;
  };
  /** Two planned days change places; an open one takes the meal. */
  const move = (from: number, to: number) => {
    const meal = find(from);
    if (from === to || !meal || offline) return;
    const [start, end] = [DAYS[from] as Day, DAYS[to] as Day];
    const before = { [start]: plan?.data[start], [end]: plan?.data[end] };
    actions.arrange(week, { [end]: plan?.data[start], [start]: plan?.data[end] });
    toast(`Moved ${meal.data.name} to ${longDay(days[to] as string)}`, {
      action: { label: "Undo", onClick: () => actions.arrange(week, before) },
    });
  };
  const planned = DAYS.some((day) => plan?.data[day]);
  return (
    <>
      <header className="recipes-header">
        <AppHeading>Meal plan</AppHeading>
        <Button
          variant="outline"
          disabled={!planned}
          onClick={() => go({ view: "shopping", recipe: undefined })}
        >
          <ShoppingBasket aria-hidden="true" />
          Shopping list
        </Button>
      </header>
      <WeekNav days={days} onWeek={(monday) => go({ week: monday })} />
      {!recipes.length ? (
        <EmptyState
          headingLevel={2}
          title="Add a recipe first"
          body="Then choose which day to cook it."
          primaryAction={
            <Button disabled={offline} onClick={onAdd}>
              Add a recipe
            </Button>
          }
        />
      ) : (
        <ul className="recipes-plan">
          {DAYS.map((day, index) => {
            const date = days[index] as string;
            const meal = find(index);
            const subject = plan?.data[day];
            const remove = () => {
              actions.arrange(week, { [day]: undefined });
              toast(
                meal ? `Took ${meal.data.name} off ${longDay(date)}` : `Cleared ${longDay(date)}`,
                {
                  // A deleted recipe can't be planned again.
                  ...(meal && {
                    action: {
                      label: "Undo",
                      onClick: () => actions.arrange(week, { [day]: recipeSubject(meal.url) }),
                    },
                  }),
                },
              );
            };
            return (
              <li
                key={day}
                className="recipes-day"
                aria-current={date === today ? "date" : undefined}
                data-past={date < today || undefined}
                data-over={over === index || undefined}
                draggable={!!meal && !offline}
                onDragStart={(event) => {
                  event.dataTransfer.setData(DRAG_TYPE, String(index));
                  event.dataTransfer.effectAllowed = "move";
                }}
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
                  move(Number(event.dataTransfer.getData(DRAG_TYPE)), index);
                }}
              >
                <h3>
                  <span>{shortDay(date).split(" ")[0]}</span>{" "}
                  <span>{shortDay(date).split(" ").slice(1).join(" ")}</span>
                  {date === today && <small>Today</small>}
                </h3>
                {subject ? (
                  <>
                    {meal ? (
                      <RouteLink
                        className="recipes-meal"
                        draggable={false}
                        route={route}
                        to={{ view: "box", recipe: meal.url }}
                        go={go}
                      >
                        <RecipeImage recipe={meal.data} />
                        <span>
                          {meal.data.name}
                          <small>
                            {[totalTime(meal.data), meal.data.recipeYield]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </span>
                      </RouteLink>
                    ) : (
                      <p className="recipes-muted">This recipe is no longer in your box.</p>
                    )}
                    {meal && !offline && (
                      <GripVertical className="recipes-grip" aria-hidden="true" />
                    )}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton
                          variant="ghost"
                          label={`Change ${longDay(date)}`}
                          disabled={offline}
                        >
                          <Ellipsis aria-hidden="true" />
                        </IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {meal && (
                          <DropdownMenuItem
                            onSelect={() => go({ view: "box", recipe: meal.url, cook: true })}
                          >
                            <ChefHat aria-hidden="true" />
                            Start cooking
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onSelect={() => setChoosing(index)}>
                          <Replace aria-hidden="true" />
                          Choose another recipe
                        </DropdownMenuItem>
                        {meal && (
                          <DropdownMenuSub>
                            <DropdownMenuSubTrigger>
                              <ArrowRightLeft aria-hidden="true" />
                              Move to
                            </DropdownMenuSubTrigger>
                            <DropdownMenuSubContent>
                              {days.map((target, to) => {
                                if (to === index) return null;
                                const other = find(to);
                                return (
                                  <DropdownMenuItem key={target} onSelect={() => move(index, to)}>
                                    {longDay(target)}
                                    {other && (
                                      <small className="recipes-muted">
                                        swap with {other.data.name}
                                      </small>
                                    )}
                                  </DropdownMenuItem>
                                );
                              })}
                            </DropdownMenuSubContent>
                          </DropdownMenuSub>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={remove}>
                          <Trash2 aria-hidden="true" />
                          Remove from {longDay(date).split(" ")[0]}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    className="recipes-add-meal"
                    disabled={offline}
                    aria-label={`Add a meal on ${longDay(date)}`}
                    onClick={() => setChoosing(index)}
                  >
                    <Plus aria-hidden="true" />
                    Add a meal
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {choosing !== undefined && (
        <RecipePicker
          day={days[choosing] as string}
          onClose={() => setChoosing(undefined)}
          onChoose={(record) => {
            actions.arrange(week, { [DAYS[choosing] as Day]: recipeSubject(record.url) });
            setChoosing(undefined);
          }}
        />
      )}
    </>
  );
}
