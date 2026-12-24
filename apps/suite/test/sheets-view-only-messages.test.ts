// AUTHORED-BY Claude Opus 5.6

import core from "@univerjs/preset-sheets-core/locales/en-US";
import { mergeLocales } from "@univerjs/presets";
import { expect, it } from "vitest";
import { viewOnlyMessages } from "../src/apps/sheets/lib/engine/messages";

it("explains a refused change as a view-only spreadsheet, never as a protected range", () => {
  type Section = { permission: { dialog: Record<string, string> } };
  const plain = core as unknown as Record<string, Section>;
  const merged = mergeLocales(core, viewOnlyMessages(core)) as unknown as Record<string, Section>;
  const said = JSON.stringify([merged.sheets, merged["sheets-ui"]].map((one) => one?.permission));
  expect(said).toContain("This spreadsheet is view only");
  expect(said).toContain('"alert":"View only"');
  expect(said).not.toContain("contact the creator");
  // Everything else the engine says is still there.
  for (const name of ["sheets", "sheets-ui"])
    expect({ ...merged[name], permission: undefined }).toEqual({
      ...plain[name],
      permission: undefined,
    });
});
