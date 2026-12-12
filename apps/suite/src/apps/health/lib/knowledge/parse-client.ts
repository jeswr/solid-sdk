// AUTHORED-BY Claude Opus 5.5
import { type KnowledgeParseResult, parseKnowledgeFile } from "./parse";

export type KnowledgeWorkerFactory = (() => Worker) | null;
/** Webpack (`next build --webpack`) emits the worker as its own chunk from this expression. */
export const defaultKnowledgeWorker: KnowledgeWorkerFactory =
  typeof Worker === "undefined"
    ? null
    : () => new Worker(new URL("./parse.worker.ts", import.meta.url));

/**
 * Parses a local export in a dedicated worker, so a 16 MiB file never blocks the page (sst-vpfm).
 * Where no Worker exists (jsdom tests, very old browsers) it parses on this thread instead. A
 * worker that fails to start or crashes gives `failed`, never a partial view. `signal` ends the
 * worker early; the promise then resolves `failed` and callers discard it by generation.
 */
export function parseKnowledgeInWorker(
  file: Blob,
  owner: string,
  signal: AbortSignal,
  makeWorker: KnowledgeWorkerFactory = defaultKnowledgeWorker,
): Promise<KnowledgeParseResult> {
  if (!makeWorker) return parseKnowledgeFile({ file, owner });
  const failed: KnowledgeParseResult = { ok: false, reason: "failed" };
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = makeWorker();
    } catch {
      resolve(failed);
      return;
    }
    const finish = (result: KnowledgeParseResult) => {
      signal.removeEventListener("abort", abort);
      worker.terminate();
      resolve(result);
    };
    const abort = () => finish(failed);
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<KnowledgeParseResult>) => finish(event.data);
    worker.onerror = () => finish(failed);
    worker.onmessageerror = () => finish(failed);
    worker.postMessage({ file, owner });
  });
}
