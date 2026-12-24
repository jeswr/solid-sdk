// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";

vi.mock("@univerjs/preset-sheets-core", () => ({
  SetDocInputStyleCommand: {
    // The engine's command asks for the service that holds the style of what is typed next.
    handler: (accessor: { get(token: string): unknown }) => accessor.get("typed-style"),
  },
}));

import { typeWithoutColour } from "../src/apps/sheets/lib/engine/typed-colour";

// Every typed cell was saved with near-black text that nobody had chosen, so it could not be read
// in dark mode elsewhere and looked styled in an Excel file.
it("takes only the colour out of the style that typed text starts with", () => {
  class Styles {
    size = 11;
    getDefaultStyle() {
      return { ff: "Arial", fs: this.size, cl: { rgb: "#10171c" } };
    }
  }
  const styles = new Styles();
  typeWithoutColour({ get: () => styles } as never);
  expect(styles.getDefaultStyle()).toEqual({ ff: "Arial", fs: 11, cl: undefined });
  styles.size = 14;
  expect(styles.getDefaultStyle()).toMatchObject({ fs: 14 });
});
