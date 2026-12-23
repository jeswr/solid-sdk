// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import type { RecentActivity } from "./recent";

/** Lets the card paint, and passing over a contact with the keyboard, before anything is read. */
const SETTLE = 250;

/**
 * Recent mail and chat with one person, or undefined until something was found. It is read after
 * the card has shown, and never reports a failure: the card is complete without it.
 */
export function useRecentActivity(
  emails: readonly string[],
  webId: string | undefined,
): RecentActivity | undefined {
  const state = usePodSessionState();
  const session = state.status === "ready" ? state.session : undefined;
  const key = JSON.stringify([emails, webId]);
  const [found, setFound] = useState<{ key: string; activity: RecentActivity }>();
  useEffect(() => {
    const [addresses, account] = JSON.parse(key) as [string[], string | null];
    if (!session || (!addresses.length && !account)) return;
    let live = true;
    const timer = setTimeout(() => {
      void import("./recent")
        .then(({ recentActivity }) =>
          recentActivity(session, { emails: addresses, webId: account ?? undefined }),
        )
        .then(
          (activity) => {
            if (live) setFound({ key, activity });
          },
          () => {},
        );
    }, SETTLE);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [session, key]);
  return found?.key === key ? found.activity : undefined;
}
/** Call when an email or message is started, so it shows on the card afterwards. */
export function useForgetRecent(): () => void {
  const state = usePodSessionState();
  const session = state.status === "ready" ? state.session : undefined;
  return () => {
    if (session)
      void import("./recent").then(
        ({ forgetRecent }) => forgetRecent(session),
        () => {},
      );
  };
}
