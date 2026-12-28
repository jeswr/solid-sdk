// AUTHORED-BY GPT-6.3 Astra
import { isLwsGrantStorage, loadLwsPermissions } from "@/apps/home/lib/permissions/lws";
import type { PermissionsSnapshot } from "@/apps/home/lib/permissions/types";
import {
  folderScopeLabel,
  lineRole,
  placesText,
  sameAgent,
} from "@/apps/home/lib/permissions/view";
import { loadPermissions } from "@/apps/home/lib/permissions/walk";
import { discoverCaps } from "@/apps/home/state/caps";
import type { PodSession } from "@/lib/session/types";

/** A short check on request. Permissions has the full check and all the controls. */
export const SHARING_REQUESTS = 192;
const SHOWN = 4;

/** Only rules for this account. A group, an app or a public link is a different audience. */
export function directShares(snapshot: PermissionsSnapshot, webId: string, storage: string) {
  const lines = snapshot.rows
    .filter((row) => row.kind === "person" && sameAgent(row.id, webId))
    .flatMap((row) => row.lines);
  const items = lines.slice(0, SHOWN).map((line) => ({
    key: line.key,
    name: folderScopeLabel(line, storage) ?? placesText([line], storage),
    // A condition can limit what the person can do. Leave its interpretation to Permissions.
    access:
      line.conditions?.length || line.expiresAt || line.purpose
        ? "Check the details in Permissions"
        : lineRole(line),
  }));
  return {
    items,
    more: lines.length > items.length,
    partial: snapshot.truncated || snapshot.failures.length > 0,
    forbidden: snapshot.failures.some(({ reason }) => reason === "forbidden"),
  };
}
export type DirectShares = ReturnType<typeof directShares>;

/** Use the same readers as Permissions, without contacting the person or reading access history. */
export async function sharedItems(session: PodSession, webId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const found = await discoverCaps(session);
  signal.throwIfAborted();
  const options = { webId: session.webId, signal };
  if (found?.storage.protocol === "lws") {
    if (!isLwsGrantStorage(found.storage)) throw new Error("Sharing isn't available");
    const snapshot = await loadLwsPermissions({
      ...options,
      storage: found.storage,
      storageId: found.storageId,
      maxResources: 64,
    });
    return directShares(snapshot, webId, session.storageUrl);
  }
  const snapshot = await loadPermissions({
    ...options,
    fetch: session.fetch,
    storage: session.storageUrl,
    maxRequests: SHARING_REQUESTS,
    records: "skip",
  });
  return directShares(snapshot, webId, session.storageUrl);
}
