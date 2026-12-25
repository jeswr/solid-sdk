// AUTHORED-BY Claude Opus 5.6
/**
 * Join identical reads that are in flight at the same moment. Opening an app starts several
 * independent pieces of work (the shell, folder checks, the app's own reads) that each ask the
 * pod the same first questions; this answers them with one request.
 *
 * Nothing is remembered: a read joins only a request whose response headers have not arrived,
 * and never one that started before a write was sent or finished, so a caller cannot see state
 * older than its own last write. The start must also be recent. A change someone else made is
 * announced after it happened, so a request sent within one round trip of the announcement
 * already sees that change; an older one might not, and a reload must not settle for it.
 *
 * Once a joined response has arrived, its body is stopped when every caller has given up.
 */
import { noteChange } from "./pod-changes";

export const JOIN_WINDOW_MS = 25;

interface Flight {
  started: number;
  /** Let go once every caller has its copy: it would hold on to the whole body. */
  response: Promise<Response> | undefined;
  /** Callers still waiting; the request is aborted when all of them have given up. */
  waiting: number;
  joined: number;
  controller: AbortController;
}

const JOINABLE = new Set(["GET", "HEAD", "OPTIONS"]);
/** Every option that can change what a read returns. Others (a stream, say) opt out. */
const KNOWN_OPTIONS = new Set(["method", "headers", "redirect", "cache", "credentials", "signal"]);

function readKey(url: string, init: RequestInit | undefined): string | undefined {
  const method = (init?.method ?? "GET").toUpperCase();
  if (!JOINABLE.has(method)) return undefined;
  for (const [name, value] of Object.entries(init ?? {}))
    if (value !== undefined && value !== null && !KNOWN_OPTIONS.has(name)) return undefined;
  return JSON.stringify([
    method,
    url,
    [...new Headers(init?.headers)],
    init?.redirect,
    init?.cache,
    init?.credentials,
  ]);
}

/** The ways to read a whole body from the response itself. */
const WHOLE_BODY = ["arrayBuffer", "blob", "bytes", "formData", "json", "text"] as const;

/**
 * Call back once this response's body has been read to its end, or at once when it has none.
 * The response and its stream stay the browser's own objects: only their read methods on these
 * two instances also report. A body that is piped or never read does not report.
 */
function onBodyEnd(response: Response, ended: () => void): void {
  const { body } = response;
  if (!body) {
    ended();
    return;
  }
  const getReader = body.getReader;
  body.getReader = ((options?: ReadableStreamGetReaderOptions) => {
    const reader = getReader.call(body, options as { mode: "byob" });
    // Letting go of the reader early also rejects `closed`; the body has not ended then.
    reader.closed.then(ended, () => {});
    return reader;
  }) as typeof body.getReader;
  const methods = response as unknown as Record<string, (() => Promise<unknown>) | undefined>;
  for (const name of WHOLE_BODY) {
    const read = methods[name];
    if (read) methods[name] = () => read.call(response).finally(ended);
  }
}

export function coalesceReads(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  const flights = new Map<string, Flight>();

  const join = (flight: Flight, signal: AbortSignal | null | undefined): Promise<Response> => {
    if (flight.waiting++) flight.joined++;
    return new Promise((resolve, reject) => {
      let settled = false;
      const leave = () => {
        // The listener outlives the headers, so that a stalled body ends with its last caller;
        // it goes once that caller has read its body to the end.
        settled = true;
        reject(signal?.reason);
        if (--flight.waiting === 0) flight.controller.abort(signal?.reason);
      };
      signal?.addEventListener("abort", leave, { once: true });
      flight.response?.then(
        (response) => {
          if (settled) return;
          settled = true;
          // Every joined caller reads its own copy; a lone caller gets the response itself.
          const copy = flight.joined ? response.clone() : response;
          onBodyEnd(copy, () => signal?.removeEventListener("abort", leave));
          resolve(copy);
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener("abort", leave);
          reject(error);
        },
      );
    });
  };

  return async (input, init) => {
    if (input instanceof Request) {
      if (!JOINABLE.has((init?.method ?? input.method).toUpperCase())) return write(input, init);
      return fetch(input, init);
    }
    const key = readKey(String(input), init);
    if (key === undefined) {
      const method = (init?.method ?? "GET").toUpperCase();
      return JOINABLE.has(method) ? fetch(input, init) : write(input, init);
    }
    init?.signal?.throwIfAborted();
    const existing = flights.get(key);
    if (
      existing &&
      !existing.controller.signal.aborted &&
      performance.now() - existing.started < JOIN_WINDOW_MS
    )
      return join(existing, init?.signal);
    const controller = new AbortController();
    const flight: Flight = {
      started: performance.now(),
      waiting: 0,
      joined: 0,
      controller,
      response: fetch(input, { ...init, signal: controller.signal }).finally(() => {
        if (flights.get(key) === flight) flights.delete(key);
        flight.response = undefined;
      }),
    };
    flights.set(key, flight);
    return join(flight, init?.signal);
  };

  async function write(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    flights.clear();
    try {
      return await fetch(input, init);
    } finally {
      flights.clear();
      noteChange();
    }
  }
}
