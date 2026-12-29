// AUTHORED-BY Codex GPT-6.1 Sol
import type { RequestListener } from "node:http";
import { Readable } from "node:stream";
import { expect, it, vi } from "vitest";
import type { AgentHost } from "../host.js";
import { startPublicServer } from "./public-http.js";

const server = vi.hoisted(() => ({ handle: undefined as RequestListener | undefined }));
vi.mock("node:http", async (original) => ({
  ...(await original<typeof import("node:http")>()),
  createServer: (handle: RequestListener) => {
    server.handle = handle;
    return {
      once() {},
      listen(_port: number, _host: string, done: () => void) {
        done();
      },
      close(done: () => void) {
        done();
      },
      closeAllConnections() {},
    };
  },
}));

it.each([
  "sent",
  "duplicate",
] as const)("checks %s replies at response writing, after all acknowledgements", async (status) => {
  let expired = false;
  const releaseReply = vi.fn((_req: unknown, fresh: boolean) => {
    expect(fresh).toBe(status === "sent");
    return !expired;
  });
  const host = {
    call: async (work: () => Promise<unknown>) => work(),
    deliver: async () => ({
      step: { disposition: "accepted", messageId: "urn:request" },
      outbound: [
        { id: "urn:reply:1", envelope: { format: "awp-jws-compact/0.1", jws: "a.b.c" } },
        { id: "urn:reply:2", envelope: { format: "awp-jws-compact/0.1", jws: "d.e.f" } },
      ],
    }),
    ack: async () => {
      await Promise.resolve();
      expired = true;
    },
    agent: {
      rt: {
        recordBindingEvent() {},
        transmit: async () => ({ status, providerRef: "test" }),
        releaseReply,
      },
    },
  } as unknown as AgentHost;
  const listener = await startPublicServer(
    host,
    { version: 1, host: "127.0.0.1", port: 4319 },
    () => {},
  );
  try {
    const body = Buffer.from(
      JSON.stringify({ wire: { format: "awp-unsigned-json/0.1", payload: "{}" } }),
    );
    const req = Object.assign(Readable.from([body]), {
      method: "POST",
      url: "/awp/public",
      headers: { host: "127.0.0.1:4319", "content-length": String(body.length) },
    });
    let end = (_text: string) => {};
    const written = new Promise<string>((resolve) => {
      end = resolve;
    });
    const res = { writeHead: vi.fn(), end: (text: string) => end(text) };
    const handle = server.handle;
    if (!handle) throw new Error("Missing HTTP handler");
    handle(req as Parameters<RequestListener>[0], res as unknown as Parameters<RequestListener>[1]);
    expect(JSON.parse(await written)).toMatchObject({ outbound: [] });
    expect(releaseReply).toHaveBeenCalledTimes(2);
  } finally {
    await listener.close();
  }
});
