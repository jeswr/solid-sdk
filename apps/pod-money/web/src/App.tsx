// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Claude Fable 5.2 (ledger confined to the pod root through guarded-fetch)
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
//
// App — the host shell: shared sign-in, extension-aware account controls and the
// local AccountsView. Pod-auth's bounded fetch is injected into both finance-ledger
// discovery and the view; global fetch stays public.
import { EnvLoginScreen, SessionGate, useSession } from "@jeswr/app-session/react";
import { AppHeader } from "@jeswr/app-shell";
import { normalizePodBase, podScopedUrl } from "@jeswr/guarded-fetch";
import { MoneyStore } from "@jeswr/pod-money";
import { AccountsView } from "@jeswr/pod-money/ui";
// SOLID-ELEMENTS (#115 / D-parity rollout #67/#68/#70): the framework-agnostic W3C
// Web Components consumed through the @lit/react adapter. <Loading> is a Lit custom
// element (spinner + polite-live label, prefers-reduced-motion aware) wrapped by
// @lit/react's createComponent. It themes itself from the SAME app-shell OKLCH
// tokens as the rest of the chrome: its shadow-DOM styles read `--jeswr-*`, which
// fall back through the shadow boundary to app-shell's `--primary` / `--border` /
// `--muted-foreground` (set by styles.css and flipped by the `.dark` class), so it
// follows light/dark for free with no extra wiring. (COMPLEMENTS app-shell — it does
// not replace the React chrome components above.) Plain Vite/CSR React has no SSR
// step, so the client-only custom elements need no mount-gating here.
import { Loading } from "@jeswr/solid-elements/react";
import { useEffect, useState } from "react";

/**
 * The app-specific identity for the header <FeedbackButton/>, in ONE place so the
 * header wiring and the adoption test cannot drift: a filed issue must land on
 * THIS app's own repo. Exported so feedback-button.test.tsx asserts the SAME
 * values the header passes (and the generated issue URL targets jeswr/pod-money).
 */
export const FEEDBACK_REPO = "jeswr/pod-money";
export const FEEDBACK_APP_NAME = "Pod Money";

/** How the ledger URL was resolved — drives the fallback banner. */
type LedgerSource = "discovering" | "type-index" | "fallback";

interface LedgerResolution {
  /** The finance ledger FILE URL to hand to <AccountsView ledgerUrl>. */
  ledgerUrl: string | null;
  /** Where the URL came from (`discovering` until resolved). */
  source: LedgerSource;
}

/**
 * Resolve the finance ledger FILE URL for a pod root.
 *
 *   1. Type Index: `MoneyStore.discover(MoneyStore.primaryClass)` returns the
 *      registered location(s) for fin:Transaction. A registration may point at a
 *      single `instance` (the ledger file itself) or a `container` (the finance
 *      container, in which the ledger is the conventional `ledger.ttl`). The first
 *      registration that yields a usable URL wins.
 *   2. Fallback: the conventional `${podRoot}finance/ledger.ttl` (= the store's own
 *      `ledgerUrl`), surfaced to the user via the banner (source === "fallback").
 *
 * Discovery is a HINT, not a grant — <AccountsView> still GETs the resource (a 404
 * renders as an empty ledger; a 401/403 as an access error). The discovery read
 * uses the explicitly supplied bounded auth.fetch.
 * Re-resolves whenever the pod root changes; an in-flight resolution is fenced so a
 * slow earlier discovery can never overwrite a newer pod root's result.
 */
function useLedgerUrl(podRoot: string, fetch: typeof globalThis.fetch): LedgerResolution {
  const [resolution, setResolution] = useState<LedgerResolution>({
    ledgerUrl: null,
    source: "discovering",
  });

  useEffect(() => {
    let cancelled = false;
    setResolution({ ledgerUrl: null, source: "discovering" });
    const store = new MoneyStore({ podRoot, fetch });
    const conventional = store.ledgerUrl;

    (async () => {
      try {
        const locations = await store.discover(MoneyStore.primaryClass);
        if (cancelled) return;
        const discovered = pickLedgerUrl(locations, podRoot);
        if (discovered) {
          setResolution({ ledgerUrl: discovered, source: "type-index" });
          return;
        }
      } catch {
        // A missing / unreadable type index is not an error — fall back below.
        if (cancelled) return;
      }
      if (!cancelled) setResolution({ ledgerUrl: conventional, source: "fallback" });
    })();

    return () => {
      cancelled = true;
    };
  }, [podRoot, fetch]);

  return resolution;
}

/**
 * Whether a ledger URL belongs to the pod at `podRoot`. The decision is guarded-fetch's
 * `podScopedUrl` (same HTTP(S) origin, path prefix on a segment boundary after dot segments are
 * resolved, no credentials, no percent-encoded separator). Three refusals are kept on top of it:
 * a relative reference, the root written without its trailing slash, and a percent-encoded dot
 * left in the path. Exported for unit testing.
 */
export function ledgerInPod(ledgerUrl: string, podRoot: string): boolean {
  const scoped = URL.canParse(ledgerUrl) ? podScopedUrl(podRoot, ledgerUrl) : undefined;
  if (scoped === undefined) return false;
  // `https:other.example/x` parses alone as another host but resolves against the root as a
  // relative path. The address callers go on to use is the one parsed alone, so it must be the
  // address that was checked.
  const given = new URL(ledgerUrl);
  const { origin, pathname } = new URL(scoped);
  return (
    given.origin === origin &&
    given.pathname === pathname &&
    pathname.startsWith(new URL(normalizePodBase(podRoot)).pathname) &&
    !/%2e/i.test(pathname)
  );
}

/**
 * Choose the ledger FILE URL from a class's Type-Index registrations. A
 * registration's `instance` is the ledger file directly; a `container` is the
 * finance container, in which the ledger is the conventional `ledger.ttl`. The
 * first registration that yields a usable URL wins; returns null when none do.
 *
 * The registrations come from the PUBLIC Type Index, which others may be able to
 * write, and the ledger is then read with the session's authenticated fetch as
 * "Your accounts": a URL outside `podRoot` is skipped, never opened.
 */
function pickLedgerUrl(
  locations: { instance?: string; container?: string }[],
  podRoot: string,
): string | null {
  for (const loc of locations) {
    try {
      // `new URL("ledger.ttl", container)` resolves the file within the container,
      // whether or not the container URL ends in a slash (it should).
      const ledgerUrl =
        loc.instance ?? (loc.container ? new URL("ledger.ttl", loc.container).toString() : null);
      if (ledgerUrl && ledgerInPod(ledgerUrl, podRoot)) return ledgerUrl;
    } catch {
      // A malformed URL is skipped; try the next registration.
    }
  }
  return null;
}

export function App() {
  const { logout, fetch } = useSession();

  return (
    <SessionGate
      appName="Pod Money"
      login={<EnvLoginScreen appName="Pod Money" env={import.meta.env} />}
      renderLoading={(label) => <Loading label={label} />}
    >
      {({ webId, session }) => (
        <LoggedIn
          key={JSON.stringify([session.webId, session.podRoot])}
          fetch={fetch}
          podRoot={session.podRoot}
          podRootIsFallback={session.podRootIsFallback}
          webId={webId}
          displayName={session.displayName}
          avatarUrl={session.avatarUrl}
          onLogout={logout}
        />
      )}
    </SessionGate>
  );
}

/**
 * The logged-in view. Split into its own component so the `useLedgerUrl` hook (and
 * its discovery effect) only mount once a session exists — hooks cannot be called
 * conditionally in `App` above.
 */
export function LoggedIn({
  podRoot,
  podRootIsFallback,
  webId,
  displayName,
  avatarUrl,
  onLogout,
  fetch,
}: {
  podRoot: string;
  podRootIsFallback: boolean;
  webId: string;
  displayName?: string;
  avatarUrl?: string;
  onLogout: () => void;
  fetch: typeof globalThis.fetch;
}) {
  const { ledgerUrl, source } = useLedgerUrl(podRoot, fetch);

  return (
    <div className="app-shell">
      {/* Shared app-shell header: brand, feedback (files an issue on this app's own repo), theme, account. */}
      <AppHeader
        brand="Pod Money"
        feedback={{
          repo: FEEDBACK_REPO,
          appName: FEEDBACK_APP_NAME,
          appVersion: __APP_VERSION__,
          webId,
        }}
        account={{
          webId,
          displayName: displayName,
          avatarUrl: avatarUrl,
          onSignOut: onLogout,
        }}
      />
      {podRootIsFallback ? (
        <p className="app-note" role="note">
          Your profile doesn't list a storage address, so Money can only show public finance data at{" "}
          <code>{podRoot}</code>.
        </p>
      ) : null}
      {source === "fallback" ? (
        <p className="app-note" role="note">
          No finance registration was found in your Type Index; using the conventional location{" "}
          <code>{ledgerUrl}</code>.
        </p>
      ) : null}
      <main className="app-main">
        {source === "discovering" || !ledgerUrl ? (
          // SOLID-ELEMENTS: the host-level "finding your finance ledger" wait, now
          // the themed <jeswr-loading> spinner (via @lit/react) instead of a bare
          // <p>. It owns role="status" + aria-live; .pod-money-loading keeps the
          // muted-colour wrapper for layout parity.
          <p className="pod-money-loading">
            <Loading label="Finding your finance ledger…" />
          </p>
        ) : (
          <AccountsView ledgerUrl={ledgerUrl} title="Your accounts" fetch={fetch} />
        )}
      </main>
    </div>
  );
}
