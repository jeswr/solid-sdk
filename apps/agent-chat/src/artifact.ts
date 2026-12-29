// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import "@jeswr/agent-reference/strict-csp";
import { startApp } from "./bootstrap.js";
import { serveEngineHost } from "./engine/worker/serve.js";

if (typeof document === "undefined") {
  serveEngineHost(self);
} else {
  startApp(() => {
    // Both realms run the same bundled module, with a single copy of the reference engine.
    const source = document.querySelector("script[data-errand-artifact]")?.textContent;
    if (!source) throw new Error("The engine worker source is missing.");
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    try {
      return new Worker(url, { type: "module" });
    } finally {
      URL.revokeObjectURL(url);
    }
  });
}
