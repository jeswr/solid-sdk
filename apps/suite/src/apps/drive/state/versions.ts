// AUTHORED-BY Claude Opus 5.5
/** Keeping a version before Drive replaces a file's content (04-drive DRV-13). */

import { createPodClient } from "@jeswr/storage-client";
import { createVersionsClient, type VersionsClient } from "@jeswr/storage-client/versions";
import { toast } from "@jeswr/suite-ui";
import type { PodSession } from "../../../lib/session/pod-session";
import { nameOf } from "../lib/files/paths";
import { canKeepVersions, moveHistory, purgeHistory, saveAppVersion } from "../lib/versions";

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
 * the storage keeps versions itself. Failures never block the replacement;
 * resolves `false` when a copy should have been kept and was not, so the
 * caller can tell the user.
 */
export async function keepVersionBeforeReplace(
  context: {
    readonly client: Parameters<typeof saveAppVersion>[0];
    readonly driveRoot: string | undefined;
    readonly session: Session;
  },
  url: string,
): Promise<boolean> {
  const { client, driveRoot, session } = context;
  if (!driveRoot || !canKeepVersions(driveRoot, url)) return true;
  try {
    if (await discoverServerVersions(session)) return true;
    await saveAppVersion(client, driveRoot, url, { webId: session.webId });
    return true;
  } catch (error) {
    console.debug("Drive couldn't keep a version before replacing a file", error);
    return false;
  }
}

/** What {@link keepVersionAgainst} did before a conditional replace. */
export type KeptVersion = "kept" | "lost" | "conflict";

/**
 * Before a save that replaces `url` with `If-Match: ifMatch`, keep the content it replaces,
 * read once (review dec16 M4). When that read's ETag is not `ifMatch`, the file changed
 * since it was opened: nothing is kept and the result is `"conflict"`, so the caller reports
 * the conflict instead of writing. `"lost"` means a copy should have been kept and was not;
 * the caller tells the user only once its own write has succeeded.
 */
export async function keepVersionAgainst(
  context: {
    readonly client: Parameters<typeof saveAppVersion>[0];
    readonly driveRoot: string | undefined;
    readonly session: Session;
  },
  url: string,
  ifMatch: string,
): Promise<KeptVersion> {
  const { client, driveRoot, session } = context;
  if (!driveRoot || !canKeepVersions(driveRoot, url)) return "kept";
  try {
    if (await discoverServerVersions(session)) return "kept";
    const captured = await client.readVersion(url);
    if (captured.etag !== ifMatch) return captured.etag === undefined ? "lost" : "conflict";
    await saveAppVersion(client, driveRoot, url, { webId: session.webId, captured });
    return "kept";
  } catch (error) {
    console.debug("Drive couldn't keep a version before replacing a file", error);
    return "lost";
  }
}

/** Tell the user a replaced file's previous content is not in its version history. */
export function reportVersionLost(url: string): void {
  toast.error(`Couldn't keep the previous version of ${nameOf(url)}`, {
    description: "The file was still replaced. Its version history has no copy of it.",
  });
}

type HistoryContext = {
  readonly client: Parameters<typeof moveHistory>[0];
  readonly driveRoot: string | undefined;
  readonly webId?: string | undefined;
};

/**
 * Carry app-managed history along with moved, renamed, trashed or restored
 * items. Resolves the source URLs whose history could not be moved; their old
 * history is deleted regardless, so it never attaches to a later file.
 */
export async function carryHistory(
  context: HistoryContext,
  moves: readonly { readonly from: string; readonly to: string }[],
): Promise<string[]> {
  const { client, driveRoot, webId } = context;
  if (!driveRoot) return [];
  const failed: string[] = [];
  for (const { from, to } of moves) {
    const errors = await moveHistory(client, driveRoot, from, to, { webId }).catch(
      (error: unknown) => [error],
    );
    if (errors.length) {
      console.warn("Drive couldn't move a file's version history", from, errors);
      failed.push(from);
    }
  }
  return failed;
}

/** Delete the app-managed history of deleted items; resolves the URLs that failed. */
export async function dropHistory(
  context: Omit<HistoryContext, "webId">,
  urls: readonly string[],
): Promise<string[]> {
  const { client, driveRoot } = context;
  if (!driveRoot) return [];
  const failed: string[] = [];
  for (const url of urls) {
    try {
      await purgeHistory(client, driveRoot, url);
    } catch (error) {
      console.warn("Drive couldn't delete a file's version history", url, error);
      failed.push(url);
    }
  }
  return failed;
}
