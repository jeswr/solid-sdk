// AUTHORED-BY Claude Opus 5.5
import { expect, it } from "vitest";
import {
  STATE_CORPUS_PARTS,
  stateCorpusLabels,
  stateCorpusPartLabels,
} from "./helpers/state-corpus.js";

it("splits every sampled state corpus group across the parts exactly once", () => {
  const parts = Array.from({ length: STATE_CORPUS_PARTS }, (_, part) =>
    stateCorpusPartLabels(part),
  );
  expect(parts.flat().sort()).toEqual(stateCorpusLabels().sort());
  expect(stateCorpusLabels().length).toBeGreaterThanOrEqual(STATE_CORPUS_PARTS);
});
