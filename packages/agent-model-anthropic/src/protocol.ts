// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
export type FetchTransport = (input: string | URL, init: RequestInit) => Promise<Response>;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function mediaType(headers: Headers): string | undefined {
  return headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function abortError(): DOMException {
  return new DOMException("Sampling was aborted.", "AbortError");
}

export function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

export async function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  let onAbort: () => void = () => {};
  try {
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(abortError());
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
    return await Promise.race([aborted, promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export async function* bodyChunks(body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  const reader = body.getReader();
  let complete = false;
  try {
    for (;;) {
      checkAbort(signal);
      const { done, value } = await abortable(reader.read(), signal);
      if (done) {
        complete = true;
        return;
      }
      yield value;
    }
  } finally {
    if (!complete) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export class BodyTooLarge extends Error {}

export async function readUtf8(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
  maxBytes = Number.POSITIVE_INFINITY,
): Promise<string> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  for await (const chunk of bodyChunks(body, signal)) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) throw new BodyTooLarge();
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

const MAX_SSE_EVENT_CHARS = 4 * 1024 * 1024;

// Frame events before interpreting JSON. Network chunks can split CRLF, UTF-8, and JSON.
export async function* sseEvents(body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let name = "";
  let data: string[] = [];
  let size = 0;

  function* lines(text: string, final = false) {
    buffer += text;
    let offset = 0;
    for (const ending of buffer.matchAll(/\r\n|\n|\r/g)) {
      const end = ending.index;
      if (!final && ending[0] === "\r" && end === buffer.length - 1) break;
      const line = buffer.slice(offset, end);
      offset = end + ending[0].length;
      size += line.length + 1;
      if (size > MAX_SSE_EVENT_CHARS) throw new Error("Model event is too large.");
      if (line === "") {
        if (name === "error") {
          yield { type: "error" };
        } else if (data.length > 0) {
          const value: unknown = JSON.parse(data.join("\n"));
          if (!isRecord(value)) throw new Error("Invalid model event.");
          yield value;
        }
        name = "";
        data = [];
        size = 0;
      } else {
        const separator = line.indexOf(":");
        const field = separator < 0 ? line : line.slice(0, separator);
        const value = separator < 0 ? "" : line.slice(separator + 1).replace(/^ /, "");
        if (field === "event") name = value;
        if (field === "data") data.push(value);
      }
    }
    buffer = buffer.slice(offset);
    if (buffer.length + size > MAX_SSE_EVENT_CHARS) throw new Error("Model event is too large.");
  }

  for await (const chunk of bodyChunks(body, signal)) {
    yield* lines(decoder.decode(chunk, { stream: true }));
  }
  yield* lines(decoder.decode(), true);
}
