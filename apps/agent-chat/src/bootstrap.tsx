// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import { createRoot } from "react-dom/client";
import type { SampleFn } from "./engine/core.js";
import { Session } from "./engine/session.js";
import { App } from "./ui/App.js";
import "./styles.css";

import { openBrowserHost } from "./engine/worker/proxy.js";

declare const ERRAND_BUILD_COMMIT: string;

export function startApp(createWorker: () => Worker) {
  const url = new URL(window.location.href);
  const demoMode = url.searchParams.get("demo") === "1";

  const session = new Session({
    demoMode,
    commit: ERRAND_BUILD_COMMIT,
    async openHost(options) {
      // Wait through a paint before asking the browser to load the host chunk.
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      return openBrowserHost(options, createWorker);
    },
  });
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

  const element = document.getElementById("root");
  if (!element) throw new Error("Missing root element");
  const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  createRoot(element).render(
    <App session={session} demoHref={demoHref} restoring={navigation?.type === "reload"} />,
  );
}
