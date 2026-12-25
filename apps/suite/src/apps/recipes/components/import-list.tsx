// AUTHORED-BY Claude Opus 5.6
"use client";
import type { RecipeData, RecipeRecord } from "@jeswr/solid-recipe";
import { Button, Checkbox, Label } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { addRecipes, FULL, type ImportedFile, newRecipes, withinRoom } from "../lib/import-file";
import { totalTime } from "../lib/recipes";
import { shrinkPicture } from "./shrink-picture";

export type SaveImported = (
  data: RecipeData,
  picture: Blob | undefined,
) => Promise<RecipeRecord | undefined>;

/** A file with several recipes: choose which to keep, and add them in one go. */
export function ImportList({
  file,
  box,
  room,
  offline,
  save,
  onBusy,
  onDone,
}: {
  file: ImportedFile;
  box: readonly RecipeRecord[];
  /** How many more recipes the box can hold. */
  room: number;
  offline: boolean;
  save: SaveImported;
  onBusy: (busy: boolean) => void;
  /** Hears what was added, and how many were chosen. */
  onDone: (added: RecipeRecord[], chosen: number) => void;
}) {
  const { recipes, unread } = file;
  // As it was when the file was opened: adding takes up the room.
  const [space] = useState(room);
  const [fresh] = useState(() => newRecipes(recipes, box));
  const [chosen, setChosen] = useState(() => withinRoom(fresh, space));
  const [done, setDone] = useState<number>();
  const stop = useRef(false);
  // Closing the list stops after the recipe that is being saved.
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );
  const busy = done !== undefined;
  const count = chosen.filter(Boolean).length;
  const all = count === recipes.length;
  const known = fresh.filter((isNew) => !isNew).length;
  const add = async () => {
    setDone(0);
    onBusy(true);
    stop.current = false;
    const added = await addRecipes(
      recipes.filter((_, index) => chosen[index]),
      { shrink: shrinkPicture, save, onProgress: setDone, stopped: () => stop.current },
    );
    onBusy(false);
    onDone(added, count);
  };
  return (
    <form
      className="recipes-import"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <p className="recipes-muted">
        {`${recipes.length} ${recipes.length === 1 ? "recipe" : "recipes"} in this file.`}
        {known > 0 && ` ${known === 1 ? "One is" : `${known} are`} already in your recipes.`}
        {unread > 0 && ` ${unread === 1 ? "One" : unread} couldn't be read.`}
      </p>
      {(count > space || fresh.filter(Boolean).length > space) && (
        <p role="status" className="recipes-form-error">
          {space
            ? `Your recipes have room for ${space} more.${count > space ? ` Choose ${count - space} fewer.` : ""}`
            : FULL}
        </p>
      )}
      <span className="recipes-import-all">
        <Checkbox
          id="import-all"
          disabled={busy}
          checked={all ? true : count ? "indeterminate" : false}
          onCheckedChange={() => setChosen(recipes.map(() => !all))}
        />
        <Label htmlFor="import-all">All recipes</Label>
      </span>
      <ul className="recipes-checklist recipes-import-list">
        {recipes.map(({ data }, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two recipes can have the same name
          <li key={index}>
            <Checkbox
              id={`import-${index}`}
              disabled={busy}
              checked={chosen[index] ?? false}
              onCheckedChange={(value) =>
                setChosen((current) =>
                  current.map((old, other) => (other === index ? value === true : old)),
                )
              }
            />
            <Label htmlFor={`import-${index}`}>
              {data.name}
              <small>
                {fresh[index]
                  ? [totalTime(data), data.keywords?.slice(0, 3).join(", ")]
                      .filter(Boolean)
                      .join(" · ")
                  : "Already in your recipes"}
              </small>
            </Label>
          </li>
        ))}
      </ul>
      <div className="recipes-form-footer">
        <p role="status" className="recipes-muted">
          {busy && `Adding ${Math.min(done + 1, count)} of ${count}`}
        </p>
        {busy ? (
          <Button
            variant="outline"
            onClick={() => {
              stop.current = true;
            }}
          >
            Stop
          </Button>
        ) : (
          <Button type="submit" disabled={offline || !count || count > space}>
            {count === 1 ? "Add 1 recipe" : `Add ${count} recipes`}
          </Button>
        )}
      </div>
    </form>
  );
}
