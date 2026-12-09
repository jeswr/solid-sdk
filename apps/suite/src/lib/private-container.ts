// AUTHORED-BY Claude Opus 5.5
import { ensurePrivateContainerAccess, verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, type StorageClient } from "@jeswr/storage-client";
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

/**
 * One provisioning run's owner-only check. A container the run has just created is sealed
 * owner-only; one that already existed is verified and never rewritten, so a folder shared on
 * purpose keeps its collaborators but is not written to. Any uncertainty is a refusal.
 */
export function privateContainerCheck(owner: ContainerOwner, app: string) {
  let client: Promise<StorageClient> | undefined;
  async function prove(url: string, created: boolean): Promise<boolean> {
    if (owner.mode === "demo") return verifyPrivateDemoAccess(owner, url, owner.webId);
    client ??= createPodClient({
      fetch: owner.fetch,
      storage: owner.storageUrl,
      capabilities: createMemoryCache(),
    }).then((opened) => opened.storage);
    const storage = await client;
    return (await ensurePrivateContainerAccess(owner, url, { created, storage })).private;
  }
  return async (url: string, created: boolean): Promise<void> => {
    let proven = false;
    try {
      proven = await prove(url, created);
    } catch {
      // Discovery, transport or an unreadable policy: refuse below.
    }
    if (!proven) throw new PrivateContainerError(app);
  };
}
