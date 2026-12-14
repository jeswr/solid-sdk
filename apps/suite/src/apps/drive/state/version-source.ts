// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * Version history for one Drive item (04-drive DRV-13): the storage's own
 * versioning service when it advertises one, else Drive's app-managed copies.
 */

import type { VersionsClient } from "@jeswr/storage-client/versions";
import { useEffect, useMemo, useState } from "react";
import type { DriveItem } from "../lib/client/client";
import { type VersionSource, versionSourceFor } from "../lib/versions";
import { useDrive } from "./drive-context";
import { discoverServerVersions } from "./versions";

type Discovery = VersionsClient | undefined;

export interface VersionSourceState {
  /** `undefined` when neither the storage nor Drive can keep versions of this item. */
  readonly source: VersionSource | undefined;
  /** Capability discovery has not finished. */
  readonly checking: boolean;
}

export function useVersionSource(item: DriveItem | undefined): VersionSourceState {
  const { client, driveRoot, session } = useDrive();
  const [found, setFound] = useState<{ session: string; value: Discovery }>();
  const { mode, fetch, storageUrl, webId } = session;
  // Discovery belongs to the account and storage, not to the session object's identity.
  const key = JSON.stringify([mode, storageUrl, webId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: key covers mode, storage and account
  useEffect(() => {
    let live = true;
    void discoverServerVersions({ mode, fetch, storageUrl, webId }).then((value) => {
      if (live) setFound({ session: key, value });
    });
    return () => {
      live = false;
    };
  }, [key, fetch]);
  const discovered = found?.session === key ? found : undefined;
  const server = discovered?.value;
  const url = item?.url;
  const kind = item?.kind;
  const source = useMemo(() => {
    if (url === undefined || kind === undefined) return undefined;
    // The service only describes resources in the signed-in storage.
    const own = url.startsWith(storageUrl);
    return versionSourceFor(
      { url, kind },
      {
        server: own ? server : undefined,
        client,
        driveRoot,
        options: { webId },
      },
    );
  }, [url, kind, server, client, driveRoot, storageUrl, webId]);
  return { source, checking: !discovered };
}
