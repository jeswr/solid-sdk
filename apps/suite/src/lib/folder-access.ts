// AUTHORED-BY Claude Opus 5.6
import { checkOwnerOnlyAuto, type OwnerOnlyReason } from "@jeswr/pod-access";
import { setGrants } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, type StorageClient } from "@jeswr/storage-client";
import { folderOfAccessDocument } from "./access-changes";
import { type ContainerOwner, isEmptyContainer, sealPending } from "./private-container";

/** The widest group, beyond the owner, that can read something. */
export type Readers = "anyone" | "signed-in" | "others";
/**
 * `private`: nobody but the owner can read it. `unknown`: the pod's answer proves neither, or,
 * with `failed`, the pod could not be asked, so asking again may tell.
 */
export type Audience =
  | { state: "private" }
  /** `inside`: they can read whatever is in it too, even what has access rules of its own. */
  | { state: "wider"; readers: Readers; inside?: true }
  | { state: "unknown"; failed?: true };

/** A check that a pod never answers must not hold a save for ever. */
const CHECK_TIMEOUT_MS = 20_000;
/** Access is asked of the pod each time: a cached answer may be from before it changed. */
const uncached =
  ({ fetch }: ContainerOwner, send = fetch): typeof globalThis.fetch =>
  async (input, init) => {
    const response = await send(input, { ...init, cache: "no-store" }).catch((error) => {
      failures.set(fetch, failuresOf(fetch) + 1);
      throw error;
    });
    if (UNAVAILABLE.has(response.status)) failures.set(fetch, failuresOf(fetch) + 1);
    return response;
  };
/** Answers that say the pod could not answer now, not that it will not. */
const UNAVAILABLE = new Set([408, 425, 429, 500, 502, 503, 504]);
/** How many of a session's requests here got no answer: a check that saw one is asked again. */
const failures = new WeakMap<typeof globalThis.fetch, number>();
const failuresOf = (fetch: typeof globalThis.fetch) => failures.get(fetch) ?? 0;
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

/** The audience, and the access document that decided it. */
async function inspect(
  owner: ContainerOwner,
  url: string,
): Promise<{ audience: Audience; decidedBy?: string | undefined }> {
  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  const before = failuresOf(owner.fetch);
  try {
    const result = await checkOwnerOnlyAuto({
      storage: await open(owner, signal),
      url,
      ownerWebId: owner.webId,
      // Asked as a stranger, on ACP pods: no answer to it is a failed check like any other.
      publicFetch: uncached(owner, (input, init) => globalThis.fetch(input, init)),
      signal,
    });
    const audience: Audience = result.private ? { state: "private" } : readersOf(result.reasons);
    // Under ACP the rules of a folder add to those of everything in it.
    if (audience.state === "wider" && result.detected.model === "acp") audience.inside = true;
    if (audience.state !== "unknown") return { audience, decidedBy: result.decidedBy };
  } catch {
    // Undecided: below.
  }
  const failed = signal.aborted || failuresOf(owner.fetch) !== before;
  return { audience: { state: "unknown", ...(failed ? { failed } : {}) } };
}

/** Who can read `url` (a container's members included), from the access rules that apply to it. */
export const readAudience = async (owner: ContainerOwner, url: string): Promise<Audience> =>
  (await inspect(owner, url)).audience;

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

/**
 * Seal a container this client created earlier without proving its seal, while nothing is in it.
 * One that has been given access rules of its own since is left as it is: someone chose them.
 * Resolves to undefined when there is nothing to seal.
 */
export async function resumeSeal(
  owner: ContainerOwner,
  url: string,
): Promise<Audience | undefined> {
  const pending = sealPending(owner.webId);
  if (!pending.has(url) || !(await isEmptyContainer(owner, url))) return undefined;
  const { audience, decidedBy } = await inspect(owner, url);
  if (audience.state === "unknown" && audience.failed) return audience;
  if (decidedBy && folderOfAccessDocument(decidedBy) === url) {
    pending.clear(url);
    return undefined;
  }
  return sealCreated(owner, url);
}
