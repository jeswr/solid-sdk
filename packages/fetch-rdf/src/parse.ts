// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/**
 * RDF parsing dispatch — body in, dataset out.
 *
 * Mirrors the {@link https://solidproject.org/TR/protocol Solid Protocol v0.11.0 §5.2}
 * "RDF documents are served as `text/turtle` or `application/ld+json`"
 * guarantee: Solid only uses Turtle and JSON-LD in the wild, so we
 * dispatch on the response `Content-Type` and call the relevant native
 * parser directly. N-Triples and N-Quads are routed through n3 too,
 * since the n3 parser handles them natively.
 *
 * Stream bodies feed n3's `StreamParser`
 * as chunks arrive, pushing each quad straight into an `N3.Store`
 * without buffering the response. Already-buffered N3-family strings
 * use n3's synchronous `Parser`, preserving the published API's
 * completion timing for promise-based UI consumers.
 *
 * @packageDocumentation
 */

import type { EventEmitter } from "node:events";
import type { DatasetCore, Quad } from "@rdfjs/types";
import contentType from "content-type";
import { Parser, type ParserOptions, Store, StreamParser } from "n3";
import {
  budgetFactory,
  bufferBody,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_JSON_DEPTH,
  DEFAULT_MAX_QUADS,
  jsonDepthScanner,
  limit,
  parseLimit,
  utf8Length,
} from "./budgets.js";
import { workClock } from "./context-work.js";
import { RdfFetchError } from "./errors.js";
import { expandJsonLd } from "./jsonld-expand.js";
import { emitJsonLd, jsonLdTerms } from "./jsonld-quads.js";
import { createLexer } from "./lexer.js";
import { SUPPORTED_RDF_MEDIA_TYPES } from "./media-types.js";
import { abortable, abortError, checkAbort, isAbortError } from "./operation.js";
import { redactUrl } from "./redact.js";
import type { ParseRdfOptions, ParseRdfSyncOptions, RdfMediaType } from "./types.js";

export { SUPPORTED_RDF_MEDIA_TYPES } from "./media-types.js";

const N3_FAMILY = new Set<string>(
  SUPPORTED_RDF_MEDIA_TYPES.filter((type) => type !== "application/ld+json"),
);
const JSON_LD_FAMILY = new Set<string>(["application/ld+json"]);

/** A body we can stream-parse: either a raw string (already in memory)
 * or a web `ReadableStream` of UTF-8 bytes (typically `Response.body`). */
export type RdfBody = string | ReadableStream<Uint8Array>;

/** Minimal structural type for n3's streaming parser.
 * Its `StreamParser` is a portable `readable-stream` transform
 * that works identically in Node and browsers (the
 * `readable-stream` package is the userland portable shim). We
 * deliberately use only the EventEmitter / `write` / `drain` / `end`
 * methods from this surface so nothing in this module reaches for a
 * Node-only API like `node:stream` or `node:stream/promises`. */
interface QuadTransform {
  on(event: "data", listener: (quad: Quad) => void): this;
  on(event: "end", listener: () => void): this;
  on(event: "error", listener: (err: Error) => void): this;
  once(event: "drain", listener: () => void): this;
  once(event: "error", listener: (err: Error) => void): this;
  off(event: "drain", listener: () => void): this;
  off(event: "error", listener: (err: Error) => void): this;
  write(chunk: string): boolean;
  end(chunk?: string): void;
  destroy(error?: Error): void;
}

/**
 * Parse buffered N3-family RDF without changing a synchronous caller's contract.
 * JSON-LD and streams require {@link parseRdf}. Omitted format retains n3's
 * permissive syntax detection; an explicit format restricts accepted syntax.
 */
export function parseRdfSync(body: string, options: ParseRdfSyncOptions = {}): Store {
  const { format, baseIRI } = options;
  try {
    options.check?.();
    checkAbort(options.signal);
    if (utf8Length(body) > limit(options.maxBytes, DEFAULT_MAX_BYTES, "maxBytes"))
      throw parseLimit("maxBytes");
    if (format !== undefined && !N3_FAMILY.has(format)) {
      throw new RdfFetchError(`Unsupported synchronous RDF media type: "${format}".`, {
        contentType: format,
      });
    }
    return parseBufferedN3(body, options, options.signal ?? new AbortController().signal);
  } catch (cause) {
    if (options.signal?.aborted) throw abortError(options.signal);
    throw parseError(cause, format ?? "text/turtle", format ?? "text/turtle", baseIRI);
  }
}

/** Shared by the promise API and synchronous consumers; enforce checks during insertion too. */
function parseBufferedN3(body: string, options: ParseRdfSyncOptions, signal: AbortSignal): Store {
  const budget = budgetFactory(options, signal, options.check);
  const parser = new Parser({
    format: options.format,
    baseIRI: options.baseIRI,
    factory: budget.factory,
    lexer: createLexer(options.format),
  } as ParserOptions);
  budget.start();
  const store = createStore(options);
  const insert = (quad: Quad) => {
    options.check?.();
    checkAbort(signal);
    store.addQuad(quad);
    options.onQuad?.(quad);
  };
  if (options.incremental) {
    // N3's event input lexes synchronously inside the data and end listeners.
    // Only the listener interface is needed, so this also works in browsers.
    const listeners = new Map<string, (data?: string) => void>();
    const input = {
      on(event: string, listener: (data?: string) => void) {
        listeners.set(event, listener);
        return this;
      },
    } as EventEmitter;
    const observed: Quad[] = [];
    let complete = false;
    parser.parse(input, (error, quad) => {
      if (error) throw error;
      if (!quad) complete = true;
      else if (options.onQuad) observed.push(quad);
      else insert(quad);
    });
    const data = listeners.get("data");
    const end = listeners.get("end");
    if (!data || !end) throw new Error("RDF parser did not register input listeners");
    data(body || " "); // An empty data event does not initialize N3's lexer.
    end();
    if (!complete) throw new Error("Incomplete RDF parse");
    for (const quad of observed) insert(quad);
  } else {
    for (const quad of parser.parse(body)) insert(quad);
  }
  options.check?.();
  checkAbort(signal);
  return store;
}

/**
 * Parse a Turtle / N-Triples / N-Quads / TriG / JSON-LD body into a
 * fresh in-memory N3 {@link Store} by default. With `engine`, return its
 * dataset as RDF/JS DatasetCore after buffering any stream input.
 *
 * N3-family streams are consumed incrementally, adding each emitted quad
 * straight to the store. JSON-LD is buffered, expanded, then emitted. N3-family strings already in memory
 * are parsed synchronously, without waiting for stream lifecycle events.
 *
 * @param body - Either the body as a string (when already in memory)
 *   or a web `ReadableStream<Uint8Array>` (typically `Response.body`).
 * @param contentTypeHeader - The raw `Content-Type` response header
 *   value. `null` is treated as `text/turtle` (the Solid Protocol §5.2
 *   default).
 * @param options - Optional. `baseIRI` is used to resolve relative
 *   references in the body — in practice the resource URL itself.
 * @throws {@link RdfFetchError} if the media type isn't one of
 *   {@link SUPPORTED_RDF_MEDIA_TYPES}, if the Content-Type header is
 *   malformed, or if the underlying parser throws.
 */
export function parseRdf(
  body: RdfBody,
  contentTypeHeader: string | null,
  options?: ParseRdfOptions & { engine?: undefined },
): Promise<Store>;
export function parseRdf(
  body: RdfBody,
  contentTypeHeader: string | null,
  options?: ParseRdfOptions,
): Promise<DatasetCore>;
export async function parseRdf(
  body: RdfBody,
  contentTypeHeader: string | null,
  options: ParseRdfOptions = {},
): Promise<DatasetCore> {
  const rawHeader = contentTypeHeader ?? "text/turtle";
  let mediaType = rawHeader;

  const baseIRI = options.baseIRI;
  const controller = new AbortController();
  const onAbort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener("abort", onAbort, { once: true });
  if (options.signal?.aborted) controller.abort(options.signal.reason);
  const signal = controller.signal;
  try {
    checkAbort(signal);
    try {
      mediaType = contentType.parse(rawHeader).type;
    } catch (cause) {
      throw new RdfFetchError(`Invalid Content-Type header: "${rawHeader}".`, {
        cause,
        contentType: rawHeader,
        ...(baseIRI !== undefined && { url: baseIRI }),
      });
    }
    const maxBytes = limit(options.maxBytes, DEFAULT_MAX_BYTES, "maxBytes");
    if (typeof body === "string" && utf8Length(body) > maxBytes) throw parseLimit("maxBytes");
    if (!N3_FAMILY.has(mediaType) && !JSON_LD_FAMILY.has(mediaType)) {
      throw new RdfFetchError(
        `Unsupported RDF media type: "${mediaType}". Supported: ${SUPPORTED_RDF_MEDIA_TYPES.join(", ")}.`,
        { contentType: rawHeader, ...(baseIRI !== undefined && { url: baseIRI }) },
      );
    }
    if (options.engine) {
      const input = typeof body === "string" ? body : await bufferBody(body, maxBytes, signal);
      // The engine is the fast path, so it is not pre-parsed by the default parser: it
      // gets byte-capped input, applies its own parse limits, and the quad budget is
      // re-checked on its result.
      const dataset = await abortable(
        options.engine.parse(input, mediaType as RdfMediaType, {
          ...(baseIRI !== undefined && { baseIri: baseIRI }),
        }),
        signal,
      );
      checkAbort(signal);
      const maxQuads = limit(options.maxQuads, DEFAULT_MAX_QUADS, "maxQuads");
      if (dataset.size > maxQuads) throw parseLimit("maxQuads");
      return dataset;
    }
    const dataset = await parseDefault(body, mediaType, options, signal, maxBytes);
    checkAbort(signal);
    return dataset;
  } catch (cause) {
    if (typeof body !== "string" && !body.locked) void body.cancel().catch(() => {});
    if (signal.aborted || isAbortError(cause)) throw abortError(signal);
    throw parseError(cause, mediaType, rawHeader, baseIRI);
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    // Cancel sibling/queued context work on failure, and remove all outstanding listeners.
    controller.abort();
  }
}

/** One error factory for all parser backends, preserving structured failures. */
function parseError(
  cause: unknown,
  mediaType: string,
  rawHeader: string,
  baseIRI?: string,
): RdfFetchError {
  if (cause instanceof RdfFetchError && cause.code === undefined && cause.contentType !== undefined)
    return cause;
  return new RdfFetchError(
    `Failed to parse ${mediaType} body${baseIRI ? ` at ${redactUrl(baseIRI)}` : ""}.`,
    {
      cause,
      ...(cause instanceof RdfFetchError && { code: cause.code }),
      contentType: rawHeader,
      ...(baseIRI !== undefined && { url: baseIRI }),
    },
  );
}

function parseDefault(
  body: RdfBody,
  mediaType: string,
  options: ParseRdfOptions,
  signal: AbortSignal,
  maxBytes: number,
): Promise<Store> {
  if (N3_FAMILY.has(mediaType) && typeof body === "string") {
    // Keep buffered N3 settlement within a consumer's microtask flush. The
    // factory enforces budgets before the synchronous parser retains each quad.
    return Promise.resolve(
      parseBufferedN3(
        body,
        { ...options, format: mediaType as ParseRdfSyncOptions["format"] },
        signal,
      ),
    );
  }
  if (JSON_LD_FAMILY.has(mediaType)) return parseJsonLd(body, options, signal, maxBytes);
  const budget = budgetFactory(options, signal);
  const store = createStore(options);
  checkAbort(signal);
  const parser = new StreamParser({
    format: mediaType,
    baseIRI: options.baseIRI,
    factory: budget.factory,
    lexer: createLexer(mediaType),
  } as ParserOptions) as unknown as QuadTransform;
  let rejectFailure!: (error: unknown) => void;
  const failure = new Promise<never>((_resolve, reject) => {
    rejectFailure = reject;
  });
  let cancelPump = (_error: Error) => {};
  const fail = (error: unknown) => {
    const asError =
      error instanceof Error ? error : new DOMException("The operation was aborted.", "AbortError");
    cancelPump(asError);
    rejectFailure(error);
    parser.destroy(asError);
  };
  budget.start();
  const onAbort = () => fail(abortError(signal));
  signal.addEventListener("abort", onAbort, { once: true });
  const storePromise = collectIntoStore(parser, store);
  const pumpPromise = pumpBody(parser, body, maxBytes, signal, undefined, (cancel) => {
    cancelPump = cancel;
  }).catch((cause: unknown) => {
    parser.destroy(cause instanceof Error ? cause : new Error(String(cause)));
    throw cause;
  });
  // Observe every promise immediately, but never await a stalled sibling after failure.
  return Promise.race([
    Promise.all([storePromise, pumpPromise]).then(([store]) => {
      checkAbort(signal);
      return store;
    }),
    failure,
  ])
    .catch(async (cause: unknown) => {
      cancelPump(cause instanceof Error ? cause : new Error(String(cause)));
      await pumpPromise.catch(() => {});
      throw cause;
    })
    .finally(() => signal.removeEventListener("abort", onAbort));
}

async function parseJsonLd(
  body: RdfBody,
  options: ParseRdfOptions,
  signal: AbortSignal,
  maxBytes: number,
): Promise<Store> {
  const store = createStore(options);
  const budget = budgetFactory(options, signal, undefined, true);
  const scan = jsonDepthScanner(
    limit(options.maxJsonDepth, DEFAULT_MAX_JSON_DEPTH, "maxJsonDepth"),
  );
  const tick = workClock(signal);
  let text: string;
  if (typeof body === "string") {
    scan(body);
    text = body;
  } else text = await bufferBody(body, maxBytes, signal, scan);
  checkAbort(signal);
  let input: unknown;
  try {
    input = /[^ \t\r\n]/.test(text) ? JSON.parse(text) : null;
  } catch {
    // JSON.parse messages quote the body; discard the original error entirely.
    throw new Error("Invalid JSON-LD JSON.");
  }
  const terms = jsonLdTerms(budget.factory);
  budget.start();
  const expanded = await expandJsonLd(input, options, signal, tick, terms);
  await emitJsonLd(
    expanded,
    budget.factory,
    terms,
    (quad) => {
      store.addQuad(quad);
    },
    tick,
  );
  checkAbort(signal);
  return store;
}

/**
 * Parse a media-type header string and return its `type` (no
 * parameters) lowercased. Returns `null` if the header is missing or
 * malformed — useful for `Accept-Patch` probing.
 */
export function extractMediaType(headerValue: string | null): string | null {
  if (!headerValue) return null;
  try {
    return contentType.parse(headerValue).type;
  } catch {
    return null;
  }
}

/** Wire up the parser's `data`/`end`/`error` events so each emitted
 * quad lands directly in a fresh `Store`. */
function collectIntoStore(parser: QuadTransform, store: Store): Promise<Store> {
  return new Promise<Store>((resolve, reject) => {
    parser.on("data", (quad) => {
      store.addQuad(quad);
    });
    parser.on("error", reject);
    parser.on("end", () => {
      resolve(store);
    });
  });
}

function createStore(options: ParseRdfOptions): Store {
  const store = options.storeFactory?.() ?? new Store([], { factory: options.factory });
  if (store.size !== 0) throw new RdfFetchError("Parser store must be empty.");
  return store;
}

/** Feed a string or web `ReadableStream<Uint8Array>` into the parser.
 *
 * Hand-rolled rather than using `node:stream/promises#pipeline` so the
 * module stays runnable in browsers — `n3.StreamParser` is a
 * `readable-stream` transform, which exposes `write` / `drain` /
 * `error` / `end` identically in Node and the browser. The two pieces
 * of stream hygiene we still need to do ourselves:
 *
 * 1. **Backpressure** — when `parser.write()` returns `false`, wait
 *    for `'drain'` before reading the next chunk. Otherwise the
 *    parser's internal buffer can grow unbounded and we lose the
 *    streaming benefit.
 * 2. **Teardown on parser error** — if the parser emits `'error'`
 *    mid-stream (e.g. malformed Turtle), bail out of the
 *    pump loop and `cancel()` the source `ReadableStream` so we stop
 *    pulling bytes off the network instead of draining the rest of
 *    the response. */
async function pumpBody(
  parser: QuadTransform,
  body: RdfBody,
  maxBytes: number,
  signal: AbortSignal,
  checkChunk: ((text: string) => void) | undefined,
  registerCancel: (cancel: (error: Error) => void) => void,
): Promise<void> {
  if (typeof body === "string") {
    checkChunk?.(body);
    parser.end(body);
    return;
  }

  const reader = body.getReader();
  let bytes = 0;
  let parserError: Error | null = null;
  const onParserError = (err: Error) => {
    parserError = err;
    // Wake a pending read even when the source never sends another chunk.
    void reader.cancel(err).catch(() => {});
  };
  registerCancel(onParserError);
  parser.on("error", onParserError);

  try {
    const decoder = new TextDecoder();
    for (;;) {
      if (parserError) throw parserError;
      const { done, value } = await reader.read();
      checkAbort(signal);
      if (done) break;
      if (value === undefined) continue;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw parseLimit("maxBytes");
      const text = decoder.decode(value, { stream: true });
      if (text.length === 0) continue;
      checkChunk?.(text);
      if (!parser.write(text)) await waitForDrain(parser);
    }
    if (parserError) throw parserError;
    const tail = decoder.decode();
    checkChunk?.(tail);
    if (tail.length > 0) parser.write(tail);
    parser.end();
  } catch (err) {
    parser.destroy(err instanceof Error ? err : new Error(String(err)));
    // Best-effort: abort the source so the network fetch stops too.
    void reader.cancel().catch(() => {});
    throw err;
  } finally {
    parser.off("error", onParserError);
    reader.releaseLock();
  }
}

/** Resolve when the parser drains, reject if it errors first. */
function waitForDrain(parser: QuadTransform): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      parser.off("drain", onDrain);
      parser.off("error", onError);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    parser.once("drain", onDrain);
    parser.once("error", onError);
  });
}
