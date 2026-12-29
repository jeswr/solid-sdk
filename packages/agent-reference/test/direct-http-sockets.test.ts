// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-c)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { once } from "events";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { createServer, type RequestListener } from "http";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { connect } from "net";
import { expect, it, vi } from "vitest";
import type { OutboundMessage, StepResult } from "../src/runtime/agent.js";
import type {
  TransmissionIo,
  TransmitRequest,
  TransmitResult,
} from "../src/runtime/transmission.js";
import { requireLoopback } from "./helpers/direct-http-loopback.js";

// Load the engine before the client stack, as a host does.
await import("../dist/engine/load.js");
const { ResponseBodyTooLargeError } = await import("@jeswr/guarded-fetch");
const { carriageBytes, LEGACY_MEDIA_TYPE } = await import("../src/wire/carriage.js");
const { DIRECT_HTTP_PATH, DirectHttpBinding, DirectHttpTransportError } = await import(
  "../src/bindings/direct-http.js"
);

const host = "127.0.0.1";
const message: OutboundMessage["message"] = {
  id: "urn:test:message",
  conversation: "urn:test:conversation",
  profile: "urn:test:profile",
  configuration: "urn:test:configuration",
  kind: "describe",
  from: { actor: "urn:test:caller" },
  to: { actor: "urn:test:peer" },
  createdAt: "2026-11-13T09:00:00.000Z",
  expiresAt: "2026-11-13T09:01:00.000Z",
  body: {},
};
// The socket tests observe framing and transport. Signed-message admission is covered separately.
const outbound: OutboundMessage = {
  id: message.id,
  conversation: message.conversation,
  kind: message.kind,
  toActor: message.to?.actor,
  endpoints: [],
  wire: { format: "awp-jws-compact/0.1", jws: "a.b.c" },
  message,
};
const accepted: StepResult = { disposition: "accepted", outbound: [], decisions: [] };

function runtime(port?: number) {
  return {
    receive: vi.fn(async () => accepted),
    endpointsFor: () => (port === undefined ? [] : [`http://${host}:${port}${DIRECT_HTTP_PATH}`]),
    disclosureHold: () => ({ protected: false, holds: true }),
    transmit: async (_request: TransmitRequest, io: TransmissionIo): Promise<TransmitResult> => {
      const result = await io.send(outbound);
      return result.outcome === "accepted"
        ? { status: "sent", providerRef: result.providerRef, reconciled: false }
        : { status: "not-sent", detail: result.detail };
    },
  };
}

async function serve(onRequest: RequestListener, use: (port: number) => Promise<void>) {
  await using server = createServer(onRequest);
  await once(server.listen(0, host), "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a loopback address");
  try {
    await use(address.port);
  } finally {
    server.closeAllConnections();
  }
}

it("loads the Node client, which sends whatever global dispatcher the import order leaves", async () => {
  // guarded-fetch tests that this entry sends under a foreign dispatcher and that its root entry
  // refuses. The import order here leaves Node's own dispatcher, under which both would send.
  const { createDirectHttpGuardedFetch } = await import(
    "../src/bindings/direct-http-guarded-fetch.js"
  );
  const { createNodeGuardedFetch } = await import("@jeswr/guarded-fetch/node");
  expect(createDirectHttpGuardedFetch).toBe(createNodeGuardedFetch);
});

it("sends over guarded HTTP after loading the engine and requests identity encoding", async (ctx) => {
  await requireLoopback(ctx);
  const headers = vi.fn();
  await serve(
    (req, res) => {
      headers(req.headers);
      req.resume();
      res.writeHead(202, { "content-length": "0" }).end();
    },
    async (port) => {
      const client = new DirectHttpBinding(runtime(port), { allowLoopback: true });
      expect(await client.send(outbound)).toMatchObject({ response: { status: 202 } });
      expect(headers).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ "accept-encoding": "identity" }),
      );
    },
  );
});

it("returns a real 307 without following it", async (ctx) => {
  await requireLoopback(ctx);
  const paths: (string | undefined)[] = [];
  await serve(
    (req, res) => {
      paths.push(req.url);
      req.resume();
      if (req.url === DIRECT_HTTP_PATH) {
        res.writeHead(307, { location: "/redirected", "content-length": "0" }).end();
      } else {
        res.writeHead(202, { "content-length": "0" }).end();
      }
    },
    async (port) => {
      const peer = runtime(port);
      const client = new DirectHttpBinding(peer, { allowLoopback: true });
      expect(await client.send(outbound)).toMatchObject({ response: { status: 307 } });
      expect(paths).toEqual([DIRECT_HTTP_PATH]);
      expect(peer.receive).not.toHaveBeenCalled();
    },
  );
});

it.for([
  "reset",
  "truncation",
  "timeout",
] as const)("retries a response %s once with identical bytes", async (failure, ctx) => {
  await requireLoopback(ctx);
  const bodies: Buffer[] = [];
  await serve(
    (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        bodies.push(Buffer.concat(chunks));
        if (failure === "reset") req.socket.resetAndDestroy();
        if (failure === "truncation") {
          res.writeHead(200, { "content-type": LEGACY_MEDIA_TYPE, "content-length": "100" });
          res.write("{", () => req.socket.end());
        }
        // A timeout leaves the response open until the client aborts.
      });
    },
    async (port) => {
      const peer = runtime(port);
      const client = new DirectHttpBinding(peer, { allowLoopback: true, deadlineMs: 500 });
      await expect(client.send(outbound)).rejects.toBeInstanceOf(DirectHttpTransportError);
      const expected = Buffer.from(carriageBytes(outbound.wire).bytes);
      expect(bodies).toEqual([expected, expected]);
      expect(peer.receive).not.toHaveBeenCalled();
    },
  );
});

it("refuses an oversize response without retrying or dispatching it", async (ctx) => {
  await requireLoopback(ctx);
  const hit = vi.fn();
  await serve(
    (req, res) => {
      hit();
      req.resume();
      res.writeHead(200, { "content-type": LEGACY_MEDIA_TYPE }).end(Buffer.alloc(129));
    },
    async (port) => {
      const peer = runtime(port);
      const client = new DirectHttpBinding(peer, { allowLoopback: true, maxEnvelopeBytes: 128 });
      await expect(client.send(outbound)).rejects.toBeInstanceOf(ResponseBodyTooLargeError);
      expect(hit).toHaveBeenCalledTimes(1);
      expect(peer.receive).not.toHaveBeenCalled();
    },
  );
});

async function rawPost(port: number, framing: string, body = "") {
  const socket = connect(port, host);
  try {
    let response = "";
    socket.setEncoding("utf8").on("data", (chunk: string) => {
      response += chunk;
    });
    socket.write(
      `POST ${DIRECT_HTTP_PATH} HTTP/1.1\r\nHost: ${host}\r\nContent-Type: ${LEGACY_MEDIA_TYPE}\r\n${framing}\r\n\r\n${body}`,
    );
    await once(socket, "close", { signal: AbortSignal.timeout(2_000) });
    return response;
  } finally {
    socket.destroy();
  }
}

it.for([
  {
    framing: "Transfer-Encoding: chunked",
    body: "2\r\n{}\r\n0\r\n\r\n",
    status: 400,
    deadlineMs: 300,
  },
  { framing: "Content-Length: 17", body: "", status: 413, deadlineMs: 300 },
  { framing: "Content-Length: 2", body: "{", status: 408, deadlineMs: 300 },
  { framing: "Content-Length: 2", body: "{", status: 408, deadlineMs: 10_000 },
])("enforces request framing and read deadlines on the socket ($status within a $deadlineMs ms budget)", async ({
  framing,
  body,
  status,
  deadlineMs,
}, ctx) => {
  await requireLoopback(ctx);
  const peer = runtime();
  const binding = new DirectHttpBinding(peer, { maxEnvelopeBytes: 16, deadlineMs });
  await using listener = await binding.listen();
  expect(await rawPost(listener.port, framing, body)).toMatch(new RegExp(`^HTTP/1.1 ${status} `));
  expect(peer.receive).not.toHaveBeenCalled();
});

it("serves a valid request during an idle burst and promptly closes idle sockets", async (ctx) => {
  await requireLoopback(ctx);
  const peer = runtime();
  const binding = new DirectHttpBinding(peer, { maxInProgress: 2 });
  await using listener = await binding.listen();
  const idle = Array.from({ length: 16 }, () => connect(listener.port, host));
  try {
    const signal = AbortSignal.timeout(2_000);
    const closed = Promise.all(idle.map((socket) => once(socket, "close", { signal })));
    const request = Promise.all(idle.map((socket) => once(socket, "connect", { signal }))).then(
      () => rawPost(listener.port, "Content-Length: 2", "{}"),
    );
    const [response] = await Promise.all([request, closed]);
    expect(response).toMatch(/^HTTP\/1\.1 202 /);
    expect(peer.receive).toHaveBeenCalledExactlyOnceWith(
      carriageBytes({}),
      expect.objectContaining({ directHttp: {} }),
    );
  } finally {
    for (const socket of idle) socket.destroy();
  }
});
