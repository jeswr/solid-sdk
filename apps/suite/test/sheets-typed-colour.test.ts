// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";

vi.mock("@univerjs/preset-sheets-core", () => ({
  SetDocInputStyleCommand: {
    // The engine's command asks for the service that holds the style of what is typed next.
    handler: (accessor: { get(token: string): unknown }) => accessor.get("typed-style"),
  },
}));

import { typeWithoutColour } from "../src/apps/sheets/lib/engine/typed-colour";

/** The engine's near black, as a file stores it (not a colour of the interface). */
const NEAR_BLACK = `#${"10171c"}`;

// Every typed cell was saved with near-black text that nobody had chosen, so it could not be read
// in dark mode elsewhere and looked styled in an Excel file.
it("starts typed text in the colour chosen for its cell, or in none", () => {
  class Styles {
    size = 11;
    getDefaultStyle() {
      return { ff: "Arial", fs: this.size, cl: { rgb: NEAR_BLACK } };
    }
  }
  const styles = new Styles();
  let textStyle: object | undefined;
  let editing = true;
  const instances = {
    getCurrentUnitOfType: () => (editing ? { getDocumentStyle: () => ({ textStyle }) } : undefined),
  };
  typeWithoutColour({
    get: (token: unknown) => (token === "typed-style" ? styles : instances),
  } as never);
  expect(styles.getDefaultStyle()).toEqual({ ff: "Arial", fs: 11, cl: undefined });
  styles.size = 14;
  textStyle = {};
  expect(styles.getDefaultStyle()).toEqual({ ff: "Arial", fs: 14, cl: undefined });
  // Without it, the first letter of a coloured cell had no colour, which made it rich text.
  textStyle = { cl: { rgb: NEAR_BLACK } };
  expect(styles.getDefaultStyle()).toMatchObject({ cl: { rgb: NEAR_BLACK } });
  editing = false;
  expect(styles.getDefaultStyle()).toMatchObject({ cl: undefined });
});
