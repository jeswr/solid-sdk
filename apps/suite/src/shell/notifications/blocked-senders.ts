// AUTHORED-BY Claude Opus 5.6
import { withAbortSignal } from "@jeswr/pod-access/notify";
import { addressKey } from "../../lib/chat-blocked";

/** How long the blocked list may hold up the notifications. */
export const BLOCKED_DEADLINE_MS = 5_000;

/** Asks the list as it is now whether this person is blocked. It never rejects. */
export type BlockedSenders = () => Promise<(webId: string) => boolean>;

/**
 * The people blocked in Chat, for the tray. Chat's reader is loaded only when there is somebody to
 * check. A pod that can't be read or takes too long leaves this device's copy of the list; without
 * the reader itself, the list last read here still holds.
 */
export function createBlockedSenders(account: {
  webId: string;
  storageUrl: string;
  fetch: typeof globalThis.fetch;
}): BlockedSenders {
  let known: ReadonlySet<string> = new Set();
  let reading: Promise<void> | undefined;
  const read = async () => {
    const { loadBlockedWebIds } = await import("../../apps/chat/state/blocked-list");
    const fetch = withAbortSignal(account.fetch, AbortSignal.timeout(BLOCKED_DEADLINE_MS));
    known = new Set([...(await loadBlockedWebIds({ ...account, fetch }))].map(addressKey));
  };
  return async () => {
    // Sources that refresh together share one read.
    reading ??= read()
      .catch(() => {})
      .finally(() => {
        reading = undefined;
      });
    await reading;
    return (webId) => known.has(addressKey(webId));
  };
}
