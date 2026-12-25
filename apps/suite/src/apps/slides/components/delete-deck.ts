// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { LeftOpen } from "../lib/data/trash";
import type { SlidesStore } from "../state/slides-store";

/** Part of a deleted presentation couldn't be made private; the person can try again. */
export function tellStillOpen(
  name: string,
  { pictures, comments }: LeftOpen,
  retry: () => Promise<LeftOpen | "back" | undefined>,
) {
  const parts = [
    ...(pictures ? [pictures === 1 ? "a picture from it" : `${pictures} pictures from it`] : []),
    ...(comments ? ["its comments"] : []),
  ];
  toast.error(
    `People “${name}” was shared with may still be able to open ${parts.join(" and ")}.`,
    {
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: "Try again",
        onClick: () =>
          void retry().then(
            (left) => {
              if (left === "back")
                toast(`“${name}” was restored. Its Share window says who can open it.`);
              else if (left) tellStillOpen(name, left, retry);
              else toast.success(`Only you can open what belongs to “${name}” now`);
            },
            () => tellStillOpen(name, { pictures, comments }, retry),
          ),
      },
    },
  );
}
/** Deletes a presentation at once, with an Undo until its file moves to Trash. */
export function deleteWithUndo(store: SlidesStore, url: string, name: string) {
  store.remove(url);
  toast.success(`Deleted “${name}”`, {
    action: {
      label: "Undo",
      onClick: () => {
        if (store.undo(url)) toast.success(`Restored “${name}”`);
        // The message stays up for as long as the pointer rests on it.
        else toast(`“${name}” is already in Trash. You can restore it from there.`);
      },
    },
    duration: 6000,
  });
}
