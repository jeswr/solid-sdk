// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { createGuardedFetch } from "@jeswr/guarded-fetch";
import { createBitstringStatusResolver, createWebIdKeyResolver } from "@jeswr/solid-vc";
import { createWalletRepository, type WalletRepository } from "@jeswr/solid-wallet";
import { createPodClient, type StorageClient, StorageError } from "@jeswr/storage-client";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";
import type { PodSession } from "@/lib/session/pod-session";
import { sameFile, walletFile } from "../files";
export async function openWallet(session: PodSession) {
  const cache = await sessionCapabilitiesCache(session);
  const { storage } = await createPodClient({
    fetch: session.fetch,
    storage: session.storageUrl,
    capabilities: cache,
  });
  const repository = createWalletRepository({
    storage,
    fetch: session.fetch,
    webId: session.webId,
  });
  return {
    storage,
    repository,
    removeFile: (url: string) => removeFile(storage, repository, url),
  };
}
/**
 * Deletes the photo or PDF that a card used to have. The cards are read again first, because one
 * added on another device may use it too: then it stays. Fails when it can't be deleted, when a
 * card that can't be read might use it, and for anything but a file straight inside `wallet/files/`.
 */
async function removeFile(storage: StorageClient, repository: WalletRepository, url: string) {
  const file = walletFile(repository.files, url);
  if (!file) throw new TypeError("Not a file that Wallet keeps");
  // A card deleted between the list and its read can't be read either, so that is tried again.
  for (let tries = 2, unread = 1; unread; ) {
    if (!tries--) throw new Error("A card that can't be read may use this file");
    unread = 0;
    const cards = await repository.list(() => {
      ++unread;
    });
    if (cards.some((card) => sameFile(card.file, file))) return;
  }
  try {
    // Storage deletes only a version it is told. Without one this fails, and the file stays.
    const { etag } = await storage.head(file);
    await storage.delete(file, { ifMatch: etag as string });
  } catch (error) {
    if (!(error instanceof StorageError && error.code === "not-found")) throw error;
  }
}
/** Issuer/status requests use the credential-free public transport, never the pod's auth fetch. */
export function walletVerification(session: PodSession, now = new Date()) {
  const fetch =
    session.mode === "demo"
      ? session.fetch
      : createGuardedFetch({
          fetch: session.publicFetch,
          dnsLookup: null,
          maxRedirects: 0,
          maxBytes: 2_097_152,
        });
  const resolver = createWebIdKeyResolver({ fetch });
  return {
    ...resolver,
    now,
    resolveStatus: createBitstringStatusResolver({
      ...resolver,
      fetch,
      now,
      maxBodyBytes: 2_097_152,
    }),
  };
}
