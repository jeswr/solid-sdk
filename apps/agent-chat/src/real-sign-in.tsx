// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-wire)
import { createPodAuth, type Identity } from "@jeswr/pod-auth";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { BoundCounter } from "./engine/pod-counter.js";
import { createRealPodCounter } from "./real-pod-counter.js";
import "./real-pod.css";

export interface RealPodIdentity {
  readonly webId: string;
  readonly storage: string;
}

const callbackPath = "errand-auth-callback.html";
const signInFailed = "Could not sign in to your pod. Check your WebID and try again.";
const noStorage = "Your WebID must identify one Solid storage on the configured pod server.";

/** The worker proves a CSP block for these configured origins on startup. */
export function isTestModeIssuer(issuer: string, podOrigin: string, configuredOrigin?: string) {
  const origin = URL.parse(issuer)?.origin;
  return (
    origin !== undefined &&
    (origin === podOrigin || origin === URL.parse(configuredOrigin ?? "")?.origin)
  );
}

export function waitForCode(popup: Window, authorization: URL, callback: URL, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const stop = (result?: string) => {
      clearInterval(timer);
      signal.removeEventListener("abort", abort);
      popup.close();
      if (result) resolve(result);
      else reject(new Error(signInFailed));
    };
    const abort = () => stop();
    const timer = window.setInterval(() => {
      if (popup.closed) {
        stop();
        return;
      }
      try {
        const returned = new URL(popup.location.href);
        if (returned.origin === callback.origin && returned.pathname === callback.pathname) {
          // Remove the authorization response from the popup address and history immediately.
          popup.history.replaceState(null, "", callback.href);
          stop(returned.href);
        }
      } catch {
        // The provider's window stays cross-origin until it navigates to our callback.
      }
    }, 200);
    if (signal.aborted) {
      stop();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    try {
      // Sever the opener while about:blank is still accessible. Poll using the retained handle.
      popup.opener = null;
      popup.location.replace(authorization.href);
    } catch {
      stop();
    }
  });
}

export function realPodSignIn(
  renderSession: (identity: RealPodIdentity, counter: BoundCounter) => ReactNode,
) {
  const actual = new URL(location.href);
  const configured = URL.parse(import.meta.env.VITE_ERRAND_REAL_ORIGIN ?? "");
  const base = new URL(import.meta.env.BASE_URL, actual.origin);
  const loopback =
    actual.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(actual.hostname);
  if (configured?.origin !== actual.origin || (!loopback && actual.protocol !== "https:"))
    return (
      <main className="column">
        <p role="alert">Open Errand at its configured test mode origin.</p>
      </main>
    );

  const allowedPodOrigin = new URL(import.meta.env.VITE_ERRAND_POD_ORIGIN ?? "").origin;
  const callback = new URL(callbackPath, base);
  let popup: Window | null = null;
  const auth = createPodAuth({
    clientId: loopback ? { dynamicRegistration: true } : new URL("clientid.jsonld", base).href,
    redirectUri: callback.href,
    allowInsecureLoopback: loopback,
    boundary: { eligible: (url) => url.origin === allowedPodOrigin },
    ui: {
      getWebId: async () => {
        throw new Error(signInFailed);
      },
      getCode: (url, signal) => {
        if (!popup || url.searchParams.get("prompt")?.split(/\s+/).includes("none"))
          return Promise.reject(new Error(signInFailed));
        return waitForCode(popup, url, callback, signal);
      },
    },
  });

  function SignIn() {
    const [busy, setBusy] = useState(true);
    const [message, setMessage] = useState("");
    const [session, setSession] = useState<ReactNode>();

    const openSession = useCallback(async (identity: Identity) => {
      const [storage] = identity.storages;
      if (
        !identity.webId ||
        identity.protocol !== "solid-oidc" ||
        !storage ||
        identity.storages.length !== 1
      ) {
        setMessage(noStorage);
        return;
      }
      if (
        !isTestModeIssuer(
          identity.issuer,
          allowedPodOrigin,
          import.meta.env.VITE_ERRAND_OIDC_ORIGIN,
        )
      ) {
        setMessage("The signed-in identity provider must match the configured test mode origin.");
        return;
      }
      const counter = await createRealPodCounter({
        fetch: auth.nonInteractiveFetch,
        storageRoot: storage,
        url: new URL("errand-test-real-counter.ttl", storage).href,
        writer: identity.webId,
      });
      setSession(renderSession({ webId: identity.webId, storage }, counter));
    }, []);

    useEffect(() => {
      void auth
        .restore()
        .then((identity) => {
          if (identity) return openSession(identity);
        })
        .catch(() => setMessage(signInFailed))
        .finally(() => setBusy(false));
    }, [openSession]);

    async function signIn(webId: string) {
      const address = URL.parse(webId.trim());
      if (
        !address ||
        address.username ||
        address.password ||
        (address.protocol !== "https:" &&
          !(
            loopback &&
            address.protocol === "http:" &&
            ["localhost", "127.0.0.1", "[::1]"].includes(address.hostname)
          ))
      ) {
        setMessage("Enter a valid WebID URL.");
        return;
      }
      popup = window.open("about:blank", "_blank", "popup=yes,width=480,height=760");
      if (!popup) {
        setMessage("Allow popups to sign in with your pod.");
        return;
      }
      setBusy(true);
      setMessage("");
      try {
        await openSession(
          await auth.login({ webId: address.href }, { signal: AbortSignal.timeout(300_000) }),
        );
      } catch {
        setMessage(signInFailed);
      } finally {
        popup?.close();
        popup = null;
        setBusy(false);
      }
    }

    if (session) return session;
    return (
      <main className="column">
        <p className="demo-label">Test mode: testnet money only</p>
        <h1>Sign in with your pod</h1>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const webId = new FormData(event.currentTarget).get("webId");
            if (typeof webId === "string" && !busy) void signIn(webId);
          }}
        >
          <label htmlFor="errand-webid">WebID</label>{" "}
          <input
            id="errand-webid"
            name="webId"
            type="url"
            required
            disabled={busy}
            autoComplete="url"
          />{" "}
          <button type="submit" className="btn" disabled={busy}>
            Sign in
          </button>
        </form>
        {busy && <p role="status">Checking your pod sign-in…</p>}
        {message && <p role="alert">{message}</p>}
      </main>
    );
  }

  return <SignIn />;
}
