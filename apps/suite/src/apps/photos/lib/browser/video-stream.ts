// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// Long videos, and Music's long recordings, that play while they load. The player asks the suite's
// own address for a part, the service worker passes the question to this page, and this page reads
// that part as the person.
// The worker never learns the video's address or anything of the person's sign-in.
import { classifyError, type ErrorCategory } from "@jeswr/suite-sdk/errors";
import { isStrongEtag } from "@/lib/strong-etag";
import { MEDIA_PART, MEDIA_PART_PATH } from "@/shell/lib/service-worker";

/** At most this much per answer; the player asks for the next part by itself. */
export const PART_BYTES = 2 ** 20;
const TRIES = 3;
const PAUSE_MS = 1000;
/** Said by this page before the worker gives up by itself (30 s), so that the page knows. */
export const PATIENCE_MS = 25_000;
/** A player reads in two or three places at once; what it asked for before that it has left. */
const AT_ONCE = 3;
/** Keep the beginning and the three most recent parts, at most four MiB per open video. */
const RECENT = 3;
/** WebKit can stop after its two-byte probe without telling the player it failed. */
export const VIDEO_START_MS = 5_000;
export const isWebKitPlayer = () => /^Apple/.test(navigator.vendor);
type Unavailable = "changed" | "missing";

export interface VideoStream {
  readonly url: string;
  readonly size: number;
  /** The last part couldn't be read, or none was ever asked for: the video itself may be fine. */
  readonly broken: () => boolean;
  /** WebKit can ask several small questions before requesting playback from byte zero. */
  readonly suppliedStart: () => boolean;
  /** A denied read must not trigger a second request for the whole video. */
  readonly refusal: () => ErrorCategory | undefined;
  /** A player can stall without ever firing a media error. */
  onRefusal(listener: (reason: ErrorCategory) => void): () => void;
  /** Reading a part failed. A cancelled seek or a refusal never asks for a whole file. */
  onUnavailable(listener: (reason: Unavailable) => void): () => void;
}
interface Part {
  readonly start: number;
  readonly size: number;
  readonly etag: string;
  readonly type: string;
  readonly body: ArrayBuffer;
}

/** Whether a worker is there to ask. */
export function canStream(): boolean {
  return Boolean(navigator.serviceWorker?.controller);
}

/** The media type without its parameters, when it is of the kind that was asked for. */
const TYPES = {
  video: /^video\/[\w.+-]+(?=\s*(?:;|$))/,
  audio: /^audio\/[\w.+-]+(?=\s*(?:;|$))/,
};
type Kind = keyof typeof TYPES;

// What is not read to its end would go on arriving.
function discard(response: Response) {
  void response.body?.cancel().catch(() => {});
}

/** A part of a video, or nothing when the server didn't answer with exactly that. */
async function partOf(
  response: Response,
  start: number,
  kind: Kind,
  signal: AbortSignal,
): Promise<Part | undefined> {
  const part = await exactPart(response, start, kind, signal);
  if (!part) discard(response);
  return part;
}
async function exactPart(
  response: Response,
  start: number,
  kind: Kind,
  signal: AbortSignal,
): Promise<Part | undefined> {
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
  const etag = response.headers.get("etag") ?? "";
  const type = TYPES[kind].exec(response.headers.get("content-type") ?? "");
  if (response.status !== 206 || Number(range?.[1] ?? Number.NaN) !== start) return undefined;
  const end = Number(range?.[2]);
  const size = Number(range?.[3]);
  // Fetch decodes content codings. A byte offset in a compressed representation
  // isn't an offset into the bytes the player receives.
  const encoding = response.headers.get("content-encoding");
  const length = response.headers.get("content-length");
  if (
    !type ||
    // A complete file in this answer never has to be joined to another one.
    (!(start === 0 && end + 1 === size) && !isStrongEtag(etag)) ||
    (encoding !== null && encoding.toLowerCase() !== "identity") ||
    (length !== null && (!/^\d+$/.test(length) || Number(length) !== end - start + 1)) ||
    !response.body ||
    !Number.isSafeInteger(size) ||
    !Number.isSafeInteger(end) ||
    end < start ||
    end >= size ||
    end - start >= PART_BYTES
  )
    return undefined;
  // Even a lying Content-Range must not turn a part into an unbounded download.
  const reader = response.body.getReader();
  const bytes = new Uint8Array(end - start + 1);
  let at = 0;
  // Some transports stop listening to the signal after returning the headers.
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value.byteLength || value.byteLength > bytes.length - at) return undefined;
      bytes.set(value, at);
      at += value.byteLength;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
  if (signal.aborted || at !== bytes.length) return undefined;
  return { start, size, etag, type: type[0], body: bytes.buffer };
}
/** Some servers refuse a part that ends after the file does, so the last one has no end. */
const rangeOf = (start: number, size = Number.POSITIVE_INFINITY) => {
  const end = start + PART_BYTES;
  return { range: `bytes=${start}-${end < size ? end - 1 : ""}` };
};

async function firstPart(read: typeof fetch, url: string, signal: AbortSignal, kind: Kind) {
  const limit = new AbortController();
  const rangeSignal = AbortSignal.any([signal, limit.signal]);
  const opening = read(url, { signal: rangeSignal, cache: "no-store", headers: rangeOf(0) }).then(
    async (response) => {
      if (rangeSignal.aborted) {
        discard(response);
        return;
      }
      // A denied or missing recording doesn't need a second request for the whole file.
      return [200, 401, 403].includes(response.status) ||
        (kind === "audio" && [404, 410].includes(response.status))
        ? response
        : partOf(response, 0, kind, rangeSignal);
    },
  );
  const timer = setTimeout(() => limit.abort(), isWebKitPlayer() ? VIDEO_START_MS : PATIENCE_MS);
  try {
    return await Promise.race([
      opening,
      new Promise<undefined>((resolve) => {
        rangeSignal.addEventListener("abort", () => resolve(undefined), { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The first part of the video at `url`: the whole of a short one, a stream for a long one.
 * `Response` when the server sent the whole file instead, `undefined` when it must be asked anew.
 */
export async function openVideo(
  read: typeof fetch,
  url: string,
  signal: AbortSignal,
  kind: Kind = "video",
  active?: () => boolean,
): Promise<Blob | VideoStream | Response | undefined> {
  signal.throwIfAborted();
  const first = await firstPart(read, url, signal, kind);
  if (!first || first instanceof Response) return first;
  if (first.body.byteLength === first.size) return new Blob([first.body], { type: first.type });

  const id = crypto.randomUUID();
  let answered = false;
  let suppliedStart = false;
  let failed: Unavailable | undefined;
  let refused: ErrorCategory | undefined;
  const listeners = new Set<(reason: ErrorCategory) => void>();
  const unavailable = new Set<(reason: Unavailable) => void>();
  const recent: Part[] = [];
  const asking = new Set<AbortController>();
  const stop = () => {
    recent.length = 0;
    for (const one of asking) one.abort();
  };
  const refuse = (why: ErrorCategory) => {
    refused = why;
    // A seek may still have other reads and retries pending.
    stop();
    for (const listener of listeners) listener(why);
    listeners.clear();
  };
  const allowed = () => {
    if (!refused && active?.() === false) refuse("reauth");
    return !refused && !signal.aborted;
  };
  signal.addEventListener("abort", stop);
  const fetchPart = async (start: number, wanted: AbortSignal): Promise<Part | undefined> => {
    for (let tried = 1; ; tried += 1) {
      if (wanted.aborted || !allowed()) return undefined;
      try {
        const given = await read(url, {
          signal: wanted,
          cache: "no-store",
          headers: rangeOf(start, first.size),
        });
        if (wanted.aborted) {
          discard(given);
          return undefined;
        }
        if (given.status === 401 || given.status === 403) {
          discard(given);
          throw given;
        }
        const part = await partOf(given, start, kind, wanted);
        if (given.status < 500) return part;
      } catch (cause) {
        if (wanted.aborted) return undefined;
        const why = classifyError(cause);
        if (why === "reauth" || why === "forbidden") {
          refuse(why);
          return undefined;
        }
      }
      if (tried === TRIES || wanted.aborted) return undefined;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          wanted.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, PAUSE_MS * tried);
        wanted.addEventListener("abort", done, { once: true });
      });
    }
  };
  // A probe, a seek and ordinary playback can all need the same part. The
  // underlying read belongs to all of them until the last one leaves.
  const reading = new Map<
    number,
    {
      controller: AbortController;
      result: Promise<Part | undefined>;
      users: number;
    }
  >();
  const readOnce = async (start: number, wanted: AbortSignal) => {
    let pending = reading.get(start);
    if (!pending) {
      const controller = new AbortController();
      pending = { controller, result: fetchPart(start, controller.signal), users: 0 };
      reading.set(start, pending);
    }
    const job = pending;
    job.users += 1;
    const leave = () => {
      if (--job.users) return;
      reading.delete(start);
      if (wanted.aborted) job.controller.abort();
    };
    if (wanted.aborted) {
      leave();
      return undefined;
    }
    wanted.addEventListener("abort", leave, { once: true });
    try {
      return await job.result;
    } finally {
      wanted.removeEventListener("abort", leave);
      if (!wanted.aborted) leave();
    }
  };
  /** Send a copy, never the cache's buffer: transferring it would detach it on this page. */
  const bytesFor = async (start: number, end: number | undefined, wanted: AbortSignal) => {
    const stop =
      end === undefined && start < first.body.byteLength
        ? first.body.byteLength
        : Math.min(first.size, start + PART_BYTES, (end ?? first.size - 1) + 1);
    const bytes = new Uint8Array(stop - start);
    let fetched = false;
    for (let at = start; at < stop; ) {
      let part: Part | undefined =
        at < first.body.byteLength
          ? first
          : recent.find((item) => item.start <= at && at < item.start + item.body.byteLength);
      if (!part) {
        // One new part suffices even when the request crosses a cached part's boundary.
        // A server sending short parts must not make one request start an unbounded loop.
        if (fetched) return undefined;
        fetched = true;
        // Community Solid Server rejects a one-byte range. For the last byte read two.
        part = await readOnce(Math.min(at, first.size - 2), wanted);
        if (!part || wanted.aborted) return undefined;
        // Never cache or play parts of two different versions together.
        if (part.etag !== first.etag || part.size !== first.size || part.type !== first.type)
          return "changed" as const;
      }
      if (part !== first) {
        const previous = recent.indexOf(part);
        if (previous !== -1) recent.splice(previous, 1);
        recent.unshift(part);
        if (recent.length > RECENT) recent.pop();
      }
      const offset = at - part.start;
      const length = Math.min(stop - at, part.body.byteLength - offset);
      if (length <= 0) return undefined;
      bytes.set(new Uint8Array(part.body, offset, length), at - start);
      at += length;
    }
    return bytes.buffer;
  };
  const answer = async (event: MessageEvent) => {
    const {
      type,
      id: asked,
      destination,
      start,
      end,
    } = (event.data ?? {}) as Record<string, unknown>;
    const [port] = event.ports;
    if (type !== MEDIA_PART || asked !== id || !port) return;
    if (!allowed()) return port.postMessage(null);
    if (
      (destination !== undefined && destination !== kind) ||
      typeof start !== "number" ||
      !Number.isSafeInteger(start) ||
      start < 0
    )
      return port.postMessage(null);
    if (end !== undefined && (typeof end !== "number" || !Number.isSafeInteger(end) || end < start))
      return port.postMessage(null);
    // Only a worker asking on behalf of the right player gets the file length.
    // An older worker has no way to distinguish 416 from a failed part.
    if (start >= first.size)
      return port.postMessage(
        destination === kind ? { status: 416, start, size: first.size, type: first.type } : null,
      );
    const one = new AbortController();
    port.onmessage = () => one.abort("left");
    asking.add(one);
    if (asking.size > AT_ONCE) {
      const [oldest] = asking;
      asking.delete(oldest as AbortController);
      oldest?.abort("left");
    }
    const late = setTimeout(() => one.abort(), isWebKitPlayer() ? VIDEO_START_MS : PATIENCE_MS);
    const body = await Promise.race([
      bytesFor(start, end, one.signal),
      new Promise<undefined>((resolve) => {
        one.signal.addEventListener("abort", () => resolve(undefined), { once: true });
      }),
    ]);
    clearTimeout(late);
    port.onmessage = null;
    asking.delete(one);
    const sent = !one.signal.aborted && allowed() && body !== "changed" && body;
    // A two-byte probe alone doesn't establish that the player can stream.
    if (sent && sent.byteLength > 2) {
      answered = true;
      if (start === 0) suppliedStart = true;
    }
    // The last answer counts: a player that got its part after all has nothing to complain of.
    if (one.signal.reason !== "left")
      failed = sent ? undefined : body === "changed" ? "changed" : "missing";
    if (!sent) {
      port.postMessage(null);
      if (failed && !signal.aborted && !refused && one.signal.reason !== "left")
        for (const listener of unavailable) listener(failed);
      return;
    }
    port.postMessage({ body: sent, size: first.size, type: first.type, start }, [sent]);
  };
  navigator.serviceWorker.addEventListener("message", answer, { signal });
  return {
    url: `${MEDIA_PART_PATH}${id}`,
    size: first.size,
    broken: () => Boolean(failed) || !answered,
    suppliedStart: () => suppliedStart,
    refusal: () => refused,
    onUnavailable(listener) {
      if (failed && allowed()) listener(failed);
      unavailable.add(listener);
      return () => {
        unavailable.delete(listener);
      };
    },
    onRefusal(listener) {
      if (refused) listener(refused);
      else listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
