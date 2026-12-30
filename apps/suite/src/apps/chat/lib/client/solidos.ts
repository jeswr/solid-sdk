// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { assertWithinPodScope, refuseRedirects } from "@jeswr/guarded-fetch";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { createPodClient, StorageError } from "@jeswr/storage-client";
import { discoveryScopedFetch } from "@jeswr/storage-client/helpers";
import { DataFactory, Store } from "n3";
import { ChatNode, NS, RDF_TYPE, roomContainer } from "../model";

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
 * Use the session transport. A pod under a path may advertise its storage description
 * at the origin. Confine every subsequent request to the pod.
 */
export async function findSolidOsChats(
  fetch: typeof globalThis.fetch,
  storage: string,
  webId: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const scoped = discoveryScopedFetch(storage, refuseRedirects(fetch));
  const client = await createPodClient({
    fetch: scoped.fetch,
    storage,
    ...(signal ? { signal } : {}),
  }).finally(scoped.confine);
  let locations: string[];
  try {
    const index = createTypeIndex({
      storage: {
        ...client.storage,
        // solid-ui 5.1.0 login/login.ts:251–252 writes just instance and forClass.
        // Supply a missing type only in this reader's copy. The usual index rules
        // still check the source, scope and location, and Chat checks the actual room.
        async readRdf(url, options) {
          const doc = await client.storage.readRdf(url, options);
          const dataset = new Store([...doc.dataset]);
          for (const { subject } of doc.dataset.match(
            null,
            DataFactory.namedNode(`${NS.SOLID}forClass`),
            DataFactory.namedNode(LONG_CHAT),
            DataFactory.defaultGraph(),
          )) {
            if (!doc.dataset.match(subject, DataFactory.namedNode(RDF_TYPE)).size)
              new ChatNode(subject, dataset, DataFactory).types.add(`${NS.SOLID}TypeRegistration`);
          }
          return { ...doc, dataset };
        },
      },
      features: client.features,
      profile: webId,
      fetch: scoped.fetch,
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
