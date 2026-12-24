// AUTHORED-BY Claude Opus 5.6
// Reads a PDF off the page's thread. Webpack bundles it from `new Worker(new URL(...))` in
// pdf-reader.ts, which stops it when a file takes too long.
import type { PdfRequest } from "./pdf-reader";
import { pdfText } from "./pdf-text";

self.onmessage = ({ data }: MessageEvent<PdfRequest>) => {
  self.postMessage(pdfText(new Uint8Array(data.bytes), data.limit));
};
// The time a file may take starts when this script has loaded.
self.postMessage("ready");
