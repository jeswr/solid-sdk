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
 * A request that declares no class and names both something in the storage and something else, which
 * could only be a kind of data. No sender in the suite makes one, and an owner shown the file could
 * miss the rest, so it is never approved.
 */
export function isMixedRequest(
  entry: Pick<RequestEntry, "dataTypes" | "declaredDataTypes">,
  storage: string,
): boolean {
  const { length } = requestedResources(entry, storage);
  return length > 0 && length < entry.dataTypes.length;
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
 * Where the suite keeps what decides who the owner is and who may open their things, beside
 * `settings/`, which `isGrantableTarget` refuses: sharing groups (`groups/`, trusted by the server),
 * profiles, inboxes, what assistants may do and see, credentials, older decision records and the list
 * of connected services.
 */
const KEPT: readonly string[] = [
  "groups/",
  "profile/",
  "inbox/",
  "agent/",
  "private/pkg/",
  "wallet/",
  "access-manager/",
  "integrations/connections.json",
];
/** `.well-known/` and other server folders, and the further inboxes `inbox-1a2b3c4d/`. */
const KEPT_NAME = /^(?:\.|inbox-[0-9a-f]{8}(?:\/|$))/;

export interface Sharing {
  storage: string;
  webId: string;
  request: string;
  /** What the owner's profile links to (`linkedControls`), wherever it is kept. */
  linked: readonly string[];
}

/** Whether `target` is, is inside, or holds one of the places that control access or identity. */
export function isKeptPlace(target: string, owner: Sharing): boolean {
  const path = folded(target);
  const root = folded(owner.storage);
  const { origin } = new URL(target);
  const own = (urls: readonly string[]) =>
    urls.filter((url) => new URL(url).origin === origin).map(folded);
  // The Account ID can be a folder's own address, even the storage's: that keeps the address
  // itself, not everything below it.
  const account = own([owner.webId]);
  const folders = [
    ...KEPT.map((place) => root + place),
    ...own([new URL(".", owner.request).href]),
    ...own(owner.linked).filter((place) => !account.includes(place)),
  ].filter((place) => place !== root);
  return (
    KEPT_NAME.test(path.slice(root.length)) ||
    [...account, ...folders].some(
      (place) =>
        path === place || `${path}/` === place || (path.endsWith("/") && place.startsWith(path)),
    ) ||
    folders.some((place) => place.endsWith("/") && path.startsWith(place))
  );
}

/**
 * A resource somebody else named, or a file an app adds to it: besides `assertGrantable`, never one
 * of the places that control access or identity, or a folder that holds one.
 */
export function assertSharable(target: string, owner: Sharing): void {
  assertGrantable(target, owner.storage);
  if (isKeptPlace(target, owner))
    throw new Error(`${target} can't be shared through an access request`);
}
