// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import "@jeswr/agent-reference/strict-csp";
import { serveEngineHost } from "./serve.js";

if (import.meta.env.MODE === "real") {
  serveEngineHost(self, async (options) => {
    if (options.mode === "test-real") {
      const { verifyWorkerPolicy } = await import("./real-csp.js");
      const pod = import.meta.env.VITE_ERRAND_POD_ORIGIN;
      await verifyWorkerPolicy([pod, import.meta.env.VITE_ERRAND_OIDC_ORIGIN || pod], self);
    }
    const { EngineHost } = await import("../host/host.js");
    return EngineHost.open(options);
  });
} else {
  serveEngineHost(self);
}
