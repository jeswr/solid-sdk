// AUTHORED-BY Claude Opus 5.6
"use client";
/** One list from someone else's pod, kept up to date while its page is open. */
import { useEffect, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import type { SharedList } from "../lib/shared/list";
import { openSharedList, opensAtOnce, readWithAccount, SharedListError } from "../lib/shared/open";

/** How often to look for songs that are still being copied; less often while none arrive. */
const WATCH_MS = 15_000;
const WATCH_AT_MOST_MS = 5 * 60_000;
/** Without a new song for this long, they are not on their way. */
const QUIET_MS = 2 * 60_000;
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
  const [quiet, setQuiet] = useState(false);
  const latest = useRef(read);
  latest.current = read;
  const canAsk =
    session.mode === "solid" && session.grantResource && !folder.startsWith(session.storageUrl);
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
      // Signing out ended what was allowed here, so they are asked again. A list that was open
      // on this page until now has been closed to them instead.
      if ("error" in next && next.error.reason === "denied" && canAsk && !latest.current) {
        readWithAccount(session, folder, false);
        setRead({ error: new SharedListError("private") });
        return;
      }
      // A connection that comes and goes doesn't take the songs off the page.
      if (quiet && "error" in next && next.error.reason === "unreachable") return;
      setRead(next);
    };
    setRead(undefined);
    void look(false);
    const again = () => {
      if (document.visibilityState === "visible" && latest.current) void look(true);
    };
    const missing = () =>
      latest.current && "list" in latest.current
        ? latest.current.list.songs.filter(({ audio }) => !audio).length
        : 0;
    let before = 0;
    let since = Date.now();
    let wait = WATCH_MS;
    let timer: ReturnType<typeof setTimeout>;
    const watch = () => {
      const now = missing();
      if (now !== before) {
        before = now;
        since = Date.now();
        wait = WATCH_MS;
        setQuiet(false);
      } else if (now && Date.now() - since >= QUIET_MS) {
        setQuiet(true);
        wait = Math.min(wait * 2, WATCH_AT_MOST_MS);
      }
      if (now) again();
      timer = setTimeout(watch, wait);
    };
    timer = setTimeout(watch, WATCH_MS);
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    return () => {
      live = false;
      clearTimeout(timer);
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
    /** Songs without a file have not come any closer for a while. */
    quiet,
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
