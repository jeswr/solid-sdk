// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The store decides what may be written and the loader what may be shown. The AAC and AIFF checks
// are one file kept in both packages until they share a module: a fix in one must reach the other.
it("pod-media-store and pod-media-loader recognise raw AAC and AIFF with the same code", () => {
  const source = (name) =>
    readFileSync(new URL(`../packages/${name}/src/sniff-audio.ts`, import.meta.url), "utf8");
  expect(source("pod-media-loader")).toBe(source("pod-media-store"));
});
