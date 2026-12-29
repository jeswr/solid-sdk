// AUTHORED-BY Claude Opus 5.6
// Composes demo songs off the UI thread. Webpack bundles it from `new Worker(new URL(...))` in
// load.ts. Each message is one song; the answer is its finished file.
import { renderSong } from "./render";
import type { DemoSong } from "./spec";

// The app is typed for windows; pulling in the worker library would change every file's globals.
const scope = globalThis as unknown as Pick<Worker, "addEventListener" | "postMessage">;

scope.addEventListener("message", (event: Event) => {
  const bytes = renderSong((event as MessageEvent<DemoSong>).data);
  scope.postMessage(bytes, [bytes.buffer]);
});
