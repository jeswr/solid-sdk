// AUTHORED-BY Claude Opus 5.6
/** Real HTTP between the parties, on the loopback interface, with somebody on the path to the agent. */
import { createDirectHttpGuardedFetch } from "../../bindings/direct-http-guarded-fetch.js";
import { Buffer, createServer } from "../../platform/index.js";

type IncomingMessage = import("../../platform/index.js").IncomingMessage;
type ServerResponse = import("../../platform/index.js").ServerResponse;

const HOST = "127.0.0.1";

/** Longer than any turn of the model: a message to the agent waits for its decision. */
export const DEADLINE_MS = 30 * 60_000;

/** One HTTP request between the parties. It can reach the loopback interface and public hosts. */
export const exchange = createDirectHttpGuardedFetch({
  allowLoopback: true,
  maxBytes: 4 * 1024 * 1024,
  timeoutMs: DEADLINE_MS,
  maxRedirects: 0,
});

export async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export interface Served {
  readonly port: number;
  readonly url: (path: string) => string;
  close(): Promise<void>;
}

export async function serve(
  handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
): Promise<Served> {
  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, HOST, resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No loopback address");
  return {
    port: address.port,
    url: (path) => `http://${HOST}:${address.port}${path}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Passes every request on to `port`. `change` may alter the bytes. */
export const relay = (
  port: () => number,
  change: (bytes: Buffer) => Buffer | Promise<Buffer>,
): Promise<Served> =>
  serve(async (req, res) => {
    const bytes = await change(await body(req));
    const answer = await exchange(`http://${HOST}:${port()}${req.url}`, {
      method: req.method ?? "POST",
      headers: { "content-type": req.headers["content-type"] ?? "application/json" },
      body: new Uint8Array(bytes),
    });
    const reply = Buffer.from(await answer.arrayBuffer());
    const type = answer.headers.get("content-type");
    res
      .writeHead(answer.status, {
        "content-length": String(reply.length),
        ...(type ? { "content-type": type } : {}),
      })
      .end(reply);
  });
