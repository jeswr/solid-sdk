// AUTHORED-BY Claude Opus 5.5
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { createPodClient, StorageError } from "@jeswr/storage-client";
import { NS, roomContainer } from "../model";

/** The most SolidOS chats one discovery lists, so a crafted index cannot fan out without bound. */
export const MAX_SOLIDOS_CHATS = 50;
/** The class SolidOS registers its chats under (`index.ttl#this a meeting:LongChat`). */
export const LONG_CHAT = `${NS.MEETING}LongChat`;

/**
 * The room a type-index registration of a SolidOS chat names, or undefined. Registrations are
 * pod data, so untrusted: only `<folder>/index.ttl#this` inside the pod counts (no query, no
 * other document or fragment, no container registration, which would need a crawl).
 */
export function solidOsRoom(storage: string, location: string): string | undefined {
  try {
    const base = roomContainer(storage);
    const url = new URL(assertWithinPodScope(base, location));
    if (url.search || url.hash !== "#this" || !url.pathname.endsWith("/index.ttl"))
      return undefined;
    url.hash = "";
    const room = new URL("./", url).href;
    return room === base ? undefined : assertWithinPodScope(base, room);
  } catch {
    return undefined;
  }
}

/**
 * Chats SolidOS registered in the owner's type indexes (private and public), as room folders in
 * this pod, at most `MAX_SOLIDOS_CHATS`, de-duplicated, in index order. Read-only: nothing is
 * registered or written. A profile outside this storage has no index Chat can use: none.
 * `fetch` must be the pod-scoped transport that refuses redirects.
 */
export async function findSolidOsChats(
  fetch: typeof globalThis.fetch,
  storage: string,
  webId: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const client = await createPodClient({ fetch, storage, ...(signal ? { signal } : {}) });
  let locations: string[];
  try {
    const index = createTypeIndex({
      storage: client.storage,
      features: client.features,
      profile: webId,
      fetch,
    });
    locations = await index.find(LONG_CHAT, signal ? { signal } : undefined);
  } catch (error) {
    if (error instanceof StorageError && error.code === "scope") return [];
    throw error;
  }
  const rooms = new Set<string>();
  for (const location of locations) {
    const room = solidOsRoom(storage, location);
    if (room) rooms.add(room);
    if (rooms.size === MAX_SOLIDOS_CHATS) break;
  }
  return [...rooms];
}
