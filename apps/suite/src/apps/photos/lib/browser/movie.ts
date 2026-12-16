// AUTHORED-BY Claude Opus 5.5
import { type MovieReading, readMovie, VideoLocationError } from "../model";

export type MovieWorkerFactory = (() => Worker) | null;
/** Webpack (`next build --webpack`) emits the worker as its own chunk from this expression. */
export const defaultMovieWorker: MovieWorkerFactory =
  typeof Worker === "undefined"
    ? null
    : () => new Worker(new URL("./movie.worker.ts", import.meta.url));

/** The message a reading worker answers with. */
interface MovieAnswer {
  reading?: MovieReading;
  /** A location refusal's user-facing text. */
  refused?: string;
}

/**
 * `readMovie` in a dedicated worker, so reading and stripping a long video never blocks the page
 * (sst-38c8, the worker half). Where no Worker exists it reads on this thread instead. A refusal
 * comes back as the same `VideoLocationError`; a worker that cannot start, crashes or fails any
 * other way rejects with a plain error.
 */
export function readMovieInWorker(
  original: Blob,
  strip: boolean,
  makeWorker: MovieWorkerFactory = defaultMovieWorker,
): Promise<MovieReading> {
  if (!makeWorker) return readMovie(original, strip);
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = makeWorker();
    } catch {
      reject(new Error("Your browser couldn't start reading this video."));
      return;
    }
    worker.onmessage = (event: MessageEvent<MovieAnswer>) => {
      worker.terminate();
      const { reading, refused } = event.data;
      if (reading) resolve(reading);
      else if (refused !== undefined) reject(new VideoLocationError(refused));
      else reject(new Error("This video couldn't be read."));
    };
    worker.onerror = worker.onmessageerror = () => {
      worker.terminate();
      reject(new Error("This video couldn't be read."));
    };
    worker.postMessage({ original, strip });
  });
}
