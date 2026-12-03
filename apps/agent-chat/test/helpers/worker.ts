// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import { Worker as NodeWorker } from "node:worker_threads";
import type { EngineHost } from "../../src/engine/host/host.js";
import type { ClientEndpoint, FromHost, ToHost } from "../../src/engine/worker/protocol.js";
import { serveEngineHost } from "../../src/engine/worker/serve.js";

export function channelWorker(
  open?: typeof EngineHost.open,
  inspect?: (message: ToHost) => void,
  inspectOutput?: (message: FromHost) => void,
) {
  const { port1: client, port2: server } = new MessageChannel();
  server.start();
  client.start();
  serveEngineHost(
    {
      addEventListener: server.addEventListener.bind(server),
      postMessage(message: FromHost) {
        inspectOutput?.(message);
        server.postMessage(message);
      },
    },
    open,
  );
  return {
    postMessage(message) {
      inspect?.(message);
      client.postMessage(message);
    },
    addEventListener(type: string, listener: (event: MessageEvent<FromHost>) => void) {
      client.addEventListener(type, listener as EventListener);
    },
    terminate() {
      client.close();
      server.close();
    },
  } satisfies ClientEndpoint;
}

export function bundledWorker(module: string, emulatePolicy = false): ClientEndpoint {
  const worker = new NodeWorker(
    `
      const { parentPort, workerData } = require("node:worker_threads");
      const events = new EventTarget();
      if (workerData.emulatePolicy)
        globalThis.fetch = async (url) => {
          events.dispatchEvent(Object.assign(new Event("securitypolicyviolation"), {
            effectiveDirective: "connect-src", blockedURI: new URL(url).origin, disposition: "enforce",
          }));
          throw new TypeError("Blocked by CSP");
        };
      globalThis.self = {
        addEventListener: (type, receive) => {
          if (type === "message") parentPort.on("message", (data) => receive({ data }));
          else events.addEventListener(type, receive);
        },
        removeEventListener: events.removeEventListener.bind(events),
        postMessage: (message) => parentPort.postMessage(message),
      };
      import(workerData.module).catch((error) => { throw error; });
    `,
    { eval: true, workerData: { module, emulatePolicy } },
  );
  let alive = true;
  return {
    postMessage: (message) => worker.postMessage(message),
    addEventListener(type: string, listener: (event: MessageEvent<FromHost>) => void) {
      if (type === "message")
        worker.on("message", (data: FromHost) => listener({ data } as MessageEvent<FromHost>));
      else if (type === "error") {
        worker.on("error", listener);
        worker.on("exit", () => {
          if (alive) listener({} as MessageEvent<FromHost>);
        });
      } else worker.on("messageerror", listener);
    },
    terminate() {
      alive = false;
      void worker.terminate();
    },
  };
}
