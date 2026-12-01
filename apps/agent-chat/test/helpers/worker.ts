// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import { Worker as NodeWorker } from "node:worker_threads";
import type { EngineHost } from "../../src/engine/host/host.js";
import type { ClientEndpoint, FromHost, ToHost } from "../../src/engine/worker/protocol.js";
import { serveEngineHost } from "../../src/engine/worker/serve.js";

export function channelWorker(open?: typeof EngineHost.open, inspect?: (message: ToHost) => void) {
  const { port1: client, port2: server } = new MessageChannel();
  server.start();
  client.start();
  serveEngineHost(server, open);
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

export function bundledWorker(module: string): ClientEndpoint {
  const worker = new NodeWorker(
    `
      const { parentPort, workerData } = require("node:worker_threads");
      globalThis.self = {
        addEventListener: (type, receive) => {
          if (type === "message") parentPort.on("message", (data) => receive({ data }));
        },
        postMessage: (message) => parentPort.postMessage(message),
      };
      import(workerData).catch((error) => { throw error; });
    `,
    { eval: true, workerData: module },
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
