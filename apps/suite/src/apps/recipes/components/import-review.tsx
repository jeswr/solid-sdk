// AUTHORED-BY Claude Opus 5.6
"use client";
import type { RecipeData } from "@jeswr/solid-recipe";
import { Button, Checkbox } from "@jeswr/suite-ui";
import { useId, useMemo, useState } from "react";
import type { Collection, ImportItem } from "../lib/import-file";
import { IMPORT_LIMITS } from "../lib/import-file";
import { knownAlready } from "../lib/import-match";

export const count = (number: number, word: string) =>
  `${number.toLocaleString()} ${word}${number === 1 ? "" : "s"}`;
const KNOWN = { box: "Already in your box", file: "Twice in this file" };

/** The recipes that couldn't be read, by name. */
export function Unread({ unread }: { unread: Collection["unread"] }) {
  if (!unread.length) return null;
  return (
    <details className="recipes-unread">
      <summary>{count(unread.length, "recipe")} couldn't be read</summary>
      <ul>
        {unread.map(({ name, problem }, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes, and names repeat
          <li key={index}>
            <strong>{name}</strong> {problem}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** What was found in the files, to choose from before anything is added. */
export function ImportReview({
  collection: { items, unread },
  box,
  taken,
  offline,
  onAdd,
  onBack,
}: {
  collection: Collection;
  box: readonly RecipeData[];
  /** How much of the box's room is used. */
  taken: number;
  offline: boolean;
  onAdd: (items: ImportItem[]) => void;
  onBack: () => void;
}) {
  const id = useId();
  // The box can change while this is open; what was ticked stays as it was.
  // biome-ignore lint/correctness/useExhaustiveDependencies: compared once, when the files were read
  const known = useMemo(
    () =>
      knownAlready(
        items.map(({ data }) => data),
        box,
      ),
    [items],
  );
  const [chosen, setChosen] = useState(
    () => new Set(items.keys().filter((index) => !known[index])),
  );
  const inBox = known.filter((where) => where === "box").length;
  const twice = known.filter((where) => where === "file").length;
  const all = chosen.size === items.length;
  const over = taken + chosen.size - IMPORT_LIMITS.recipes;
  const toggle = (index: number) =>
    setChosen((before) => {
      const next = new Set(before);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  return (
    <div className="recipes-review">
      {inBox + twice > 0 && (
        <p>
          Not ticked:{" "}
          {[
            inBox && `${inBox.toLocaleString()} already in your box`,
            twice &&
              `${twice.toLocaleString()} that ${twice === 1 ? "is" : "are"} in the file twice`,
          ]
            .filter(Boolean)
            .join(", and ")}
          .
        </p>
      )}
      <Unread unread={unread} />
      <div className="recipes-review-all">
        <Checkbox
          id={`${id}-all`}
          checked={all || (chosen.size > 0 && "indeterminate")}
          onCheckedChange={() => setChosen(new Set(all ? [] : items.keys()))}
        />
        <label htmlFor={`${id}-all`}>Choose all</label>
        <span role="status">{chosen.size.toLocaleString()} chosen</span>
      </div>
      <ul className="recipes-review-list" aria-label="Recipes in the file">
        {items.map(({ data, problems, picture }, index) => {
          const about = [
            KNOWN[known[index] as keyof typeof KNOWN],
            ...problems,
            count(data.ingredients.length, "ingredient"),
            picture && "Photo",
          ].filter(Boolean);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes, and names repeat
            <li key={index}>
              <Checkbox
                id={`${id}-${index}`}
                checked={chosen.has(index)}
                onCheckedChange={() => toggle(index)}
                aria-describedby={`${id}-${index}-about`}
              />
              <label htmlFor={`${id}-${index}`}>{data.name}</label>
              <small
                id={`${id}-${index}-about`}
                data-notice={!!known[index] || problems.length > 0}
              >
                {about.join(" · ")}
              </small>
            </li>
          );
        })}
      </ul>
      {over > 0 && (
        <p role="alert" className="recipes-form-error">
          A box holds {IMPORT_LIMITS.recipes.toLocaleString()} recipes. Untick{" "}
          {over.toLocaleString()} to make them fit.
        </p>
      )}
      <div className="recipes-form-footer">
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
        <Button
          disabled={offline || !chosen.size || over > 0}
          onClick={() => onAdd(items.filter((_, index) => chosen.has(index)))}
        >
          {chosen.size ? `Add ${count(chosen.size, "recipe")}` : "Add recipes"}
        </Button>
      </div>
    </div>
  );
}
