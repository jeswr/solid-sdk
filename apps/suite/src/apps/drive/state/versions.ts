// AUTHORED-BY Claude Opus 5.5
/** Keeping a version before Drive replaces a file's content (04-drive DRV-13). */

import { createPodClient } from "@jeswr/storage-client";
import { createVersionsClient, type VersionsClient } from "@jeswr/storage-client/versions";
import type { PodSession } from "../../../lib/session/pod-session";
import { canKeepVersions, saveAppVersion } from "../lib/versions";

type Session = Pick<PodSession, "mode" | "fetch" | "storageUrl" | "webId">;

const discoveries = new WeakMap<
  typeof globalThis.fetch,
  { identity: string; value: Promise<VersionsClient | undefined> }
>();

/**
 * The storage's versioning service, once per session; `undefined` when it has
 * none, in the demo, offline or when discovery fails (retried by the next caller).
 */
export function discoverServerVersions(session: Session): Promise<VersionsClient | undefined> {
  if (session.mode === "demo" || !navigator.onLine || typeof session.fetch !== "function")
    return Promise.resolve(undefined);
  const identity = `${session.webId}\u0000${session.storageUrl}`;
  const hit = discoveries.get(session.fetch);
  if (hit?.identity === identity) return hit.value;
  const value: Promise<VersionsClient | undefined> = createPodClient({
    storage: session.storageUrl,
    fetch: session.fetch,
  }).then(
    ({ storage, features }) =>
      features.versioning.state === "available" ? createVersionsClient(storage) : undefined,
    () => {
      if (discoveries.get(session.fetch)?.value === value) discoveries.delete(session.fetch);
      return undefined;
    },
  );
  discoveries.set(session.fetch, { identity, value });
  return value;
}

/**
 * Before Drive replaces a file's content, keep the content it replaces, unless
 * the storage keeps versions itself. Failures never block the replacement.
 */
export async function keepVersionBeforeReplace(
  context: {
    readonly client: Parameters<typeof saveAppVersion>[0];
    readonly driveRoot: string | undefined;
    readonly session: Session;
  },
  url: string,
): Promise<void> {
  const { client, driveRoot, session } = context;
  if (!driveRoot || !canKeepVersions(driveRoot, url)) return;
  try {
    if (await discoverServerVersions(session)) return;
    await saveAppVersion(client, driveRoot, url, { webId: session.webId });
  } catch (error) {
    console.debug("Drive couldn't keep a version before replacing a file", error);
  }
}
