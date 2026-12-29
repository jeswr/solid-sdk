// AUTHORED-BY Claude Opus 5.6
import type { DemoSong } from "./spec";

type StartWorker = () => Worker;
/** Tests and other places without workers compose on the calling thread. */
const startWorker: StartWorker | undefined =
  typeof Worker === "undefined"
    ? undefined
    : () => new Worker(new URL("./song.worker.ts", import.meta.url));

/**
 * The finished file of a demo song. Every song has a worker of its own, so skipping ahead stops
 * the one that is no longer wanted instead of queueing behind it.
 */
export async function loadSong(
  song: DemoSong,
  signal?: AbortSignal,
  start: StartWorker | undefined = startWorker,
): Promise<Uint8Array<ArrayBuffer>> {
  signal?.throwIfAborted();
  if (!start) {
    const { renderSong } = await import("./render");
    signal?.throwIfAborted();
    return renderSong(song);
  }
  const worker = start();
  try {
    return await new Promise((resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      worker.addEventListener("message", (event: MessageEvent<Uint8Array<ArrayBuffer>>) =>
        resolve(event.data),
      );
      worker.addEventListener("error", () => reject(new Error("The demo song could not be made")));
      worker.postMessage({ style: song.style, seed: song.seed, seconds: song.seconds });
    });
  } finally {
    worker.terminate();
  }
}
