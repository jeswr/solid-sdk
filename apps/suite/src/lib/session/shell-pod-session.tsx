// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";

/** Shared shell account adapter for web and native app sessions. */
import type { GrantResourceOptions } from "@jeswr/pod-auth";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AccountsContextValue } from "@/shell/session/accounts-provider";
import { getDemoPod, resetDemoPod } from "../demo-pod/open";
import { useDateRefresh } from "../use-date-format";
import { accountFetch } from "./account-fetch";
import { coalesceReads } from "./coalesce-reads";
import { ABSENT, useSolidExtension } from "./extension-session";
import { openNativePodCache } from "./native-pod-cache";
import { noteChange } from "./pod-changes";
import { forgetPodDescription, sharePodDescription } from "./pod-client";
import { revalidated } from "./revalidate";
import type { PodSession, SessionState } from "./types";
import { useSavedOnly } from "./use-saved-only";

export const SessionContext = createContext<SessionState>({
  status: "loading",
  extension: ABSENT,
  connectExtension: async () => {},
});

/** How long a closed app's session keeps sending what the app was still saving. */
export const CLOSING_GRACE_MS = 30_000;

const publicFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, { ...revalidated(input, init), credentials: "omit" });

export function ShellPodSessionProvider({
  accounts,
  children,
}: {
  accounts: AccountsContextValue;
  children: ReactNode;
}) {
  const latest = useRef(accounts);
  latest.current = accounts;
  const account = accounts.active;
  // The extension is offered only where the shell registers its backend (a UI hint, as ever).
  const detected = useSolidExtension();
  const extension = accounts.backendKinds?.includes("extension") ? detected : ABSENT;
  const [extensionError, setExtensionError] = useState<unknown>();
  const connectExtension = useCallback(async () => {
    setExtensionError(undefined);
    try {
      await latest.current.signInWith("extension", { webId: "" });
    } catch (error) {
      if (mounted.current) setExtensionError(error);
    }
  }, []);
  const mounted = useRef(true);
  const closedAt = useRef(0);
  // Restore liveness before descendants start passive reads during Strict Mode's effect replay.
  useLayoutEffect(() => {
    mounted.current = true;
  }, []);
  // Fence requests after a real unmount. This must not be the layout effect's cleanup: React also
  // runs that while a Suspense boundary above hides this tree, and an app loading its first screen
  // at that moment would be told to sign in, with nothing to make it try again.
  useEffect(
    () => () => {
      mounted.current = false;
      closedAt.current = Date.now();
    },
    [],
  );
  const nativeCache = useRef<
    | (ReturnType<typeof openNativePodCache> & {
        version: number;
        sessionVersion: AccountsContextValue["sessionVersion"];
      })
    | undefined
  >(undefined);
  const nativeListeners = useRef(new Set<(url: string) => void>());
  const savedOnly = useSavedOnly(accounts);
  const savedOnlyNow = useRef(savedOnly);
  savedOnlyNow.current = savedOnly;
  /** Counts the sessions ended because what they learnt from saved answers no longer held. */
  const [outdated, setOutdated] = useState(0);
  const binding = useRef({ account, outdated, version: 0 });
  if (binding.current.account !== account || binding.current.outdated !== outdated)
    binding.current = { account, outdated, version: binding.current.version + 1 };
  const canGrant = accounts.grantResource !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: an outdated session ends
  const session = useMemo<PodSession | undefined>(() => {
    if (!account) return undefined;
    const version = binding.current.version;
    // An app that closes (a move to another app, now that apps switch without a page load) may
    // still finish its work: for CLOSING_GRACE_MS its session keeps sending, so a save that has
    // to read before it writes completes. After that only `init.keepalive === true` requests go
    // out, so a forgotten poll stops. Only the mount fence is relaxed. The account fence (binding
    // version, ready status, the active account and the live isActiveAccount check at this
    // session version) still runs before and after every send, and credentials come from this
    // account's own fetch, so no request goes out as, or is accepted for, another account.
    // Subscriptions, grants and `active` end with the app. The native cache stays for as long as
    // this session may send, so the phone keeps what was saved last, and nothing is sent on the
    // strength of a saved answer that no longer holds. Work that must not run after unmount fences itself (a stopped flag, say).
    //
    // A save that fails after unmount must not fail silently: nothing of the app is on screen to
    // say so. Its failure path calls `reportUnsaved` (@/shell/lib/unsaved) with what was not
    // saved and a way to try again that keeps the app's conditional write. While mounted, the app
    // shows its own error instead. "Try again" calls `resume`, which starts a new grace at the
    // person's request; the account fence still applies.
    const usable = (sending = false) =>
      (mounted.current || sending) &&
      binding.current.version === version &&
      latest.current.status === "ready" &&
      latest.current.active === account &&
      // The rendered state can lag a switch or sign-out that React has not committed yet, while
      // AccountsProvider.fetch picks credentials from live state: check the live account too.
      latest.current.isActiveAccount(account.id, accounts.sessionVersion);
    // Decided when a request starts: an answer still in flight when the app closes, or slower
    // than the grace, is not dropped after the pod already accepted the request.
    const maySend = (init?: RequestInit) =>
      mounted.current ||
      init?.keepalive === true ||
      Date.now() - closedAt.current < CLOSING_GRACE_MS;
    const sendAsAccount = accountFetch(latest, account);
    const authenticatedFetch: typeof globalThis.fetch = async (input, init) => {
      const sending = maySend(init);
      if (!usable(sending)) throw new Error("Sign in to continue");
      const response = await sendAsAccount(input, init);
      if (!usable(sending)) throw new Error("Sign in to continue");
      return response;
    };
    const send = coalesceReads((input, init) => {
      // The cache of an account left behind stays here until another replaces it, and the demo has
      // none of its own.
      const own = nativeCache.current?.version === version ? nativeCache.current : undefined;
      return (own?.cache.fetch ?? authenticatedFetch)(input, init);
    });
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const sending = maySend(init);
      if (!usable(sending)) throw new Error("Sign in to continue");
      const response = await send(input, init);
      if (!usable(sending)) throw new Error("Sign in to continue");
      return response;
    };
    sharePodDescription(fetch, account);
    const subscribe = (tell: (url: string) => void) => {
      // Who has access may have changed too, and nothing would ask again later.
      const listener = (url: string) => {
        noteChange();
        tell(url);
      };
      const onChange = (url: string) => {
        if (usable()) listener(url);
      };
      nativeListeners.current.add(onChange);
      let stopped = false;
      let stopDemo = () => {};
      if (account.kind === "demo")
        void getDemoPod()
          .then((pod) => {
            if (!stopped && usable())
              stopDemo = pod.subscribe((url) => {
                if (usable()) listener(url);
              });
          })
          .catch(() => {
            /* Opening errors surface through the session's fetch. */
          });
      const onFocus = () => {
        if (usable()) listener(account.storageUrl);
      };
      window.addEventListener("focus", onFocus);
      return () => {
        nativeListeners.current.delete(onChange);
        stopped = true;
        stopDemo();
        window.removeEventListener("focus", onFocus);
      };
    };
    const common = {
      webId: account.webId,
      displayName: account.name,
      storageUrl: account.storageUrl,
      fetch,
      subscribe,
      active: () => usable(),
      canFinishSave: () => usable(maySend()),
      resume: () => {
        if (!usable(true)) return false;
        closedAt.current = Date.now();
        return true;
      },
    };
    if (account.kind === "demo")
      return {
        ...common,
        mode: "demo",
        made: getDemoPod,
        reset: async () => {
          if (usable()) {
            await resetDemoPod();
            if (usable()) location.reload();
          }
        },
      };
    if (account.kind === "extension")
      return {
        ...common,
        mode: "extension",
        publicFetch,
        disconnect: () => latest.current.signOut(account.id),
      };
    const grantResource = canGrant
      ? async (url: string, options?: GrantResourceOptions) => {
          const grant = latest.current.grantResource;
          if (!usable() || !grant) throw new Error("Sign in to continue");
          return options ? grant(url, options) : grant(url);
        }
      : undefined;
    return {
      ...common,
      mode: "solid",
      accountId: account.id,
      publicFetch,
      ...(grantResource && { grantResource }),
    };
  }, [account, accounts.sessionVersion, canGrant, outdated]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: an outdated session's cache ends with it
  useLayoutEffect(() => {
    if (
      process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" ||
      !account ||
      account.kind === "demo" ||
      accounts.status !== "ready"
    )
      return;
    const version = binding.current.version;
    // Whether the app may still send is for its session to say, which decides it as a request
    // starts. Here only the account counts, so that a slow save is not cut off by the clock.
    const usable = () =>
      binding.current.version === version &&
      latest.current.status === "ready" &&
      latest.current.active === account &&
      latest.current.isActiveAccount(account.id, accounts.sessionVersion);
    // The same session's cache from before a Suspense boundary hid this tree for a while.
    const last = nativeCache.current;
    const earlier =
      last?.version === version && last.sessionVersion === accounts.sessionVersion
        ? last
        : undefined;
    const opened = openNativePodCache({
      webId: account.webId,
      storageRoot: account.storageUrl,
      usable,
      fetch: accountFetch(latest, account),
      // What was read here before is all there is: show it, and send nothing.
      savedOnly: () => {
        // After the app closed nothing renders any more to say that the network is back.
        if (!mounted.current && navigator.onLine) savedOnlyNow.current = false;
        return savedOnlyNow.current;
      },
      ...(earlier && { after: earlier.cache }),
      onOutdated: () => {
        if (binding.current.version !== version) return;
        forgetPodDescription(account);
        setOutdated((count) => count + 1);
      },
      onEvent: (event) => {
        if (event.event === "updated" && usable())
          for (const listener of nativeListeners.current) listener(event.url);
      },
    });
    nativeCache.current = { ...opened, version, sessionVersion: accounts.sessionVersion };
    const start = () => {
      if (usable()) void opened.cache.start().catch(() => {});
    };
    start();
    window.addEventListener("online", start);
    return () => {
      window.removeEventListener("online", start);
      opened.retire(CLOSING_GRACE_MS);
    };
  }, [account, accounts.status, accounts.sessionVersion, outdated]);
  const wasSavedOnly = useRef(savedOnly);
  useEffect(() => {
    if (wasSavedOnly.current && !savedOnly && account) {
      // The apps show saved copies: have them read again. Nothing being typed is lost.
      void nativeCache.current?.cache.start().catch(() => {});
      for (const listener of nativeListeners.current) listener(account.storageUrl);
    }
    wasSavedOnly.current = savedOnly;
  }, [savedOnly, account]);
  const state: SessionState = {
    ...(accounts.status === "loading"
      ? { status: "loading" as const }
      : accounts.status !== "signed-out" && session
        ? { status: "ready" as const, session }
        : { status: "signed-out" as const }),
    extension,
    connectExtension,
    ...(extensionError === undefined ? {} : { extensionError }),
  };
  return <SessionContext value={state}>{children}</SessionContext>;
}

export function usePodSessionState(): SessionState {
  // Every app's root reads its session here.
  useDateRefresh();
  return useContext(SessionContext);
}
