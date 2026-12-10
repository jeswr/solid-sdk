// AUTHORED-BY Claude Opus 5.5
import { createOutbox } from "@jeswr/suite-sdk/offline";
import { ChatLocalState } from "./local-state";
import { chatOutboxNamespace, formerChatOutboxNamespace } from "./outbox";

/**
 * Delete what an account typed in Chat and never sent from this device: its queued messages
 * (Chat's own IndexedDB queue for that WebID and storage, and its former namespace), legacy
 * localStorage queue copies and drafts. Sign-out and the demo reset call it, so unsent private
 * text never outlives the session on a shared device (#601 F6, F14). Never rejects.
 */
export async function discardUnsentChat(
  account: { webId: string; storageUrl: string },
  idb?: IDBFactory,
): Promise<void> {
  new ChatLocalState(account.webId).discardUnsent();
  const namespaces = [
    chatOutboxNamespace(account.storageUrl),
    formerChatOutboxNamespace(account.storageUrl),
  ];
  for (const namespace of namespaces) {
    if (!namespace) continue;
    let outbox: ReturnType<typeof createOutbox> | undefined;
    try {
      outbox = createOutbox({ webId: account.webId, namespace, ...(idb ? { idb } : {}) });
      await outbox.ready;
      await outbox.purge();
    } catch {
      // No IndexedDB (or it cannot open): nothing was queued there.
    } finally {
      outbox?.close();
    }
  }
}
