// AUTHORED-BY Claude Opus 5.5
// Reads (and, when asked, strips) an MP4/MOV off the page's thread (sst-38c8). Webpack bundles it
// from `new Worker(new URL(...))` in movie.ts. A refusal keeps its kind and its user-facing text.
import { readMovie, VideoLocationError } from "../model/mp4";

self.onmessage = async (event: MessageEvent<{ original: Blob; strip: boolean }>) => {
  try {
    self.postMessage({ reading: await readMovie(event.data.original, event.data.strip) });
  } catch (error) {
    self.postMessage({
      refused: error instanceof VideoLocationError ? error.message : undefined,
    });
  }
};
