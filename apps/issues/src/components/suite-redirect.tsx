// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";

import { usePathname } from "next/navigation";
import { type ReactNode, useEffect } from "react";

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

/** Runs outside the login gate, including when Caddy serves a static export. */
export function SuiteRedirect({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const suite = process.env.NEXT_PUBLIC_SUITE_ORIGIN;
  const redirect = Boolean(suite) && pathname === "/";
  const params =
    typeof location === "undefined" ? new URLSearchParams() : new URLSearchParams(location.search);
  // An in-flight OIDC callback lands on `/` and must stay with this app.
  const callback = ["code", "state", "error", "iss"].some((key) => params.has(key));
  const go = redirect && !callback;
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
    location.replace(`${suite}/tasks/issues${query}${location.hash}`);
  }, [go, suite]);
  return go ? null : children;
}
