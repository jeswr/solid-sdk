// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { expect, it, vi } from "vitest";
import type { ClientEndpoint, FromHost } from "../src/engine/worker/protocol.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { serveEngineHost } from "../src/engine/worker/serve.js";
import { createRealWorker } from "../src/real-worker.js";

it("loads the test-real worker entry directly so it receives the response CSP", () => {
  const Worker = vi.fn(class {});
  vi.stubGlobal("Worker", Worker);
  vi.stubGlobal("location", new URL("https://errand.example/test-app/test-real.html"));
  vi.stubGlobal("document", {
    querySelector: () => ({ content: "/test-app/assets/errand-real-worker-test.js" }),
  });
  try {
    createRealWorker();
    expect(Worker).toHaveBeenCalledExactlyOnceWith(
      "https://errand.example/test-app/assets/errand-real-worker-test.js",
      { type: "module" },
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it("forwards worker CSP violations before the host opens", () => {
  const { port1: scope, port2: client } = new MessageChannel();
  const postMessage = vi.spyOn(scope, "postMessage");
  try {
    serveEngineHost(scope);
    scope.dispatchEvent(
      Object.assign(new Event("securitypolicyviolation"), {
        effectiveDirective: "script-src",
        blockedURI: "eval",
        disposition: "enforce",
      }),
    );
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "diagnostic",
      diagnostic: "securitypolicyviolation",
      effectiveDirective: "script-src",
      blockedURI: "eval",
      disposition: "enforce",
    });
  } finally {
    scope.close();
    client.close();
  }
});

it("reports a worker CSP diagnostic without interrupting an engine request", async () => {
  const events = new EventTarget();
  const endpoint = {
    postMessage: vi.fn(),
    terminate: vi.fn(),
    addEventListener(type: string, listener: (event: MessageEvent<FromHost>) => void) {
      events.addEventListener(type, listener as EventListener);
    },
  } satisfies ClientEndpoint;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const opening = WorkerHost.open(endpoint, { commit: "test" });
    const send = (data: unknown) => events.dispatchEvent(new MessageEvent("message", { data }));
    send({
      type: "diagnostic",
      diagnostic: "securitypolicyviolation",
      effectiveDirective: "script-src",
      blockedURI: "eval",
      disposition: "enforce",
    });
    send({ type: "result", id: 1, value: {} });
    await expect(opening).resolves.toBeInstanceOf(WorkerHost);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "securitypolicyviolation",
      "script-src",
      "eval",
      "enforce",
    );
    expect(endpoint.terminate).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
