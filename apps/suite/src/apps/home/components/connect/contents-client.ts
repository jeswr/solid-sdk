// AUTHORED-BY Claude Opus 5.6
import { type ContentsAnswer, type ContentsRequest, readContents } from "./read-contents";

export type ContentsWorkerFactory = (() => Worker) | null;
/** Webpack (`next build --webpack`) emits the worker as its own chunk from this expression. */
const defaultWorker: ContentsWorkerFactory =
  typeof Worker === "undefined"
    ? null
    : () => new Worker(new URL("./contents.worker.ts", import.meta.url));

/**
 * What a file holds, read in a worker of its own so that the page never stops, and ended at once
 * by `signal`. An empty answer when that did not work out: adding the file still does. Where there
 * are no workers (jsdom tests) it is read on this thread.
 */
export function readContentsInWorker(
  request: ContentsRequest,
  signal: AbortSignal,
  makeWorker: ContentsWorkerFactory = defaultWorker,
): Promise<ContentsAnswer> {
  if (!makeWorker) return readContents(request);
  return new Promise((resolve) => {
    if (signal.aborted) return resolve({});
    let worker: Worker;
    try {
      worker = makeWorker();
    } catch {
      return resolve({});
    }
    const finish = (answer: ContentsAnswer) => {
      signal.removeEventListener("abort", stop);
      worker.terminate();
      resolve(answer);
    };
    const stop = () => finish({});
    signal.addEventListener("abort", stop, { once: true });
    worker.onmessage = (event: MessageEvent<ContentsAnswer>) => finish(event.data);
    worker.onerror = stop;
    worker.onmessageerror = stop;
    worker.postMessage(request);
  });
}
