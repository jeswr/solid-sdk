// AUTHORED-BY GPT-6.3 Astra
import type { TrashAttempts } from "../lib/model/trash-store";
import { cacheKey } from "./offline-cache-key";
import { draftKey, readDraft, writeDraft } from "./session-draft";

/** Unfinished deletions stay in this tab. A receipt for just the final status
 * write lasts across tabs and goes with the account's cache on sign-out. */
export function trashAttempts(
  webId: string,
  active?: () => boolean,
  storageUrl = "",
): TrashAttempts {
  const key = (original: string) => draftKey(webId, `trash:${original}`);
  const receipt = (id: string) => `${cacheKey(webId, storageUrl)}\u0000trash:${id}`;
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
      if (attempt?.removed) {
        try {
          const { id, etag, deletedAt } = attempt;
          localStorage.setItem(
            receipt(id),
            JSON.stringify({ webId, storageUrl, id, etag, deletedAt }),
          );
        } catch {
          // Keep the tab's own recovery even when the device is full.
        }
      }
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
    completed(id) {
      try {
        const value = JSON.parse(localStorage.getItem(receipt(id)) ?? "null");
        if (
          value?.webId !== webId ||
          value.storageUrl !== storageUrl ||
          value.id !== id ||
          typeof value.etag !== "string" ||
          typeof value.deletedAt !== "string"
        )
          return;
        const deletedAt = new Date(value.deletedAt);
        if (Number.isFinite(+deletedAt)) return { id, etag: value.etag, deletedAt, removed: true };
      } catch {
        // An unreadable receipt cannot vouch for a deletion.
      }
    },
    forgetCompleted(id) {
      try {
        if (active?.() !== false) localStorage.removeItem(receipt(id));
      } catch {
        // A stale receipt cannot match the confirmed copy's revision.
      }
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
