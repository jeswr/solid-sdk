// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { IMPORT_LIMITS, type TimelineImport } from "@jeswr/solid-places/timeline";

const ACCEPTED = /\.(?:json|geojson|gpx|kml|csv)$/i;
/** A dedicated worker keeps parsing cancellable without freezing the page. */
export function readTimeline(
  file: File,
  signal: AbortSignal,
  makeWorker = () => new Worker(new URL("./timeline.worker.ts", import.meta.url)),
) {
  return new Promise<TimelineImport>((resolve, reject) => {
    if (file.size > IMPORT_LIMITS.bytes) {
      reject(new RangeError("Choose a file smaller than 32 MiB."));
      return;
    }
    if (/\.(?:zip|kmz|tgz)$/i.test(file.name)) {
      reject(new TypeError("This is a compressed file. Extract it, then choose the file inside."));
      return;
    }
    if (!ACCEPTED.test(file.name)) {
      reject(new TypeError("Choose a .json, .geojson, .gpx, .kml or .csv file."));
      return;
    }
    if (signal.aborted) {
      reject(new DOMException("Cancelled", "AbortError"));
      return;
    }
    let worker: Worker;
    try {
      worker = makeWorker();
    } catch {
      reject(new Error("Your browser could not open the import worker."));
      return;
    }
    const cleanup = () => {
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      cleanup();
      reject(new DOMException("Cancelled", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ data?: TimelineImport; error?: string }>) => {
      cleanup();
      if (event.data.data) resolve(event.data.data);
      else reject(new Error(event.data.error ?? "Could not read this file."));
    };
    worker.onerror = () => {
      cleanup();
      reject(new Error("Could not read this file."));
    };
    worker.postMessage(file);
  });
}
