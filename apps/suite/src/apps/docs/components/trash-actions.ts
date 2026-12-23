// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { PodSession } from "@/lib/session/pod-session";
import type { BatchResult } from "../../drive/lib/operations/operations";
import { deleteDocument, restoreDocument } from "../editor/operations";

function completed<T>(result: BatchResult<T>, failure: string): boolean {
  for (const warning of result.warnings ?? []) toast.error(warning.message);
  if (result.failed.length || !result.done.length) toast.error(failure);
  return !!result.done.length && !result.failed.length && !result.warnings?.length;
}
/** Say that something slow has started, until it ends. */
async function busy<T>(message: string, work: () => Promise<T>): Promise<T> {
  const note = toast.loading(message);
  try {
    return await work();
  } finally {
    toast.dismiss(note);
  }
}
/** Both Docs entry points report the whole batch and retain its records for Undo. */
export async function trashDocumentWithUndo(
  url: string,
  session: PodSession,
  onRestored: (restoredUrl: string | undefined) => void | Promise<void>,
): Promise<boolean> {
  const result = await deleteDocument(url, session);
  if (
    !completed(
      result,
      "Couldn't move the whole document to trash. Open Drive Trash to recover any moved items.",
    )
  )
    return false;
  toast("Moved to trash", {
    duration: 8000,
    action: {
      label: "Undo",
      onClick: async () => {
        try {
          const restored = await busy("Restoring document…", () =>
            restoreDocument(result.done, session),
          );
          const complete = completed(
            restored,
            "Couldn't restore the whole document. Open Drive Trash to recover the remaining items.",
          );
          if (complete) toast.success("Restored document");
          // Restore may allocate a new name when the original URL is occupied.
          // Only a complete restore supplies a document that can be reopened.
          await onRestored(
            complete ? restored.done.find(({ entry }) => entry.original === url)?.url : undefined,
          );
        } catch {
          toast.error("Couldn't restore the document. Open Drive Trash to try again.");
        }
      },
    },
  });
  return true;
}

/** Move several documents at once. One Undo brings back every one that moved. */
export async function trashDocumentsWithUndo(
  urls: readonly string[],
  session: PodSession,
  onRestored: () => void | Promise<void>,
): Promise<string[]> {
  const moved: { url: string; records: Awaited<ReturnType<typeof deleteDocument>>["done"] }[] = [];
  for (const url of urls) {
    try {
      const result = await deleteDocument(url, session);
      if (
        completed(
          result,
          "Couldn't move every document to trash. Open Drive Trash to see what moved.",
        )
      )
        moved.push({ url, records: result.done });
    } catch {
      toast.error("Couldn't move every document to trash. The others are unchanged.");
      break;
    }
  }
  if (!moved.length) return [];
  toast(moved.length === 1 ? "Moved to trash" : `Moved ${moved.length} documents to trash`, {
    duration: 8000,
    action: {
      label: "Undo",
      onClick: async () => {
        let restored = 0;
        const note = toast.loading(
          moved.length === 1 ? "Restoring document…" : `Restoring ${moved.length} documents…`,
        );
        for (const { records } of moved) {
          try {
            if (
              completed(
                await restoreDocument(records, session),
                "Couldn't restore a whole document. Open Drive Trash to recover it.",
              )
            )
              restored++;
          } catch {
            toast.error("Couldn't restore a document. Open Drive Trash to try again.");
          }
        }
        toast.dismiss(note);
        if (restored === moved.length)
          toast.success(restored === 1 ? "Restored document" : `Restored ${restored} documents`);
        await onRestored();
      },
    },
  });
  return moved.map(({ url }) => url);
}
