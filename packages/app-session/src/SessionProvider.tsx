// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2 (review follow-ups: pinned fetch, verified roots, cross-tab re-check,
// pod root derived during render)
// AUTHORED-BY Claude Opus 5.5 (cancelLogin)
import type { Identity, LoginHint, PodAuth } from "@jeswr/pod-auth";
import { createRecentProvidersStore, resolveLoginTarget } from "@jeswr/pod-auth/directory";
import { sameIssuer } from "@jeswr/reactive-authentication";
import type { AuthorizationCodeFlow } from "@jeswr/reactive-authentication/elements";
import type { SignInCardProps, SignInRecentAccount } from "@jeswr/suite-ui/sign-in";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { authFlowHolder, lazyElementGetCode } from "./auth-flow-holder.js";
import { IssuerChoiceRequiredError } from "./issuer-choice.js";
import { clearLegacyCredentials, type LegacyKeys } from "./legacy-credentials.js";
import { allowInsecureLoopback, publicFetch } from "./pod-auth.js";
import { type Profile, readProfile } from "./profile.js";
import { type DerivedSession, deriveSession } from "./session-derivation.js";
import { consumeAutologinAccount, signInError } from "./sign-in.js";

type Pending = SignInCardProps["pending"];
export interface SessionContextValue {
  webId: string | null;
  session: DerivedSession | null;
  fetch: typeof fetch;
  /**
   * `fetch` pinned to the account signed in at this render (each request goes through pod-auth's
   * `fetchFor` for that account). It rejects once that account signs out or another replaces it,
   * so a multi-step operation never continues under a different account. It is stable while the
   * same account stays signed in. Signed out, it is the public fetch.
   */
  accountFetch: typeof fetch;
  /**
   * The storages pod-auth has verified for `webId`, in its order: the only roots inside which the
   * session fetch may read a document that a profile names (a Type Index, say). Storages the public
   * profile merely claims are never listed, even when `session.podRoot` had to come from one.
   * Empty while signed out. The array keeps its identity until the account or the list changes,
   * so it can be a hook dependency.
   */
  verifiedStorages: readonly string[];
  logout(): Promise<void>;
  restoringSession: boolean;
  error: string | null;
  ready: boolean;
  pending: Pending;
  recentAccounts: SignInRecentAccount[];
  recentProviders: string[];
  /** Set when a WebID lists several providers; the card then offers just those, keeping the WebID. */
  issuerChoice?: { webId: string; issuers: readonly string[] };
  loginWithAddress(input: string, kind?: "webid" | "custom"): Promise<void>;
  loginWithIssuer(issuer: string): Promise<void>;
  loginWithAccount(webId: string): Promise<void>;
  /**
   * Abandon the sign-in in flight, if any: its address lookup or login is aborted, its result is
   * ignored, and the card returns to idle with no error. It never signs anyone out. Use it when the
   * user dismisses the sign-in UI (for example, closes a sign-in dialog) while a lookup is running.
   */
  cancelLogin(): void;
  /** True when the auth runtime failed to initialise; `retry` starts it again. */
  startupFailed: boolean;
  retry(): void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

function accountHint(webId: string, issuer?: string): LoginHint {
  return issuer ? { webId, issuer } : { webId };
}

/** Address lookups give up after this long, so a silent host cannot freeze the card. */
export const LOOKUP_TIMEOUT_MS = 15_000;

/** The post-login profile read gives up after this long and falls back to the verified storages. */
export const PROFILE_TIMEOUT_MS = 10_000;

/** While signed in, the tab re-asks pod-auth who is signed in this often (cross-tab sign-out). */
export const IDENTITY_RECHECK_MS = 30_000;

/** Shown as the name of an account row that came from an inbound link, not from this browser. */
export const LINK_SUGGESTED_ACCOUNT_NAME = "Suggested by the link you opened";

const SIGN_OUT_FAILED =
  "We couldn't finish signing you out. This device may still hold your session: reload, then sign out again.";

function rememberedAccounts(
  remembered: Awaited<ReturnType<PodAuth["remembered"]>>,
  suggested: SignInRecentAccount[],
): SignInRecentAccount[] {
  const accounts: SignInRecentAccount[] = remembered.map((account) => ({
    webId: account.webId,
    name: account.displayName,
    photoUrl: account.avatar,
  }));
  for (const account of suggested) {
    if (!accounts.some((existing) => existing.webId === account.webId)) accounts.push(account);
  }
  return accounts;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside <SessionProvider>");
  return value;
}

function recentProvidersStore() {
  try {
    return createRecentProvidersStore(localStorage);
  } catch {
    return createRecentProvidersStore(undefined);
  }
}

export interface SessionProviderProps {
  children: ReactNode;
  getPodAuth: () => Promise<PodAuth>;
  appName: string;
  legacyCredentials?: LegacyKeys;
  dev?: boolean;
  auth?: PodAuth;
  lookupTimeoutMs?: number;
  profileTimeoutMs?: number;
  /** Interval of the signed-in identity re-check; defaults to {@link IDENTITY_RECHECK_MS}. */
  identityRecheckMs?: number;
  readProfile?: typeof readProfile;
}

/** Mirror the shared core; never handle credentials or patch global fetch. */
export function SessionProvider({
  children,
  getPodAuth,
  appName,
  legacyCredentials = {},
  dev = false,
  auth: suppliedAuth,
  lookupTimeoutMs = LOOKUP_TIMEOUT_MS,
  profileTimeoutMs = PROFILE_TIMEOUT_MS,
  identityRecheckMs = IDENTITY_RECHECK_MS,
  readProfile: profileReader = readProfile,
}: SessionProviderProps) {
  const flowRef = useRef<AuthorizationCodeFlow>(null);
  const restoreRef = useRef<Promise<Identity | null> | null>(null);
  const authRef = useRef<PodAuth | null>(null);
  const mounted = useRef(false);
  const generation = useRef(0);
  const activeLogin = useRef<symbol | null>(null);
  const loginController = useRef<AbortController | null>(null);
  const deepLink = useRef<string | null | undefined>(undefined);
  // Label the row: the WebID came from whoever wrote the link, not from this browser's history.
  const suggestedAccounts = useCallback(
    (): SignInRecentAccount[] =>
      deepLink.current ? [{ webId: deepLink.current, name: LINK_SUGGESTED_ACCOUNT_NAME }] : [],
    [],
  );
  // Remembered issuers, so an account row never needs to choose among several issuers again.
  const accountIssuers = useRef(new Map<string, string>());
  const [attempt, setAttempt] = useState(0);
  const [startupFailed, setStartupFailed] = useState(false);
  const [auth, setAuth] = useState<PodAuth | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null);
  // The last settled profile read, with the verified-storage list it was derived under. The
  // session handed to the app is derived from it during render (see `session` below).
  const [settled, setSettled] = useState<{ session: DerivedSession; verified: string } | null>(
    null,
  );
  const [restoringSession, setRestoringSession] = useState(false);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<string | null>(null);
  const [issuerChoice, setIssuerChoice] = useState<SessionContextValue["issuerChoice"]>();
  const [recentAccounts, setRecentAccounts] = useState<SignInRecentAccount[]>([]);
  const store = useMemo(recentProvidersStore, []);
  const [recentProviders, setRecentProviders] = useState(() => store.list());

  // biome-ignore lint/correctness/useExhaustiveDependencies: startup settings and legacy keys are captured on mount; attempt retries initialization.
  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    let changed = false;
    const stops: (() => void)[] = [];
    // The provider always renders this element before its effect runs.
    const getCode = lazyElementGetCode(flowRef.current as AuthorizationCodeFlow);
    authFlowHolder.current = getCode;
    if (deepLink.current === undefined) {
      deepLink.current = consumeAutologinAccount(dev);
      clearLegacyCredentials(legacyCredentials);
    }

    void (async () => {
      const core = suppliedAuth ?? (await getPodAuth());
      if (disposed) return;
      if (authRef.current !== core) restoreRef.current = null;
      authRef.current = core;
      setAuth(core);
      for (const type of ["login", "restore", "logout", "expired"] as const) {
        stops.push(
          core.on(type, (event) => {
            if (disposed) return;
            changed = true;
            setIdentity(event.identity);
            // Say why the app returned to sign-in instead of dropping there silently.
            if (type === "expired") setError("Your session ended. Sign in again.");
            if (event.identity === null) {
              ++generation.current;
              activeLogin.current = null;
              setPending(null);
              setSettled(null);
              setRecentAccounts(suggestedAccounts());
            }
          }),
        );
      }
      // Reuse the same restore promise across StrictMode effect replay.
      setRestoringSession(true);
      restoreRef.current ??= core.restore();
      const restore = restoreRef.current;
      try {
        const restored = await restore;
        if (!disposed && !changed) setIdentity(restored);
      } catch {
        // pod-auth keeps the remembered account on transient failures, so offer it again.
        if (!disposed && !changed)
          setError("We couldn't restore your last session. Sign in again.");
      } finally {
        if (!disposed) setRestoringSession(false);
      }
      const remembered = await core.remembered().catch(() => []);
      if (disposed) return;
      for (const account of remembered) accountIssuers.current.set(account.webId, account.issuer);
      setRecentAccounts(rememberedAccounts(remembered, suggestedAccounts()));
      setReady(true);
    })().catch(() => {
      if (!disposed) {
        setError("We couldn't start sign-in. Try again.");
        setStartupFailed(true);
        setRestoringSession(false);
      }
    });

    return () => {
      disposed = true;
      mounted.current = false;
      loginController.current?.abort();
      activeLogin.current = null;
      ++generation.current;
      for (const stop of stops) stop();
      if (authFlowHolder.current === getCode) authFlowHolder.current = null;
    };
  }, [suppliedAuth, getPodAuth, attempt]);

  // pod-auth hands out a fresh identity snapshot per event; key on what the session derives from,
  // so a second snapshot of the same account does not unmount the signed-in tree.
  const identityWebId = identity?.webId ?? null;
  const verifiedStorages = identity?.storages.join("\n") ?? "";
  // Fresh and frozen per account: a consumer cannot widen the list for the next reader.
  const publicStorages = useMemo<readonly string[]>(
    () => Object.freeze(identityWebId && verifiedStorages ? verifiedStorages.split("\n") : []),
    [identityWebId, verifiedStorages],
  );
  useEffect(() => {
    let disposed = false;
    if (!identityWebId) {
      setSettled(null);
      return;
    }
    const webId = identityWebId;
    // The core's verified roots: the only places credentials attach.
    const verified = verifiedStorages ? verifiedStorages.split("\n") : [];
    // Another account's session never survives; the same account keeps its tree (name and avatar)
    // while its profile is re-read. Its pod root follows the verified storages during render.
    setSettled((previous) => (previous?.session.webId === webId ? previous : null));
    // A stalled WebID host must not hold the gate on "Loading" for ever; abort also on cleanup.
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(
      () => controller.abort(new Error("Profile read timed out")),
      profileTimeoutMs,
    );
    const read = new Promise<Profile>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      profileReader(webId, publicFetch, signal).then(resolve, reject);
    });
    void read
      // The public profile supplies the name and avatar; its storages are used only when the core
      // verified none, so the pod root is always inside the credential boundary when one exists.
      .then((profile) =>
        deriveSession(verified.length ? { ...profile, storages: verified } : profile),
      )
      .catch(() => deriveSession({ webId, name: webId, storages: verified, oidcIssuers: [] }))
      .then((derived) => {
        clearTimeout(timer);
        if (!disposed) setSettled({ session: derived, verified: verifiedStorages });
      });
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [identityWebId, verifiedStorages, profileReader, profileTimeoutMs]);

  // The session of this render. The pod root is derived here, not in the effect above, so the
  // render that first carries a changed list of verified storages already carries the new first
  // one: no render names a root the core no longer credentials. The profile read only supplies
  // the display fields then. Another account's settled session is never shown.
  const session = useMemo<DerivedSession | null>(() => {
    if (!settled || settled.session.webId !== identityWebId) return null;
    const previous = settled.session;
    if (!verifiedStorages) {
      // Nothing is verified now. A root that was derived under an earlier, verified list is no
      // longer one the core vouches for: flag it until the profile read under way decides.
      return settled.verified === verifiedStorages
        ? previous
        : { ...previous, podRootIsFallback: true };
    }
    const { podRoot } = deriveSession({
      webId: previous.webId,
      name: previous.webId,
      storages: verifiedStorages.split("\n"),
      oidcIssuers: [],
    });
    return previous.podRoot === podRoot && !previous.podRootIsFallback
      ? previous
      : { ...previous, podRoot, podRootIsFallback: false };
  }, [settled, identityWebId, verifiedStorages]);

  // pod-auth emits `logout` only in the tab that signed out; another tab's sign-out or account
  // switch surfaces only through `auth.identity()` (which consults the cross-tab fence). Re-ask
  // whenever the tab is brought back, so an idle tab cannot keep showing a signed-out account.
  useEffect(() => {
    if (!auth || !identity) return;
    const webId = identity.webId;
    let disposed = false;
    let inflight: Promise<void> | null = null;
    const check = () => {
      // A sign-in already under way owns the session state; its own result settles it.
      if (activeLogin.current) return;
      inflight ??= auth
        .identity()
        .then((current) => {
          if (disposed || activeLogin.current) return;
          if (current?.webId === webId) return;
          if (current === null) {
            ++generation.current;
            activeLogin.current = null;
            setPending(null);
            setSettled(null);
            setIdentity(null);
          } else {
            setIdentity(current);
          }
          // The other tab changed the remembered account too; show the list as it is now.
          return auth.remembered().then((remembered) => {
            if (disposed) return;
            for (const account of remembered)
              accountIssuers.current.set(account.webId, account.issuer);
            setRecentAccounts(rememberedAccounts(remembered, suggestedAccounts()));
          });
        })
        .catch(() => undefined)
        .finally(() => {
          inflight = null;
        });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    window.addEventListener("storage", check);
    // A tab that stays visible and focused gets none of the events above, and the core's cross-tab
    // fence is not guaranteed to raise `storage`; ask on a timer too (no network, no credentials).
    const timer = setInterval(onVisible, identityRecheckMs);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
      window.removeEventListener("storage", check);
    };
  }, [auth, identity, identityRecheckMs, suggestedAccounts]);

  const runLogin = useCallback(
    async (
      action: NonNullable<Pending>,
      target: (signal: AbortSignal) => Promise<LoginHint>,
      choice?: SessionContextValue["issuerChoice"],
    ) => {
      const core = authRef.current;
      if (!core || !ready || activeLogin.current) return;
      const attempt = Symbol();
      const started = generation.current;
      activeLogin.current = attempt;
      const controller = new AbortController();
      loginController.current = controller;
      setPending(action);
      setError(null);
      // A pick from the listed providers keeps that list on screen while it runs.
      setIssuerChoice(choice);
      let hint: LoginHint | undefined;
      const current = () =>
        mounted.current && generation.current === started && activeLogin.current === attempt;
      try {
        hint = await target(controller.signal);
        if (!current()) return;
        const loggedIn = await core.login(hint, { signal: controller.signal });
        if (!current()) return;
        setIssuerChoice(undefined);
        store.remember(loggedIn.issuer);
        setRecentProviders(store.list());
        setIdentity(loggedIn);
      } catch (failure) {
        if (current()) {
          setError(signInError(failure));
          // Offer the WebID's own providers and keep the WebID; a failed choice keeps the list.
          if (failure instanceof IssuerChoiceRequiredError && hint?.webId)
            setIssuerChoice({ webId: hint.webId, issuers: failure.issuers });
          else if (choice) setIssuerChoice(choice);
        }
      } finally {
        if (activeLogin.current === attempt) {
          activeLogin.current = null;
          setPending(null);
        }
      }
    },
    [ready, store],
  );

  const loginWithAddress = useCallback(
    (input: string, kind: "webid" | "custom" = "webid") =>
      runLogin({ kind, key: input }, async (signal) => {
        const target = await resolveLoginTarget(input, {
          fetch: publicFetch,
          signal: AbortSignal.any([signal, AbortSignal.timeout(lookupTimeoutMs)]),
          allowInsecureLoopback: allowInsecureLoopback(dev),
        });
        return target.kind === "webid" ? { webId: target.webId } : { issuer: target.issuer };
      }),
    [runLogin, dev, lookupTimeoutMs],
  );
  const loginWithIssuer = useCallback(
    (issuer: string) => {
      const choice = issuerChoice?.issuers.some((listed) => sameIssuer(listed, issuer))
        ? issuerChoice
        : undefined;
      return runLogin(
        { kind: "provider", key: issuer },
        async () => (choice ? accountHint(choice.webId, issuer) : { issuer }),
        choice,
      );
    },
    [runLogin, issuerChoice],
  );
  const loginWithAccount = useCallback(
    (webId: string) =>
      runLogin({ kind: "account", key: webId }, async () =>
        accountHint(webId, accountIssuers.current.get(webId)),
      ),
    [runLogin],
  );
  const cancelLogin = useCallback(() => {
    if (!activeLogin.current) return;
    // Invalidate the attempt first, so the abort's rejection cannot surface as an error.
    ++generation.current;
    activeLogin.current = null;
    loginController.current?.abort();
    setPending(null);
    setError(null);
    setIssuerChoice(undefined);
  }, []);
  const logout = useCallback(async () => {
    loginController.current?.abort();
    ++generation.current;
    activeLogin.current = null;
    setPending(null);
    setIdentity(null);
    setSettled(null);
    setError(null);
    setIssuerChoice(undefined);
    try {
      await authRef.current?.logout();
    } catch {
      // The sign-in screen has no sign-out control to "try again" with, so retry once here.
      try {
        await authRef.current?.logout();
      } catch {
        if (mounted.current) setError(SIGN_OUT_FAILED);
      }
    }
  }, []);

  // Pinned to the ACCOUNT, not to one identity snapshot: the function keeps its identity while
  // the same account stays signed in (pod-auth hands out a fresh snapshot per event), and every
  // request asks pod-auth for that account's handle, which it refuses once the account signed
  // out or another replaced it. It never falls back to `auth.fetch` or the public fetch. An
  // identity without a WebID gets the public fetch: pod-auth tells accounts apart by WebID and
  // issuer, so two WebID-less subjects at one issuer would share a handle.
  const signedIn = identity !== null;
  const accountWebId = identity?.webId ?? null;
  const accountIssuer = identity?.issuer ?? "";
  const accountFetch = useMemo<typeof fetch>(() => {
    if (!auth || !signedIn || accountWebId === null) return publicFetch;
    const account = { webId: accountWebId, issuer: accountIssuer };
    return async (input, init) => auth.fetchFor(account)(input, init);
  }, [auth, signedIn, accountWebId, accountIssuer]);

  const retry = useCallback(() => {
    setError(null);
    setStartupFailed(false);
    setAttempt((count) => count + 1);
  }, []);

  const value: SessionContextValue = {
    retry,
    startupFailed,
    webId: identity?.webId ?? null,
    session,
    fetch: auth?.fetch ?? publicFetch,
    accountFetch,
    verifiedStorages: publicStorages,
    logout,
    restoringSession,
    error,
    ready,
    pending,
    recentAccounts,
    recentProviders,
    issuerChoice,
    loginWithAddress,
    loginWithIssuer,
    loginWithAccount,
    cancelLogin,
  };
  return (
    <SessionContext.Provider value={value}>
      <authorization-code-flow ref={flowRef} data-testid="solid-auth-flow">
        <span slot="new-text">Open your provider's sign-in window to continue.</span>
        <span slot="switch-text">Finish signing in in the other window.</span>
      </authorization-code-flow>
      {children}
    </SessionContext.Provider>
  );
}
