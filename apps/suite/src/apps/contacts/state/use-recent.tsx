// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useEffect, useState } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import type { RecentActivity } from "./recent";

/** Lets the card paint, and passing over a contact with the keyboard, before anything is read. */
const SETTLE = 250;

/**
 * Read after the card has shown. Neither an earlier account nor a previous contact's late
 * answer can supply the new card.
 */
export function useRecentActivity(
  emails: readonly string[],
  webId: string | undefined,
): RecentActivity | undefined {
  const state = usePodSessionState();
  const session = state.status === "ready" ? state.session : undefined;
  const key = JSON.stringify([emails, webId]);
  const [found, setFound] = useState<{
    key: string;
    session: typeof session;
    activity: RecentActivity;
  }>();
  useEffect(() => {
    const [addresses, account] = JSON.parse(key) as [string[], string | null];
    if (!session || (!addresses.length && !account)) return;
    let live = true;
    const show = (activity: RecentActivity) => {
      if (live && session.active?.() !== false) setFound({ key, session, activity });
    };
    const timer = setTimeout(() => {
      void import("./recent")
        .then(async ({ recentActivity }) => {
          if (!live) return;
          const person = { emails: addresses, webId: account ?? undefined };
          show(await recentActivity(session, person, show));
        })
        .catch(() => {});
    }, SETTLE);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [session, key]);
  return found?.key === key && found.session === session ? found.activity : undefined;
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
