// AUTHORED-BY Codex GPT-6
import { DOCS_SLUG, isDirectChild } from "@jeswr/solid-docs/layout";
import { editNamespace } from "@/lib/session/edit-scope";

function destination(url: unknown) {
  if (typeof url === "string") {
    const root = new URL("../", url);
    if (isDirectChild(url, new URL(DOCS_SLUG, root).href)) return editNamespace(root.href);
  }
  throw new Error("Couldn't identify the pod for this draft.");
}

/**
 * Older drafts have no pod in their database name. A saved reservation or promotion
 * already binds them to one. Read and claim in a single transaction, so even tabs
 * without Web Locks can never both assign a draft to different pods.
 */
export function draftOwner(database: IDBDatabase, claim?: string): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const tx = database.transaction("custom", claim ? "readwrite" : "readonly");
    const store = tx.objectStore("custom");
    const promoted = store.get("promoted");
    const creating = store.get("creating");
    const assigned = store.get("draftStorage");
    let owner: string | undefined;
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve(owner);
    assigned.onsuccess = () => {
      try {
        const choices = new Set<string>();
        if (promoted.result != null) choices.add(destination(promoted.result));
        if (creating.result != null) choices.add(destination(JSON.parse(creating.result).url));
        if (assigned.result != null) choices.add(assigned.result);
        [owner] = choices;
        if (choices.size && (choices.size > 1 || typeof owner !== "string" || !owner))
          throw new Error("Couldn't confirm the pod for this draft.");
        if (!owner && claim) {
          store.add(claim, "draftStorage");
          owner = claim;
        }
      } catch (error) {
        reject(error);
        tx.abort();
      }
    };
  });
}
