// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { assertWithinPodScope, isWithinPodScope, refuseRedirects } from "@jeswr/guarded-fetch";
import { checkOwnerOnlyAuto } from "@jeswr/pod-access";
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { createPodClient, StorageError } from "@jeswr/storage-client";
import { discoveryScopedFetch } from "@jeswr/storage-client/helpers";
import { DataFactory, Store } from "n3";
import { MAX_ROOM_URL_LENGTH } from "../../../../lib/chat-invitation-room";
import {
  ChatModelError,
  ChatNode,
  NS,
  RDF_TYPE,
  readRefs,
  roomContainer,
  roomIndex,
  serializeChat,
} from "../model";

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

/** Links only. Never ask these addresses during discovery or approve a whole origin or parent. */
function sharedRoom(storage: string, iri: string): string | undefined {
  if (iri.length > MAX_ROOM_URL_LENGTH || !iri.endsWith("/index.ttl#this")) return undefined;
  const room = iri.slice(0, -"index.ttl#this".length);
  try {
    if (
      new URL(room).pathname === "/" ||
      roomContainer(room) !== room ||
      isWithinPodScope(storage, room) ||
      isWithinPodScope(room, storage)
    )
      return undefined;
    return room;
  } catch {
    return undefined;
  }
}

// A pod under a path may advertise its storage description at the origin.
// Confine every subsequent request to the pod.
async function openPod(fetch: typeof globalThis.fetch, storage: string, signal?: AbortSignal) {
  const scoped = discoveryScopedFetch(storage, refuseRedirects(fetch));
  const client = await createPodClient({
    fetch: scoped.fetch,
    storage,
    ...(signal ? { signal } : {}),
  }).finally(scoped.confine);
  return { client, scoped };
}

/**
 * Chats SolidOS registered in the owner's type indexes (private and public), as room folders in
 * this pod, at most `MAX_SOLIDOS_CHATS`, de-duplicated, in index order. Read-only: nothing is
 * registered or written. A profile outside this storage has no index Chat can use: none.
 */
export async function findSolidOsChats(
  fetch: typeof globalThis.fetch,
  storage: string,
  webId: string,
  signal?: AbortSignal,
  shared?: Set<string>,
): Promise<string[]> {
  const { client, scoped } = await openPod(fetch, storage, signal);
  const indexes = new Set<string>();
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
          if (shared)
            for (const kind of ["publicTypeIndex", "privateTypeIndex"])
              for (const link of readRefs(dataset, webId, `${NS.SOLID}${kind}`))
                indexes.add(new URL(link).href.split("#")[0] as string);
          for (const { subject } of doc.dataset.match(
            null,
            DataFactory.namedNode(`${NS.SOLID}forClass`),
            DataFactory.namedNode(LONG_CHAT),
            DataFactory.defaultGraph(),
          )) {
            const registration = new ChatNode(subject, dataset, DataFactory);
            const type = `${NS.SOLID}TypeRegistration`;
            if (!doc.dataset.match(subject, DataFactory.namedNode(RDF_TYPE)).size)
              registration.types.add(type);
            // pod-type-index deliberately returns only scoped locations. Keep explicit
            // outside links from the owner's indexes separate for the consent screen.
            if (shared && indexes.has(url) && registration.types.has(type))
              for (const edge of doc.dataset.match(
                subject,
                DataFactory.namedNode(`${NS.SOLID}instance`),
                null,
                DataFactory.defaultGraph(),
              )) {
                if (edge.object.termType !== "NamedNode") continue;
                const room = sharedRoom(storage, edge.object.value);
                if (room && shared.size < MAX_SOLIDOS_CHATS) shared.add(room);
              }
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

/** Register a newly created chat privately. Never persist the reader's inferred types. */
export async function registerSolidOsChat(
  fetch: typeof globalThis.fetch,
  storage: string,
  webId: string,
  room: string,
  mode: string,
): Promise<boolean> {
  const { client, scoped } = await openPod(fetch, storage);
  const profile = webId.split("#")[0];
  const listed = new Set([new URL("settings/publicTypeIndex.ttl", storage).href]);
  const originals = new Map<string, Store>();
  const index = createTypeIndex({
    profile: webId,
    features: client.features,
    // The type index creates new private files empty and reads them back before writing.
    fetch: scoped.fetch,
    storage: {
      ...client.storage,
      async readRdf(url, options) {
        const doc = await client.storage.readRdf(url, options);
        originals.set(url, new Store([...doc.dataset]));
        for (const link of readRefs(doc.dataset, webId, `${NS.SOLID}publicTypeIndex`))
          listed.add(new URL(link).href.split("#")[0] as string);
        return doc;
      },
      async writeRdf(url, data, options) {
        const before = originals.get(url) as Store;
        const delta = new Store([...data].filter((quad) => !before.has(quad)));
        // A new link to preferences can go on the public profile. A chat address cannot.
        const pointer =
          url === profile &&
          [...delta].every((q) => q.predicate.value === `${NS.PIM}preferencesFile`);
        if (!pointer) {
          if (
            listed.has(url) ||
            readRefs(before, url, RDF_TYPE).includes(`${NS.SOLID}ListedDocument`)
          )
            throw new ChatModelError("unsafe-acl");
          const privateOnly =
            mode === "demo"
              ? await verifyPrivateDemoAccess(
                  { fetch: scoped.fetch, storageUrl: storage, webId, mode },
                  url,
                  webId,
                )
              : (
                  await checkOwnerOnlyAuto({
                    storage: client.storage,
                    url,
                    ownerWebId: webId,
                    ...options,
                  })
                ).private;
          if (!privateOnly) throw new ChatModelError("unsafe-acl");
        }
        return client.storage.patch(
          url,
          {
            kind: "raw",
            mediaType: "application/sparql-update",
            body: `INSERT DATA {\n${await serializeChat(delta, "application/n-triples")}\n}`,
          },
          options,
        );
      },
    },
  });
  return (
    (await index.register(
      LONG_CHAT,
      { instance: `${roomIndex(room)}#this` },
      { index: "private" },
    )) === undefined
  );
}
