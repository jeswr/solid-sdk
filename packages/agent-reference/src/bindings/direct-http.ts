// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-c)

import { ResponseBodyTooLargeError } from "@jeswr/guarded-fetch";
import { DEFAULT_LIMITS } from "../core/limits.js";
import { createServer } from "../platform/index.js";
import type { AgentRuntime, OutboundMessage, StepResult } from "../runtime/agent.js";
import { respondWithReplies, type TransmitResult, wireDigest } from "../runtime/transmission.js";
import { carriageBytes, DOCUMENT_MEDIA_TYPE, LEGACY_MEDIA_TYPE } from "../wire/carriage.js";
import type { ByteMessage } from "./bytes.js";
import { declinesReceipt } from "./receipt.js";

type IncomingMessage = import("../platform/index.js").IncomingMessage;
type ServerResponse = import("../platform/index.js").ServerResponse;

export const DIRECT_HTTP_BINDING = "direct-http/0.1";
export const DIRECT_HTTP_PATH = "/awp/exchange";

const LOOPBACK = ["127.0.0.1", "::1"];
const DEFAULT_DEADLINE_MS = 10_000;
const MAX_HEADER_MS = 1_000;
const CONNECTION_MARGIN = 32;

type HeadersMap = Readonly<Record<string, string | readonly string[] | undefined>>;
type RequestHead = { readonly method: string; readonly path: string; readonly headers: HeadersMap };

export interface DirectHttpRequest extends RequestHead {
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array<ArrayBuffer>;
}

export interface DirectHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array<ArrayBuffer>;
}

export type DirectHttpExchange = (
  endpoint: URL,
  request: DirectHttpRequest,
) => Promise<DirectHttpResponse>;

/** An attempted delivery for which no complete HTTP response could be recovered. */
export class DirectHttpTransportError extends Error {
  constructor(cause?: unknown) {
    super("Direct HTTP delivery failed", { cause });
  }
}

/** No HTTP response: the runtime refused, already sent, or could not resolve the send. */
export class DirectHttpTransmissionError extends Error {
  readonly status: TransmitResult["status"];
  readonly reason?: string;
  readonly detail: string;

  constructor(result: TransmitResult) {
    const detail = "detail" in result ? result.detail : "Message already sent; nothing sent again";
    const reason = "reason" in result ? result.reason : undefined;
    super(`Direct HTTP transmission ${reason ?? result.status}: ${detail}`);
    this.status = result.status;
    this.reason = reason;
    this.detail = detail;
  }
}

export function directHttpRequest(message: ByteMessage): DirectHttpRequest {
  const body = new Uint8Array(message.bytes);
  return {
    method: "POST",
    path: DIRECT_HTTP_PATH,
    headers: bodyHeaders(body, message.mediaType),
    body,
  };
}

function bodyHeaders(body: Uint8Array, mediaType?: string): Record<string, string> {
  return {
    "content-length": String(body.byteLength),
    ...(mediaType === undefined ? {} : { "content-type": mediaType }),
  };
}

function empty(status: number): DirectHttpResponse {
  return { status, headers: { "content-length": "0" }, body: new Uint8Array() };
}

function endpointUrl(raw: string, allowLoopback: boolean): URL | undefined {
  const url = URL.parse(raw);
  if (!url || url.pathname !== DIRECT_HTTP_PATH || url.href.includes("?") || url.href.includes("#"))
    return undefined;
  if (url.username || url.password) return undefined;
  const local = LOOPBACK.includes(url.hostname.replace(/^\[|\]$/g, ""));
  if (url.protocol === "https:" || (url.protocol === "http:" && allowLoopback && local)) return url;
  return undefined;
}

function contentType(value: string | undefined): string | undefined {
  const type = value?.toLowerCase();
  return type === LEGACY_MEDIA_TYPE || type === DOCUMENT_MEDIA_TYPE ? type : undefined;
}

function headerValues(headers: HeadersMap): Map<string, string | undefined> {
  const values = new Map<string, string | undefined>();
  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase();
    const single = typeof value === "string" ? value : value?.length === 1 ? value[0] : undefined;
    values.set(key, values.has(key) ? undefined : single);
  }
  return values;
}

function requestFrame(head: RequestHead, maxBytes: number) {
  if (head.method !== "POST" || head.path !== DIRECT_HTTP_PATH) return { error: 400 };
  const headers = headerValues(head.headers);
  if (
    [
      "transfer-encoding",
      "content-encoding",
      "authorization",
      "proxy-authorization",
      "cookie",
      "expect",
    ].some((name) => headers.has(name))
  )
    return { error: 400 };
  const raw = headers.get("content-length");
  if (raw === undefined || !/^\d+$/.test(raw)) return { error: 400 };
  const length = Number(raw);
  if (length > maxBytes) return { error: 413 };
  const mediaType = contentType(headers.get("content-type"));
  if (!length || !mediaType) return { error: 400 };
  return { length, mediaType };
}

type DirectHttpRuntime = Pick<
  AgentRuntime,
  "receive" | "endpointsFor" | "replyWithheld" | "transmit"
> &
  /** Needed under version 0.2 of the agreement rules, to see that a peer did not take a receipt. */
  Partial<Pick<AgentRuntime, "commitment">>;

export interface DirectHttpOptions {
  readonly maxEnvelopeBytes?: number;
  readonly maxInProgress?: number;
  readonly deadlineMs?: number;
  /** Permit pinned literal loopback endpoints over plain HTTP for local runs. */
  readonly allowLoopback?: boolean;
  /** Send replies later to the pinned peer via send(). Synchronous replies are also returned to identical retries. */
  readonly deferReplies?: boolean;
  /** Trusted host hook for observing the local runtime result and scheduling its outbound work. */
  readonly onReceive?: (result: StepResult) => void;
  /** Injectable HTTP exchange for socket-free hosting; binding framing and admission still run. */
  readonly exchange?: DirectHttpExchange;
}

export interface DirectHttpListenOptions {
  readonly port?: number;
  readonly host?: string;
  /** The operator terminates HTTPS and enforces public connection limits before forwarding. */
  readonly httpsTermination?: true;
}

export interface DirectHttpListener {
  /** The listener's local address, for loopback fixture pinning. */
  readonly port: number;
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

/**
 * Anonymous HTTP carriage with pinned endpoints. Every POST, retry and synchronous reply
 * passes through the runtime's current transmission checks and durable send record.
 * Identical peer retries may recover a recorded reply while its disclosure still holds.
 */
export class DirectHttpBinding {
  private readonly maxEnvelopeBytes: number;
  private readonly maxInProgress: number;
  private readonly deadlineMs: number;
  private readonly allowLoopback: boolean;
  private inProgress = 0;

  constructor(
    private readonly runtime: DirectHttpRuntime,
    private readonly options: DirectHttpOptions = {},
  ) {
    this.maxEnvelopeBytes = options.maxEnvelopeBytes ?? DEFAULT_LIMITS.maxEnvelopeBytes;
    this.maxInProgress = options.maxInProgress ?? 8;
    this.deadlineMs = options.deadlineMs ?? DEFAULT_DEADLINE_MS;
    this.allowLoopback = options.allowLoopback ?? false;
    for (const value of [this.maxEnvelopeBytes, this.maxInProgress, this.deadlineMs])
      if (!Number.isSafeInteger(value) || value <= 0 || value > 2 ** 31 - 1)
        throw new RangeError("Invalid direct HTTP limit");
  }

  handle(request: DirectHttpRequest): Promise<DirectHttpResponse> {
    return this.handleBody(request, async () => request.body);
  }

  /** Shared framing and pre-dispatch deadline for materialized and streaming request bodies. */
  async handleBody(
    head: RequestHead,
    read: (length: number, signal: AbortSignal) => Promise<Uint8Array>,
    remainingMs = this.deadlineMs,
    write?: (response: DirectHttpResponse) => void,
  ): Promise<DirectHttpResponse> {
    if (remainingMs <= 0) return empty(408);
    const frame = requestFrame(head, this.maxEnvelopeBytes);
    if (frame.error !== undefined) return empty(frame.error);
    if (this.inProgress >= this.maxInProgress) return empty(503);
    this.inProgress++;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(controller.signal.reason);
      }, remainingMs);
    });
    try {
      let bytes: Uint8Array;
      try {
        bytes = await Promise.race([deadline, read(frame.length, controller.signal)]);
      } catch {
        return empty(controller.signal.aborted ? 408 : 400);
      } finally {
        clearTimeout(timer);
      }
      if (controller.signal.aborted) return empty(408);
      if (bytes.byteLength > this.maxEnvelopeBytes) return empty(413);
      if (bytes.byteLength !== frame.length) return empty(400);
      // Once dispatched, the runtime may act on the message. Return its completed result.
      const directHttpResponse = this.options.deferReplies ? undefined : {};
      const result = await this.runtime.receive(
        { bytes, mediaType: frame.mediaType } satisfies ByteMessage,
        { binding: DIRECT_HTTP_BINDING, directHttp: {}, directHttpResponse },
      );
      this.options.onReceive?.(result);
      if (result.malformedCarriage) return empty(400);
      if (this.options.deferReplies || !result.messageId) return empty(202);
      const reply = result.outbound.find((out) => out.message.inReplyTo === result.messageId);
      if (!reply) return empty(202);
      const responseFor = (outbound: OutboundMessage): DirectHttpResponse => {
        const message = carriageBytes(outbound.wire);
        return {
          status: 200,
          headers: bodyHeaders(message.bytes, message.mediaType),
          body: new Uint8Array(message.bytes),
        };
      };
      // Socket carriage writes in the dispatch fence's own turn. Materialized
      // carriage hands the checked response back to its caller there.
      return await new Promise<DirectHttpResponse>((resolve, reject) => {
        let withheld = false;
        respondWithReplies(
          this.runtime,
          [
            {
              request: {
                messageId: reply.id,
                binding: DIRECT_HTTP_BINDING,
                externalId: `direct-http:${reply.id}`,
                wireDigest: wireDigest(reply.wire),
                directHttpResponse,
              },
              reply: responseFor(reply),
              providerRef: "direct-http:200",
              prepare: (outbound) => {
                const response = responseFor(outbound);
                return response.body.byteLength > this.maxEnvelopeBytes
                  ? { rejected: "Direct HTTP reply exceeds the envelope limit" }
                  : { reply: response };
              },
            },
          ],
          (included) => {
            const reply = included[0];
            withheld = !reply || reply.body.byteLength > this.maxEnvelopeBytes;
            if (!reply || withheld) return;
            write?.(reply);
            resolve(reply);
          },
          // Without a reply, the answer waits until the record says why.
        ).then(() => withheld && resolve(empty(202)), reject);
      });
    } catch {
      return empty(500);
    } finally {
      this.inProgress--;
    }
  }

  async send(out: OutboundMessage): Promise<{ response: DirectHttpResponse; reply?: StepResult }> {
    const exchange = this.options.exchange;
    const attempt = async () => {
      let response: DirectHttpResponse | undefined;
      let failure: unknown;
      const result = await this.runtime.transmit(
        {
          messageId: out.id,
          binding: DIRECT_HTTP_BINDING,
          externalId: `direct-http:${out.id}`,
          wireDigest: wireDigest(out.wire),
        },
        {
          idempotentResend: true,
          send: async (outbound, lastCheck) => {
            let attempted = false;
            // The peer's address and the message are fine, so a later try can still succeed.
            let preparing = false;
            try {
              if (!outbound.toActor) throw new Error("Direct HTTP needs an addressed peer");
              const endpoint = (
                outbound.endpoints.length
                  ? outbound.endpoints
                  : this.runtime.endpointsFor(outbound.toActor)
              )
                .map((raw) => endpointUrl(raw, this.allowLoopback))
                .find((url) => url !== undefined);
              if (!endpoint) throw new Error("No direct HTTP endpoint pinned for this peer");
              const request = directHttpRequest(carriageBytes(outbound.wire));
              if (request.body.byteLength > this.maxEnvelopeBytes)
                throw new Error("Direct HTTP request exceeds the envelope limit");
              let received: DirectHttpResponse;
              if (exchange) {
                lastCheck();
                attempted = true;
                received = await exchange(endpoint, request);
              } else {
                preparing = true;
                received = await this.guardedExchange(endpoint, request, () => {
                  lastCheck();
                  attempted = true;
                });
              }
              const mediaType = this.responseMediaType(received);
              if (received.status === 200 || received.status === 202) {
                response = received;
                const { body } = received;
                if (
                  mediaType &&
                  body.byteLength > 0 &&
                  (await declinesReceipt(this.runtime, out.id, () => ({ bytes: body, mediaType })))
                )
                  return { outcome: "rejected", detail: "The peer did not take the receipt" };
                return { outcome: "accepted", providerRef: `direct-http:${received.status}` };
              }
              if ((received.status >= 300 && received.status < 500) || received.status === 503) {
                response = received;
                return { outcome: "rejected", detail: `HTTP ${received.status}` };
              }
              throw new Error(`Unresolved direct HTTP response: HTTP ${received.status}`);
            } catch (error) {
              failure = error;
              if (!attempted)
                return {
                  outcome: preparing ? "unsent" : "rejected",
                  detail: error instanceof Error ? error.message : String(error),
                };
              throw error;
            }
          },
        },
      );
      if (result.status === "refused" || result.status === "duplicate")
        throw new DirectHttpTransmissionError(result);
      if (failure !== undefined) throw failure;
      if (!response) throw new DirectHttpTransmissionError(result);
      return response;
    };
    let response: DirectHttpResponse;
    try {
      response = await attempt();
    } catch (error) {
      if (!(error instanceof DirectHttpTransportError)) throw error;
      response = await attempt();
    }
    if (!response.body.byteLength) return { response };
    // Admission is separate from delivery: transmit has already recorded the HTTP outcome.
    const mediaType = this.responseMediaType(response);
    if (!mediaType) throw new Error("Malformed direct HTTP response");
    const reply = await this.runtime.receive(
      { bytes: response.body, mediaType } satisfies ByteMessage,
      { binding: DIRECT_HTTP_BINDING, directHttp: { replyTo: out.id } },
    );
    return { response, reply };
  }

  private responseMediaType(response: DirectHttpResponse): string | undefined {
    const headers = headerValues(response.headers);
    const mediaType = contentType(headers.get("content-type"));
    const length = headers.get("content-length");
    if (
      !Number.isInteger(response.status) ||
      (response.body.byteLength > 0 && !mediaType) ||
      headers.has("content-encoding") ||
      response.body.byteLength > this.maxEnvelopeBytes ||
      (headers.has("content-length") &&
        (length === undefined ||
          !/^\d+$/.test(length) ||
          Number(length) !== response.body.byteLength))
    )
      throw new Error("Malformed direct HTTP response");
    return mediaType;
  }

  private async guardedExchange(
    endpoint: URL,
    request: DirectHttpRequest,
    beforeDispatch: () => void,
  ): Promise<DirectHttpResponse> {
    const { createDirectHttpGuardedFetch } = await import("./direct-http-guarded-fetch.js");
    let attempted = false;
    const guardedFetch = createDirectHttpGuardedFetch({
      allowLoopback: this.allowLoopback,
      maxBytes: this.maxEnvelopeBytes,
      timeoutMs: this.deadlineMs,
      maxRedirects: 0,
      beforeDispatch: () => {
        beforeDispatch();
        attempted = true;
      },
    });
    let response: Response;
    try {
      response = await guardedFetch(endpoint, {
        method: request.method,
        headers: { ...request.headers, "accept-encoding": "identity" },
        body: request.body,
        credentials: "omit",
        redirect: "manual",
      });
    } catch (error) {
      if (attempted && !(error instanceof ResponseBodyTooLargeError))
        throw new DirectHttpTransportError(error);
      throw error;
    }
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: new Uint8Array(await response.arrayBuffer()),
    };
  }

  listen(options: DirectHttpListenOptions = {}): Promise<DirectHttpListener> {
    return listen(this, this.deadlineMs, this.maxInProgress, options);
  }
}

/** Read exactly the length that the handler has already validated. */
function readBody(req: IncomingMessage, length: number, signal: AbortSignal): Promise<Uint8Array> {
  const bytes = new Uint8Array(length);
  let offset = 0;
  return new Promise((resolve, reject) => {
    const stop = () => {
      cleanup();
      req.pause();
      reject(new Error("Incomplete HTTP body"));
    };
    const data = (chunk: Uint8Array) => {
      if (offset + chunk.byteLength > bytes.byteLength) {
        stop();
        return;
      }
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    };
    const end = () => {
      cleanup();
      if (offset === length) resolve(bytes);
      else reject(new Error("Incomplete HTTP body"));
    };
    const cleanup = () => {
      req.off("data", data).off("end", end).off("close", stop);
      signal.removeEventListener("abort", stop);
    };
    req.on("data", data).once("end", end).once("close", stop);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
  });
}

async function listen(
  binding: DirectHttpBinding,
  deadlineMs: number,
  maxInProgress: number,
  { host = "127.0.0.1", port = 0, httpsTermination }: DirectHttpListenOptions,
): Promise<DirectHttpListener> {
  if (!LOOPBACK.includes(host) && httpsTermination !== true)
    throw new Error("Non-loopback direct HTTP requires declared HTTPS termination");
  const pendingHeaders = new WeakMap<
    IncomingMessage["socket"],
    { timer: ReturnType<typeof setTimeout>; expires: number }
  >();
  const incoming = async (req: IncomingMessage, res: ServerResponse) => {
    const pending = pendingHeaders.get(req.socket);
    clearTimeout(pending?.timer);
    req.on("error", () => {
      /* The ensuing close aborts the read. */
    });
    let written = false;
    const write = (response: DirectHttpResponse) => {
      if (res.destroyed) throw new Error("The response connection closed before dispatch");
      written = true;
      res
        .writeHead(response.status, { ...response.headers, connection: "close" })
        .end(response.body);
    };
    const response = await binding.handleBody(
      { method: req.method ?? "", path: req.url ?? "", headers: req.headersDistinct },
      (length, signal) => readBody(req, length, signal),
      pending ? pending.expires - performance.now() : deadlineMs,
      write,
    );
    if (!written && !res.destroyed) write(response);
  };
  const headerTimeoutMs = Math.min(deadlineMs, MAX_HEADER_MS);
  const server = createServer(
    { headersTimeout: headerTimeoutMs, keepAliveTimeout: headerTimeoutMs, requestTimeout: 0 },
    incoming,
  );
  // Short-lived connections awaiting headers have their own margin above the work limit.
  server.maxConnections = maxInProgress + CONNECTION_MARGIN;
  server.maxRequestsPerSocket = 1;
  server.on("checkContinue", incoming);
  server.on("checkExpectation", incoming);
  server.on("connection", (socket) => {
    // Start the header deadline at accept, including connections that send nothing.
    const timer = setTimeout(() => socket.destroy(), headerTimeoutMs);
    pendingHeaders.set(socket, { timer, expires: performance.now() + headerTimeoutMs });
    socket.once("close", () => clearTimeout(timer));
  });
  server.on("clientError", (_error, socket) => {
    if (socket.writable)
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    else socket.destroy();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing direct HTTP listener address");
  let closed: Promise<void> | undefined;
  const close = () =>
    (closed ??= new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    }));
  return { port: address.port, close, [Symbol.asyncDispose]: close };
}
