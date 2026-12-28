// AUTHORED-BY Claude Opus 5.6
import type { DocumentEntry } from "./model";

/** The titles last listed for one account, so the list is there at once on the next visit. */
export const DOCS_LIST_PREFIX = "suite.docs.list.v1.";
/** More than this is read from the pod each time. */
const MAX_KEPT = 1000;

type Account = { webId: string; storageUrl: string };
const keyOf = ({ webId, storageUrl }: Account) =>
  `${DOCS_LIST_PREFIX}${JSON.stringify([webId, storageUrl])}`;

function isEntry(value: unknown): value is DocumentEntry {
  const entry = value as Partial<DocumentEntry> | null;
  return (
    typeof entry?.url === "string" &&
    typeof entry.title === "string" &&
    typeof entry.name === "string" &&
    (entry.instanceId === undefined || typeof entry.instanceId === "string") &&
    (entry.etag == null || typeof entry.etag === "string") &&
    (entry.stamp === undefined || typeof entry.stamp === "string") &&
    (entry.modified === undefined || typeof entry.modified === "string")
  );
}

/** Undefined when nothing was kept; the pod is still asked, and has the last word. */
export function readListed(account: Account): DocumentEntry[] | undefined {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(keyOf(account)) ?? "null");
    return Array.isArray(value) && value.every(isEntry) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function keepListed(account: Account, entries: readonly DocumentEntry[]): void {
  try {
    const key = keyOf(account);
    if (entries.length > MAX_KEPT) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(entries));
  } catch {
    /* The list is read again next time. */
  }
}
