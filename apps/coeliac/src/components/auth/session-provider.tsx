// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
"use client";
/**
 * The real auth wiring (client-only). Owns the reactive-auth `LoginController`
 * (`@jeswr/solid-elements/auth`), drives silent session restore on load (UX
 * invariant #1), resolves the pod storage root, provisions the diary
 * (owner-only ACL), registers the private type index (best-effort), and flushes
 * the optimistic outbox on login + reconnect. Everything reactive-auth /
 * solid-elements is dynamically imported inside an effect so `next build`
 * prerendering never touches `customElements.define`.
 *
 * All of this is exposed to the app ONLY through the plain `SessionContext`
 * (`@/lib/session/context`), so views stay testable with SDK memory storage.
 */
import type { LoginController, SessionChangeDetail } from "@jeswr/solid-elements/react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DiaryStore } from "@/lib/cache/diary-store";
import { defaultKv } from "@/lib/cache/kv";
import { flushOutbox, type SyncContext } from "@/lib/diary/sync";
import { createSessionStorage } from "@/lib/pod/client";
import { podErrorMessage } from "@/lib/pod/errors";
import { ensureDiaryReady, resetDiaryReadyMemo } from "@/lib/pod/pod-fs";
import { podRootFallback, resolveStorageRoot } from "@/lib/pod/storage";
import { registerDiaryTypes } from "@/lib/pod/type-index";
import {
  anonymousSession,
  SessionContext,
  type SessionValue,
} from "@/lib/session/context";
import { runSecureLogout } from "@/lib/session/logout";
import { warningsFromOutcome } from "@/lib/session/logout-warnings";
import { serializeWrite } from "@/lib/serialize-write";
import { LoginArea } from "./login-area";
import { LogoutPurgeWarning } from "./logout-purge-warning";
import { LogoutRevokeWarning } from "./logout-revoke-warning";
import { RestoringSplash } from "./restoring-splash";

/**
 * One pass over the outbox at a time per account, so a pass asked for while another runs
 * (session start, reconnect, Retry, the page that leaves for the suite) starts after it
 * and never sends the same record twice.
 */
const flushInTurn = (ctx: SyncContext, store: DiaryStore) =>
  serializeWrite(`outbox:${ctx.webId}`, () => flushOutbox(ctx, store));

/**
 * `gated` (the default) shows the pages only to someone signed in, and the sign-in form
 * otherwise. The root page turns it off: it goes on to the suite either way.
 */
export function SessionProvider({
  children,
  gated = true,
}: {
  children: ReactNode;
  gated?: boolean;
}) {
  const controllerRef = useRef<LoginController | null>(null);
  const [controller, setController] = useState<LoginController | null>(null);
  const [value, setValue] = useState<SessionValue>(() => ({ ...anonymousSession }));
  // Bind asynchronous warnings to the store that started registration so an old
  // account's late failure cannot appear in another account's session.
  const [registrationWarning, setRegistrationWarning] = useState<{
    store: DiaryStore; message: string;
  } | null>(null);
  const valueRef = useRef(value);
  // The store of the just-departed account whose logout purge FAILED — retained
  // (only for that case) so "Clear local data" can re-attempt the purge after the
  // session has already gone anonymous. Cleared once a purge finally succeeds.
  const failedPurgeStoreRef = useRef<DiaryStore | null>(null);
  // Keep the ref in sync post-commit (react-hooks v6 forbids ref writes during
  // render). A layout effect, because a page may call `reconcile` from its own effect in
  // the commit that signs it in, and a child's effects run before this component's.
  useLayoutEffect(() => {
    valueRef.current = value;
  }, [value]);

  /** Bring an authenticated controller online: resolve storage + provision + flush. */
  const activateSession = useCallback(async (c: LoginController) => {
    const webId = c.webId;
    if (!webId) return;
    const authedFetch = c.authenticatedFetch;
    const publicFetch = c.publicFetch;
    let storageRoot: string;
    try {
      storageRoot = await resolveStorageRoot(webId, authedFetch);
    } catch {
      storageRoot = podRootFallback(webId);
    }
    const storage = createSessionStorage(authedFetch, storageRoot);
    const store = new DiaryStore(defaultKv(), webId);
    // A successful (re)activation clears BOTH stale logout warnings + the retained store
    // (the session is now genuinely live under a fresh credential, so neither the
    // "may still be signed in" nor the "data may remain" warning still applies).
    failedPurgeStoreRef.current = null;
    setValue((v) => ({
      ...v,
      status: "authed",
      webId,
      storage,
      publicFetch,
      storageRoot,
      store,
      purgeWarning: null,
      revokeWarning: null,
    }));
    // Background provisioning — never blocks the UI; each step is best-effort.
    void (async () => {
      try {
        await ensureDiaryReady(storage, storageRoot, webId);
      } catch {
        /* provisioned lazily on first write */
      }
      try {
        await registerDiaryTypes(storage, { webId, storageRoot, fetch: authedFetch });
      } catch (error) {
        setRegistrationWarning({ store,
          message: `Couldn't register your diary for discovery by other apps: ${podErrorMessage(error)}. Meal and symptom logging remain available.`,
        });
      }
      try {
        await flushInTurn({ storage, webId, storageRoot }, store);
      } catch {
        /* retried on reconnect */
      }
    })();
  }, []);

  const login = useCallback(
    async (webId?: string) => {
      const c = controllerRef.current;
      if (!c) return;
      await c.login(webId);
      await activateSession(c);
    },
    [activateSession],
  );

  const logout = useCallback(async () => {
    const c = controllerRef.current;
    const { store, webId, storageRoot, storage, status } = valueRef.current;
    resetDiaryReadyMemo();
    // Best-effort final flush (online only) BEFORE the credential is revoked, then
    // a MANDATORY purge of the WebID-scoped private health cache so no logged/read
    // data survives on a shared device. Extracted + unit-tested in session/logout.
    const flush =
      store && webId && storageRoot && storage && status === "authed"
        ? () => flushOutbox({ storage, webId, storageRoot }, store)
        : undefined;
    const outcome = await runSecureLogout({
      store,
      flush,
      revokeCredentials: c ? () => c.logout() : undefined,
    });
    // Go anonymous (never trap the user in a half-logged-in UI), but NEVER silently
    // claim a clean sign-out. The two failures are tracked as FULLY INDEPENDENT state
    // (purgeWarning vs revokeWarning) so resolving one never hides the other:
    //  - purgeFailed → purgeWarning: the local health cache may not be wiped; offer a
    //    "Clear local data" retry (retain the store ONLY in this case).
    //  - revokeFailed → revokeWarning: the credential may not be revoked → the session
    //    could still be live; a persistent SECURITY banner, cleared only by a revoke
    //    retry or reactivation — never by the purge retry or a dismiss.
    failedPurgeStoreRef.current = outcome.purgeFailed ? store : null;
    const { purgeWarning, revokeWarning } = warningsFromOutcome(outcome);
    setValue(() => ({ ...anonymousSession, status: "anonymous", purgeWarning, revokeWarning }));
  }, []);

  /** Re-attempt the failed logout purge; clears the warning only when it succeeds. */
  const retryPurge = useCallback(async () => {
    const store = failedPurgeStoreRef.current;
    if (!store) {
      setValue((v) => ({ ...v, purgeWarning: null }));
      return;
    }
    try {
      await store.purge();
      failedPurgeStoreRef.current = null;
      setValue((v) => ({ ...v, purgeWarning: null }));
    } catch (err) {
      // Still not cleared — keep the warning visible (updated with the reason).
      setValue((v) => ({
        ...v,
        purgeWarning:
          err instanceof Error
            ? `Still could not clear local health data: ${err.message}`
            : "Still could not clear local health data.",
      }));
    }
  }, []);

  const dismissPurgeWarning = useCallback(() => {
    setValue((v) => (v.purgeWarning === null ? v : { ...v, purgeWarning: null }));
  }, []);

  /**
   * Re-attempt the failed credential revocation (sign out again). Clears the
   * revoke-warning ONLY when the revocation actually succeeds — a still-failing revoke
   * keeps the security banner visible with an updated reason. Never touches the purge
   * warning. There is no plain "dismiss" for this banner: the user IS still signed in.
   */
  const retryRevoke = useCallback(async () => {
    const c = controllerRef.current;
    if (!c) {
      // No controller to revoke through — a reload is the only path; keep the banner.
      return;
    }
    try {
      await c.logout();
      setValue((v) => (v.revokeWarning === null ? v : { ...v, revokeWarning: null }));
    } catch (err) {
      setValue((v) => ({
        ...v,
        revokeWarning:
          err instanceof Error
            ? `Sign-out still failed — you may still be signed in on this device (${err.message}). Reload the page and sign out again.`
            : "Sign-out still failed — you may still be signed in on this device. Reload the page and sign out again.",
      }));
    }
  }, []);

  const reconcile = useCallback(async () => {
    const v = valueRef.current;
    if (!v.store || !v.webId || !v.storageRoot || !v.storage) return;
    await flushInTurn({ storage: v.storage, webId: v.webId, storageRoot: v.storageRoot }, v.store);
  }, []);

  // Merge the stable callbacks into the context value during render (react-hooks
  // v6 forbids the old inject-via-effect setValue; this also drops a render pass).
  const contextValue = useMemo(
    () => ({ ...value, login, logout, reconcile, retryPurge, dismissPurgeWarning, retryRevoke }),
    [value, login, logout, reconcile, retryPurge, dismissPurgeWarning, retryRevoke],
  );

  // Build the controller + silent-restore on mount (client-only).
  useEffect(() => {
    let cancelled = false;
    const toAnonymous = () =>
      setValue((v) => (v.status === "loading" ? { ...v, status: "anonymous" } : v));
    // Fail-closed guard (UX invariant #1): if init / restore hangs, never trap the
    // user on the restoring splash — fall back to the login prompt.
    const fallback = setTimeout(() => {
      if (!cancelled) toAnonymous();
    }, 6000);

    void (async () => {
      try {
        const { createReactiveAuthController } = await import("@jeswr/solid-elements/auth");
        // Import the registerElements entrypoint — on @solid/reactive-authentication
        // 0.1.5 the bare package import no longer self-registers the custom element;
        // ./registerElements is the export that defines <authorization-code-flow>.
        await import("@solid/reactive-authentication/registerElements");
        const flowEl = document.createElement("authorization-code-flow") as HTMLElement & {
          getCode: (uri: URL, signal: AbortSignal) => Promise<string>;
        };
        document.body.appendChild(flowEl);
        const origin = window.location.origin;
        const c = createReactiveAuthController({
          authFlow: { getCode: (uri, signal) => flowEl.getCode(uri, signal) },
          callbackUri: new URL("/callback.html", origin).toString(),
          clientId: new URL("/clientid.jsonld", origin).toString(),
          dbName: "coeliac-diary-session",
          rememberedAccountsKey: "coeliac-diary:last-account",
          recentAccountsKey: "coeliac-diary:accounts",
          allowInsecureLoopback: true,
        });
        controllerRef.current = c;
        setController(c);
        // Bound the restore so a stuck network read can't hang the splash forever.
        const outcome = await Promise.race([
          c.restore(),
          new Promise<{ outcome: "login" }>((resolve) =>
            setTimeout(() => resolve({ outcome: "login" }), 5000),
          ),
        ]);
        if (cancelled) return;
        if (outcome.outcome === "restored") await activateSession(c);
        else toAnonymous();
      } catch (err) {
        if (typeof console !== "undefined") console.warn("[session] init failed:", err);
        if (!cancelled) toAnonymous();
      } finally {
        clearTimeout(fallback);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(fallback);
    };
  }, [activateSession]);

  // Reconcile the outbox when connectivity returns.
  useEffect(() => {
    const onOnline = () => void reconcile();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [reconcile]);

  const onSessionChange = useCallback(
    (detail: SessionChangeDetail) => {
      const c = controllerRef.current;
      if (detail.loggedIn && c) void activateSession(c);
    },
    [activateSession],
  );

  return (
    <SessionContext.Provider value={contextValue}>
      {!gated ? (
        children
      ) : value.status === "loading" ? (
        <RestoringSplash />
      ) : value.status === "authed" ? (
        <>
          {registrationWarning?.store === value.store ? (
            <p role="alert">{registrationWarning.message}</p>
          ) : null}
          {children}
        </>
      ) : (
        <>
          {value.revokeWarning !== null ? (
            <LogoutRevokeWarning
              message={value.revokeWarning}
              onRetry={retryRevoke}
              onReload={() => window.location.reload()}
            />
          ) : null}
          {value.purgeWarning !== null ? (
            <LogoutPurgeWarning
              message={value.purgeWarning}
              onRetry={retryPurge}
              onDismiss={dismissPurgeWarning}
            />
          ) : null}
          <LoginArea controller={controller} onSessionChange={onSessionChange} />
        </>
      )}
    </SessionContext.Provider>
  );
}
