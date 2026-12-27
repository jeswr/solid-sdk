// AUTHORED-BY GPT-6.3 Astra
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";

/** A shortcut can reveal the title in its target URL. Take the destination
 * from the New menu, never from an address someone could have sent. The menu
 * can also open in a new tab, so keep the choice until the draft takes it. */
const lifetime = 5 * 60_000;
const keyOf = ({ webId, storageUrl }: PodSession, draft: string) =>
  `suite.docs.start:${JSON.stringify([webId, storageUrl, draft])}`;
const fallback = new WeakMap<PodSession, { key: string; choice: string }>();

export function startInFolder(session: PodSession, draft: string, folder: string) {
  const key = keyOf(session, draft);
  const choice = JSON.stringify([Date.now() + lifetime, encodeRef(folder)]);
  try {
    localStorage.setItem(key, choice);
  } catch {
    // A full store need not prevent same-tab navigation.
    fallback.set(session, { key, choice });
    return;
  }
  // The person may open the context menu without following the link.
  setTimeout(() => {
    try {
      if (localStorage.getItem(key) === choice) localStorage.removeItem(key);
    } catch {
      // Still time-limited on read, and removed with this account at sign-out.
    }
  }, lifetime);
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
  const previous = fallback.get(session);
  let choice: string | null;
  if (previous?.key === key) {
    if (consume) fallback.delete(session);
    choice = previous.choice;
  } else {
    try {
      choice = localStorage.getItem(key);
      if (consume && choice) localStorage.removeItem(key);
    } catch {
      return;
    }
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
