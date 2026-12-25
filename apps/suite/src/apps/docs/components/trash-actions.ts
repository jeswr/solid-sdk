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
  for (const { url, title } of documents) {
    const name = title || "Untitled document";
    try {
      const result = await deleteDocument(url, session, name);
      if (completed(result, `Couldn't delete all of “${name}”. Open Trash to see what moved.`))
        moved.push({ url, title: name, records: result.done });
    } catch {
      toast.error(`Couldn't delete “${name}”. Try again.`);
      break;
    }
  }
  const [first] = moved;
  if (!first) return [];
  const what = moved.length === 1 ? `“${first.title}”` : `${moved.length} documents`;
  toast(`Deleted ${what}`, {
    duration: 8000,
    action: {
      label: "Undo",
      onClick: async () => {
        const restored = new Map<string, string>();
        const note = toast.loading(`Restoring ${what}…`);
        for (const { url, title, records } of moved) {
          const failure = `Couldn't restore all of “${title}”. Open Trash to get it back.`;
          try {
            const result = await restoreDocument(records, session);
            if (completed(result, failure))
              restored.set(
                url,
                result.done.find(({ entry }) => entry?.original === url)?.url ?? url,
              );
          } catch {
            toast.error(failure);
          }
        }
        toast.dismiss(note);
        if (restored.size === moved.length) toast.success(`Restored ${what}`);
        await onRestored(restored);
      },
    },
  });
  return moved.map(({ url }) => url);
}
