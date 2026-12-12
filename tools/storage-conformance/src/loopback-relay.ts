// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { NotificationsDependencies } from "@jeswr/pod-notifications";

/**
 * Disposable transport fixture for one local LWS subscription. The synthetic registration
 * credential is unrelated to either pod account. The inbox tests delivery, not the production
 * relay's signature verification, replay or persistence. It never dereferences posted data.
 */
export async function startLoopbackRelay(root: string, storage: string) {
  assert(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(root).hostname),
    "Relay requires a loopback target",
  );
  const id = randomBytes(16).toString("hex");
  const streamToken = randomBytes(32).toString("base64url");
  const credential = randomBytes(32).toString("base64url");
  let registered = false;
  let deliveries = 0;
  let stream: ServerResponse | undefined;

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const end = (status: number) => res.writeHead(status).end();
    if (req.headers.host !== host) return end(400);
    if (registered && req.method === "GET" && req.url === `/stream/${id}?token=${streamToken}`) {
      stream?.end();
      stream = res;
      res.once("close", () => {
        if (stream === res) stream = undefined;
      });
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write(": ready\n\n");
      return;
    }
    if (req.method !== "POST") return end(404);
    const registration = req.url === "/register";
    if (registration) {
      if (req.headers.authorization !== `Bearer ${credential}`) return end(403);
    } else if (!registered || req.url !== `/inbox/${id}`) return end(404);
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length;
      if (bytes > 1_048_576) {
        req.resume();
        return end(413);
      }
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body?.storage !== storage) return end(403);
    if (registration) {
      registered = true;
      res.writeHead(201, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ id, streamToken, inbox: `${url}/inbox/${id}` }));
    }
    if (
      ![body.type]
        .flat()
        .some(
          (type) => type === "Notification" || type === "https://www.w3.org/ns/lws#Notification",
        ) ||
      !body.activity
    )
      return end(400);
    if (!stream || stream.destroyed || stream.writableNeedDrain) return end(503);
    // Re-encode as one SSE record, even for pretty-printed envelopes and embedded newlines.
    stream.write(`id: ${++deliveries}\ndata: ${JSON.stringify(body)}\n\n`);
    return end(202);
  }

  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => res.writeHead(400).end());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  const host = `127.0.0.1:${address.port}`;
  const url = `http://${host}`;
  const relay: NotificationsDependencies["relay"] = { url, getIdToken: async () => credential };
  return {
    relay,
    get deliveries() {
      return deliveries;
    },
    async close() {
      stream?.end();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
