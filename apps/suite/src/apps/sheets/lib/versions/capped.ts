// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
export class BodyTooLargeError extends Error {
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

/**
 * Read a body under a byte cap: Content-Length first, then while streaming, never after.
 * Each chunk is decoded as it arrives, so the bytes are never held twice (review M6).
 */
export async function readCappedBody(
  response: Response,
  max: number,
): Promise<{ text: string; bytes: number }> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    await discard(response.body);
    throw new BodyTooLargeError(max);
  }
  const reader = response.body?.getReader();
  if (!reader) return { text: "", bytes: 0 };
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > max) {
      await discard(reader);
      throw new BodyTooLargeError(max);
    }
    parts.push(decoder.decode(value, { stream: true }));
  }
  parts.push(decoder.decode());
  return { text: parts.join(""), bytes };
}

export async function readCappedText(response: Response, max: number): Promise<string> {
  return (await readCappedBody(response, max)).text;
}
