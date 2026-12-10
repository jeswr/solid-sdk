// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
class BodyTooLargeError extends Error {
  constructor(max: number) {
    super(`Version body exceeds ${max} bytes`);
  }
}

async function discard(stream: { cancel(): Promise<void> } | null) {
  try {
    await stream?.cancel();
  } catch {
    // Releasing an already-failed stream is best effort.
  }
}

/** Read a body under a byte cap: Content-Length first, then while streaming, never after. */
export async function readCappedText(response: Response, max: number): Promise<string> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    await discard(response.body);
    throw new BodyTooLargeError(max);
  }
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await discard(reader);
      throw new BodyTooLargeError(max);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
