// AUTHORED-BY Claude Opus 5.6
"use client";
import { AISLES, type RecipeRecord, shoppingLine } from "@jeswr/solid-recipe";
import { Button, Checkbox, EmptyState, Label, toast } from "@jeswr/suite-ui";
import { ArrowLeft, ChevronDown, CopyIcon, ListTodo } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { AppHeading } from "@/shell/app-frame";
import type { RecipesRoute } from "../lib/address";
import { isoDay, shortDay, weekDays } from "../lib/recipes";
import {
  changeList,
  EMPTY_LIST,
  itemsFor,
  type ListMemory,
  listText,
  type PlannedMeal,
  parseShopping,
  sendToShopping,
  weekMeals,
} from "../lib/shopping";
import { useDevice } from "../state/device";
import { useRecipes } from "../state/recipes-context";
import { Servings, WeekNav } from "./bits";
import { type Go, RouteLink } from "./use-route";

const count = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

/** Tasks is only loaded when a list is sent to it. */
async function openTasks(session: PodSession) {
  const [{ TaskStore }, { classifyError }, access] = await Promise.all([
    import("@/apps/tasks/lib/model/store"),
    import("@/apps/tasks/lib/model/errors"),
    import("@/apps/tasks/state/access"),
  ]);
  const store = new TaskStore({
    storage: session.storageUrl,
    webId: session.webId,
    fetch: session.fetch,
    ensurePrivateTasksAccess: (url, owner) => access.ensurePrivateTasksAccess(session, url, owner),
    ensurePrivateIndexAccess: (url, owner) => access.ensurePrivateIndexAccess(session, url, owner),
  });
  return { store, classifyError };
}

/** What to buy for a week's meals or, with `only`, for one recipe. */
export function ShoppingList({
  route,
  go,
  only,
  offline,
}: {
  route: RecipesRoute;
  go: Go;
  only?: RecipeRecord | undefined;
  offline: boolean;
}) {
  const { recipes, plans, session } = useRecipes();
  const router = useRouter();
  const today = isoDay(new Date());
  const days = weekDays(route.week ?? today);
  const week = days[0] as string;
  const scope = only ? only.url : week;
  const [memory, setMemory] = useDevice(session.webId, "shopping", parseShopping);
  const [sending, setSending] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const list = memory[scope] ?? EMPTY_LIST;
  const change = (next: (list: ListMemory) => ListMemory) =>
    setMemory((current) => changeList(current, scope, next));
  const meals: PlannedMeal[] = only
    ? [{ key: only.url, recipe: only, factor: route.factor, included: true }]
    : weekMeals(
        plans.find((item) => item.data.name === week),
        recipes,
        week,
        today,
        list,
      );
  const items = itemsFor(meals);
  const ticked = new Set(list.ticked);
  const left = items.filter((item) => !ticked.has(item.key));
  const chosen = meals.filter((meal) => meal.included).length;
  const several = chosen > 1;
  // A phone shows the list first, and the meals behind a button. Nothing chosen: show the meals.
  const showMeals = !!only || choosing || !chosen;
  const untick = () => {
    const before = list.ticked;
    change((current) => ({ ...current, ticked: [] }));
    toast(`Unticked ${count(items.length - left.length)}`, {
      action: {
        label: "Undo",
        onClick: () =>
          change((current) => ({
            ...current,
            ticked: [...new Set([...before, ...current.ticked])],
          })),
      },
    });
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(listText(left));
      toast.success(`Copied ${count(left.length)}`);
    } catch {
      toast.error("Your browser didn't allow copying. Select the list and copy it instead.");
    }
  };
  const send = async () => {
    setSending(true);
    let tasks: Awaited<ReturnType<typeof openTasks>> | undefined;
    try {
      tasks = await openTasks(session);
      const { project, added, existing, failed } = await sendToShopping(
        tasks.store,
        left,
        session.webId,
      );
      const action = {
        label: "Open Tasks",
        onClick: () => router.push(`/tasks/p/${encodeRef(project.url)}`),
      };
      const already = existing ? ` ${existing} already there.` : "";
      if (failed.length)
        toast.error(
          `Added ${count(added)} to Shopping in Tasks, but ${count(failed.length)} couldn't be added. Send again to add the rest.`,
          { action },
        );
      else if (added)
        toast.success(`Added ${count(added)} to Shopping in Tasks.${already}`, { action });
      else toast.success("Everything is already in Shopping in Tasks.", { action });
    } catch (error) {
      const reason = tasks?.classifyError(error, navigator.onLine);
      if (reason === "forbidden")
        toast.error("Tasks isn't available for this account, so nothing was added.");
      else if (reason === "reauth")
        toast.error("Your sign-in has expired. Sign in again, then send the list.");
      else
        toast.error(
          "Couldn't reach Tasks, so nothing was added. Check your connection and try again.",
        );
    } finally {
      setSending(false);
    }
  };
  return (
    <>
      {only && (
        <RouteLink className="recipes-back" route={route} to={{ view: "box" }} go={go}>
          <ArrowLeft aria-hidden="true" />
          {only.data.name}
        </RouteLink>
      )}
      <header className="recipes-header">
        <AppHeading>Shopping list</AppHeading>
        {items.length > 0 && (
          <div className="recipes-actions recipes-no-print">
            <Button variant="outline" disabled={!left.length} onClick={() => void copy()}>
              <CopyIcon aria-hidden="true" />
              <span className="recipes-wide">Copy</span>
            </Button>
            <Button disabled={offline || sending || !left.length} onClick={() => void send()}>
              <ListTodo aria-hidden="true" />
              {sending ? "Sending…" : "Send to Tasks"}
            </Button>
          </div>
        )}
      </header>
      {!only && <WeekNav days={days} onWeek={(monday) => go({ week: monday })} />}
      {!meals.length ? (
        <EmptyState
          headingLevel={2}
          title="No meals planned this week"
          body="Plan some meals and their ingredients are added up here."
          primaryAction={<Button onClick={() => go({ view: "plan" })}>Open the meal plan</Button>}
        />
      ) : (
        <div className="recipes-shopping">
          {!only && (
            <Button
              variant="outline"
              className="recipes-choose-meals recipes-no-print"
              aria-expanded={showMeals}
              aria-controls="shopping-meals"
              disabled={!chosen}
              onClick={() => setChoosing((open) => !open)}
            >
              {`Meals: ${chosen} of ${meals.length}`}
              <ChevronDown aria-hidden="true" />
            </Button>
          )}
          <section
            id="shopping-meals"
            aria-labelledby="shopping-meals-heading"
            className="recipes-shopping-meals"
            data-shown={showMeals || undefined}
          >
            <h2 id="shopping-meals-heading">{only ? "For" : "Meals"}</h2>
            <ul>
              {meals.map(({ key, day, recipe, factor, included }) => (
                <li key={key} data-off={!included || undefined}>
                  {day ? (
                    <span className="recipes-shopping-meal">
                      <Checkbox
                        id={`meal-${key}`}
                        checked={included}
                        onCheckedChange={(value) =>
                          change((current) => ({
                            ...current,
                            include: { ...current.include, [key]: value === true },
                          }))
                        }
                      />
                      <Label htmlFor={`meal-${key}`}>
                        {recipe.data.name}
                        <small>{shortDay(day)}</small>
                      </Label>
                    </span>
                  ) : (
                    <strong>{recipe.data.name}</strong>
                  )}
                  {included && (
                    <Servings
                      recipe={recipe.data}
                      factor={factor}
                      onChange={(next) =>
                        only
                          ? go({ factor: next }, { replace: true })
                          : change((current) => ({
                              ...current,
                              factors: { ...current.factors, [key]: next },
                            }))
                      }
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>
          <section aria-label="Things to buy">
            {!items.length ? (
              <p className="recipes-muted">
                {chosen
                  ? `${several ? "These recipes have" : "This recipe has"} no ingredients yet.`
                  : "Tick a meal to add its ingredients."}
              </p>
            ) : (
              <p className="recipes-muted recipes-no-print" role="status">
                {left.length ? `${count(left.length)} to get` : "You have everything"}
                {left.length < items.length && (
                  <Button variant="link" onClick={untick}>
                    Untick all
                  </Button>
                )}
              </p>
            )}
            {AISLES.map((aisle) => {
              const shelf = items.filter((item) => item.aisle === aisle);
              if (!shelf.length) return null;
              return (
                <div key={aisle} className="recipes-aisle">
                  <h3>{aisle}</h3>
                  <ul className="recipes-checklist">
                    {shelf.map((item) => (
                      <li key={item.key}>
                        <Checkbox
                          id={`buy-${item.key}`}
                          checked={ticked.has(item.key)}
                          aria-label={shoppingLine(item)}
                          onCheckedChange={(value) =>
                            change((current) => ({
                              ...current,
                              ticked:
                                value === true
                                  ? [...current.ticked, item.key]
                                  : current.ticked.filter((key) => key !== item.key),
                            }))
                          }
                        />
                        <Label htmlFor={`buy-${item.key}`}>
                          <span>
                            {item.name}
                            {several && <small>{item.from.join(", ")}</small>}
                          </span>
                          <span className="recipes-amount">{item.amount}</span>
                        </Label>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>
        </div>
      )}
    </>
  );
}
