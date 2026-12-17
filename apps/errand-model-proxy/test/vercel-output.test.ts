// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-proxyapp)
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  finish,
  memoryConfig,
  message,
  origin,
  requestContext,
  start,
  stubConfig,
  stubUpstreams,
} from "./fixtures.ts";

const app = fileURLToPath(new URL("../", import.meta.url));
const bundle = "functions/api/model.func/bundle/server/index.mjs";
let directory: string;
let output: string;

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "errand-model-output-"));
  output = join(directory, ".vercel", "output");
  await promisify(execFile)(process.execPath, [
    join(app, "scripts/build-vercel-output.mjs"),
    directory,
  ]);
});

afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function json(path: string) {
  return JSON.parse(readFileSync(join(output, path), "utf8"));
}

it("builds one Node 24 function behind an exact route with noindex", () => {
  expect(readdirSync(output, { recursive: true })).toEqual(
    expect.arrayContaining([
      "builds.json",
      "config.json",
      "functions/api/model.func/.vc-config.json",
      bundle,
    ]),
  );
  expect(readdirSync(join(output, "functions", "api"))).toEqual(["model.func"]);
  expect(json("functions/api/model.func/.vc-config.json")).toEqual({
    runtime: "nodejs24.x",
    handler: "bundle/server/index.mjs",
    launcherType: "Nodejs",
    shouldAddHelpers: false,
    supportsResponseStreaming: true,
    maxDuration: 60,
  });
  expect(json("builds.json")).toEqual({ target: "production", builds: [] });
  expect(json("config.json")).toEqual({
    version: 3,
    routes: [
      { src: "^/.*$", headers: { "X-Robots-Tag": "noindex" }, continue: true },
      { src: "^/api/model$", dest: "/api/model" },
      { src: "^/.*$", status: 404 },
    ],
  });
});

type NodeHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

async function loadHandler(test: string): Promise<NodeHandler> {
  const url = pathToFileURL(join(output, bundle));
  url.searchParams.set("test", test);
  const module = await import(url.href);
  return module.default;
}

function request(chunks: Buffer[], url = "/api/model", method = "POST") {
  return Object.assign(Readable.from(chunks), {
    method,
    url,
    headers: {
      origin,
      "content-type": "application/json",
      "access-control-request-method": "POST",
    },
  }) as unknown as IncomingMessage;
}

class NodeResponse extends Writable {
  statusCode = 0;
  headers = new Headers();
  chunks: string[] = [];

  setHeader(key: string, value: string) {
    this.headers.set(key, value);
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error) => void) {
    const text = chunk.toString();
    this.chunks.push(text);
    this.emit("chunk", text);
    callback();
  }

  asServerResponse() {
    return this as unknown as ServerResponse;
  }
}

it.each([
  { mode: "Upstash", config: {} },
  { mode: "memory", config: memoryConfig },
])("writes the initial SSE frame before upstream completion in $mode mode", async ({
  mode,
  config,
}) => {
  // Memory stores are refused on a deployed instance, so the memory case runs locally.
  stubConfig({ ...config, VERCEL: mode === "memory" ? undefined : "1" });
  const waitUntil = vi.fn<(promise: Promise<void>) => void>();
  vi.stubGlobal(requestContext, { get: () => ({ waitUntil }) });
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(source) {
      controller = source;
    },
  });
  stubUpstreams(() => new Response(stream, { headers: { "content-type": "text/event-stream" } }));
  const handler = await loadHandler(`stream-${mode}`);
  const response = new NodeResponse();
  const first = new Promise<string>((resolve) => response.once("chunk", resolve));
  const handling = handler(
    request([Buffer.from(JSON.stringify(message))]),
    response.asServerResponse(),
  );

  try {
    controller.enqueue(encoder.encode(start));
    expect(await first).toBe(start);
    expect(response.statusCode).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(response.writableEnded).toBe(false);
  } finally {
    controller.enqueue(encoder.encode(finish));
    controller.close();
    await handling;
  }
  expect(response.chunks.join("")).toBe(start + finish);
  expect(waitUntil).toHaveBeenCalledExactlyOnceWith(expect.any(Promise));
  await waitUntil.mock.calls[0]?.[0];
});

it("enforces a byte cap ahead of either upstream and accepts exactly 64 KiB", async () => {
  stubConfig();
  const fetch = stubUpstreams(() =>
    Response.json({ usage: { input_tokens: 2, output_tokens: 3 } }),
  );
  const handler = await loadHandler("body-cap");
  const body = Buffer.from(JSON.stringify({ ...message, stream: false }).padEnd(65536));
  const oversized = new NodeResponse();
  await handler(request([body, Buffer.from(" ")]), oversized.asServerResponse());
  expect(oversized.statusCode).toBe(413);
  expect(fetch).not.toHaveBeenCalled();

  const accepted = new NodeResponse();
  await handler(request([body]), accepted.asServerResponse());
  expect(accepted.statusCode).toBe(200);
  expect(JSON.parse(accepted.chunks.join(""))).toEqual({
    usage: { input_tokens: 2, output_tokens: 3 },
  });
});

it("serves preflight at /api/model and returns 404 for neighboring paths", async () => {
  stubConfig();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const handler = await loadHandler("routes");
  for (const [path, status] of [
    ["/api/model", 204],
    ["/api/model/", 404],
    ["/api/model-extra", 404],
    ["/", 404],
  ] as const) {
    const response = new NodeResponse();
    await handler(request([], path, "OPTIONS"), response.asServerResponse());
    expect(response.statusCode).toBe(status);
    if (status === 204) expect(response.headers.get("access-control-allow-origin")).toBe(origin);
  }
  expect(fetch).not.toHaveBeenCalled();
});
