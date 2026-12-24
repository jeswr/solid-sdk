// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { SlidesStore } from "../state/slides-store";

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
