// AUTHORED-BY Claude Opus 5.6
/**
 * The words of a PDF, read in a worker of its own. Anyone may have made the file, so a reader that
 * doesn't end is stopped from outside, and the page answers meanwhile.
 */
import type { FileWords } from "./pdf-text";

export interface PdfRequest {
  readonly bytes: ArrayBuffer;
  readonly limit: number;
}
type WorkerFactory = (() => Worker) | null;
const defaultWorker: WorkerFactory =
  typeof Worker === "undefined"
    ? null
    : () => new Worker(new URL("./pdf.worker.ts", import.meta.url));

/** The script itself has to come first, which can take long on a slow connection. */
const START_MS = 30_000;
/** The reader stops itself well before this, unless a file has found a way round that. */
const READ_MS = 4_000;
const UNREAD: FileWords = { text: "", complete: false };
/** The script never came, or stopped: a poor connection rather than the file. */
const FAILED: FileWords = { ...UNREAD, retry: true };

export async function readPdf(
  bytes: ArrayBuffer,
  limit: number,
  makeWorker: WorkerFactory = defaultWorker,
): Promise<FileWords> {
  if (!makeWorker) {
    // Tests, and browsers without workers.
    const { pdfText } = await import("./pdf-text");
    return pdfText(new Uint8Array(bytes), limit);
  }
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = makeWorker();
    } catch {
      resolve(FAILED);
      return;
    }
    const finish = (words: FileWords) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(words);
    };
    let timer = setTimeout(finish, START_MS, FAILED);
    worker.onmessage = ({ data }: MessageEvent<FileWords | "ready">) => {
      if (data !== "ready") return finish(data);
      clearTimeout(timer);
      timer = setTimeout(finish, READ_MS, UNREAD);
      worker.postMessage({ bytes, limit } satisfies PdfRequest, [bytes]);
    };
    worker.onerror = () => finish(FAILED);
    worker.onmessageerror = () => finish(FAILED);
  });
}
