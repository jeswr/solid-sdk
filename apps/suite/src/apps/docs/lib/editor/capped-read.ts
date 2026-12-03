// AUTHORED-BY Claude Opus 5.5
// Moved from notes/lib/images.ts (Codex GPT-6.1-Sol) so the Docs image upload can share it.

/** Raised by readCappedBlob as soon as a body passes its byte cap. */
export class ByteLimitError extends Error {
  constructor(readonly max: number) {
    super(`Response body exceeds ${max} bytes`);
    this.name = "ByteLimitError";
  }
}

/** Raised when a response that should carry a body exposes no stream to read it through. */
export class UnreadableBodyError extends Error {
  constructor() {
    super("Response body can't be read");
    this.name = "UnreadableBodyError";
  }
}

/** Statuses whose responses never carry a body. */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/** Read a body through a byte cap: Content-Length first, then while streaming, never after. */
export async function readCappedBlob(response: Response, max: number): Promise<Blob> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > max) {
    void response.body?.cancel().catch(() => {});
    throw new ByteLimitError(max);
  }
  const type = response.headers.get("content-type") ?? "";
  const reader = response.body?.getReader();
  if (!reader) {
    // A null-body status (or a declared length of 0) is a genuinely empty body. Anything else
    // without a stream is unreadable: never buffer it, and never report it as an empty file.
    if (NULL_BODY_STATUSES.has(response.status) || declared === "0") return new Blob([], { type });
    throw new UnreadableBodyError();
  }
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) throw new ByteLimitError(max);
      chunks.push(value as Uint8Array<ArrayBuffer>);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks, { type });
}
