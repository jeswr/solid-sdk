// AUTHORED-BY Codex GPT-6
import { podScopedUrl } from "@jeswr/guarded-fetch";
import { DOCS_SLUG, isDirectChild } from "@jeswr/solid-docs/layout";
import { decodeRef } from "@/lib/refs";
import { editNamespace } from "@/lib/session/edit-scope";

export class InvalidDraftAddress extends Error {
  constructor(
    readonly destinations: ReadonlySet<string>,
    readonly unknownPod: boolean,
  ) {
    super("Couldn't confirm the pod for this draft.");
  }
}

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
  // Even when one field is broken, another can still identify a different pod.
  const choices = new Set<string>();
  let invalid = false;
  let unknownPod = false;
  const address = (read: () => unknown) => {
    let url: unknown;
    try {
      url = read();
      choices.add(destination(url));
    } catch {
      invalid = true;
      // A real address outside the recognised Docs layout may belong
      // to another storage, even if it is unusable as a document URL.
      if (typeof url === "string" && URL.canParse(url)) unknownPod = true;
    }
  };
  if (promoted != null) address(() => promoted);
  if (creating != null) address(() => JSON.parse(String(creating)).url);
  if (assigned != null) {
    if (typeof assigned === "string" && /^edits-[a-f0-9]{56}$/.test(assigned))
      choices.add(assigned);
    else invalid = true;
  }
  if (invalid || choices.size > 1) throw new InvalidDraftAddress(choices, unknownPod);
  return [...choices][0];
}

/** A damaged address is not permission to discard another account's or pod's work. */
export function mayDiscardDraft(webId: string, storage: string, field: (key: string) => unknown) {
  const start = field("startStorage");
  if (start !== undefined && start !== storage) return false;
  const namespace = editNamespace(storage);
  const assigned = field("draftStorage");
  try {
    const folder = field("startFolder");
    if (folder && (typeof folder !== "string" || !podScopedUrl(storage, decodeRef(folder))))
      return false;
    const stored = field("stored");
    if (stored !== undefined) {
      const copy = JSON.parse(String(stored));
      if (copy.webId !== webId || destination(copy.document.url) !== namespace) return false;
    }
    const reserved = field("allocatedUrl");
    if (reserved !== undefined && destination(JSON.parse(String(reserved))) !== namespace)
      return false;
    recordedOwner(field("promoted"), field("creating"), assigned);
    return false;
  } catch (error) {
    if (!(error instanceof InvalidDraftAddress) || error.unknownPod || error.destinations.size > 1)
      return false;
    return !error.destinations.size || error.destinations.has(namespace);
  }
}
