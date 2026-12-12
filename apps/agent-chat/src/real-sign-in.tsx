// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-wire)
import { AmbiguousIssuerError, type Identity } from "@jeswr/pod-auth";
import { classifyLoginInput, KNOWN_PROVIDERS } from "@jeswr/pod-auth/directory";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { BoundCounter } from "./engine/pod-counter.js";
import {
  allowsRealPodIssuer,
  createRealPodLogin,
  type RealPodIdentity,
  realPodIdentity,
} from "./real-pod-auth.js";
import { createRealPodCounter } from "./real-pod-counter.js";
import "./real-pod.css";

export type { RealPodIdentity } from "./real-pod-auth.js";

const callbackPath = "errand-auth-callback.html";
const signInFailed =
  "Could not sign in to your pod. Check your WebID or provider URL and try again.";
const noStorage = "Your WebID must identify exactly one eligible Solid storage.";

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

  const callback = new URL(callbackPath, base);
  const providers = KNOWN_PROVIDERS.filter((provider) => allowsRealPodIssuer(provider.issuer));
  let popup: Window | null = null;
  const { auth, login } = createRealPodLogin({
    clientId: loopback ? { dynamicRegistration: true } : new URL("clientid.jsonld", base).href,
    redirectUri: callback.href,
    allowInsecureLoopback: loopback,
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
      const pod = realPodIdentity(identity);
      if (!pod) {
        if (
          identity.storageDiscovery?.source === "none" &&
          identity.storageDiscovery.reason === "discovery-failed"
        ) {
          setMessage("Could not check your Solid storage. Reload to try again.");
          return;
        }
        await auth.retireIfOwnedBy(identity);
        setMessage(
          allowsRealPodIssuer(identity.issuer)
            ? noStorage
            : "Use the configured Solid identity provider.",
        );
        return;
      }
      const counter = await createRealPodCounter({
        fetch: auth.nonInteractiveFetch,
        storageRoot: pod.storage,
        url: new URL("errand-test-real-counter.ttl", pod.storage).href,
        writer: pod.webId,
      });
      setSession(renderSession(pod, counter));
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

    async function signIn(address: string, selection: "address" | "issuer" = "address") {
      if (busy || popup) return;
      if (classifyLoginInput(address, { allowInsecureLoopback: loopback }) === "invalid") {
        setMessage("Enter a valid WebID or provider URL.");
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
        await openSession(await login(address, AbortSignal.timeout(300_000), selection));
      } catch (error) {
        setMessage(
          error instanceof AmbiguousIssuerError
            ? "This WebID lists multiple providers. Enter a provider URL to choose one."
            : signInFailed,
        );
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
            const address = new FormData(event.currentTarget).get("webId");
            if (typeof address === "string") void signIn(address);
          }}
        >
          <label htmlFor="errand-webid">WebID or provider URL</label>{" "}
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
        {providers.length > 0 && (
          <fieldset className="pod-providers" disabled={busy}>
            <legend>Solid providers</legend>
            {providers.map((provider) => (
              <button
                key={provider.id}
                type="button"
                className="btn"
                onClick={() => void signIn(provider.issuer, "issuer")}
              >
                {provider.name}
              </button>
            ))}
          </fieldset>
        )}
        {busy && <p role="status">Checking your pod sign-in…</p>}
        {message && <p role="alert">{message}</p>}
      </main>
    );
  }

  return <SignIn />;
}
