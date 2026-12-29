// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { EventEmitter } from "node:events";
import http, { type RequestListener } from "node:http";
import { Readable } from "node:stream";
import { FakeEventSource } from "@jeswr/pod-notifications/testing";
import { afterEach, expect, test, vi } from "vitest";
import { publisher } from "../integration/notification-fixture.js";
import { startLoopbackRelay } from "./loopback-relay.js";
import { notifyCases } from "./notify-cases.js";
import type { ConformanceCase } from "./types.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Keep the Node handler, bytes, registration, subscription and events. Replace only TCP. */
function wire() {
  let handle: RequestListener;
  const host = "127.0.0.1:41234";
  const closeAllConnections = vi.fn();
  vi.spyOn(http, "createServer").mockImplementation(((listener: RequestListener) => {
    handle = listener;
    return {
      once() {},
      listen(port: number, address: string, ready: () => void) {
        expect(port).toBe(0);
        expect(address).toBe("127.0.0.1");
        ready();
      },
      address: () => ({ port: 41234 }),
      close: (done: () => void) => done(),
      closeAllConnections,
    };
  }) as unknown as typeof http.createServer);
  function dispatch(request: Request, stream?: FakeEventSource) {
    const url = new URL(request.url);
    return new Promise<Response>((resolve) => {
      const req = Object.assign(Readable.from(request.body ?? []), {
        headers: { ...Object.fromEntries(request.headers), host: url.host },
        url: url.pathname + url.search,
        method: request.method,
      });
      let status = 200;
      const res = Object.assign(new EventEmitter(), {
        writeHead(code: number) {
          status = code;
          return res;
        },
        end(body?: string) {
          res.emit("close");
          resolve(new Response(body, { status }));
        },
        write(chunk: string) {
          if (chunk.startsWith(": ready")) stream?.open();
          else {
            const line = chunk.split("\n")[1] as string;
            stream?.message(line.slice("data: ".length));
          }
        },
      });
      handle(req as never, res as never);
    });
  }
  const transport: typeof fetch = (input, init) => dispatch(new Request(input, init));
  vi.stubGlobal("fetch", transport);
  const streams: FakeEventSource[] = [];
  class Source extends FakeEventSource {
    constructor(url: string) {
      super(url);
      streams.push(this);
      queueMicrotask(() => {
        void dispatch(new Request(url), this);
      });
    }
  }
  vi.stubGlobal("EventSource", Source);
  return { host, streams, closeAllConnections };
}

test.each([
  "webhook-relay",
  "members-depth",
  "resource-update-delete",
])("%s goes through the registered inbox and SSE", async (id) => {
  const { streams, closeAllConnections } = wire();
  const fixture = await publisher("webhook");
  const scenario = notifyCases.find((item) => item.id === `SC-NOTIFY-${id}`) as ConformanceCase;
  await scenario.run(fixture.target);
  expect(fixture.subscriptions).toHaveLength(1);
  expect(fixture.deliveries).toBe(id === "members-depth" ? 3 : id === "webhook-relay" ? 1 : 2);
  expect(fixture.removals).toHaveLength(1);
  expect(streams[0]?.readyState).toBe(2);
  expect(closeAllConnections).toHaveBeenCalledOnce();
});

test("the fixture is isolated to loopback, a single registration and its storage id", async () => {
  const { host } = wire();
  const root = `http://${host}/`;
  await expect(startLoopbackRelay("https://pod.example/", root)).rejects.toThrow("loopback");
  const relay = await startLoopbackRelay(root, root);
  try {
    const post = (url: string, body: string, headers?: Record<string, string>) =>
      fetch(url, { method: "POST", body, headers });
    const register = `${root}register`;
    const body = JSON.stringify({ storage: root });
    expect((await post(register, body)).status).toBe(403);
    expect((await post("http://elsewhere.example/register", body)).status).toBe(400);
    const token = await relay.relay.getIdToken?.(new AbortController().signal);
    const headers = { authorization: `Bearer ${token}` };
    const { inbox, id } = (await (await post(register, body, headers)).json()) as {
      inbox: string;
      id: string;
    };
    expect((await fetch(`${root}stream/${id}?token=wrong`)).status).toBe(404);
    expect((await post(`${inbox}bad`, body)).status).toBe(404);
    expect((await post(inbox, "x".repeat(1048577))).status).toBe(413);
    expect((await post(inbox, "malformed")).status).toBe(400);
    expect((await post(inbox, '{"storage":"foreign"}')).status).toBe(403);
    expect((await post(inbox, body)).status).toBe(400);
    expect(
      (await post(inbox, JSON.stringify({ type: "Notification", storage: root, activity: [{}] })))
        .status,
    ).toBe(503);
    expect(relay.deliveries).toBe(0);
  } finally {
    await relay.close();
  }
});
