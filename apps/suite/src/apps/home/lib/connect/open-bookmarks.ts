// AUTHORED-BY Claude Opus 5.6
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { type BookmarkRepository, createBookmarkRepository } from "@jeswr/solid-bookmark/pod";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import type { PodSession } from "@/lib/session/pod-session";

/** The bookmark folder, with the same owner-only checks as the Bookmarks app. */
export async function openBookmarks(
  session: PodSession,
  signal: AbortSignal,
): Promise<BookmarkRepository> {
  const { storage } = await createPodClient({
    fetch: session.fetch,
    storage: session.storageUrl,
    capabilities: createMemoryCache(),
    signal,
  });
  signal.throwIfAborted();
  return createBookmarkRepository({
    storage,
    fetch: session.fetch,
    profile: session.webId,
    collectionStorage: {
      getItem: (key) => window.localStorage.getItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value),
    },
    ...(session.mode === "demo" && {
      verifyOwnerOnly: (url: string) => verifyPrivateDemoAccess(session, url, session.webId),
    }),
  });
}
