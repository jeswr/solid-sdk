// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  convertTemperatures,
  formatDuration,
  formatIngredient,
  isHeading,
  type RecipeRecord,
  recipeSubject,
  type UnitSystem,
} from "@jeswr/solid-recipe";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Label,
  toast,
} from "@jeswr/suite-ui";
import {
  ArrowLeft,
  CalendarPlus,
  ChefHat,
  Copy,
  Ellipsis,
  Heart,
  ImageDown,
  Pencil,
  Printer,
  ShoppingBasket,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { progressOf, toggleIngredient } from "../lib/kitchen";
import { methodSteps } from "../lib/method";
import { listDays, plannedDays, totalTime } from "../lib/recipes";
import type { RecipesRoute } from "../lib/route";
import { useDevice } from "../state/device";
import { useRecipes } from "../state/recipes-context";
import { Servings, Stars } from "./bits";
import { CookMode } from "./cook-mode";
import { PlanDialog } from "./plan-dialog";
import { RecipeImage } from "./recipe-image";
import { shrinkPicture } from "./shrink-picture";
import { useKitchen } from "./timers";
import { type Go, RouteLink } from "./use-route";

const parseUnits = (stored: unknown): UnitSystem | undefined =>
  stored === "metric" || stored === "us" ? stored : undefined;

export function RecipeDetail({
  record,
  route,
  go,
  disabled,
  onEdit,
  onDuplicate,
  onDelete,
  onLeaveCooking,
}: {
  record: RecipeRecord;
  route: RecipesRoute;
  go: Go;
  disabled: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onLeaveCooking: () => void;
}) {
  const { url, data: recipe } = record;
  const { plans, actions, pictures, session } = useRecipes();
  const { factor } = route;
  const [units, setUnits] = useDevice(session.webId, "units", parseUnits);
  const [kitchen, changeKitchen] = useKitchen();
  const [planning, setPlanning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copying, setCopying] = useState(false);
  const { ticked } = progressOf(kitchen, url);
  const planned = url.startsWith("local:") ? [] : plannedDays(plans, recipeSubject(url));
  const steps = methodSteps(recipe.instructions);
  const webPicture = recipe.image && !pictures.owned(recipe.image) ? recipe.image : undefined;
  const facts = [recipe.category, recipe.cuisine].filter(Boolean).join(" · ");
  const times = [
    ["Prep", formatDuration(recipe.prepTime)],
    ["Cook", formatDuration(recipe.cookTime)],
    ["Total", totalTime(recipe)],
  ].filter(([, value]) => value);
  const copyPicture = async () => {
    if (!webPicture) return;
    setCopying(true);
    try {
      const picture = await shrinkPicture(await pictures.fetchWeb(webPicture));
      actions.save(
        { ...recipe, modified: new Date() },
        {
          opened: record,
          picture,
          onSaved: () => toast.success("The picture is now in your pod"),
        },
      );
    } catch {
      toast.error(
        `${new URL(webPicture).host} doesn't let other sites copy its pictures. Save it to your device, then add it with Edit.`,
      );
    } finally {
      setCopying(false);
    }
  };
  return (
    <article className="recipes-detail">
      <div className="recipes-detail-bar">
        <RouteLink
          className="recipes-back"
          route={route}
          to={{ recipe: undefined, cook: false, factor: 1 }}
          go={go}
        >
          <ArrowLeft aria-hidden="true" />
          All recipes
        </RouteLink>
        <span className="recipes-bar-actions">
          <IconButton
            variant="ghost"
            label={recipe.favourite ? "Remove from favourites" : "Add to favourites"}
            aria-pressed={recipe.favourite ?? false}
            onClick={() => actions.favourite(url)}
            disabled={disabled}
          >
            <Heart aria-hidden="true" fill={recipe.favourite ? "currentColor" : "none"} />
          </IconButton>
          <Button variant="outline" onClick={onEdit} disabled={disabled}>
            <Pencil aria-hidden="true" />
            Edit
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton variant="outline" label="More actions">
                <Ellipsis aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => window.print()}>
                <Printer aria-hidden="true" />
                Print
              </DropdownMenuItem>
              <DropdownMenuItem disabled={disabled} onSelect={onDuplicate}>
                <Copy aria-hidden="true" />
                Duplicate
              </DropdownMenuItem>
              {webPicture && (
                <DropdownMenuItem
                  disabled={disabled || copying}
                  onSelect={() => void copyPicture()}
                >
                  <ImageDown aria-hidden="true" />
                  Save a copy of the picture to my pod
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={disabled}
                onSelect={() => setDeleting(true)}
              >
                <Trash2 aria-hidden="true" />
                Delete…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
      <header className="recipes-hero">
        <div>
          {facts && <p className="recipes-muted">{facts}</p>}
          <AppHeading>{recipe.name}</AppHeading>
          {recipe.rating !== undefined && <Stars value={recipe.rating} />}
          {recipe.description && <p className="recipes-description">{recipe.description}</p>}
          <dl className="recipes-facts">
            {times.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            {recipe.calories && (
              <div>
                <dt>Per serving</dt>
                <dd>{recipe.calories}</dd>
              </div>
            )}
          </dl>
          <div className="recipes-hero-actions">
            <Button onClick={() => go({ cook: true })}>
              <ChefHat aria-hidden="true" />
              {kitchen.progress[url]?.step ? "Carry on cooking" : "Start cooking"}
            </Button>
            <Button variant="outline" disabled={disabled} onClick={() => setPlanning(true)}>
              <CalendarPlus aria-hidden="true" />
              Plan
            </Button>
            <Button
              variant="outline"
              disabled={!recipe.ingredients.length}
              onClick={() => go({ view: "shopping", cook: false })}
            >
              <ShoppingBasket aria-hidden="true" />
              Shopping list
            </Button>
          </div>
          {planned.length > 0 && (
            <p className="recipes-muted recipes-no-print">In your meal plan: {listDays(planned)}</p>
          )}
        </div>
        <RecipeImage recipe={recipe} />
      </header>
      <div className="recipes-columns">
        <section aria-labelledby="recipe-ingredient-heading">
          <h2 id="recipe-ingredient-heading">Ingredients</h2>
          <div className="recipes-amounts">
            <Servings
              recipe={recipe}
              factor={factor}
              onChange={(next) => go({ factor: next }, { replace: true })}
            />
            <select
              aria-label="Units"
              value={units ?? ""}
              onChange={(event) => {
                const { value } = event.target;
                setUnits(() => parseUnits(value));
              }}
            >
              <option value="">Units as written</option>
              <option value="metric">Metric units</option>
              <option value="us">US units</option>
            </select>
          </div>
          {recipe.ingredients.length === 0 && (
            <p className="recipes-muted">No ingredients yet. Choose Edit to add them.</p>
          )}
          <ul className="recipes-checklist">
            {recipe.ingredients.map((ingredient, index) =>
              isHeading(ingredient) ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: positions tell repeated lines apart
                <li key={index} className="recipes-part">
                  {ingredient.trim().slice(0, -1)}
                </li>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: positions tell repeated lines apart
                <li key={index}>
                  <Checkbox
                    id={`ingredient-${index}`}
                    checked={ticked.includes(index)}
                    onCheckedChange={() =>
                      changeKitchen((current) => toggleIngredient(current, url, index))
                    }
                  />
                  <Label htmlFor={`ingredient-${index}`}>
                    {formatIngredient(ingredient, { factor, units })}
                  </Label>
                </li>
              ),
            )}
          </ul>
        </section>
        <section aria-labelledby="recipe-method-heading">
          <h2 id="recipe-method-heading">Method</h2>
          {!steps.length && (
            <p className="recipes-muted">No method yet. Choose Edit to add the steps.</p>
          )}
          <ol className="recipes-steps">
            {steps.map((step, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: positions tell repeated steps apart
              <li key={index}>
                {step.heading && <h3>{step.heading}</h3>}
                <p>{convertTemperatures(step.text, units)}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>
      <footer className="recipes-source">
        {!!recipe.keywords?.length && (
          <p className="recipes-tags recipes-no-print">
            {recipe.keywords.map((tag) => (
              <RouteLink
                key={tag}
                route={route}
                to={{ recipe: undefined, factor: 1, tag, query: "", category: "", cuisine: "" }}
                go={go}
              >
                {tag}
              </RouteLink>
            ))}
          </p>
        )}
        <p className="recipes-muted">
          {recipe.author && `Recipe by ${recipe.author}`}
          {recipe.author && recipe.url && " · "}
          {recipe.url && (
            <a href={recipe.url} rel="noopener noreferrer" target="_blank">
              {new URL(recipe.url).host.replace(/^www\./, "")}
            </a>
          )}
        </p>
      </footer>
      {route.cook && (
        <CookMode
          record={record}
          factor={factor}
          units={units}
          disabled={disabled}
          onClose={onLeaveCooking}
        />
      )}
      {planning && <PlanDialog record={record} onClose={() => setPlanning(false)} />}
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{recipe.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {planned.length > 0 &&
                `It is in your meal plan for ${listDays(planned)}. ${planned.length === 1 ? "That day" : "Those days"} will be left open. `}
              This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep recipe</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onDelete}>
              Delete recipe
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
