// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { PodSession } from "@/lib/session/pod-session";
import type { BatchResult } from "../../drive/lib/operations/operations";
import { hold } from "../../drive/state/leaving";
import { deleteDocument, restoreDocument } from "../editor/operations";
import { DocumentReplacedError } from "../lib/model/incarnation";

/** The list can already show the result while Drive still has parts to move. */
async function moving<T>(run: () => Promise<T>) {
  hold(1);
  try {
    return await run();
  } finally {
    hold(-1);
  }
}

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
  documents: readonly {
    url: string;
    title: string;
    instanceId?: string | undefined;
    etag?: string | null;
  }[],
  session: PodSession,
  onRestored: (restored: ReadonlyMap<string, string>) => void | Promise<void>,
): Promise<string[]> {
  const active = () => session.active?.() !== false;
  if (!active()) return [];
  const moved: {
    url: string;
    title: string;
    records: Awaited<ReturnType<typeof deleteDocument>>["done"];
  }[] = [];
  const named = (gone: readonly { title: string }[]) =>
    gone.length === 1 ? `“${gone[0]?.title || "Untitled document"}”` : `${gone.length} documents`;
  let taken = false;
  const restore = async () => {
    if (taken || !active()) return;
    taken = true;
    const what = named(moved);
    const restored = new Map<string, string>();
    const note = toast.loading(`Restoring ${what}…`);
    for (const { url, title, records } of moved) {
      if (!active()) break;
      const failure = `Couldn't restore all of “${title}”. Open Trash to get it back.`;
      try {
        const result = await moving(() => restoreDocument(records, session));
        if (!active()) break;
        if (completed(result, failure))
          restored.set(url, result.done.find(({ entry }) => entry?.original === url)?.url ?? url);
      } catch {
        if (active()) toast.error(failure);
      }
    }
    toast.dismiss(note);
    if (!active()) return;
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
        if (regretted || !active()) return;
        regretted = true;
        note = toast.loading(`Restoring ${named(documents)}…`);
      },
    },
  });
  for (const { url, title, instanceId, etag } of documents) {
    if (regretted || !active()) break;
    const name = title || "Untitled document";
    try {
      const expected = instanceId ?? (etag === undefined ? undefined : { etag });
      const result = await moving(() =>
        expected === undefined
          ? deleteDocument(url, session, name)
          : deleteDocument(url, session, name, expected),
      );
      if (!active()) break;
      // What did move is brought back, also when the rest of it could not be moved.
      if (
        regretted
          ? result.done.length
          : completed(result, `Couldn't delete all of “${name}”. Open Trash to see what moved.`)
      )
        moved.push({ url, title: name, records: result.done });
    } catch (error) {
      if (active())
        toast.error(
          error instanceof DocumentReplacedError
            ? `“${name}” has changed. Open it again before deleting it.`
            : `Couldn't delete “${name}”. Try again.`,
        );
      break;
    }
  }
  toast.dismiss(note);
  if (!moved.length || !active()) return [];
  if (regretted) void restore();
  else
    toast(`Deleted ${named(moved)}`, {
      duration: 8000,
      action: { label: "Undo", onClick: restore },
    });
  return moved.map(({ url }) => url);
}
