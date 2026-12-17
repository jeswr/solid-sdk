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
 * (sst-38c8, the worker half). Where no Worker exists, the worker cannot start, or it crashes
 * before answering, it reads on this thread instead (review L4). A refusal comes back as the same
 * `VideoLocationError` and is final: it never falls back. Any other failure the worker reports
 * rejects with a plain error.
 */
export function readMovieInWorker(
  original: Blob,
  strip: boolean,
  makeWorker: MovieWorkerFactory = defaultMovieWorker,
): Promise<MovieReading> {
  if (!makeWorker) return readMovie(original, strip);
  let worker: Worker;
  try {
    worker = makeWorker();
  } catch {
    // A worker the browser or its policy will not start: the page thread can still read it.
    return readMovie(original, strip);
  }
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<MovieAnswer>) => {
      worker.terminate();
      const { reading, refused } = event.data;
      if (reading) resolve(reading);
      else if (refused !== undefined) reject(new VideoLocationError(refused));
      else reject(new Error("This video couldn't be read."));
    };
    // The worker crashed or its answer never arrived, so nothing was refused: read it here.
    worker.onerror = worker.onmessageerror = () => {
      worker.terminate();
      resolve(readMovie(original, strip));
    };
    worker.postMessage({ original, strip });
  });
}
