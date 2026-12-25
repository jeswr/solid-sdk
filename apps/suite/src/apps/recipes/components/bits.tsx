// AUTHORED-BY Claude Opus 5.6
"use client";
import { formatNumber, MEALS, type Meal, parseYield, type RecipeData } from "@jeswr/solid-recipe";
import { Button, IconButton } from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight, Minus, Plus, Star } from "lucide-react";
import { useId } from "react";
import { MEAL_NAMES } from "../lib/meals";
import { isoDay, weekDays, weekLabel } from "../lib/recipes";

/** How much to make: people think in servings, so step by one of whatever the recipe yields. */
export function Servings({
  recipe,
  factor,
  onChange,
}: {
  recipe: RecipeData;
  factor: number;
  onChange: (factor: number) => void;
}) {
  const made = parseYield(recipe.recipeYield);
  const count = made ? Math.round(made.count * factor) || 1 : factor;
  const step = made ? 1 : 0.5;
  const set = (next: number) => onChange(made ? next / made.count : next);
  return (
    <fieldset className="recipes-servings">
      <legend className="sr-only">How much to make of {recipe.name}</legend>
      <IconButton
        label="Make less"
        variant="outline"
        disabled={count <= step}
        onClick={() => set(count - step)}
      >
        <Minus aria-hidden="true" />
      </IconButton>
      <output aria-live="polite">
        {made ? made.label(count) : `${formatNumber(factor)}× recipe`}
      </output>
      <IconButton
        label="Make more"
        variant="outline"
        disabled={count >= (made ? made.count * 100 : 100)}
        onClick={() => set(count + step)}
      >
        <Plus aria-hidden="true" />
      </IconButton>
    </fieldset>
  );
}

/** The web page a recipe came from, by its site's name. */
export function SourceLink({ url }: { url: string }) {
  return (
    <a href={url} rel="noopener noreferrer" target="_blank">
      {new URL(url).host.replace(/^www\./, "")}
    </a>
  );
}

export function Stars({ value }: { value: number }) {
  return (
    <span className="recipes-stars" role="img" aria-label={`Rated ${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((star) => (
        <StarShape key={star} fill={value - star + 1} />
      ))}
    </span>
  );
}
function StarShape({ fill }: { fill: number }) {
  const share = Math.max(0, Math.min(1, fill));
  return (
    <span className="recipes-star" aria-hidden="true">
      <Star />
      {share > 0 && (
        <span style={{ width: `${share * 100}%` }}>
          <Star fill="currentColor" />
        </span>
      )}
    </span>
  );
}
/** Five stars as radio buttons, with a way back to no rating. */
export function StarInput({
  value,
  onChange,
  disabled = false,
}: {
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="recipes-star-input" disabled={disabled}>
      <legend>Your rating</legend>
      <span>
        {[1, 2, 3, 4, 5].map((star) => (
          <label key={star}>
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={value !== undefined && Math.ceil(value) === star}
              onChange={() => onChange(star)}
            />
            <span className="sr-only">{star === 1 ? "1 star" : `${star} stars`}</span>
            <StarShape fill={(value ?? 0) - star + 1} />
          </label>
        ))}
      </span>
      {value !== undefined && (
        <Button variant="ghost" size="sm" onClick={() => onChange(undefined)}>
          Clear rating
        </Button>
      )}
    </fieldset>
  );
}

/** Breakfast, lunch or dinner, side by side. */
export function MealChoice({
  value,
  onChange,
  focused = false,
}: {
  value: Meal;
  onChange: (meal: Meal) => void;
  /** A dialog that opens starts at its first control, which need not be the chosen one. */
  focused?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="recipes-meal-choice">
      <legend className="sr-only">Meal</legend>
      {MEALS.map((meal) => (
        <label key={meal}>
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={meal === value}
            // biome-ignore lint/a11y/noAutofocus: a dialog has to put the focus somewhere.
            autoFocus={focused && meal === value}
            onChange={() => onChange(meal)}
          />
          {MEAL_NAMES[meal]}
        </label>
      ))}
    </fieldset>
  );
}

export function WeekNav({
  days,
  onWeek,
}: {
  days: readonly string[];
  /** The Monday to show, or undefined for this week. */
  onWeek: (monday: string | undefined) => void;
}) {
  const now = weekDays(isoDay(new Date()))[0];
  const go = (offset: number) => {
    const monday = weekDays(days[0] as string, offset)[0];
    onWeek(monday === now ? undefined : monday);
  };
  return (
    <div className="recipes-week">
      <IconButton label="Previous week" variant="ghost" onClick={() => go(-1)}>
        <ChevronLeft className="suite-rtl-mirror" aria-hidden="true" />
      </IconButton>
      <h2 aria-live="polite">{weekLabel(days)}</h2>
      <IconButton label="Next week" variant="ghost" onClick={() => go(1)}>
        <ChevronRight className="suite-rtl-mirror" aria-hidden="true" />
      </IconButton>
      {days[0] !== now && (
        <Button variant="ghost" onClick={() => onWeek(undefined)}>
          This week
        </Button>
      )}
    </div>
  );
}
