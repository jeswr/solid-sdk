// AUTHORED-BY Codex GPT-6
/** Compare the streamed copy without buffering an unbounded response or
 * making a second full in-memory copy of a large file from Trash. */
export async function matchesBinary(
  body: ReadableStream<Uint8Array> | null,
  bytes: ArrayBuffer | Blob,
): Promise<boolean> {
  if (!body) return false;
  const size = bytes instanceof Blob ? bytes.size : bytes.byteLength;
  const reader = body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return offset === size;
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
  } finally {
    void reader.cancel().catch(() => {});
  }
}
