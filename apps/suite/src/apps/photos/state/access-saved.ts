// AUTHORED-BY Claude Opus 5.6
import type { AccessJob, Sealed } from "../lib/data/access-jobs";

/** `<prefix>[mode, webId, storageUrl]` */
export const PHOTO_ACCESS_PREFIX = "suite.photos.access.v1:";

/**
 * `prepared`: when it was kept for a write that has not settled yet. Until then only the tab that
 * makes the write may run it, for as long as that tab lives.
 */
export type SavedJob = AccessJob & { readonly prepared?: number };
export interface Saved {
  jobs: SavedJob[];
  sealed: Record<string, Sealed>;
}

/**
 * Signing out: whom photos in the trash were shared with is dropped. That one was shared
 * directly stays known, so that restoring it can say why it comes back private.
 */
export function withoutPeople(saved: Saved): void {
  for (const [ref, who] of Object.entries(saved.sealed))
    if (who.length && !who.some(({ direct }) => direct)) delete saved.sealed[ref];
    else saved.sealed[ref] = [];
}

/**
 * The same for an account whose photos were not opened since the page loaded. Unfinished changes
 * stay: without them, photos would stay open to people who were removed.
 */
export function forgetSavedPeople(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: string,
) {
  const { jobs = [], sealed = {} } = JSON.parse(storage.getItem(key) ?? "{}") as Partial<Saved>;
  const saved: Saved = { jobs, sealed };
  withoutPeople(saved);
  if (jobs.length || Object.keys(sealed).length) storage.setItem(key, JSON.stringify(saved));
  else storage.removeItem(key);
}
