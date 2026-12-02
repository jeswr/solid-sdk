// AUTHORED-BY Claude Opus 5.5
import { expect, it } from "vitest";
import { confineCells, confinementPart } from "./helpers/confinement-matrix.js";

// One part of the whole-matrix confinement check; see helpers/confinement-matrix.ts.
it("confines every scenario configuration (brief 31 C1 to C5) and preserves the final outcome, part 2", async () => {
  const cells = confinementPart(1);
  expect(cells.length).toBeGreaterThan(0);
  // Each part holds executable cells, so a part that tests none fails (brief 31).
  expect(await confineCells(cells)).toBeGreaterThan(0);
}, 1_800_000);
