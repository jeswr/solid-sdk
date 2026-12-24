// AUTHORED-BY Claude Opus 5.6
// Requests for exact files or folders (sst-c88c): a request that declares no data class and whose
// target is inside the owner's storage asks for that resource and nothing else.

import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { isGrantableTarget } from "../roles/targets.js";
import { scoped } from "./http.js";
import type { RequestEntry } from "./inbox.js";

/**
 * The entry's data types that are resources in `storage`: they resolve to themselves, never through
 * the owner's Type Index. Empty for a request that declares any class, whose explicit resources
 * stay display-only (sst-03f1), and never includes an IRI outside the storage.
 */
export function requestedResources(
  entry: Pick<RequestEntry, "dataTypes" | "declaredDataTypes">,
  storage: string,
): string[] {
  if (entry.declaredDataTypes === undefined || entry.declaredDataTypes.length > 0) return [];
  return entry.dataTypes.filter((target) => isWithinPodScope(storage, target));
}

/**
 * Targets an approval may never grant: see `isGrantableTarget` (outside storage, the storage
 * root, the owner's settings, access-control and metadata documents and ambiguous encodings).
 */
export function assertGrantable(target: string, storage: string): void {
  // scoped() refuses any other origin with its own error first.
  scoped(storage, target);
  if (!isGrantableTarget(target, storage))
    throw new Error(`${target} can't be shared through an access request`);
}

/** Both sides have passed `isGrantableTarget`, or are the owner's own, so they decode. */
const folded = (url: string) =>
  decodeURIComponent(new URL(url).pathname).toUpperCase().toLowerCase();

/**
 * A resource somebody else named, or a file an app adds to it: besides `assertGrantable`, never the
 * owner's own WebID document (an editor of it could take over the account), the inbox that holds
 * the request, anything in that inbox, or a folder that holds either.
 */
export function assertSharable(
  target: string,
  owner: { storage: string; webId: string; request: string },
): void {
  assertGrantable(target, owner.storage);
  const path = folded(target);
  const inbox = folded(new URL(".", owner.request).href);
  const holds = (kept: string) =>
    path === kept || `${path}/` === kept || (path.endsWith("/") && kept.startsWith(path));
  if (
    holds(inbox) ||
    path.startsWith(inbox) ||
    (new URL(owner.webId).origin === new URL(target).origin && holds(folded(owner.webId)))
  )
    throw new Error(`${target} can't be shared through an access request`);
}
