// AUTHORED-BY Claude Opus 5.5
// The knowledge view's parse worker (sst-vpfm): a 16 MiB export is read, parsed and projected
// here, off the UI thread. Webpack bundles it from `new Worker(new URL(...))` in parse-client.ts.
import { type KnowledgeParseRequest, parseKnowledgeFile } from "./parse";

self.onmessage = async (event: MessageEvent<KnowledgeParseRequest>) => {
  self.postMessage(await parseKnowledgeFile(event.data));
};
