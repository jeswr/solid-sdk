// AUTHORED-BY Claude Opus 5.6
"use client";
import { useRef } from "react";
import { useOnline } from "@/shell/lib/use-online";
import type { AccountsContextValue } from "@/shell/session/accounts-provider";

/**
 * On the phone, whether the active account has only what the device kept: there has been no network
 * since this opened, or its sign-in has not been confirmed yet. Once that is over it stays over,
 * so a sign-in that ends later does not bring old answers back.
 *
 * A session made while this holds must not go on after it. An app remembers for some minutes that
 * its folder is private; learnt from a saved answer, that must not let a later save through. So
 * the change to false has to bring a new session, with nothing remembered.
 */
export function useSavedOnly(accounts: AccountsContextValue): boolean {
  // Renders again when that changes. While the page hydrates it always says "online".
  useOnline();
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  const openedOffline = useRef(offline);
  if (!offline) openedOffline.current = false;
  const confirmed = useRef<string>(undefined);
  const { active, status } = accounts;
  if (process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" || !active || active.kind === "demo")
    return false;
  if (status === "ready" && accounts.isSignedInAccount?.(active.id) !== false)
    confirmed.current = active.id;
  return openedOffline.current || confirmed.current !== active.id;
}
