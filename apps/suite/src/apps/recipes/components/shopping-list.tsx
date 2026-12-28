// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import {
  AISLES,
  aisleOf,
  type RecipeRecord,
  SHOPPING_LIST_LIMITS,
  type ShoppingListOperation,
  shoppingLine,
} from "@jeswr/solid-recipe";
import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Input,
  Label,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import {
  ArrowLeft,
  ChevronDown,
  CopyIcon,
  ListPlus,
  ListTodo,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  Trash2,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { AppHeading } from "@/shell/app-frame";
import type { RecipesRoute } from "../lib/address";
import { MEAL_NAMES } from "../lib/meals";
import { isoDay, shortDay, weekDays } from "../lib/recipes";
import {
  addItems,
  addRecipe,
  changeList,
  clearRows,
  EMPTY_LIST,
  extraKey,
  type Line,
  type ListRow,
  listText,
  type PlannedMeal,
  parseShopping,
  pastedItems,
  recipeRows,
  removeItem,
  renameItem,
  sendToShopping,
  tickRow,
  tidyItem,
  weekList,
} from "../lib/shopping";
import { useDevice } from "../state/device";
import { useRecipes, useShopping } from "../state/recipes-context";
import { Servings, WeekNav } from "./bits";
import { type Go, RouteLink } from "./use-route";

const count = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
/** How much of a meal was wanted when it was switched off, until the page is closed. */
const switchedOff = new Map<string, number>();
/** "Dairy and eggs" reads as part of a sentence. */
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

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

/** What can be done with everything still to get. */
function ListActions({
  left,
  offline,
  children,
}: {
  left: Line[];
  offline: boolean;
  children?: ReactNode;
}) {
  const { session } = useRecipes();
  const router = useRouter();
  const [sending, setSending] = useState(false);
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
    const id = toast.loading("Sending to Tasks…");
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
          { id, action },
        );
      else if (added)
        toast.success(`Added ${count(added)} to Shopping in Tasks.${already}`, { id, action });
      else toast.success("Everything is already in Shopping in Tasks.", { id, action });
    } catch (error) {
      const reason = tasks?.classifyError(error, navigator.onLine);
      if (reason === "forbidden")
        toast.error("Tasks isn't available for this account, so nothing was added.", { id });
      else if (reason === "reauth")
        toast.error("Your sign-in has expired. Sign in again, then send the list.", { id });
      else
        toast.error(
          "Couldn't reach Tasks, so nothing was added. Check your connection and try again.",
          { id },
        );
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="recipes-actions recipes-no-print">
      {children}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton variant="outline" label="More actions">
            <MoreHorizontal aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={!left.length} onSelect={() => void copy()}>
            <CopyIcon aria-hidden="true" />
            Copy
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => window.print()}>
            <Printer aria-hidden="true" />
            Print
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={offline || sending || !left.length}
            onSelect={() => void send()}
          >
            <ListTodo aria-hidden="true" />
            Send to Tasks
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** The list by the parts of a shop, each line with a box to tick. */
function Shelves({
  rows,
  several,
  onTick,
  menu,
  editing,
}: {
  rows: readonly ListRow[];
  /** More than one recipe is being shopped for, so each line says which. */
  several: boolean;
  onTick: (row: ListRow, ticked: boolean) => void;
  menu?: ((row: ListRow) => ReactNode) | undefined;
  editing?: ((row: ListRow) => ReactNode | undefined) | undefined;
}) {
  return AISLES.map((aisle) => {
    const shelf = rows.filter((row) => row.aisle === aisle);
    if (!shelf.length) return null;
    return (
      <div key={aisle} className="recipes-aisle">
        <h3>{aisle}</h3>
        <Lines rows={shelf} several={several} onTick={onTick} menu={menu} editing={editing} />
      </div>
    );
  });
}
function Lines({ rows, several, onTick, menu, editing }: Parameters<typeof Shelves>[0]) {
  return (
    <ul className="recipes-checklist">
      {rows.map((row) => {
        const note =
          row.own === undefined
            ? several && row.from.join(", ")
            : row.from.length > 0 && `Also in ${row.from.join(", ")}`;
        return (
          <li key={row.id}>
            {editing?.(row) ?? (
              <>
                <Checkbox
                  id={`buy-${row.id}`}
                  data-row={row.id}
                  checked={row.ticked}
                  aria-label={shoppingLine(row)}
                  onCheckedChange={(value) => onTick(row, value === true)}
                />
                <Label htmlFor={`buy-${row.id}`}>
                  <span>
                    <bdi>{row.name}</bdi>
                    {note && <small>{note}</small>}
                  </span>
                  <span className="recipes-amount">{row.amount}</span>
                </Label>
                {menu?.(row)}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What to buy for one recipe, before deciding whether it goes on the shopping list. */
export function RecipeShoppingList({
  route,
  go,
  only,
  offline,
}: {
  route: RecipesRoute;
  go: Go;
  only: RecipeRecord;
  offline: boolean;
}) {
  const { recipes, plans, session } = useRecipes();
  const { list, status, change, addRecipe: submitRecipe } = useShopping();
  const [memory, setMemory] = useDevice(session.webId, "shopping", parseShopping);
  const { factor } = route;
  const { ticked } = memory[only.url] ?? EMPTY_LIST;
  const today = isoDay(new Date());
  const week = weekDays(today)[0] as string;
  const key = extraKey(week, only.url);
  const plan = plans.find(({ data }) => data.name === week);
  const project = (data: typeof list) => weekList(plan, recipes, week, today, data);
  const weekly = project(list);
  const rows = recipeRows(only, factor, ticked, weekly);
  const left = rows.filter((row) => !row.ticked);
  const planned = weekly.meals.find(
    (meal) => meal.recipe.url === only.url && meal.day && meal.included,
  );
  const there = list.amounts[key];
  const remember = (ids: string[], on: boolean) =>
    setMemory((current) =>
      changeList(current, only.url, (before) => ({
        ...before,
        ticked: on
          ? [...new Set([...before.ticked, ...ids])]
          : before.ticked.filter((id) => !ids.includes(id)),
      })),
    );
  const add = () => {
    const checked = rows.filter((row) => row.ticked && !row.shared).map((row) => row.id);
    const { changes, moved } = addRecipe(key, factor, list, checked, project);
    const undo = submitRecipe(changes);
    if (!undo) return sayFull();
    if (moved.length) remember(moved, false);
    toast.success(`Added ${only.data.name} to your shopping list`, {
      action: {
        label: "Undo",
        onClick: () => {
          if (!undo()) return sayFull();
          if (moved.length) remember(moved, true);
        },
      },
    });
  };
  return (
    <>
      <RouteLink className="recipes-back" route={route} to={{ view: "box" }} go={go}>
        <ArrowLeft className="suite-rtl-mirror" aria-hidden="true" />
        {only.data.name}
      </RouteLink>
      <header className="recipes-header">
        <AppHeading>Shopping list</AppHeading>
        {rows.length > 0 && (
          <ListActions left={left} offline={offline}>
            {planned || there === factor ? (
              <Button
                variant="outline"
                onClick={() => go({ view: "shopping", recipe: undefined, factor: 1 })}
              >
                Open this week's list
              </Button>
            ) : (
              <Button disabled={status === "loading"} onClick={add}>
                <ListPlus aria-hidden="true" />
                {there === undefined ? "Add to shopping list" : "Update shopping list"}
              </Button>
            )}
          </ListActions>
        )}
      </header>
      <ListStatus offline={offline} />
      <div className="recipes-shopping">
        <section className="recipes-shopping-meals" data-shown aria-labelledby="shopping-for">
          <h2 id="shopping-for">For</h2>
          <ul>
            <li>
              <strong dir="auto">{only.data.name}</strong>
              <Servings
                recipe={only.data}
                factor={factor}
                onChange={(next) => go({ factor: next }, { replace: true })}
              />
              {rows.length > 0 && (planned?.day || there !== undefined) && (
                <p className="recipes-muted recipes-no-print">
                  {planned?.day
                    ? `On this week's list already, for ${shortDay(planned.day)}.`
                    : "On this week's list."}{" "}
                  Ticks count for both lists when the amounts match.
                </p>
              )}
            </li>
          </ul>
        </section>
        <section aria-label="Things to buy">
          <p className="recipes-muted recipes-no-print" role="status">
            {!rows.length
              ? "This recipe has no ingredients yet."
              : left.length
                ? `${count(left.length)} to get`
                : "You have everything"}
          </p>
          <Shelves
            rows={rows}
            several={false}
            onTick={(row, on) => {
              if (!row.shared) return remember([row.id], on);
              if (!change(tickRow(row, on))) return sayFull();
              if (ticked.includes(row.id)) remember([row.id], false);
            }}
          />
        </section>
      </div>
    </>
  );
}

const sayFull = () =>
  void toast.error("Your shopping list is full. Clear or delete some items first.");

/** Says when something is only on this device, and why. Nothing while all is well. */
function ListStatus({ offline }: { offline: boolean }) {
  const { status, waiting, problem, place, retry, temporary } = useShopping();
  const changes = waiting === 1 ? "1 change is" : `${waiting} changes are`;
  const message = temporary
    ? "Changes are only in this tab. Keep it open until you can save or copy your list."
    : place === "device"
      ? "This list is only on this device, because your pod can't keep one."
      : status === "error"
        ? "Couldn't read your shopping list. What you add here is kept on this device until we can."
        : !waiting
          ? undefined
          : problem === "full"
            ? "The list is too long to save. Clear or delete some items."
            : problem === "access"
              ? `We couldn't confirm that only you can see your recipes, so ${changes} only on this device. Check who can see them in Drive.`
              : offline || problem
                ? `${changes} waiting to be saved, and kept on this device until then.`
                : undefined;
  return (
    <p role="status" className="recipes-muted recipes-list-status recipes-no-print">
      {message}
      {message && place === "pod" && !offline && problem !== "full" && (
        <Button variant="link" onClick={() => void retry()}>
          Try again
        </Button>
      )}
    </p>
  );
}

/** Type or paste what to buy. The focus stays, for the next one. */
function AddItem({
  onAdd,
}: {
  /** Returns what to say about it, or undefined if it couldn't be added. */
  onAdd: (texts: string[]) => string | undefined;
}) {
  const [text, setText] = useState("");
  const [said, setSaid] = useState("");
  const add = (texts: string[]) => {
    const answer = texts.length > 0 && onAdd(texts);
    if (answer) setSaid(answer);
    return !!answer;
  };
  return (
    <form
      className="recipes-add-item recipes-no-print"
      onSubmit={(event) => {
        event.preventDefault();
        if (add([tidyItem(text)].filter(Boolean))) setText("");
      }}
    >
      <Input
        dir="auto"
        aria-label="Add an item"
        placeholder="Add an item"
        autoComplete="off"
        enterKeyHint="done"
        maxLength={SHOPPING_LIST_LIMITS.itemLength}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onPaste={(event) => {
          const items = pastedItems(event.clipboardData.getData("text/plain"));
          if (items.length < 2) return;
          event.preventDefault();
          add(items);
        }}
      />
      <Button type="submit" variant="outline" disabled={!text.trim()}>
        <Plus aria-hidden="true" />
        Add
      </Button>
      <p role="status" className="recipes-muted">
        {said}
      </p>
    </form>
  );
}

/** A typed item being changed, in its place on the list. */
function EditItem({
  text,
  onSave,
  onClose,
}: {
  text: string;
  onSave: (text: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(text);
  const done = useRef(false);
  const finish = (save: boolean) => {
    // Closing takes the focus away, which would save once more.
    if (done.current) return;
    done.current = true;
    const next = tidyItem(value);
    if (save && next && next !== text) onSave(next);
    else onClose();
  };
  return (
    <form
      className="recipes-edit-item"
      onSubmit={(event) => {
        event.preventDefault();
        finish(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) finish(true);
      }}
    >
      <Input
        dir="auto"
        aria-label={`Change ${text}`}
        autoFocus
        maxLength={SHOPPING_LIST_LIMITS.itemLength}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") finish(false);
        }}
      />
      <Button type="submit">Save</Button>
    </form>
  );
}

/** What to buy for a week's meals, and anything else. */
export function ShoppingList({
  route,
  go,
  offline,
}: {
  route: RecipesRoute;
  go: Go;
  offline: boolean;
}) {
  const { recipes, plans } = useRecipes();
  const shopping = useShopping();
  const { list, status } = shopping;
  const today = isoDay(new Date());
  const days = weekDays(route.week ?? today);
  const week = days[0] as string;
  const [choosing, setChoosing] = useState(false);
  const [editing, setEditing] = useState<string>();
  const section = useRef<HTMLElement>(null);
  /** The line to focus once the pressed one has moved, or "" for the list itself. */
  const [focus, setFocus] = useState<{ row: string; scroll: boolean }>();
  useEffect(() => {
    if (!focus) return;
    // After a menu has closed, which looks for its own button.
    const timer = setTimeout(() => {
      const boxes = section.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [];
      const box = [...boxes].find(({ dataset }) => dataset.row === focus.row);
      (box ?? section.current)?.focus({ preventScroll: !focus.scroll });
    });
    return () => clearTimeout(timer);
  }, [focus]);
  const { meals, rows, cleared } = weekList(
    plans.find(({ data }) => data.name === week),
    recipes,
    week,
    today,
    list,
  );
  const left = rows.filter((row) => !row.ticked);
  const ticked = rows.filter((row) => row.ticked);
  const change = (changes: ShoppingListOperation[]) => {
    const fits = shopping.change(changes);
    if (!fits) sayFull();
    return fits;
  };
  const undoable = (
    changes: ShoppingListOperation[],
    undo: ShoppingListOperation[],
    said: string,
  ) => {
    if (change(changes))
      toast(said, { action: { label: "Undo", onClick: () => void change(undo) } });
  };
  /** The next line in the same group, since this one leaves it. */
  const moveOn = (row: ListRow, group: ListRow[]) => {
    const shown = AISLES.flatMap((aisle) => group.filter((item) => item.aisle === aisle));
    const at = shown.findIndex(({ id }) => id === row.id);
    setFocus({
      row: (shown[at + 1] ?? shown[at - 1])?.id ?? "",
      // Only for someone at the keyboard: under a thumb the page should stay where it is.
      scroll: !!document.activeElement?.matches(":focus-visible"),
    });
  };
  const onTick = (row: ListRow, on: boolean) => {
    moveOn(row, on ? left : ticked);
    change(tickRow(row, on));
  };
  const add = (texts: string[]): string | undefined => {
    const { changes, undo, added, already } = addItems(list, texts);
    if (changes.length && !change(changes)) return undefined;
    const [one] = added;
    if (added.length > 1) {
      toast(`Added ${count(added.length)}`, {
        action: { label: "Undo", onClick: () => void change(undo) },
      });
      return already.length ? `${count(already.length)} already on the list.` : " ";
    }
    if (one === undefined)
      return `${already.length > 1 ? "Those are" : `“${already[0]}” is`} already on the list.`;
    return `Added “${one}” to ${lower(aisleOf(one))}.`;
  };
  const menu = (row: ListRow) =>
    row.own !== undefined && (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton variant="ghost" label={`Change ${row.own}`} className="recipes-no-print">
            <MoreHorizontal aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              // Once the menu has given the focus back, or the field would lose it at once.
              setTimeout(() => setEditing(row.id));
            }}
          >
            <Pencil aria-hidden="true" />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              const { changes, undo } = removeItem(row);
              moveOn(row, row.ticked ? ticked : left);
              undoable(changes, undo, `Deleted '${row.own}'`);
            }}
          >
            <Trash2 aria-hidden="true" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  const edit = (row: ListRow) =>
    editing === row.id && (
      <EditItem
        text={row.own as string}
        onClose={() => {
          setEditing(undefined);
          setFocus({ row: row.id, scroll: false });
        }}
        onSave={(text) => {
          setEditing(undefined);
          if (change(renameItem(row, text))) setFocus({ row: `own ${text}`, scroll: false });
        }}
      />
    );
  const chosen = meals.filter((meal) => meal.included).length;
  const lines = {
    several: chosen > 1,
    onTick,
    menu,
    editing: (row: ListRow) => edit(row) || undefined,
  };
  // A phone shows the list first, and the meals behind a button. Nothing chosen: show the meals.
  const showMeals = choosing || (!chosen && !rows.length);
  const setAmount = (meal: PlannedMeal, amount: number | null) =>
    change([{ op: "setAmount", key: meal.key, amount }]);
  return (
    <>
      <header className="recipes-header">
        <AppHeading>Shopping list</AppHeading>
        {rows.length > 0 && <ListActions left={left} offline={offline} />}
      </header>
      <WeekNav days={days} onWeek={(monday) => go({ week: monday })} />
      <AddItem onAdd={add} />
      <ListStatus offline={offline} />
      {status === "loading" ? (
        <LoadingSkeleton preset="list" label="Loading your shopping list" />
      ) : (
        <div className="recipes-shopping" data-alone={!meals.length || undefined}>
          {meals.length > 0 && (
            <>
              <Button
                variant="outline"
                className="recipes-choose-meals recipes-no-print"
                aria-expanded={showMeals}
                aria-controls="shopping-meals"
                disabled={!chosen && !rows.length}
                onClick={() => setChoosing((open) => !open)}
              >
                {`Meals: ${chosen} of ${meals.length}`}
                <ChevronDown aria-hidden="true" />
              </Button>
              <section
                id="shopping-meals"
                aria-labelledby="shopping-meals-heading"
                className="recipes-shopping-meals"
                data-shown={showMeals || undefined}
              >
                <h2 id="shopping-meals-heading">Meals</h2>
                <ul>
                  {meals.map((entry) => {
                    const { key, day, meal, recipe, factor, included } = entry;
                    return (
                      <li key={key} data-off={!included || undefined}>
                        <span className="recipes-shopping-meal">
                          {day && (
                            <Checkbox
                              id={`meal-${key}`}
                              checked={included}
                              onCheckedChange={(value) => {
                                if (value !== true) switchedOff.set(key, factor);
                                setAmount(entry, value === true ? (switchedOff.get(key) ?? 1) : 0);
                              }}
                            />
                          )}
                          <Label htmlFor={day && `meal-${key}`}>
                            {recipe.data.name}
                            <small>
                              {!day
                                ? "Not in the meal plan"
                                : meal && meal !== "dinner"
                                  ? `${shortDay(day)}, ${lower(MEAL_NAMES[meal])}`
                                  : shortDay(day)}
                            </small>
                          </Label>
                          {!day && (
                            <IconButton
                              variant="ghost"
                              label={`Take ${recipe.data.name} off the shopping list`}
                              onClick={() => {
                                setFocus({ row: "", scroll: false });
                                undoable(
                                  [{ op: "setAmount", key, amount: null }],
                                  [{ op: "setAmount", key, amount: factor }],
                                  `Took ${recipe.data.name} off the shopping list`,
                                );
                              }}
                            >
                              <X aria-hidden="true" />
                            </IconButton>
                          )}
                        </span>
                        {included && (
                          <Servings
                            recipe={recipe.data}
                            factor={factor}
                            onChange={(next) => setAmount(entry, next)}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            </>
          )}
          <section aria-label="Things to buy" ref={section} tabIndex={-1}>
            {rows.length > 0 ? (
              <p className="recipes-muted recipes-no-print" role="status">
                {left.length ? `${count(left.length)} to get` : "You have everything"}
              </p>
            ) : meals.length || cleared.length ? (
              <p className="recipes-muted" role="status">
                {cleared.length
                  ? "You have everything"
                  : chosen
                    ? `${chosen > 1 ? "These recipes have" : "This recipe has"} no ingredients yet.`
                    : "Tick a meal to add its ingredients."}
              </p>
            ) : (
              <EmptyState
                headingLevel={2}
                title="Nothing to buy yet"
                body="Add an item above, or plan some meals and their ingredients are added up here."
                primaryAction={
                  <Button variant="outline" onClick={() => go({ view: "plan" })}>
                    Open the meal plan
                  </Button>
                }
              />
            )}
            <Shelves rows={left} {...lines} />
            {ticked.length > 0 && (
              <div className="recipes-basket recipes-no-print">
                <h3>In the basket</h3>
                <span className="recipes-actions">
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setFocus({ row: "", scroll: false });
                      undoable(
                        ticked.flatMap((row) => tickRow(row, false)),
                        ticked.flatMap((row) => row.ticks.map((key) => ({ op: "tick", key }))),
                        `Unticked ${count(ticked.length)}`,
                      );
                    }}
                  >
                    Untick all
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      const { changes, undo } = clearRows(week, ticked);
                      setFocus({ row: "", scroll: false });
                      undoable(changes, undo, `Cleared ${count(ticked.length)}`);
                    }}
                  >
                    Clear ticked
                  </Button>
                </span>
                <Lines rows={ticked} {...lines} />
              </div>
            )}
            {cleared.length > 0 && (
              <p className="recipes-muted recipes-cleared recipes-no-print">
                {count(cleared.length)} for this week's meals cleared away.
                <Button
                  variant="link"
                  onClick={() => {
                    setFocus({ row: "", scroll: false });
                    change(cleared.flatMap((row) => tickRow(row, false)));
                  }}
                >
                  Show
                </Button>
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
