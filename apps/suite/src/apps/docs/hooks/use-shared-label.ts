// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isPartialScope, loadSharing, type SharingSession } from "../../drive/lib/sharing/adapter";
import {
  type CachedLoader,
  createCachedLoader,
  SHARED_VARIES,
  sharedSnapshotLabel,
} from "../../drive/lib/view/sharing-summary";

/** As in Drive: access that couldn't be read is never shown as private. */
export const SHARED_UNKNOWN = "Unknown";
/** What Drive writes for something only its owner can open. */
const PRIVATE = "—";
const READS_AT_ONCE = 4;
const TTL = 60_000;
const FAILURE_TTL = 5_000;

interface Labels {
  readonly loader: CachedLoader<string>;
  /** The last answer for each document, shown while a newer one is on its way. */
  readonly last: Map<string, string>;
  /** How often sharing was changed here, for each document. */
  readonly changes: Map<string, number>;
}
// One per transport: another account's answers are never shown.
const perTransport = new WeakMap<SharingSession["fetch"], Labels>();
function labelsFor({ fetch, storageUrl, webId }: SharingSession): Labels {
  let labels = perTransport.get(fetch);
  if (!labels) {
    const last = new Map<string, string>();
    const loader = createCachedLoader<string>(
      async (url) => {
        const label = await loadSharing({ fetch, storageUrl, webId }, url).then(
          (snapshot) => sharedSnapshotLabel(snapshot, webId),
          (error: unknown) => (isPartialScope(error) ? SHARED_VARIES : SHARED_UNKNOWN),
        );
        last.set(url, label);
        return label;
      },
      {
        ttl: TTL,
        ttlFor: (label) => (label === SHARED_UNKNOWN ? FAILURE_TTL : TTL),
        concurrency: READS_AT_ONCE,
      },
    );
    labels = { loader, last, changes: new Map() };
    perTransport.set(fetch, labels);
  }
  return labels;
}

const watching = new Set<() => void>();
/** Sharing was changed here: the document's label is read again wherever it shows. */
export function sharingSaved(session: SharingSession, url: string): void {
  const { changes } = labelsFor(session);
  changes.set(url, (changes.get(url) ?? 0) + 1);
  for (const notify of watching) notify();
}
const watch = (notify: () => void) => {
  watching.add(notify);
  return () => watching.delete(notify);
};

/** Who can open the document beyond its owner, in Drive's words; undefined when it is nobody. */
export function sharedWith(label: string | undefined): string | undefined {
  return label === undefined || label === PRIVATE || label === SHARED_UNKNOWN ? undefined : label;
}

/**
 * Drive's words for who a document is shared with. `enabled` once the row is on screen and the
 * list itself has loaded: a few access documents are read at a time, and none before the list.
 */
export function useSharedLabel(
  session: SharingSession,
  url: string,
  enabled: boolean,
): string | undefined {
  const labels = labelsFor(session);
  const changes = () => labels.changes.get(url) ?? 0;
  const revision = useSyncExternalStore(watch, changes, changes);
  const [, answered] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void labels.loader.load(url, revision).then(() => {
      if (live) answered((count) => count + 1);
    });
    return () => {
      live = false;
    };
  }, [labels, url, enabled, revision]);
  return labels.last.get(url);
}
