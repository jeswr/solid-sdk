// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";
import type { AccountsContextValue } from "@/shell/session/accounts-provider";
import { accountFetch } from "./account-fetch";
import { openNativePodCache, savedOnlyUntilConfirmed } from "./native-pod-cache";

/**
 * On the phone, saved reads for the shell's own pages, such as search results, where no app is
 * open. It reads only when `nativePodFetch` is used and subscribes to nothing.
 */
export function useShellPodCache(accounts: AccountsContextValue): void {
  const latest = useRef(accounts);
  latest.current = accounts;
  const openedOffline = useRef(typeof navigator !== "undefined" && !navigator.onLine);
  const { active: account, status, sessionVersion } = accounts;
  useEffect(() => {
    if (
      process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" ||
      !account ||
      account.kind === "demo" ||
      status !== "ready"
    )
      return;
    const { close } = openNativePodCache(
      {
        webId: account.webId,
        storageRoot: account.storageUrl,
        usable: () =>
          latest.current.status === "ready" &&
          latest.current.active === account &&
          latest.current.isActiveAccount(account.id, sessionVersion),
        fetch: accountFetch(latest, account),
        savedOnly: savedOnlyUntilConfirmed(openedOffline, () => latest.current, account.id),
      },
      true,
    );
    return close;
  }, [account, status, sessionVersion]);
}
