// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";

import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useSyncExternalStore } from "react";
import { forwardableHash, isOidcCallback } from "../lib/oidc-callback";

/** The per-account key prefix under which this app remembers the open tracker. */
const PROJECT_KEY = "solid-issues:project:";

/**
 * The tracker this origin last had open, when every remembered account agrees on one
 * (int10 581-F6). The redirect runs before sign-in, so it cannot tell accounts apart.
 */
export function rememberedTracker(storage: Pick<Storage, "length" | "key" | "getItem">) {
  const trackers = new Set<string>();
  try {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(PROJECT_KEY)) continue;
      const saved: unknown = JSON.parse(storage.getItem(key) ?? "null");
      const url =
        saved && typeof saved === "object" ? (saved as { trackerUrl?: unknown }).trackerUrl : null;
      if (typeof url === "string" && /^https?:\/\//i.test(url)) trackers.add(url);
    }
  } catch {
    return undefined;
  }
  return trackers.size === 1 ? [...trackers][0] : undefined;
}

const noSubscribe = () => () => {};
/** Whether this page load is an OIDC callback; `null` while rendering on the server. */
const callbackSnapshot = () => isOidcCallback(location.search, location.hash);
const serverSnapshot = () => null;

/**
 * Sends the old app's root to the suite's Issues view, on every deploy (static exports and
 * server builds alike). The server build no longer redirects in `next.config.ts`: a server
 * redirect cannot read the tracker this origin remembered or the hash, and Next appends the whole
 * incoming query to it (sst-0dnv 581-F6, sst-qff9). Only `tracker` and a plain anchor hash
 * (`forwardableHash`) are forwarded. Runs outside the login gate.
 */
export function SuiteRedirect({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const suite = process.env.NEXT_PUBLIC_SUITE_ORIGIN;
  const redirect = Boolean(suite) && pathname === "/";
  // An in-flight OIDC callback (query or fragment) lands on `/` and must stay with this app.
  // During server rendering and hydration the answer is unknown, so nothing renders yet.
  const callback = useSyncExternalStore(noSubscribe, callbackSnapshot, serverSnapshot);
  const go = redirect && callback === false;
  useEffect(() => {
    if (!go) return;
    let stored: string | undefined;
    try {
      stored = rememberedTracker(localStorage);
    } catch {
      /* Storage may be blocked. */
    }
    const tracker = new URLSearchParams(location.search).get("tracker") ?? stored;
    const query = tracker ? `?${new URLSearchParams({ tracker })}` : "";
    location.replace(`${suite}/tasks/issues${query}${forwardableHash(location.hash)}`);
  }, [go, suite]);
  return redirect && callback !== true ? null : children;
}
