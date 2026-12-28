// AUTHORED-BY Claude Opus 5.6
"use client";
import type { RecipeRecord } from "@jeswr/solid-recipe";
import { Button, EmptyState, IconButton } from "@jeswr/suite-ui";
import { BookOpen, ChefHat, Clock, Heart, Plus, Users, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { OpenedFromOthers } from "@/components/opened-from-others";
import { withdrawAgreement } from "@/lib/other-pods/agreements";
import { forgetOpenedItem, readOpenedItems } from "@/lib/other-pods/opened-items";
import { AppHeading } from "@/shell/app-frame";
import { HOME, type RecipesRoute, routeHref, SORTS, TIMES } from "../lib/address";
import { MEAL_NAMES, todaysDishes } from "../lib/meals";
import { facet, filterRecipes, totalTime } from "../lib/recipes";
import { openedKey } from "../lib/shared-recipe";
import { useRecipes } from "../state/recipes-context";
import { RecipeImage, useWebPictures } from "./recipe-image";
import { type Go, RouteLink } from "./use-route";

const device = () => localStorage;

export function RecipeBox({
  route,
  go,
  offline,
  onAdd,
  onImport,
}: {
  route: RecipesRoute;
  go: Go;
  offline: boolean;
  onAdd: () => void;
  onImport: () => void;
}) {
  const { recipes, plans, actions, pictures, session } = useRecipes();
  const key = openedKey(session.webId);
  const [opened, setOpened] = useState(() => readOpenedItems(device, key));
  const [web, setWeb] = useWebPictures();
  const shown = filterRecipes(recipes, route);
  const { query, category, cuisine, tag, favourites, within } = route;
  /** Where a card was that has just left the list. */
  const [lost, setLost] = useState<number>();
  const grid = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (lost === undefined) return;
    setLost(undefined);
    const hearts = grid.current?.querySelectorAll<HTMLElement>(".recipes-card > button") ?? [];
    const next = hearts[Math.min(lost, hearts.length - 1)];
    (next ?? document.querySelector<HTMLElement>("[data-filter=favourites]"))?.focus();
  }, [lost]);
  const filtered = !!(query || category || cuisine || tag || favourites || within);
  const filter = (change: Partial<RecipesRoute>) => go(change, { replace: true });
  const clear = () =>
    filter({ query: "", category: "", cuisine: "", tag: "", favourites: false, within: 0 });
  const today = todaysDishes(plans, recipes);
  const elsewhere = recipes.filter(({ data }) => data.image && !pictures.owned(data.image)).length;
  const menu = (
    key: "category" | "cuisine" | "tag",
    label: string,
    all: string,
    values: string[],
  ) =>
    (values.length > 0 || route[key]) && (
      <select
        aria-label={label}
        value={route[key]}
        data-active={!!route[key] || undefined}
        onChange={(event) => filter({ [key]: event.target.value })}
      >
        <option value="">{all}</option>
        {/* A tag from an old link can be gone from the box: still show what is filtering. */}
        {[...new Set([...values, ...(route[key] ? [route[key]] : [])])].map((value) => (
          <option key={value}>{value}</option>
        ))}
      </select>
    );
  const others = opened.length > 0 && !filtered && (
    <section className="recipes-others">
      <h2>Opened from other people</h2>
      <OpenedFromOthers
        items={opened}
        href={(recipe) => routeHref({ ...HOME, recipe })}
        untitled="Untitled recipe"
        icon={<BookOpen aria-hidden="true" />}
        onForget={(url) => {
          withdrawAgreement(session, url);
          setOpened(forgetOpenedItem(device, key, url));
        }}
      />
    </section>
  );
  if (!recipes.length)
    return (
      <>
        <header className="recipes-header">
          <AppHeading>Recipes</AppHeading>
        </header>
        <EmptyState
          headingLevel={2}
          title="No recipes yet"
          body="Write down a favourite, or import one from a website, a file or a note."
          primaryAction={
            <Button disabled={offline} onClick={onAdd}>
              New recipe
            </Button>
          }
          secondaryAction={
            <Button variant="outline" disabled={offline} onClick={onImport}>
              Import
            </Button>
          }
        />
        {others}
      </>
    );
  return (
    <>
      <header className="recipes-header">
        <AppHeading>Recipes</AppHeading>
        {/* For a window too narrow for the sidebar, or with it closed. */}
        <Button className="recipes-new suite-in-sidebar" disabled={offline} onClick={onAdd}>
          <Plus aria-hidden="true" />
          New recipe
        </Button>
      </header>
      {today.length > 0 && !filtered && (
        <section className="recipes-today" aria-labelledby="recipes-today">
          <h2 id="recipes-today">Planned for today</h2>
          <ul>
            {today.map(({ meal, recipe, record: { url, data } }) => (
              <li key={`${meal} ${recipe}`}>
                <RouteLink route={route} to={{ recipe: url }} go={go}>
                  <RecipeImage recipe={data} />
                  <span>
                    <bdi>{data.name}</bdi>
                    {(today.length > 1 || meal !== "dinner") && <small>{MEAL_NAMES[meal]}</small>}
                  </span>
                </RouteLink>
                <Button
                  variant={today.length > 1 ? "outline" : "default"}
                  aria-label={`Cook ${data.name}`}
                  onClick={() => go({ recipe: url, cook: true })}
                >
                  <ChefHat aria-hidden="true" />
                  Cook
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: these filter at once; there is no form to submit */}
      <div role="group" aria-label="Filters" className="recipes-filters">
        {query && (
          <Button
            variant="secondary"
            aria-label={`Clear the search for ${query}`}
            onClick={() => filter({ query: "" })}
          >
            <span>“{query}”</span>
            <X aria-hidden="true" />
          </Button>
        )}
        <Button
          variant={favourites ? "secondary" : "outline"}
          aria-pressed={favourites}
          data-filter="favourites"
          onClick={() => filter({ favourites: !favourites })}
        >
          <Heart aria-hidden="true" fill={favourites ? "currentColor" : "none"} />
          Favourites
        </Button>
        <select
          aria-label="Time"
          value={within}
          data-active={!!within || undefined}
          onChange={(event) => filter({ within: Number(event.target.value) })}
        >
          <option value={0}>Any time</option>
          {Object.entries(TIMES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {menu("category", "Category", "All categories", facet(recipes, "category"))}
        {menu("cuisine", "Cuisine", "All cuisines", facet(recipes, "cuisine"))}
        {menu("tag", "Tag", "All tags", facet(recipes, "keywords"))}
        <select
          aria-label="Sort by"
          value={route.sort}
          onChange={(event) => filter({ sort: event.target.value as RecipesRoute["sort"] })}
        >
          {Object.entries(SORTS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {filtered && (
        <p className="recipes-muted recipes-found" role="status">
          {shown.length === 1 ? "1 recipe" : `${shown.length} recipes`}
          <Button variant="link" onClick={clear}>
            Clear filters
          </Button>
        </p>
      )}
      {!shown.length ? (
        <EmptyState
          headingLevel={2}
          title="No recipes match"
          body="Try another search or clear your filters."
          variant="filtered-empty"
        />
      ) : (
        <ul className="recipes-grid" ref={grid}>
          {shown.map((item) => (
            <RecipeCard
              key={item.url}
              record={item}
              route={route}
              go={go}
              disabled={offline || item.url.startsWith("local:")}
              onFavourite={() => {
                // With only favourites shown, the card goes, and the focus with it.
                if (favourites) setLost(shown.indexOf(item));
                actions.favourite(item.url);
              }}
            />
          ))}
        </ul>
      )}
      {elsewhere > 0 && (
        <p className="recipes-muted recipes-web">
          {web
            ? "Pictures from other websites load by themselves on this device."
            : `${elsewhere === 1 ? "One recipe has a picture" : `${elsewhere} recipes have pictures`} on other websites. Loading them lets those sites see that you looked.`}
          <Button variant="link" onClick={() => setWeb(() => !web)}>
            {web ? "Stop loading them" : "Load pictures"}
          </Button>
        </p>
      )}
      {others}
    </>
  );
}

function RecipeCard({
  record,
  route,
  go,
  onFavourite,
  disabled,
}: {
  record: RecipeRecord;
  route: RecipesRoute;
  go: Go;
  onFavourite: () => void;
  disabled: boolean;
}) {
  const { url, data } = record;
  const time = totalTime(data);
  return (
    <li className="recipes-card">
      <RecipeImage recipe={data} />
      <div className="recipes-card-body">
        <h2>
          <RouteLink
            data-recipe={url}
            route={route}
            to={{ recipe: url, factor: HOME.factor }}
            go={go}
          >
            <span dir="auto">{data.name}</span>
          </RouteLink>
        </h2>
        {data.description && (
          <p dir="auto" className="recipes-muted">
            {data.description}
          </p>
        )}
        <p className="recipes-card-meta">
          {time && (
            <span>
              <Clock aria-hidden="true" />
              {time}
            </span>
          )}
          {data.recipeYield && (
            <span>
              <Users aria-hidden="true" />
              {data.recipeYield}
            </span>
          )}
        </p>
      </div>
      <IconButton
        variant="ghost"
        label={`${data.favourite ? "Remove" : "Add"} ${data.name} ${data.favourite ? "from" : "to"} favourites`}
        aria-pressed={data.favourite ?? false}
        onClick={onFavourite}
        disabled={disabled}
      >
        <Heart fill={data.favourite ? "currentColor" : "none"} aria-hidden="true" />
      </IconButton>
    </li>
  );
}
