// AUTHORED-BY Codex
"use client";
import { useEffect, useState } from "react";
import { type ItemOwner, isOwnStorage, resolveItemOwner } from "../lib/client/ownership";
import { foreignSecondaryFetch } from "../lib/preview/foreign";
import { useDrive } from "./drive-context";

export function useItemOwner(url: string | undefined): ItemOwner | undefined {
  const {
    session: { storageUrl, webId, fetch: http, mode },
  } = useDrive();
  const [result, setResult] = useState<{
    url: string;
    storageUrl: string;
    webId: string;
    http: typeof http;
    owner: ItemOwner | undefined;
  }>();
  useEffect(() => {
    if (!url || isOwnStorage(url, storageUrl)) return;
    let live = true;
    // A foreign response picks what is read next (description link, owner WebID): keep it on
    // the resource's own origin, public HTTPS, credential-free.
    void resolveItemOwner(url, {
      storageUrl,
      webId,
      fetch: foreignSecondaryFetch({ storageUrl, mode, fetch: http }, url),
    }).then((owner) => {
      if (live) setResult({ url, storageUrl, webId, http, owner });
    });
    return () => {
      live = false;
    };
  }, [url, storageUrl, webId, http, mode]);
  if (url && isOwnStorage(url, storageUrl)) return { webId, label: "You" };
  return result?.url === url &&
    result?.storageUrl === storageUrl &&
    result?.webId === webId &&
    result?.http === http
    ? result.owner
    : undefined;
}
export function OwnerLabel({ url, fallback = "Unknown" }: { url: string; fallback?: string }) {
  return useItemOwner(url)?.label ?? fallback;
}
