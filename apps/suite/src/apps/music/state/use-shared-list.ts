// AUTHORED-BY Claude Opus 5.6
"use client";
/** One list from someone else's pod, kept up to date while its page is open. */
import { useEffect, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import type { SharedList } from "../lib/shared/list";
import {
  openSharedList,
  opensAtOnce,
  readWithAccount,
  SharedListError,
  sourceOf,
} from "../lib/shared/open";

/** How often to look for songs that are still being copied. */
const WATCH_MS = 15_000;
type Read = { list: SharedList } | { error: SharedListError };
const asError = (error: unknown) =>
  error instanceof SharedListError ? error : new SharedListError("unreachable");

/**
 * It is read without the person's sign-in first. Another server is asked only after they choose
 * to open it, and their account is used only after they agree to that.
 */
export function useSharedList(session: PodSession, folder: string) {
  const [asked, setAsked] = useState(() => opensAtOnce(folder, session));
  const [read, setRead] = useState<Read>();
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(read);
  latest.current = read;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another attempt reads again
  useEffect(() => {
    if (!asked) return;
    let live = true;
    let busy = false;
    const look = async (quiet: boolean) => {
      if (busy) return;
      busy = true;
      const next: Read = await openSharedList(session, folder).then(
        (list) => ({ list }),
        (error: unknown) => ({ error: asError(error) }),
      );
      busy = false;
      if (!live) return;
      // A connection that comes and goes doesn't take the songs off the page.
      if (quiet && "error" in next && next.error.reason === "unreachable") return;
      setRead(next);
    };
    setRead(undefined);
    void look(false);
    const again = () => {
      if (document.visibilityState === "visible" && latest.current) void look(true);
    };
    const pending = () =>
      latest.current &&
      "list" in latest.current &&
      latest.current.list.songs.some(({ audio }) => !audio);
    const timer = setInterval(() => pending() && again(), WATCH_MS);
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", again);
      window.removeEventListener("online", again);
    };
  }, [session, folder, asked, attempt]);
  const grant = session.mode === "solid" ? session.grantResource : undefined;
  const retry = () => setAttempt((now) => now + 1);
  return {
    asked,
    open: () => setAsked(true),
    list: read && "list" in read ? read.list : undefined,
    reason: read && "error" in read ? read.error.reason : undefined,
    retry,
    source: () => sourceOf(session, folder),
    ...(grant
      ? {
          async withAccount() {
            const granted = await grant(folder);
            readWithAccount(session, folder, true);
            try {
              setRead({ list: await openSharedList(session, folder) });
            } catch (error) {
              // Access that didn't help is ended rather than kept.
              readWithAccount(session, folder, false);
              granted.revoke();
              setRead({ error: asError(error) });
            }
          },
        }
      : {}),
  };
}
