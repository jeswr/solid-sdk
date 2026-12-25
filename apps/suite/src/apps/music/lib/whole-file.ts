// AUTHORED-BY Claude Opus 5.6
/** Fetching a whole song over a connection that may go quiet without ending. */

/** No bytes for this long means that the connection is gone, whatever the browser thinks. */
const STALLED_MS = 30_000;

/** Gives up on an answer that does not come. */
export function alive<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TypeError("The pod stopped answering")), STALLED_MS);
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    });
  });
}

/** The whole body; giving up on it also stops whatever is producing it. */
export async function readBlob(
  response: Response,
  signal: AbortSignal,
  progress?: (part: number) => void,
): Promise<Blob> {
  if (!response.body) return response.blob();
  const size = Number(response.headers.get("content-length"));
  const reader = response.body.getReader();
  try {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let bytes = 0;
    let told = 0;
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await alive(reader.read(), signal);
      if (done) break;
      chunks.push(value);
      bytes += value.byteLength;
      const part = size > 0 ? Math.min(1, bytes / size) : 0;
      if (part - told < 0.05) continue;
      told = part;
      progress?.(part);
    }
    signal.throwIfAborted();
    return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
  } catch (error) {
    void reader.cancel(error).catch(() => {});
    throw error;
  }
}
