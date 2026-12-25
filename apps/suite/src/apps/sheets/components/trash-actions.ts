// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { WorkbookService } from "../lib/contract";
import { pendingSaves } from "../lib/pending-saves";
import { shownList } from "../lib/shown-list";

/**
 * Move a spreadsheet to Trash, with an Undo. `onRestored` gets its address after an Undo: another
 * spreadsheet may have taken the old one meanwhile. Answers whether it was deleted.
 */
export async function trashWithUndo(
  service: WorkbookService,
  { container, title }: { container: string; title: string },
  onRestored: (container: string) => void,
): Promise<boolean> {
  const name = `“${title}”`;
  // Undo brings back what is on the pod, so everything typed has to be there first.
  const pending = pendingSaves.get(container, service.webId);
  await pending?.retry();
  if (pending?.dirty) {
    toast.error(`${name} has changes that aren't saved yet. Try again once they're saved.`);
    return false;
  }
  let trashed: Awaited<ReturnType<WorkbookService["trash"]>>;
  try {
    trashed = await service.trash(container, title);
  } catch {
    toast.error(`Couldn't delete ${name}. Try again.`);
    return false;
  }
  if (!trashed.whole) {
    toast.error(`Couldn't delete all of ${name}. Open Trash to see what moved.`);
    return false;
  }
  pendingSaves.drop(container, service.webId);
  shownList.drop(container);
  toast(`Deleted ${name}`, {
    duration: 8000,
    action: {
      label: "Undo",
      onClick: async () => {
        const note = toast.loading(`Restoring ${name}…`);
        const restored = await trashed.restore().catch(() => undefined);
        toast.dismiss(note);
        if (!restored) {
          toast.error(`Couldn't restore all of ${name}. Open Trash to get it back.`);
          return;
        }
        toast.success(`Restored ${name}`);
        onRestored(restored);
      },
    },
  });
  return true;
}
