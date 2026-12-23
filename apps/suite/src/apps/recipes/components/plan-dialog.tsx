// AUTHORED-BY Claude Opus 5.6
"use client";
import { DAYS, type RecipeRecord, recipeSubject } from "@jeswr/solid-recipe";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  toast,
} from "@jeswr/suite-ui";
import { useState } from "react";
import { HOME } from "../lib/address";
import { filterRecipes, isoDay, longDay, shortDay, totalTime, weekDays } from "../lib/recipes";
import { subjectOf } from "../lib/shopping";
import { useRecipes } from "../state/recipes-context";
import { RecipeImage } from "./recipe-image";

/** From a recipe: choose the day to cook it, today or in the two weeks from Monday. */
export function PlanDialog({ record, onClose }: { record: RecipeRecord; onClose: () => void }) {
  const { recipes, plans, actions } = useRecipes();
  const today = isoDay(new Date());
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="recipes-dialog">
        <DialogHeader>
          <DialogTitle>Which day?</DialogTitle>
          <DialogDescription>Add “{record.data.name}” to your meal plan.</DialogDescription>
        </DialogHeader>
        <ul className="recipes-days-list">
          {[0, 1].flatMap((offset) => {
            const days = weekDays(today, offset);
            const week = days[0] as string;
            const plan = plans.find((item) => item.data.name === week);
            return DAYS.flatMap((name, index) => {
              const day = days[index] as string;
              if (day < today) return [];
              const subject = plan?.data[name];
              const current = recipes.find((item) => subjectOf(item) === subject)?.data.name;
              return [
                <li key={day}>
                  <Button
                    variant="ghost"
                    disabled={!!subject && subject === subjectOf(record)}
                    onClick={() => {
                      actions.arrange(week, { [name]: recipeSubject(record.url) }, () =>
                        toast.success(`${record.data.name} is planned for ${longDay(day)}`),
                      );
                      onClose();
                    }}
                  >
                    <span>{day === today ? "Today" : shortDay(day)}</span>
                    <small>
                      {!subject
                        ? "Free"
                        : subject === subjectOf(record)
                          ? "Already planned"
                          : `Replaces ${current ?? "a deleted recipe"}`}
                    </small>
                  </Button>
                </li>,
              ];
            });
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/** From a day: find the recipe to cook. Favourites come first until the person types. */
export function RecipePicker({
  day,
  onChoose,
  onClose,
}: {
  day: string;
  onChoose: (record: RecipeRecord) => void;
  onClose: () => void;
}) {
  const { recipes } = useRecipes();
  const [query, setQuery] = useState("");
  const saved = recipes.filter((item) => subjectOf(item));
  const shown = filterRecipes(saved, { ...HOME, query, sort: "name" }).sort(
    (a, b) => Number(b.data.favourite ?? false) - Number(a.data.favourite ?? false),
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="recipes-dialog">
        <DialogHeader>
          <DialogTitle>{longDay(day)}</DialogTitle>
          <DialogDescription>Choose a recipe to cook.</DialogDescription>
        </DialogHeader>
        <Input
          type="search"
          aria-label="Search recipes"
          placeholder="Name, ingredient or tag"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const [first] = shown;
            if (event.key === "Enter" && query.trim() && first) onChoose(first);
          }}
          autoFocus
        />
        {shown.length ? (
          <ul className="recipes-picker">
            {shown.map((record) => (
              <li key={record.url}>
                <button type="button" onClick={() => onChoose(record)}>
                  <RecipeImage recipe={record.data} />
                  <span>
                    {record.data.name}
                    <small>
                      {[totalTime(record.data), record.data.category].filter(Boolean).join(" · ")}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            variant="no-results"
            title="No recipes match"
            body="Try another word, or clear the search."
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
