// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** Fetching a whole song over a connection that may go quiet without ending. */

/** No bytes for this long means that the connection is gone, whatever the browser thinks. */
const STALLED_MS = 30_000;
/** Match the largest file Music can put in Trash. Streaming has no such limit. */
const MAX_WHOLE_FILE = 2 ** 30;
export class RecordingTooLarge extends Error {
  constructor() {
    super("This recording is too large to load all at once (1 GB maximum).");
  }
}

/** Gives up on an answer that does not come. */
export function alive<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => fail(signal.reason);
    const timer = setTimeout(() => fail(new TypeError("The pod stopped answering")), STALLED_MS);
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    };
    const fail = (error: unknown) => {
      finish();
      reject(error);
    };
    signal.addEventListener("abort", stop, { once: true });
    work.then((value) => {
      finish();
      resolve(value);
    }, fail);
    if (signal.aborted) stop();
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
    if (size > MAX_WHOLE_FILE) throw new RecordingTooLarge();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let bytes = 0;
    let told = 0;
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await alive(reader.read(), signal);
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_WHOLE_FILE) throw new RecordingTooLarge();
      if (value.byteLength) chunks.push(value);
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
