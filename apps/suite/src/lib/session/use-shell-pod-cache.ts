// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";
import type { AccountsContextValue } from "@/shell/session/accounts-provider";
import { accountFetch } from "./account-fetch";
import { openNativePodCache } from "./native-pod-cache";
import { useSavedOnly } from "./use-saved-only";

interface ShellCache {
  webId: string;
  storageUrl: string;
  fetch: typeof fetch;
}
let open: ShellCache | undefined;

/**
 * On the phone, saved reads for what the shell shows itself: search and notifications, which
 * outlive the apps and have pages of their own. It reads only when `shellPodFetch` is used and
 * subscribes to nothing. Returns whether there are only saved reads for now.
 */
export function useShellPodCache(accounts: AccountsContextValue): boolean {
  const latest = useRef(accounts);
  latest.current = accounts;
  const savedOnly = useSavedOnly(accounts);
  const { active: account, status, sessionVersion } = accounts;
  useEffect(() => {
    if (
      process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" ||
      !account ||
      account.kind === "demo" ||
      status !== "ready"
    )
      return;
    const { webId, storageUrl } = account;
    const { cache, close } = openNativePodCache({
      webId,
      storageRoot: storageUrl,
      usable: () =>
        latest.current.status === "ready" &&
        latest.current.active === account &&
        latest.current.isActiveAccount(account.id, sessionVersion),
      fetch: accountFetch(latest, account),
      savedOnly: () => savedOnly,
    });
    const mine: ShellCache = { webId, storageUrl, fetch: cache.fetch };
    open = mine;
    return () => {
      close();
      if (open === mine) open = undefined;
    };
  }, [account, status, sessionVersion, savedOnly]);
  return savedOnly;
}

/** The shell's fetch that keeps what it reads and answers without a network. None on the web. */
export function shellPodFetch(account: {
  webId: string;
  storageUrl: string;
}): typeof fetch | undefined {
  return open?.webId === account.webId && open.storageUrl === account.storageUrl
    ? open.fetch
    : undefined;
}
