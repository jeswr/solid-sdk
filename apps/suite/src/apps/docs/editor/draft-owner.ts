// AUTHORED-BY Codex GPT-6
import { DOCS_SLUG, isDirectChild } from "@jeswr/solid-docs/layout";
import { editNamespace } from "@/lib/session/edit-scope";

export class InvalidDraftAddress extends Error {}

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
        owner = recordedOwner(promoted.result, creating.result, assigned.result);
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

export function recordedOwner(promoted: unknown, creating: unknown, assigned: unknown) {
  try {
    const choices = new Set<string>();
    if (promoted != null) choices.add(destination(promoted));
    if (creating != null) choices.add(destination(JSON.parse(String(creating)).url));
    if (assigned != null) {
      if (typeof assigned !== "string" || !/^edits-[a-f0-9]{56}$/.test(assigned))
        throw new Error("Unknown draft storage");
      choices.add(assigned);
    }
    if (choices.size > 1) throw new Error("Conflicting addresses");
    return [...choices][0];
  } catch (cause) {
    throw new InvalidDraftAddress("Couldn't confirm the pod for this draft.", { cause });
  }
}
