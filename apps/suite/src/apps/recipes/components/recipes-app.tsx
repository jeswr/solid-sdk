// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RecipeData, type RecipeRecord, recipeSubject } from "@jeswr/solid-recipe";
import { Button, EmptyState, ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { ArrowLeft, BookOpen, CalendarDays, ShoppingBasket, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CreateButton } from "@/components/create-button";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { parseRoute, type RecipesRoute } from "../lib/address";
import { copyName, listDays, plannedDays } from "../lib/recipes";
import { isElsewhere } from "../lib/shared-recipe";
import type { RemovedRecipe } from "../state/recipe-state";
import { RecipesProvider, useRecipes } from "../state/recipes-context";
import { ImportDialog } from "./import-dialog";
import { ImportStrip } from "./import-progress";
import { DownloadAll, useFileDrop, useImports } from "./import-tools";
import { MealPlan } from "./meal-plan";
import { Opening } from "./opening";
import { RecipeBox } from "./recipe-box";
import { RecipeDetail } from "./recipe-detail";
import { RecipeForm } from "./recipe-form";
import { SharedRecipe } from "./shared-recipe";
import { RecipeShoppingList, ShoppingList } from "./shopping-list";
import { Timers, useAlarms } from "./timers";
import { type Go, RouteLink, useRecipesRoute } from "./use-route";

export function RecipesApp() {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <Session />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
function Session() {
  const session = usePodSessionState();
  if (session.status !== "ready")
    return (
      <Opening>
        {session.status === "error" ? (
          <ErrorState error="unreachable" />
        ) : (
          <LoadingSkeleton label="Opening Recipes" preset="grid" />
        )}
      </Opening>
    );
  return (
    <RecipesProvider
      key={`${session.session.webId}:${session.session.storageUrl}`}
      session={session.session}
    >
      <Workspace />
    </RecipesProvider>
  );
}

const VIEWS = [
  ["box", "Recipes", BookOpen],
  ["plan", "Meal plan", CalendarDays],
  ["shopping", "Shopping list", ShoppingBasket],
] as const;
interface Editing {
  title: string;
  data?: RecipeData;
  /** The photo that came with an imported recipe. */
  photo?: File | undefined;
  record?: RecipeRecord;
  unsaved?: boolean;
  /** Other people can open the recipe. */
  shared?: boolean;
}

/** Each page opens at its top; coming back to the box finds the place and the recipe again. */
function usePagePosition(route: RecipesRoute, ready: boolean) {
  const page = route.view === "box" && route.recipe ? route.recipe : route.view;
  const last = useRef<string>(undefined);
  const boxTop = useRef(0);
  useEffect(() => {
    const main = document.querySelector(".suite-main");
    if (page !== "box" || !main) return;
    const remember = () => {
      boxTop.current = main.scrollTop;
    };
    main.addEventListener("scroll", remember, { passive: true });
    return () => main.removeEventListener("scroll", remember);
  }, [page]);
  useEffect(() => {
    if (!ready) return;
    const from = last.current;
    last.current = page;
    if (from === undefined || from === page) return;
    const top = page === "box" ? boxTop.current : 0;
    document.querySelector(".suite-main")?.scrollTo?.({ top });
    const card = [...document.querySelectorAll<HTMLElement>("[data-recipe]")].find(
      (link) => link.dataset.recipe === from,
    );
    const heading = document.querySelector<HTMLElement>(".recipes-app h1");
    if (heading) heading.tabIndex = -1;
    (page === "box" && card ? card : heading)?.focus({ preventScroll: true });
  }, [page, ready]);
}

/** What Undo does about the people a deleted recipe was shared with, when that needs saying. */
const ACCESS = {
  private: "",
  shared: "The people you shared it with can't open it any more. Undo shares it with them again.",
  unknown: "We couldn't check who you had shared it with, so Undo brings it back for only you.",
};
/** Says that a recipe was deleted or copied, with a way to undo it. */
function useUndo(actions: ReturnType<typeof useRecipes>["actions"], go: Go) {
  const open = useRef(new Set<string | number>());
  // The picture goes when the person leaves Recipes, so the offer goes too.
  useEffect(() => {
    const offers = open.current;
    return () => offers.forEach((id) => void toast.dismiss(id));
  }, []);
  const remove = ({ url, data: { name } }: RecipeRecord, days: readonly string[]) => {
    const offer = (removed: RemovedRecipe) => {
      const description = [
        days.length > 0 && `It was planned for ${listDays(days)}.`,
        ACCESS[removed.access],
      ]
        .filter(Boolean)
        .join(" ");
      const id = toast.success(`Deleted '${name}'`, {
        ...(description && { description }),
        action: {
          label: "Undo",
          onClick: () =>
            removed.restore(
              ({ shared, unplanned }) => {
                const closed = removed.access !== "private" && !shared;
                if (!closed && !unplanned.length) return toast.success(`'${name}' is back`);
                toast.warning(`'${name}' is back${closed ? ", but only you can open it" : ""}`, {
                  description: [
                    closed && "Share it again if other people should see it.",
                    unplanned.length > 0 &&
                      `It couldn't be put back in your meal plan for ${listDays(unplanned)}.`,
                  ]
                    .filter(Boolean)
                    .join(" "),
                });
              },
              () => offer(removed),
            ),
        },
        onAutoClose: removed.forget,
        onDismiss: removed.forget,
      });
      open.current.add(id);
    };
    actions.remove(url, offer);
  };
  /** Keeps a private copy of someone else's recipe, and opens it. */
  const copy = (data: RecipeData, picture: Blob | undefined) =>
    new Promise<void>((settle) => {
      const back = parseRoute(new URLSearchParams(location.search)).recipe;
      actions.save(data, {
        picture,
        onFailed: settle,
        onSaved: (saved) => {
          settle();
          const id = toast.success("Saved to your recipes. This is your copy.", {
            action: {
              label: "Undo",
              onClick: () => {
                actions.remove(saved.url, (removed) => {
                  removed.forget();
                  toast.success(`Removed your copy of '${data.name}'`);
                });
                const open = parseRoute(new URLSearchParams(location.search)).recipe;
                if (open === saved.url) go({ recipe: back, cook: false }, { replace: true });
              },
            },
          });
          open.current.add(id);
          go({ recipe: saved.url, cook: false });
        },
      });
    });
  return { remove, copy };
}

function Workspace() {
  const { recipes, plans, skipped, status, pending, actions, session } = useRecipes();
  /** The pod can't be reached: this is what the device kept, to cook and shop from. */
  const copy = status === "copy";
  const connection = useConnectionState();
  const offline = connection !== "online" || copy;
  const [route, go] = useRecipesRoute();
  const [editing, setEditing] = useState<Editing>();
  const [saving, setSaving] = useState(false);
  const imports = useImports();
  const importing = imports.open;
  const openedCooking = useRef(false);
  /** The recipe that was just deleted here, until the address has caught up. */
  const [deleted, setDeleted] = useState<string>();
  useEffect(() => {
    if (!route.recipe) setDeleted(undefined);
  }, [route.recipe]);
  const { remove, copy: keepCopy } = useUndo(actions, go);
  useAlarms();
  usePagePosition(route, status === "ready" || copy);
  const record = recipes.find((item) => item.url === route.recipe);
  const locked = offline || status !== "ready";
  const dropping = useFileDrop(!locked && !editing && !imports.run, imports.show);
  const add = () => setEditing({ title: "New recipe" });
  // Leaving cook mode is the same as Back when it was opened from here, so that Back afterwards
  // doesn't open it again.
  useEffect(() => {
    if (!route.cook) openedCooking.current = false;
  }, [route.cook]);
  const leaveCooking = () => {
    if (openedCooking.current) history.back();
    else go({ cook: false }, { replace: true });
  };
  const navigate: typeof go = (change, options) => {
    if (change.cook && !options?.replace) openedCooking.current = true;
    go(change, options);
  };
  const unreachable =
    connection === "online" ? "We couldn't reach your recipes." : "You're offline.";
  const views = (className: string, label: string) => (
    <nav className={className} aria-label={label}>
      {VIEWS.map(([view, name, Icon]) => {
        const current = view === route.view;
        return (
          <RouteLink
            key={view}
            route={route}
            to={{ view, recipe: undefined, cook: false, factor: 1 }}
            go={go}
            aria-current={current ? "page" : undefined}
          >
            <Icon aria-hidden="true" />
            {name}
          </RouteLink>
        );
      })}
    </nav>
  );
  const page = () => {
    // Someone else's recipe doesn't wait for this box, or need it.
    if (route.view === "box" && route.recipe && isElsewhere(session, route.recipe))
      return (
        <SharedRecipe
          key={route.recipe}
          url={route.recipe}
          session={session}
          route={route}
          go={navigate}
          offline={offline}
          onLeaveCooking={leaveCooking}
          onSave={status === "ready" ? keepCopy : undefined}
          back={
            <RouteLink
              className="recipes-back"
              route={route}
              to={{ recipe: undefined, cook: false, factor: 1 }}
              go={go}
            >
              <ArrowLeft className="suite-rtl-mirror" aria-hidden="true" />
              All recipes
            </RouteLink>
          }
        />
      );
    if (status === "loading") return <LoadingSkeleton preset="grid" label="Loading your recipes" />;
    if (status === "error")
      return <ErrorState error="unreachable" actions={{ retry: () => void actions.refresh() }} />;
    if (route.recipe && !record && route.recipe !== deleted)
      return (
        <EmptyState
          headingLevel={2}
          title={copy ? "This recipe isn't on this device" : "This recipe isn't in your box"}
          body={
            copy
              ? "Only recipes that are planned for this week and next are kept here. Connect to open the rest."
              : "It may have been deleted, or belong to another account."
          }
          primaryAction={
            <Button onClick={() => go({ view: "box", recipe: undefined, cook: false })}>
              All recipes
            </Button>
          }
        />
      );
    if (route.view === "shopping")
      return record ? (
        <RecipeShoppingList route={route} go={go} only={record} offline={offline} />
      ) : (
        <ShoppingList route={route} go={go} offline={offline} />
      );
    if (route.view === "plan")
      return <MealPlan route={route} go={navigate} offline={offline} onAdd={add} />;
    if (record)
      return (
        <RecipeDetail
          key={record.url}
          record={record}
          route={route}
          go={navigate}
          disabled={offline || record.url.startsWith("local:")}
          onEdit={(shared) =>
            setEditing({ title: "Edit recipe", data: record.data, record, shared })
          }
          onDuplicate={() => {
            const now = new Date();
            const { rating: _, ...copied } = record.data;
            actions.save(
              {
                ...copied,
                name: copyName(
                  record.data.name,
                  recipes.map(({ data }) => data.name),
                ),
                favourite: false,
                created: now,
                modified: now,
              },
              {
                onSaved: (copy) => {
                  toast.success("Duplicated. This is the copy.");
                  go({ recipe: copy.url, factor: 1 });
                },
              },
            );
          }}
          onDelete={() => {
            setDeleted(record.url);
            remove(record, plannedDays(plans, recipeSubject(record.url)));
            go({ recipe: undefined, factor: 1 }, { replace: true });
          }}
          onLeaveCooking={leaveCooking}
        />
      );
    return (
      <RecipeBox
        route={route}
        go={navigate}
        offline={offline}
        onAdd={add}
        onImport={() => imports.show()}
      />
    );
  };
  return (
    <AppFrame
      app="recipes"
      sidebar={
        <div className="recipes-sidebar">
          <CreateButton label="New recipe" place="sidebar" onClick={add} disabled={locked} />
          {views("recipes-nav", "Recipes views")}
        </div>
      }
      search={{
        placeholder: "Search recipes",
        action: "/recipes",
        scopeLabel: "in Recipes",
        query: route.query,
        onSubmit: (query) => go({ view: "box", recipe: undefined, cook: false, factor: 1, query }),
      }}
      actions={
        <>
          <Button
            variant="outline"
            className="recipes-import-button"
            onClick={() => imports.show()}
            disabled={locked}
          >
            <Upload aria-hidden="true" />
            <span>Import</span>
          </Button>
          <DownloadAll />
        </>
      }
    >
      <div className="recipes-app">
        {/* Below the desktop width the sidebar is behind a menu. */}
        {!route.recipe && views("recipes-tabs", "Recipes sections")}
        {offline && (
          <p role="status" className="recipes-notice">
            {route.view === "shopping" && !route.recipe
              ? `${unreachable} You can go on ticking and adding things.`
              : copy
                ? `${unreachable} These are the recipes you've planned for this week and next.`
                : "You're offline. Recipes that are already open still work. Reconnect to save changes."}
            {copy && (
              <Button variant="link" onClick={() => void actions.refresh()}>
                Try again
              </Button>
            )}
          </p>
        )}
        {status === "ready" && skipped.length > 0 && (
          <p role="status" className="recipes-muted">
            {skipped.length === 1
              ? "One file in your recipes folder could not be read as a recipe, so it is not shown."
              : `${skipped.length} files in your recipes folder could not be read as recipes, so they are not shown.`}
          </p>
        )}
        {imports.run && !importing && (
          <ImportStrip run={imports.run} onShow={() => imports.show()} />
        )}
        {!route.cook && (
          <Timers onOpen={(recipe) => navigate({ view: "box", recipe, cook: true, factor: 1 })} />
        )}
        {page()}
        <p role="status" className="sr-only">
          {pending > 0 ? "Saving" : ""}
        </p>
      </div>
      {/* Not over an open recipe or the amounts to buy. */}
      {!route.recipe && route.view !== "shopping" && !editing && !importing && (
        <CreateButton label="New recipe" place="phone" onClick={add} disabled={locked} />
      )}
      {editing && (
        <RecipeForm
          title={editing.title}
          offline={offline}
          saving={saving}
          initial={editing.data}
          found={editing.photo}
          unsaved={editing.unsaved ?? false}
          shared={editing.shared ?? false}
          onClose={() => setEditing(undefined)}
          onSave={(data, picture) => {
            setSaving(true);
            actions.save(data, {
              opened: editing.record,
              picture,
              // The form said so beside the new photo.
              sharePicture: editing.shared,
              onFailed: () => setSaving(false),
              onSaved: (saved) => {
                setSaving(false);
                setEditing(undefined);
                if (!editing.record) go({ view: "box", recipe: saved.url, cook: false, factor: 1 });
              },
            });
          }}
        />
      )}
      {importing && (
        <ImportDialog
          // Files dropped while it is open start it again.
          key={imports.dropped}
          offline={offline}
          imports={imports}
          onOne={(data, photo) => {
            imports.hide();
            setEditing({ title: "Check your recipe", data, photo, unsaved: true });
          }}
        />
      )}
      {dropping && (
        <div className="recipes-drop" aria-hidden="true">
          <Upload />
          <p>Drop to import recipes</p>
        </div>
      )}
    </AppFrame>
  );
}
