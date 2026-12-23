// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { RecipeData, RecipeRecord } from "@jeswr/solid-recipe";
import { Button, EmptyState, ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { BookOpen, CalendarDays, Plus, ShoppingBasket, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import type { RecipesRoute } from "../lib/route";
import { RecipesProvider, useRecipes } from "../state/recipes-context";
import { ImportDialog } from "./import-dialog";
import { MealPlan } from "./meal-plan";
import { RecipeBox } from "./recipe-box";
import { RecipeDetail } from "./recipe-detail";
import { RecipeForm } from "./recipe-form";
import { ShoppingList } from "./shopping-list";
import { Timers, useAlarms } from "./timers";
import { RouteLink, useRecipesRoute } from "./use-route";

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
  if (session.status === "error") return <ErrorState error="unreachable" />;
  if (session.status !== "ready") return <LoadingSkeleton label="Opening Recipes" preset="grid" />;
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
  record?: RecipeRecord;
  unsaved?: boolean;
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

function Workspace() {
  const { recipes, skipped, status, pending, actions } = useRecipes();
  const offline = useConnectionState() !== "online";
  const [route, go] = useRecipesRoute();
  const [editing, setEditing] = useState<Editing>();
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const openedCooking = useRef(false);
  useAlarms();
  usePagePosition(route, status === "ready");
  const record = recipes.find((item) => item.url === route.recipe);
  const locked = offline || status !== "ready";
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
    if (status === "loading") return <LoadingSkeleton preset="grid" label="Loading your recipes" />;
    if (status === "error")
      return <ErrorState error="unreachable" actions={{ retry: () => void actions.refresh() }} />;
    if (route.recipe && !record)
      return (
        <EmptyState
          headingLevel={2}
          title="This recipe isn't in your box"
          body="It may have been deleted, or belong to another account."
          primaryAction={
            <Button onClick={() => go({ view: "box", recipe: undefined, cook: false })}>
              All recipes
            </Button>
          }
        />
      );
    if (route.view === "shopping")
      return <ShoppingList route={route} go={go} only={record} offline={offline} />;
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
          onEdit={() => setEditing({ title: "Edit recipe", data: record.data, record })}
          onDuplicate={() => {
            const now = new Date();
            const { rating: _, ...copied } = record.data;
            actions.save(
              {
                ...copied,
                name: `${record.data.name} (copy)`,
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
            const { name } = record.data;
            actions.remove(record.url, () => toast.success(`Deleted ${name}`));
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
        onImport={() => setImporting(true)}
      />
    );
  };
  return (
    <AppFrame
      app="recipes"
      sidebar={views("recipes-nav", "Recipes views")}
      actions={
        <>
          <Button variant="outline" onClick={() => setImporting(true)} disabled={locked}>
            <Upload aria-hidden="true" />
            Import
          </Button>
          <Button onClick={add} disabled={locked}>
            <Plus aria-hidden="true" />
            New recipe
          </Button>
        </>
      }
    >
      <div className="recipes-app">
        {/* Below the desktop width the sidebar is behind a menu. */}
        {!route.recipe && views("recipes-tabs", "Recipes sections")}
        {offline && (
          <p role="status" className="recipes-notice">
            You're offline. Recipes that are already open still work. Reconnect to save changes.
          </p>
        )}
        {status === "ready" && skipped.length > 0 && (
          <p role="status" className="recipes-muted">
            {skipped.length === 1
              ? "One file in your recipes folder could not be read as a recipe, so it is not shown."
              : `${skipped.length} files in your recipes folder could not be read as recipes, so they are not shown.`}
          </p>
        )}
        {!route.cook && (
          <Timers onOpen={(recipe) => navigate({ view: "box", recipe, cook: true, factor: 1 })} />
        )}
        {page()}
        <p role="status" className="sr-only">
          {pending > 0 ? "Saving" : ""}
        </p>
      </div>
      {editing && (
        <RecipeForm
          title={editing.title}
          offline={offline}
          saving={saving}
          initial={editing.data}
          unsaved={editing.unsaved ?? false}
          onClose={() => setEditing(undefined)}
          onSave={(data, picture) => {
            setSaving(true);
            actions.save(data, {
              opened: editing.record,
              picture,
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
          offline={offline}
          onClose={() => setImporting(false)}
          onImport={(data) => {
            setImporting(false);
            setEditing({ title: "Check your recipe", data, unsaved: true });
          }}
        />
      )}
    </AppFrame>
  );
}
