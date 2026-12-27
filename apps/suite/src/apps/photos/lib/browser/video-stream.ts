// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// Long videos, and Music's long recordings, that play while they load. The player asks the suite's
// own address for a part, the service worker passes the question to this page, and this page reads
// that part as the person.
// The worker never learns the video's address or anything of the person's sign-in.
import { MEDIA_PART, MEDIA_PART_PATH } from "@/shell/lib/service-worker";

/** At most this much per answer; the player asks for the next part by itself. */
export const PART_BYTES = 2 ** 20;
const TRIES = 3;
const PAUSE_MS = 1000;
/** Said by this page before the worker gives up by itself (30 s), so that the page knows. */
export const PATIENCE_MS = 25_000;
/** A player reads in two or three places at once; what it asked for before that it has left. */
const AT_ONCE = 3;

export interface VideoStream {
  readonly url: string;
  readonly size: number;
  /** The last part couldn't be read, or none was ever asked for: the video itself may be fine. */
  readonly broken: () => boolean;
}
interface Part {
  readonly start: number;
  readonly size: number;
  readonly etag: string;
  readonly type: string;
  readonly body: ArrayBuffer;
}

/** Whether a worker is there to ask. The players of Safari and Firefox haven't been tried with one. */
export function canStream(): boolean {
  return Boolean(navigator.serviceWorker?.controller) && navigator.vendor === "Google Inc.";
}

/** The media type without its parameters, when it is of the kind that was asked for. */
const TYPES = {
  video: /^video\/[\w.+-]+(?=\s*(?:;|$))/,
  audio: /^audio\/[\w.+-]+(?=\s*(?:;|$))/,
};
type Kind = keyof typeof TYPES;

/** A part of a video, or nothing when the server didn't answer with exactly that. */
async function partOf(response: Response, start: number, kind: Kind): Promise<Part | undefined> {
  const part = await exactPart(response, start, kind);
  // What is not read to its end would go on arriving.
  if (!part) await response.body?.cancel().catch(() => {});
  return part;
}
async function exactPart(response: Response, start: number, kind: Kind): Promise<Part | undefined> {
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
  const etag = response.headers.get("etag") ?? "";
  const type = TYPES[kind].exec(response.headers.get("content-type") ?? "");
  if (response.status !== 206 || Number(range?.[1] ?? Number.NaN) !== start) return undefined;
  if (!type || !etag.startsWith('"')) return undefined;
  // A server that sends more than was asked for is not read to the end.
  if (Number(range?.[2]) - start >= PART_BYTES) return undefined;
  const body = await response.arrayBuffer();
  if (body.byteLength !== Number(range?.[2]) - start + 1) return undefined;
  return { start, size: Number(range?.[3]), etag, type: type[0], body };
}
/** Some servers refuse a part that ends after the file does, so the last one has no end. */
const rangeOf = (start: number, size = Number.POSITIVE_INFINITY) => {
  const end = start + PART_BYTES;
  return { range: `bytes=${start}-${end < size ? end - 1 : ""}` };
};

/**
 * The first part of the video at `url`: the whole of a short one, a stream for a long one.
 * `Response` when the server sent the whole file instead, `undefined` when it must be asked anew.
 */
export async function openVideo(
  read: typeof fetch,
  url: string,
  signal: AbortSignal,
  kind: Kind = "video",
): Promise<Blob | VideoStream | Response | undefined> {
  const response = await read(url, { signal, headers: rangeOf(0) });
  // A denied or missing recording doesn't need a second request for the whole file.
  if (
    response.status === 200 ||
    (kind === "audio" && [401, 403, 404, 410].includes(response.status))
  )
    return response;
  const first = await partOf(response, 0, kind);
  if (!first) return undefined;
  if (first.body.byteLength === first.size) return new Blob([first.body], { type: first.type });

  const id = crypto.randomUUID();
  let answered = false;
  let failed = false;
  const partAt = async (start: number, wanted: AbortSignal): Promise<Part | undefined> => {
    if (start < first.body.byteLength) return { ...first, start, body: first.body.slice(start) };
    for (let tried = 1; ; tried += 1) {
      const answer = await read(url, { signal: wanted, headers: rangeOf(start, first.size) })
        .then(async (given) => given.status < 500 && { part: await partOf(given, start, kind) })
        .catch(() => undefined);
      if (answer) {
        const { part } = answer;
        // Parts of two versions of a file must never be joined.
        return part?.etag === first.etag && part.size === first.size ? part : undefined;
      }
      if (tried === TRIES || wanted.aborted) return undefined;
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS * tried));
    }
  };
  const asking = new Set<AbortController>();
  signal.addEventListener("abort", () => {
    for (const one of asking) one.abort();
  });
  const answer = async (event: MessageEvent) => {
    const { type, id: asked, start } = (event.data ?? {}) as Record<string, unknown>;
    const [port] = event.ports;
    if (type !== MEDIA_PART || asked !== id || !port) return;
    const known = Number.isSafeInteger(start) && (start as number) >= 0;
    if (!known || (start as number) >= first.size) return port.postMessage(null);
    const one = new AbortController();
    asking.add(one);
    if (asking.size > AT_ONCE) {
      const [oldest] = asking;
      asking.delete(oldest as AbortController);
      oldest?.abort("left");
    }
    const late = setTimeout(() => one.abort(), PATIENCE_MS);
    const part = await partAt(start as number, one.signal);
    clearTimeout(late);
    asking.delete(one);
    if (part) answered = true;
    // The last answer counts: a player that got its part after all has nothing to complain of.
    if (one.signal.reason !== "left") failed = !part;
    if (!part || signal.aborted) return port.postMessage(null);
    port.postMessage(part, [part.body]);
  };
  navigator.serviceWorker.addEventListener("message", answer, { signal });
  return {
    url: `${MEDIA_PART_PATH}${id}`,
    size: first.size,
    broken: () => failed || !answered,
  };
}
