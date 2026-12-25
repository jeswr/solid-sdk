// AUTHORED-BY Claude Opus 5.6
// Reads a chosen file off the UI thread: a year of history takes seconds. Webpack bundles this
// from `new Worker(new URL(...))` in contents-client.ts.
import { type ContentsRequest, readContents } from "./read-contents";

self.onmessage = async (event: MessageEvent<ContentsRequest>) => {
  self.postMessage(await readContents(event.data));
};
