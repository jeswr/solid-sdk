// AUTHORED-BY Codex GPT-6
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/types";

const stores = [() => localStorage, () => sessionStorage];

function key({ storageUrl, webId }: PodSession, draftId: string) {
  return `suite.drive.new-document.${JSON.stringify([storageUrl, webId])}.${draftId}`;
}

/** A shortcut exposes the title and address to the folder's readers. Only Drive's New
 * action chooses a destination. A link to Docs, even one naming a real folder, cannot. */
export function startInFolder(
  session: PodSession,
  draftId: string,
  folder: string,
  sameTab = true,
) {
  if (session.active?.() === false) return false;
  const ref = encodeRef(folder);
  // Drive and Docs each open their own session object. When the device is full,
  // a same-tab navigation can still carry the choice through sessionStorage.
  for (const store of sameTab ? stores : stores.slice(0, 1))
    try {
      store().setItem(key(session, draftId), ref);
      return true;
    } catch {
      // Try the next store.
    }
  return false;
}

/** The first save holds the draft's cross-tab lock. Consume the choice only at that point. */
export function takeDestination(session: PodSession, draftId: string) {
  if ((session.canFinishSave ?? session.active)?.() === false) return;
  const name = key(session, draftId);
  for (const store of stores)
    try {
      const storage = store();
      const ref = storage.getItem(name);
      if (!ref) continue;
      storage.removeItem(name);
      return ref;
    } catch {
      // A disabled store carries no authority to add a document.
    }
}
