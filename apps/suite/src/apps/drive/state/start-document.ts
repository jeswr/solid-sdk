// AUTHORED-BY GPT-6.3 Astra
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";

/** A shortcut can reveal the title in its target URL. Take the destination
 * from the New menu, never from an address someone could have sent. The menu
 * can also open in a new tab, so keep the choice until the draft takes it. */
const lifetime = 5 * 60_000;
const keyOf = ({ webId, storageUrl }: PodSession, draft: string) =>
  `suite.docs.start:${JSON.stringify([webId, storageUrl, draft])}`;
// Drive and Docs each open their own session object. When the device is full, a same-tab
// navigation can still carry the choice through sessionStorage.
const stores = [() => localStorage, () => sessionStorage];

/** False when the choice could not be kept for the page that opens. */
export function startInFolder(
  session: PodSession,
  draft: string,
  folder: string,
  sameTab = true,
): boolean {
  if (session.active?.() === false) return false;
  const key = keyOf(session, draft);
  const choice = JSON.stringify([Date.now() + lifetime, encodeRef(folder)]);
  for (const store of sameTab ? stores : stores.slice(0, 1))
    try {
      store().setItem(key, choice);
      // The person may open the context menu without following the link.
      setTimeout(() => {
        try {
          if (store().getItem(key) === choice) store().removeItem(key);
        } catch {
          // Still time-limited on read, and removed with this account at sign-out.
        }
      }, lifetime);
      return true;
    } catch {
      // Try the next store.
    }
  return false;
}

/** Opening the editor can be interrupted or restarted while it opens the
 * device copy. Keep the choice until an opener has durably recorded it. */
export function pendingStartFolder(session: PodSession, draft: string) {
  return readStartFolder(session, draft, false);
}

export function takeStartFolder(session: PodSession, draft: string) {
  return readStartFolder(session, draft, true);
}

function readStartFolder(session: PodSession, draft: string, consume: boolean) {
  const key = keyOf(session, draft);
  let choice: string | null = null;
  for (const store of stores)
    try {
      choice = store().getItem(key);
      if (!choice) continue;
      if (consume) store().removeItem(key);
      break;
    } catch {
      // A disabled store carries no authority to add a document.
    }
  if (!choice || session.active?.() === false) return;
  try {
    const saved: unknown = JSON.parse(choice);
    if (
      Array.isArray(saved) &&
      typeof saved[0] === "number" &&
      saved[0] > Date.now() &&
      typeof saved[1] === "string"
    )
      return saved[1] as string;
  } catch {
    // Ignore an unreadable choice.
  }
}
