// AUTHORED-BY Codex GPT-6
const BLOCK = 1024 * 1024;
const STALLED_MS = 30_000;

/** A verifier must not hold a file reservation forever waiting for the
 * next bytes or for EOF. Blob and cache responses can arrive in one chunk. */
export async function* binaryChunks(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    stalled = true;
    void reader.cancel().catch(() => {});
  };
  try {
    for (;;) {
      timer ??= setTimeout(stop, STALLED_MS);
      const { done, value } = await reader.read();
      if (stalled) throw new TypeError("The pod stopped answering");
      if (done) return;
      if (!value.byteLength) {
        // An empty chunk is legal, but does not reset the inactivity timer.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        continue;
      }
      clearTimeout(timer);
      timer = undefined;
      for (let start = 0; start < value.byteLength; start += BLOCK)
        yield value.subarray(start, start + BLOCK);
    }
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Compare the streamed copy without buffering an unbounded response or
 * making a second full in-memory copy of a large file from Trash. */
export async function matchesBinary(
  body: ReadableStream<Uint8Array> | null,
  bytes: ArrayBuffer | Blob,
): Promise<boolean> {
  if (!body) return false;
  const size = bytes instanceof Blob ? bytes.size : bytes.byteLength;
  let offset = 0;
  for await (const value of binaryChunks(body)) {
    const end = offset + value.length;
    if (end > size) return false;
    const part = bytes.slice(offset, end);
    const [actual, expected] = await Promise.all([
      crypto.subtle.digest("SHA-256", new Uint8Array(value)),
      crypto.subtle.digest("SHA-256", part instanceof Blob ? await part.arrayBuffer() : part),
    ]);
    const digest = new Uint8Array(expected);
    if (new Uint8Array(actual).some((byte, i) => byte !== digest[i])) return false;
    offset = end;
  }
  return offset === size;
}
