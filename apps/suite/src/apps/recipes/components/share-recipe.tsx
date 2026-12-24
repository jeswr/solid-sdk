// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RecipeRecord, splitNotes } from "@jeswr/solid-recipe";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { ShareDialog, wacShareCapabilities } from "@/shell/share";
import { sharedHref } from "../lib/shared-recipe";
import {
  type Access,
  isRecipePicture,
  isShared,
  type RecipeAccess,
  RecipeSharingAdapter,
} from "../lib/sharing";
import { useRecipes } from "../state/recipes-context";

/** The other recipes that show the same picture. */
const showing = (recipes: readonly RecipeRecord[], recipe: string, image: string | undefined) =>
  image
    ? recipes
        .filter(({ url, data }) => url !== recipe && data.image === image)
        .map(({ url }) => url)
    : [];

/** What goes with a shared recipe, and what doesn't. */
export function shareNotice({ url, data }: RecipeRecord, pictureInPod: boolean) {
  const { image, rating, favourite } = data;
  const personal = [
    splitNotes(data.instructions).notes.length > 0 && "your notes",
    rating !== undefined && "your rating",
    favourite && "that it's a favourite",
    "when you added and last changed it",
  ].filter(Boolean);
  return (
    <>
      <p>
        People see everything saved in the recipe, including{" "}
        {personal.length > 1
          ? `${personal.slice(0, -1).join(", ")} and ${personal.at(-1)}`
          : personal[0]}
        . Your meal plan, shopping list and cooking progress aren't shared.
      </p>
      {isRecipePicture(url, image) ? (
        <p>Its picture is shared with it.</p>
      ) : (
        pictureInPod && (
          <p>
            Its picture is kept elsewhere in your pod, so it isn't shared. To share it too, add it
            again with Edit.
          </p>
        )
      )}
    </>
  );
}

export function ShareRecipe({
  record,
  onChanged,
  onClose,
}: {
  record: RecipeRecord;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { session, actions, pictures } = useRecipes();
  const { url, data } = record;
  const { image } = data;
  // Another device may have given the picture to a second recipe, or this one a new picture.
  const refreshed = useRef<Promise<void>>(undefined);
  useEffect(() => {
    refreshed.current = actions.refresh();
  }, [actions]);
  const adapter = useMemo(
    () =>
      new RecipeSharingAdapter(session, { url, image }, async () => {
        await refreshed.current;
        return showing(actions.getSnapshot().recipes, url, image);
      }),
    [session, actions, url, image],
  );
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      url={url}
      name={data.name}
      kind="document"
      adapter={adapter}
      caps={wacShareCapabilities}
      roles={["viewer"]}
      groupSession={session}
      groupsRemoveOnly
      suiteHref={new URL(sharedHref(url), window.location.href).href}
      notice={shareNotice(record, !!image && pictures.owned(image))}
      onSaved={onChanged}
    />
  );
}

/** Who a recipe is shared with, in a few words. */
export function describeAccess({ people, groups, link }: Access): string {
  const some = [
    people.length > 0 && (people.length === 1 ? "1 person" : `${people.length} people`),
    groups.length > 0 && (groups.length === 1 ? "1 group" : `${groups.length} groups`),
  ].filter(Boolean);
  if (link) return "Anyone with the link can open this recipe.";
  return `Shared with ${some.join(" and ")}.`;
}

/**
 * Says on the recipe's page that it is shared, and puts its picture's access right with one press
 * when the two differ. Reading access never changes it.
 */
export function SharedWith({
  record,
  revision,
  disabled,
  onChecked,
}: {
  record: RecipeRecord;
  revision: number;
  disabled: boolean;
  /** Hears whether other people can open the recipe. */
  onChecked: (shared: boolean) => void;
}) {
  const { recipes, sharing } = useRecipes();
  const { url } = record;
  const { image } = record.data;
  const others = showing(recipes, url, image).join("\n");
  const [state, setState] = useState<RecipeAccess | "failed">();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const saving = url.startsWith("local:");
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of access reads it again.
  useEffect(() => {
    if (saving) return;
    let live = true;
    sharing.check({ url, image }, others ? others.split("\n") : []).then(
      (result) => {
        if (!live) return;
        setState(result);
        onChecked(!!result.access && isShared(result.access));
      },
      () => live && setState("failed"),
    );
    return () => {
      live = false;
    };
  }, [sharing, url, image, others, saving, revision, attempt, onChecked]);
  if (!state) return null;
  const again = () => {
    setFailed(false);
    setAttempt((count) => count + 1);
  };
  if (state === "failed")
    return (
      <p className="recipes-muted recipes-no-print">
        Couldn't check who can open this recipe.{" "}
        <Button variant="link" onClick={again}>
          Check again
        </Button>
      </p>
    );
  const { access, picture } = state;
  const shared = access && isShared(access);
  const change = (work: Promise<void>) =>
    void work.then(again, () => {
      setFailed(true);
      setAttempt((count) => count + 1);
    });
  return (
    <>
      {shared && <p className="recipes-muted recipes-no-print">{describeAccess(access)}</p>}
      {access && image && picture.hidden && (
        <p className="recipes-notice recipes-no-print">
          People you shared this recipe with can't see its picture.{" "}
          <Button
            variant="link"
            disabled={disabled}
            onClick={() => change(sharing.lend(image, access))}
          >
            Share the picture
          </Button>
        </p>
      )}
      {image && picture.exposed && (
        <p className="recipes-notice recipes-no-print">
          Its picture can be opened by people you haven't shared this recipe with.{" "}
          <Button
            variant="link"
            disabled={disabled}
            onClick={() =>
              change(
                sharing.read(image).then(async (readers) => {
                  const keep = [url, ...(others ? others.split("\n") : [])];
                  if (readers) await sharing.withdraw(image, readers, keep);
                }),
              )
            }
          >
            Make the picture private to match
          </Button>
        </p>
      )}
      {failed && (
        <p role="alert" className="recipes-form-error">
          Couldn't change who can see the picture. Check your connection, then try again.
        </p>
      )}
    </>
  );
}
