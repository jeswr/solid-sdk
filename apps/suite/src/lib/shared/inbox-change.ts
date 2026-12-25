// AUTHORED-BY Claude Opus 5.6
/**
 * What every page needs to know about the inbox. Setting one up reads and changes access rules,
 * which `inbox-setup.ts` brings with it, so that file is loaded when somebody asks for it.
 */
import type { PodSession } from "@/lib/session/types";

const listeners = new Set<() => void>();
/** Runs `listener` when this tab has turned the inbox on or off. */
export function onInboxChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const inboxChanged = () => {
  for (const listener of listeners) listener();
};

/** Whether this account could have an inbox: the profile that names it must be in its storage. */
export function canHaveInbox(session: Pick<PodSession, "mode" | "webId" | "storageUrl">): boolean {
  return session.mode !== "demo" && session.webId.startsWith(session.storageUrl);
}
