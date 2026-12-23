// AUTHORED-BY Claude Opus 5.6
import { checkOwnerOnlyAuto, type OwnerOnlyReason } from "@jeswr/pod-access";
import { setGrants } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, type StorageClient } from "@jeswr/storage-client";
import { type ContainerOwner, isEmptyContainer, sealPending } from "./private-container";

/** The widest group, beyond the owner, that can read something. */
export type Readers = "anyone" | "signed-in" | "others";
/** `private`: nobody but the owner can read it. `unknown`: the pod's answer proves neither. */
export type Audience =
  | { state: "private" }
  | { state: "wider"; readers: Readers }
  | { state: "unknown" };

/** A check that a pod never answers must not hold a save for ever. */
const CHECK_TIMEOUT_MS = 20_000;
/** Access is asked of the pod each time: a cached answer may be from before it changed. */
const uncached =
  ({ fetch }: ContainerOwner): typeof globalThis.fetch =>
  (input, init) =>
    fetch(input, { ...init, cache: "no-store" });
const clients = new WeakMap<typeof globalThis.fetch, Promise<StorageClient>>();
/** One storage client per session transport; one that failed to open is not kept. */
function open(owner: ContainerOwner, signal: AbortSignal): Promise<StorageClient> {
  const known = clients.get(owner.fetch);
  if (known) return known;
  const opened = createPodClient({
    fetch: uncached(owner),
    storage: owner.storageUrl,
    capabilities: createMemoryCache(),
    signal,
  }).then((pod) => pod.storage);
  clients.set(owner.fetch, opened);
  opened.catch(() => clients.delete(owner.fetch));
  return opened;
}

function readersOf(reasons: readonly OwnerOnlyReason[]): Audience {
  // Control lets its holder grant themselves Read.
  const readers = reasons.filter(
    ({ reason, modes }) =>
      reason === "non-owner" && (modes.includes("read") || modes.includes("control")),
  );
  if (readers.some(({ subject }) => subject === "public"))
    return { state: "wider", readers: "anyone" };
  if (readers.some(({ subject }) => subject === "authenticated"))
    return { state: "wider", readers: "signed-in" };
  if (readers.length) return { state: "wider", readers: "others" };
  return reasons.length && reasons.every(({ reason }) => reason === "non-owner")
    ? { state: "private" }
    : { state: "unknown" };
}

/** Who can read `url` (a container's members included), from the access rules that apply to it. */
export async function readAudience(owner: ContainerOwner, url: string): Promise<Audience> {
  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  try {
    const result = await checkOwnerOnlyAuto({
      storage: await open(owner, signal),
      url,
      ownerWebId: owner.webId,
      signal,
    });
    return result.private ? { state: "private" } : readersOf(result.reasons);
  } catch {
    return { state: "unknown" };
  }
}

/** Give the owner alone access to a container, then read back who has it. */
export async function makePrivate(owner: ContainerOwner, url: string): Promise<Audience> {
  // Whatever this reports, what the access rules say afterwards decides.
  await setGrants(
    [url],
    [
      {
        agent: { type: "webid", id: owner.webId },
        role: "manager",
        inherited: false,
        source: url,
      },
    ],
    {
      fetch: uncached(owner),
      root: owner.storageUrl,
      webId: owner.webId,
      kind: "folder",
      ownOnly: true,
      implementation: "css",
    },
  ).catch(() => {});
  return readAudience(owner, url);
}

/**
 * Seal a container this client has just created, before anything is written into it. It is
 * remembered until the seal is proven, so a page closed in between seals it next time.
 */
export async function sealCreated(owner: ContainerOwner, url: string): Promise<Audience> {
  const pending = sealPending(owner.webId);
  pending.add(url);
  const audience = await makePrivate(owner, url);
  if (audience.state === "private") pending.clear(url);
  return audience;
}

/** Whether this client created `url`, never proved its seal, and nothing is in it yet. */
export async function awaitsSeal(owner: ContainerOwner, url: string): Promise<boolean> {
  return sealPending(owner.webId).has(url) && (await isEmptyContainer(owner, url));
}
