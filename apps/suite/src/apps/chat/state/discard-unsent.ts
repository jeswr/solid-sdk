// AUTHORED-BY Claude Opus 5.5
import { createOutbox } from "@jeswr/suite-sdk/offline";
import { ChatLocalState } from "./local-state";
import { CHAT_MESSAGE_TAG, chatOutboxNamespace, formerChatOutboxNamespace } from "./outbox";

type ChatAccount = { webId: string; storageUrl: string };
type ChatQueue = ReturnType<typeof createOutbox>;

/** Run `work` on each of the account's Chat queues (today's and the former namespace). */
async function eachQueue(
  account: ChatAccount,
  idb: IDBFactory | undefined,
  work: (outbox: ChatQueue) => Promise<void> | void,
): Promise<void> {
  const namespaces = [
    chatOutboxNamespace(account.storageUrl),
    formerChatOutboxNamespace(account.storageUrl),
  ];
  for (const namespace of namespaces) {
    if (!namespace) continue;
    let outbox: ChatQueue | undefined;
    try {
      outbox = createOutbox({ webId: account.webId, namespace, ...(idb ? { idb } : {}) });
      await outbox.ready;
      await work(outbox);
    } catch {
      // No IndexedDB (or it cannot open): nothing was queued there.
    } finally {
      outbox?.close();
    }
  }
}

/**
 * How many messages an account typed in Chat and never sent from this device: queued messages
 * (both namespaces), legacy localStorage queue copies and non-empty drafts. Sign-out keeps them
 * and says how many wait (review M2). The localStorage part is kept per WebID only, so it is
 * shared by every storage of that WebID: pass `includeLocal: false` while another account of the
 * WebID is still signed in, or when another storage of it is already counted. Never rejects.
 */
export async function countUnsentChat(
  account: ChatAccount,
  idb?: IDBFactory,
  includeLocal = true,
): Promise<number> {
  let count = includeLocal ? countLocalUnsentChat(account.webId) : 0;
  await eachQueue(account, idb, (outbox) => {
    count += outbox.pending().filter((item) => item.guard?.tag === CHAT_MESSAGE_TAG).length;
  });
  return count;
}

/**
 * How many unsent messages a WebID keeps in localStorage (legacy queue copies and non-empty
 * drafts), whichever storage they were typed for. Never throws.
 */
export function countLocalUnsentChat(webId: string): number {
  return new ChatLocalState(webId).unsentCount();
}

/**
 * Delete what an account typed in Chat and never sent from this device: its queued messages
 * (Chat's own IndexedDB queue for that WebID and storage, and its former namespace), legacy
 * localStorage queue copies and drafts. The demo reset calls it, and so does the sign-out notice's
 * Discard: sign-out itself keeps unsent text and tells the person (#601 F6, F14; review M2).
 * `includeLocal: false` leaves the WebID-wide localStorage part alone (see `countUnsentChat`).
 * Never rejects.
 */
export async function discardUnsentChat(
  account: ChatAccount,
  idb?: IDBFactory,
  includeLocal = true,
): Promise<void> {
  if (includeLocal) new ChatLocalState(account.webId).discardUnsent();
  await eachQueue(account, idb, (outbox) => outbox.purge());
}
