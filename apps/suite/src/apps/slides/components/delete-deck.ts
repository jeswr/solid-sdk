// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { SlidesStore } from "../state/slides-store";

/** Some of a deleted presentation's pictures couldn't be made private; the person can try again. */
export function tellStillOpen(name: string, pictures: number, retry: () => Promise<number>) {
  toast.error(
    `People “${name}” was shared with may still be able to open ${pictures === 1 ? "a picture" : `${pictures} pictures`} from it.`,
    {
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: "Try again",
        onClick: () =>
          void retry().then((left) => {
            if (left) tellStillOpen(name, left, retry);
            else toast.success(`Only you can open the pictures from “${name}” now`);
          }),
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
