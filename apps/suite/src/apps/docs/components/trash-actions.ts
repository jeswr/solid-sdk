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

/**
 * Move documents to Trash. One Undo brings back every one that moved; `onRestored` then gets
 * their addresses, old to new, because the old one may have been taken meanwhile.
 * Returns the documents that moved whole.
 */
export async function trashDocumentsWithUndo(
  documents: readonly { url: string; title: string }[],
  session: PodSession,
  onRestored: (restored: ReadonlyMap<string, string>) => void | Promise<void>,
): Promise<string[]> {
  const moved: {
    url: string;
    title: string;
    records: Awaited<ReturnType<typeof deleteDocument>>["done"];
  }[] = [];
  const named = (gone: readonly { title: string }[]) =>
    gone.length === 1 ? `“${gone[0]?.title || "Untitled document"}”` : `${gone.length} documents`;
  const restore = async () => {
    const what = named(moved);
    const restored = new Map<string, string>();
    const note = toast.loading(`Restoring ${what}…`);
    for (const { url, title, records } of moved) {
      const failure = `Couldn't restore all of “${title}”. Open Trash to get it back.`;
      try {
        const result = await restoreDocument(records, session);
        if (completed(result, failure))
          restored.set(url, result.done.find(({ entry }) => entry?.original === url)?.url ?? url);
      } catch {
        toast.error(failure);
      }
    }
    toast.dismiss(note);
    if (restored.size === moved.length) toast.success(`Restored ${what}`);
    await onRestored(restored);
  };
  // A server can take many seconds for this. Undo doesn't wait for it: what is under way is
  // finished first, as half a move can't be taken back, and the rest isn't begun.
  let regretted = false;
  let note = toast.loading(`Deleting ${named(documents)}…`, {
    action: {
      label: "Undo",
      onClick: () => {
        regretted = true;
        note = toast.loading(`Restoring ${named(documents)}…`);
      },
    },
  });
  for (const { url, title } of documents) {
    if (regretted) break;
    const name = title || "Untitled document";
    try {
      const result = await deleteDocument(url, session, name);
      // What did move is brought back, also when the rest of it could not be moved.
      if (
        regretted
          ? result.done.length
          : completed(result, `Couldn't delete all of “${name}”. Open Trash to see what moved.`)
      )
        moved.push({ url, title: name, records: result.done });
    } catch {
      toast.error(`Couldn't delete “${name}”. Try again.`);
      break;
    }
  }
  toast.dismiss(note);
  if (!moved.length) return [];
  if (regretted) void restore();
  else
    toast(`Deleted ${named(moved)}`, {
      duration: 8000,
      action: { label: "Undo", onClick: restore },
    });
  return moved.map(({ url }) => url);
}
