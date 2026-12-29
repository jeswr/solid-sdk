// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { assertWithinPodScope, normalizePodBase } from "@jeswr/guarded-fetch";
import { checkOwnerOnlyAuto, checkPresetAccess, type OwnerOnlySweep } from "@jeswr/pod-access";
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/types";
import { ModelError } from "../lib/model/errors";
import { passing } from "../lib/model/trash-store";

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
  const opening = openPodClient(session).then(({ storage }) => storage);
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
    // Servers commonly publish the root's own listing, which nothing made in it inherits.
    const ownerOnly = async (at: string, forNewMember = at !== url && at === root) =>
      (await checkOwnerOnlyAuto({ storage, url: at, ownerWebId: owner, forNewMember })).private;
    // An existing private target, the usual case, needs no answer about its existence. A check
    // before a write asks anyway, beside its own first request, so an absent target, as on the
    // first ever visit, is known after one trip. A listing's checks find their targets there.
    const asked = sweep ? undefined : exists(storage, url);
    asked?.catch(() => {});
    if ((await checkOwnerOnlyAuto({ storage, url, ownerWebId: owner, sweep })).private) return true;
    if (await (asked ?? exists(storage, url))) return await ownerOnly(url);
    const file = !url.endsWith("/");
    let parent = new URL(file ? "./" : "../", url).href;
    // Everything an absent target needs, at once; each answer is only used where it applies.
    const inherited = ownerOnly(parent);
    const preset = file
      ? checkPresetAccess({ storage, url, ownerWebId: owner, acpDialect: "detect" })
      : Promise.resolve(true);
    for (const ahead of [inherited, preset]) ahead.catch(() => {});
    if (await exists(storage, parent)) return (await preset) && (await inherited);
    while (parent !== root && !(await exists(storage, parent)))
      parent = new URL("../", parent).href;
    return await ownerOnly(parent);
  } catch {
    return false;
  }
}

/** Learn how the pod describes itself now, so that the first check does not wait for it. */
export function prepareAccess(session: AccessSession): void {
  if (session.mode !== "demo") storageOf(session).catch(() => {});
}
export async function ensurePrivateTasksAccess(
  session: AccessSession,
  target: string,
  owner: string,
  sweep?: OwnerOnlySweep,
) {
  if (!target.startsWith(new URL("tasks/.trash/", session.storageUrl).href))
    return verifyOwnerOnly(session, target, owner, sweep);
  // The access verifier collapses every inconclusive answer to false. A passing failure must
  // leave a deletion waiting, whereas a real refusal means there can be no private copy.
  let trouble: ModelError | undefined;
  const verified = await verifyOwnerOnly(
    {
      ...session,
      fetch: async (input, init) => {
        try {
          const response = await session.fetch(input, { ...init, cache: "no-store" });
          if (passing(response.status)) trouble = new ModelError(response.status, target);
          return response;
        } catch (cause) {
          trouble = new ModelError(0, target, null, { cause });
          throw cause;
        }
      },
    },
    target,
    owner,
  );
  if (!verified && trouble) throw trouble;
  return verified;
}
export const ensurePrivateIndexAccess = verifyOwnerOnly;
/** Sharing reads and writes the project's access documents, which needs a signed-in pod. */
export const supportsTasksSharing = (session: Pick<AccessSession, "mode">): boolean =>
  session.mode === "demo" || session.mode === "solid" || session.mode === "extension";
