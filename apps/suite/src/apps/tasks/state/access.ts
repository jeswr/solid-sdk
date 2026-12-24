// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { assertWithinPodScope, normalizePodBase } from "@jeswr/guarded-fetch";
import { checkOwnerOnlyAuto, checkPresetAccess, type OwnerOnlySweep } from "@jeswr/pod-access";
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, type StorageClient, StorageError } from "@jeswr/storage-client";
import type { PodSession } from "@/lib/session/pod-session";

type AccessSession = Pick<PodSession, "fetch" | "storageUrl" | "webId"> & { mode: string };

/** One storage client per session transport; a failed discovery is forgotten so it is retried. */
const clients = new WeakMap<typeof globalThis.fetch, Map<string, Promise<StorageClient>>>();
function storageOf(session: AccessSession): Promise<StorageClient> {
  let byRoot = clients.get(session.fetch);
  if (!byRoot) {
    byRoot = new Map();
    clients.set(session.fetch, byRoot);
  }
  const known = byRoot.get(session.storageUrl);
  if (known) return known;
  const opening = createPodClient({
    fetch: session.fetch,
    storage: session.storageUrl,
    capabilities: createMemoryCache(),
  }).then(({ storage }) => storage);
  byRoot.set(session.storageUrl, opening);
  opening.catch(() => byRoot.delete(session.storageUrl));
  return opening;
}

async function exists(storage: StorageClient, url: string): Promise<boolean> {
  try {
    await storage.head(url, { revalidate: true });
    return true;
  } catch (error) {
    if (error instanceof StorageError && error.status === 404) return false;
    throw error;
  }
}

/**
 * True only when `target` is the owner's alone: read from the pod's effective ACL or ACP policy,
 * never changed. A target that does not exist yet is judged by the nearest folder that does, whose
 * policy it will inherit, and by any access document already waiting for it. Every uncertainty
 * (another WebID, a URL outside the pod, a failed or unreadable policy) is a refusal.
 *
 * Checks of one observation can share a `sweep`. A check that guards a write
 * never shares one with, or takes one from, another check.
 */
async function verifyOwnerOnly(
  session: AccessSession,
  target: string,
  owner: string,
  sweep?: OwnerOnlySweep,
): Promise<boolean> {
  if (session.mode === "demo") return verifyPrivateDemoAccess(session, target, owner);
  if (owner !== session.webId || !URL.canParse(target)) return false;
  try {
    const root = normalizePodBase(session.storageUrl);
    const url = assertWithinPodScope(root, target);
    const { search, hash } = new URL(url);
    if (search || hash) return false;
    const storage = await storageOf(session);
    const ownerOnly = async (at: string, forNewMember = false) =>
      (await checkOwnerOnlyAuto({ storage, url: at, ownerWebId: owner, forNewMember })).private;
    // An existing private target, the usual case, needs no separate question about its existence.
    if ((await checkOwnerOnlyAuto({ storage, url, ownerWebId: owner, sweep })).private) return true;
    if (await exists(storage, url)) return await ownerOnly(url);
    if (
      !url.endsWith("/") &&
      (await exists(storage, new URL(".", url).href)) &&
      !(await checkPresetAccess({ storage, url, ownerWebId: owner, acpDialect: "detect" }))
    )
      return false;
    let parent = new URL(url.endsWith("/") ? "../" : "./", url).href;
    while (parent !== root && !(await exists(storage, parent)))
      parent = new URL("../", parent).href;
    // Servers commonly publish the root's own listing, which nothing made in it inherits.
    return await ownerOnly(parent, parent === root);
  } catch {
    return false;
  }
}

export const ensurePrivateTasksAccess = verifyOwnerOnly;
export const ensurePrivateIndexAccess = verifyOwnerOnly;
/** Sharing reads and writes the project's access documents, which needs a signed-in pod. */
export const supportsTasksSharing = (session: Pick<AccessSession, "mode">): boolean =>
  session.mode === "demo" || session.mode === "solid" || session.mode === "extension";
