// AUTHORED-BY Claude Opus 5.6

import core from "@univerjs/preset-sheets-core/locales/en-US";
import { mergeLocales } from "@univerjs/presets";
import { expect, it } from "vitest";
import { plainMessages, viewOnlyMessages } from "../src/apps/sheets/lib/engine/messages";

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

it("writes the engine's menus as the app writes its own", () => {
  const locale = {
    "sheets-ui": {
      rightClick: { clearAll: "Clear All", copySpecial: "Copy Special" },
      toolbar: {
        textColor: "Text Color",
        alignCenter: "Align Center",
        more: { formula: "Sum Up" },
      },
      info: { notice: "The Paste failed. Use Ctrl V instead" },
      functionType: { financial: "Net Color" },
    },
    "find-replace": { dialog: { title: "Find Center" } },
    name: "en-US",
  };
  const said = plainMessages(locale) as unknown as Record<string, Record<string, unknown>>;
  expect(said["sheets-ui"]).toMatchObject({
    rightClick: { clearAll: "Everything", copySpecial: "Copy only" },
    toolbar: { textColor: "Text colour", alignCenter: "Align centre", more: { formula: "Sum up" } },
    // A sentence keeps its own capitals.
    info: { notice: "The Paste failed. Use Ctrl V instead" },
    functionType: { financial: "Net Colour" },
  });
  expect(said["find-replace"]).toEqual({ dialog: { title: "Find Centre" } });
  expect(said.name).toBe("en-US");
  const menus = JSON.stringify((plainMessages(core) as Record<string, unknown>)["sheets-ui"]);
  expect(menus).toContain("Change colour");
  expect(menus).toContain("Paste only");
});
