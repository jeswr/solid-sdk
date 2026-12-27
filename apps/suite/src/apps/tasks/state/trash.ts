// AUTHORED-BY GPT-6.3 Astra
import type { TrashAttempts } from "../lib/model/trash-store";
import { draftKey, readDraft, writeDraft } from "./session-draft";

/** Bridge a reload between the copy PUT and the conditional write to the original.
 * No task or comment contents go into the tab's draft. Never take a URL from it. */
export function trashAttempts(webId: string, active?: () => boolean): TrashAttempts {
  const key = (original: string) => draftKey(webId, `trash:${original}`);
  return {
    read(original) {
      const { id, etag, at, removed } = readDraft(key(original));
      if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id) || !etag || !at) return;
      const deletedAt = new Date(at);
      if (Number.isFinite(+deletedAt))
        return { id, etag, deletedAt, ...(removed === "yes" && { removed: true }) };
    },
    write(original, attempt) {
      if (active?.() === false) return;
      writeDraft(
        key(original),
        attempt
          ? {
              id: attempt.id,
              etag: attempt.etag,
              at: attempt.deletedAt.toISOString(),
              ...(attempt.removed && { removed: "yes" }),
            }
          : {},
      );
    },
  };
}

export function heldForTrash(title: string, status: number): string {
  const reason =
    status === 403
      ? "You don't have access"
      : status === 507
        ? "Your storage is full"
        : status === 413
          ? "The copy is too large"
          : "Couldn't save a copy in Trash";
  return `${reason}. '${title}' hasn't been deleted.`;
}

/** A task on a different pod can't be put in this account's Trash. */
export function notInTrash(title: string | number, status: number): string {
  const reason =
    status === 403
      ? "You don't have access to a private Trash folder."
      : status === 507
        ? "Your storage is full."
        : status === 413
          ? typeof title === "number"
            ? "They're too large to keep."
            : "It's too large to keep."
          : "Your pod couldn't keep a copy.";
  const what = typeof title === "number" ? `${title} tasks aren't` : `'${title}' isn't`;
  return `${what} in Trash. ${reason} This can't be undone.`;
}
