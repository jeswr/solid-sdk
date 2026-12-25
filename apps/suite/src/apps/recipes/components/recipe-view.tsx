// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  convertTemperatures,
  formatDuration,
  formatIngredient,
  isHeading,
  type RecipeRecord,
  type UnitSystem,
} from "@jeswr/solid-recipe";
import { Button, Checkbox, Label } from "@jeswr/suite-ui";
import { ChefHat } from "lucide-react";
import type { ReactNode } from "react";
import { AppHeading } from "@/shell/app-frame";
import type { RecipesRoute } from "../lib/address";
import { progressOf, toggleIngredient } from "../lib/kitchen";
import { methodSteps } from "../lib/method";
import { totalTime } from "../lib/recipes";
import { useDevice } from "../state/device";
import { useRecipeReader } from "../state/recipes-context";
import { Servings } from "./bits";
import { CookMode } from "./cook-mode";
import { RecipeImage } from "./recipe-image";
import type { Notes } from "./recipe-notes";
import { useKitchen } from "./timers";
import type { Go } from "./use-route";

const parseUnits = (stored: unknown): UnitSystem | undefined =>
  stored === "metric" || stored === "us" ? stored : undefined;

/** A recipe to read and cook from: the person's own, or someone else's. */
export function RecipeView({
  record,
  route,
  go,
  rating,
  actions,
  note,
  tags,
  source,
  hint = "",
  disabled = false,
  notes,
  cookNotes,
  onRate,
  onLeaveCooking,
}: {
  record: Pick<RecipeRecord, "url" | "data">;
  route: RecipesRoute;
  go: Go;
  rating?: ReactNode;
  /** Buttons beside "Start cooking". */
  actions?: ReactNode;
  /** Shown under the buttons. */
  note?: ReactNode;
  tags?: ReactNode;
  source?: ReactNode;
  /** How to fill in a recipe without ingredients or a method. */
  hint?: string;
  disabled?: boolean;
  /** The cook's notes, under the method. */
  notes?: ReactNode;
  /** The same notes, to write at the end of cooking. */
  cookNotes?: Notes | undefined;
  onRate?: ((rating: number | undefined) => void) | undefined;
  onLeaveCooking: () => void;
}) {
  const { url, data: recipe } = record;
  const { factor } = route;
  const { webId } = useRecipeReader();
  const [units, setUnits] = useDevice(webId, "units", parseUnits);
  const [kitchen, changeKitchen] = useKitchen();
  const { ticked } = progressOf(kitchen, url);
  const steps = methodSteps(recipe.instructions);
  const facts = [recipe.category, recipe.cuisine].filter(Boolean).join(" · ");
  const times = [
    ["Prep", formatDuration(recipe.prepTime)],
    ["Cook", formatDuration(recipe.cookTime)],
    ["Total", totalTime(recipe)],
  ].filter(([, value]) => value);
  return (
    <>
      <header className="recipes-hero">
        <div>
          {facts && <p className="recipes-muted">{facts}</p>}
          <AppHeading>
            <span dir="auto">{recipe.name}</span>
          </AppHeading>
          {rating}
          {recipe.description && (
            <p dir="auto" className="recipes-description">
              {recipe.description}
            </p>
          )}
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
            {actions}
          </div>
          {note}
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
            <p className="recipes-muted">No ingredients yet.{hint && ` ${hint} them.`}</p>
          )}
          <ul className="recipes-checklist">
            {recipe.ingredients.map((ingredient, index) =>
              isHeading(ingredient) ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: positions tell repeated lines apart
                <li dir="auto" key={index} className="recipes-part">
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
                  <Label dir="auto" htmlFor={`ingredient-${index}`}>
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
            <p className="recipes-muted">No method yet.{hint && ` ${hint} the steps.`}</p>
          )}
          <ol className="recipes-steps">
            {steps.map((step, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: positions tell repeated steps apart
              <li key={index}>
                {step.heading && <h3 dir="auto">{step.heading}</h3>}
                <p dir="auto">{convertTemperatures(step.text, units)}</p>
              </li>
            ))}
          </ol>
          {notes}
        </section>
      </div>
      <footer className="recipes-source">
        {tags}
        <p className="recipes-muted">
          {recipe.author && `Recipe by ${recipe.author}`}
          {recipe.author && source && " · "}
          {source}
        </p>
      </footer>
      {route.cook && (
        <CookMode
          record={record}
          factor={factor}
          units={units}
          disabled={disabled}
          onRate={onRate}
          notes={cookNotes}
          onClose={onLeaveCooking}
        />
      )}
    </>
  );
}
