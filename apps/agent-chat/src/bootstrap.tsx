// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import { createRoot } from "react-dom/client";
import type { SampleFn } from "./engine/core.js";
import type { AppMode } from "./engine/mode.js";
import type { CounterRequest } from "./engine/pod-counter.js";
import { Session } from "./engine/session.js";
import type { RealPodIdentity } from "./real-sign-in.js";
import { App } from "./ui/App.js";
import "./styles.css";

import { openBrowserHost } from "./engine/worker/proxy.js";

declare const ERRAND_BUILD_COMMIT: string;

export function startApp(createWorker: () => Worker) {
  const url = new URL(window.location.href);
  const demoMode = url.searchParams.get("demo") === "1";
  let mode: AppMode = demoMode ? "demo" : "standard";
  if (import.meta.env.MODE === "real") {
    const entry = new URL("test-real.html", new URL(import.meta.env.BASE_URL, url.origin));
    const realRequested = !demoMode && url.searchParams.get("mode") === "test-real";
    if (realRequested !== (url.pathname === entry.pathname)) {
      url.pathname = realRequested ? entry.pathname : new URL("./", entry).pathname;
      window.location.replace(url.href);
      return;
    }
    if (realRequested) mode = "test-real";
  }

  const createSession = (podCounter?: CounterRequest) =>
    new Session({
      mode,
      commit: ERRAND_BUILD_COMMIT,
      ...(podCounter ? { podCounter } : {}),
      async openHost(options) {
        // Wait through a paint before asking the browser to load the host chunk.
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        if (import.meta.env.MODE === "real" && mode === "test-real") {
          const { createRealWorker } = await import("./real-worker.js");
          return openBrowserHost(options, createRealWorker);
        }
        return openBrowserHost(options, createWorker);
      },
    });
  const element = document.getElementById("root");
  if (!element) throw new Error("Missing root element");
  const root = createRoot(element);
  const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  const render = (session: Session, demoHref?: string, podIdentity?: RealPodIdentity) => (
    <App
      session={session}
      demoHref={demoHref}
      restoring={navigation?.type === "reload"}
      podIdentity={podIdentity}
    />
  );

  if (import.meta.env.MODE === "real" && mode === "test-real") {
    root.render(
      <p className="column" role="status">
        Starting test mode…
      </p>,
    );
    void import("./real-sign-in.js")
      .then(({ realPodSignIn }) => {
        root.render(
          realPodSignIn((identity, counter) => {
            const session = createSession(counter);
            void import("./real-model.js")
              .then(({ createRealModelSample }) => createRealModelSample())
              .then((sample) => {
                if (sample) session.enableLive(sample);
              })
              .catch(() => undefined);
            return render(session, undefined, identity);
          }),
        );
      })
      .catch(() =>
        root.render(
          <p className="column" role="alert">
            Could not start test mode.
          </p>,
        ),
      );
    return;
  }

  const session = createSession();
  const explorerEmbed = window.self !== window.top && url.pathname === "/app/";
  url.searchParams.set("demo", "1");
  const demoHref = explorerEmbed && !demoMode ? url.href : undefined;

  /** On a host that offers a model (the hosted preview's `sample` capability), allow a live core. */
  type Host = { use?: (name: string) => Promise<unknown> };
  const host = (window as unknown as { claude?: Host }).claude;
  if (host?.use) {
    void host
      .use("sample")
      .then((sample) => {
        if (typeof sample === "function") session.enableLive(sample as SampleFn);
      })
      .catch(() => undefined);
  }
  root.render(render(session, demoHref));
}
