// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex
"use client";

import { useEffect, useState } from "react";
import { isPartialScope, loadSharing, type SharingSnapshot } from "../lib/sharing/adapter";
import type { SharingState } from "../lib/sharing/types";
import { useDrive } from "./drive-context";
import { useResourceVersion } from "./resource";

/** One access summary for Details and copied-link confirmations. */
export function sharingSummary(state: SharingState, webId: string): string {
  if (state.link !== "none") return "Anyone with the link";
  if (state.groups?.length) return "Shared with groups";
  const others = state.people.filter((person) => person.webId !== webId);
  if (others.length) return `People you've shared with: ${others.length}`;
  return state.people.length ? "Only you" : "No one";
}
/** A folder whose contents are shared differently has no single summary; never imply privacy. */
export function accessSummary(
  snapshot: Pick<SharingSnapshot, "state" | "contentsDiffer">,
  webId: string,
): string {
  return snapshot.contentsDiffer ? "Access unknown" : sharingSummary(snapshot.state, webId);
}

export interface ItemAccess {
  readonly label: string;
  /** Everyone but the account who was given access by name; empty when that isn't known. */
  readonly people: SharingState["people"];
}
const UNKNOWN: ItemAccess = { label: "Access unknown", people: [] };

/** Recheck effective access on selection or invalidation, hiding superseded results. */
export function useItemAccess(url: string | undefined): ItemAccess {
  const {
    session: { fetch: http, storageUrl, webId },
  } = useDrive();
  const version = useResourceVersion(url);
  const [result, setResult] = useState<{
    url: string;
    http: typeof http;
    storageUrl: string;
    webId: string;
    version: number;
    access: ItemAccess;
  }>();
  useEffect(() => {
    if (!url) return;
    let live = true;
    void loadSharing({ fetch: http, storageUrl, webId }, url)
      .then((snapshot) => {
        if (live)
          setResult({
            url,
            http,
            storageUrl,
            webId,
            version,
            access: {
              label: accessSummary(snapshot, webId),
              people: snapshot.contentsDiffer
                ? []
                : snapshot.state.people.filter((person) => person.webId !== webId),
            },
          });
      })
      .catch((error: unknown) => {
        // A folder that shares its contents but not itself is shared, though not in one word.
        const access = isPartialScope(error)
          ? { ...UNKNOWN, label: "Its files and folders are shared in different ways" }
          : UNKNOWN;
        if (live) setResult({ url, http, storageUrl, webId, version, access });
      });
    return () => {
      live = false;
    };
  }, [url, http, storageUrl, webId, version]);
  return result &&
    result.url === url &&
    result.http === http &&
    result.storageUrl === storageUrl &&
    result.webId === webId &&
    result.version === version
    ? result.access
    : UNKNOWN;
}

export function useAccessLabel(url: string | undefined): string {
  return useItemAccess(url).label;
}
