// AUTHORED-BY Claude Opus 5.5
import { fetchRdf } from "@jeswr/fetch-rdf";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { ensurePrivateContainerAccess, verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, type StorageClient } from "@jeswr/storage-client";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { createAccountIdSet } from "./account-id-set";
import type { PodSession } from "./session/pod-session";

/** The session fields an app container check needs. `mode` must come from the trusted session. */
export type ContainerOwner = Pick<PodSession, "fetch" | "storageUrl" | "webId" | "mode">;

/** Thrown when an app container could not be proven owner-only. The message names no URL or policy. */
export class PrivateContainerError extends Error {
  constructor(app: string) {
    super(
      `Your pod could not confirm that your ${app} folder is private, so nothing was saved. Check its sharing in your pod.`,
    );
    this.name = "PrivateContainerError";
  }
}

const SEAL_PENDING_KEY = "suite.private-container.seal-pending";
/** Containers this tab created whose seal failed, by owner, for when storage is unavailable. */
const sealPendingInMemory = new Set<string>();

/**
 * Containers a run created but could not seal. They are remembered (in memory and, where
 * available, in local storage for that WebID) so a later run seals them again instead of only
 * verifying them, which would refuse for good. Cleared once the container is proven owner-only.
 */
function sealPending(webId: string) {
  // One record per account (keyed like Chat's per-account records): an account set keeps a
  // single owner per key, so a shared key would let one account's write erase another's.
  const stored = createAccountIdSet(`${SEAL_PENDING_KEY}:${JSON.stringify([webId])}`, webId, 64);
  const key = (url: string) => `${webId}\n${url}`;
  return {
    has: (url: string) => sealPendingInMemory.has(key(url)) || stored.load().has(url),
    add(url: string) {
      sealPendingInMemory.add(key(url));
      stored.save(new Set([url]));
    },
    clear(url: string) {
      sealPendingInMemory.delete(key(url));
      // Only rewrite the record when the URL was in it.
      if (stored.load().has(url)) stored.remove?.(new Set([url]));
    },
  };
}

/** True only when the container's listing reads and names no member. */
async function isEmptyContainer(owner: ContainerOwner, url: string): Promise<boolean> {
  try {
    const { dataset } = await fetchRdf(url, { fetch: refuseRedirects(owner.fetch) });
    return new Container(url, dataset, DataFactory).contains.size === 0;
  } catch {
    return false;
  }
}

/**
 * One provisioning run's owner-only check. A container the run has just created is sealed
 * owner-only; one that already existed is verified and never rewritten, so a folder shared on
 * purpose keeps its collaborators but is not written to. Any uncertainty is a refusal.
 *
 * A container whose seal failed after this client created it is remembered as seal-pending.
 * A later check seals it again, but only while its listing is still empty, so nothing anyone
 * has since stored there is re-shared or hidden by the retry.
 */
export function privateContainerCheck(owner: ContainerOwner, app: string) {
  let client: Promise<StorageClient> | undefined;
  const pending = sealPending(owner.webId);
  async function prove(url: string, created: boolean): Promise<boolean> {
    if (owner.mode === "demo") return verifyPrivateDemoAccess(owner, url, owner.webId);
    if (!client) {
      const opened = createPodClient({
        fetch: owner.fetch,
        storage: owner.storageUrl,
        capabilities: createMemoryCache(),
      }).then((pod) => pod.storage);
      client = opened;
      // A storage client that failed to open is not kept: the next check tries again.
      opened.catch(() => {
        if (client === opened) client = undefined;
      });
    }
    const opening = client;
    const storage = await opening;
    return (await ensurePrivateContainerAccess(owner, url, { created, storage })).private;
  }
  return async (url: string, created: boolean): Promise<void> => {
    const retrySeal =
      !created && owner.mode !== "demo" && pending.has(url) && (await isEmptyContainer(owner, url));
    const sealing = owner.mode !== "demo" && (created || retrySeal);
    let proven = false;
    try {
      proven = await prove(url, created || retrySeal);
    } catch {
      // Discovery, transport or an unreadable policy: refuse below.
    }
    if (proven) pending.clear(url);
    else if (sealing) pending.add(url);
    if (!proven) throw new PrivateContainerError(app);
  };
}

type Check = ReturnType<typeof privateContainerCheck>;
/**
 * How long a folder proven owner-only is trusted before a write checks it again, so a folder
 * shared later in the session stops receiving writes within this time (one check per folder
 * per window, not one per write).
 */
export const OWNER_ONLY_TRUST_MS = 5 * 60_000;
interface Proof {
  proof: Promise<void>;
  /** When the check started (Date.now()). */
  at: number;
}
interface SessionContainers {
  check: Check;
  verified: Map<string, Proof>;
}
/** Per session transport: a new sign-in (a new fetch) starts with nothing verified. */
const sessions = new WeakMap<typeof globalThis.fetch, Map<string, SessionContainers>>();

/** The container a resource (or a container) is stored in. */
function containerOf(resource: string): string {
  return new URL(resource.endsWith("/") ? ".." : ".", resource).href;
}

/**
 * Owner-only checks cached for the session. `require` runs a provisioning check every time
 * and records success; `beforeWrite` verifies (never rewrites) the container a resource is
 * written into, at most once per `OWNER_ONLY_TRUST_MS` per folder, and refuses the write when
 * it is not the owner's alone. A refusal is not cached, so a folder made private again is
 * accepted on the next write; a proof expires, so a folder shared later is refused again.
 */
export function ownerOnlyContainers(owner: ContainerOwner, app: string) {
  let byOwner = sessions.get(owner.fetch);
  if (!byOwner) {
    byOwner = new Map();
    sessions.set(owner.fetch, byOwner);
  }
  const key = `${owner.mode}\n${owner.webId}\n${owner.storageUrl}\n${app}`;
  let state = byOwner.get(key);
  if (!state) {
    state = { check: privateContainerCheck(owner, app), verified: new Map() };
    byOwner.set(key, state);
  }
  const { check, verified } = state;
  return {
    async require(url: string, created: boolean): Promise<void> {
      const at = Date.now();
      await check(url, created);
      verified.set(url, { proof: Promise.resolve(), at });
    },
    async beforeWrite(resource: string): Promise<void> {
      const container = containerOf(resource);
      let entry = verified.get(container);
      if (!entry || Date.now() - entry.at >= OWNER_ONLY_TRUST_MS) {
        const attempt: Proof = { proof: check(container, false), at: Date.now() };
        entry = attempt;
        verified.set(container, attempt);
        attempt.proof.catch(() => {
          if (verified.get(container) === attempt) verified.delete(container);
        });
      }
      await entry.proof;
    },
  };
}
