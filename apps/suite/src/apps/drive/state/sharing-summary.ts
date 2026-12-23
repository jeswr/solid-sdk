// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";

/**
 * The "Shared" column's per-row sharing read (04-drive §5.5): asked for only once a row is
 * on screen, answered from a 60-second cache, and limited to a few reads at a time.
 */

import { useEffect, useState } from "react";
import { isPartialScope, loadSharing, type SharingSession } from "../lib/sharing/adapter";
import {
  type CachedLoader,
  createCachedLoader,
  SHARED_VARIES,
  sharedSnapshotLabel,
} from "../lib/view/sharing-summary";
import { useDrive } from "./drive-context";
import { useResourceVersion } from "./resource";

/** Shown when the item's access could not be read; never implies the item is private. */
export const SHARED_UNKNOWN = "Unknown";
export const SHARED_TTL = 60_000;
/** A failed read is asked again soon: one network blip should not stick for a minute. */
export const SHARED_FAILURE_TTL = 5_000;
export const SHARED_CONCURRENCY = 8;

// One cache per authenticated transport: signing in again never reuses another session's answers.
const loaders = new WeakMap<SharingSession["fetch"], CachedLoader<string>>();

function loaderFor(http: SharingSession["fetch"]): CachedLoader<string> {
  let loader = loaders.get(http);
  if (!loader) {
    loader = createCachedLoader<string>(
      (key) => {
        const [storageUrl, webId, url] = JSON.parse(key) as [string, string, string];
        return loadSharing({ fetch: http, storageUrl, webId }, url).then(
          (snapshot) => sharedSnapshotLabel(snapshot, webId),
          // A folder that gives people its contents but not itself: shared, but not in one word.
          (error: unknown) => (isPartialScope(error) ? SHARED_VARIES : SHARED_UNKNOWN),
        );
      },
      {
        ttl: SHARED_TTL,
        ttlFor: (label) => (label === SHARED_UNKNOWN ? SHARED_FAILURE_TTL : SHARED_TTL),
        concurrency: SHARED_CONCURRENCY,
      },
    );
    loaders.set(http, loader);
  }
  return loader;
}

/** The cell text once known; `undefined` while waiting or while `enabled` is false. */
export function useSharedLabel(url: string, enabled: boolean): string | undefined {
  const {
    session: { fetch: http, storageUrl, webId },
  } = useDrive();
  const version = useResourceVersion(url);
  const key = JSON.stringify([storageUrl, webId, url]);
  const [result, setResult] = useState<{
    http: typeof http;
    key: string;
    version: number;
    label: string;
  }>();
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void loaderFor(http)
      .load(key, version)
      .then((label) => {
        if (live) setResult({ http, key, version, label });
      });
    return () => {
      live = false;
    };
  }, [enabled, http, key, version]);
  if (!enabled) return undefined;
  if (result && result.http === http && result.key === key && result.version === version)
    return result.label;
  return loaderFor(http).peek(key, version)?.value;
}
