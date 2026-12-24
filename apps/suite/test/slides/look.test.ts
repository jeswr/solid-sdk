// AUTHORED-BY Claude Opus 5.6
import { newDeck } from "@jeswr/solid-slides";
import { strFromU8, unzipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { sameLook } from "../../src/apps/slides/lib/design";
import { readPptx } from "../../src/apps/slides/lib/import/pptx-read";
import { lookName, readLookName, restyled } from "../../src/apps/slides/lib/look";
import { deckToPptx } from "../../src/apps/slides/lib/pptx";
import { slideChanges } from "../../src/apps/slides/lib/version-changes";
import "../drive-ui-dom";

vi.stubGlobal("DOMParser", window.DOMParser);
const deck = newDeck("Plan", new Date(0));
it("changes a look, and goes back to the theme's own by leaving the field out", () => {
  const styled = restyled(deck, { accent: "#123456", fonts: "classic" as const });
  expect(styled).toEqual({ ...deck, accent: "#123456", fonts: "classic" });
  expect(restyled(styled, { accent: undefined })).toEqual({ ...deck, fonts: "classic" });
});
it("notices every part of a look", () => {
  const renamed = { ...deck, name: "Other" };
  expect(sameLook(deck, renamed)).toBe(true);
  for (const change of [
    { theme: "dusk" },
    { aspectRatio: "4:3" },
    { fonts: "plain" },
    { accent: "#123456" },
  ] as const)
    expect(sameLook(deck, { ...deck, ...change })).toBe(false);
  expect(slideChanges(deck, { ...deck, transition: "fade" }).summary).toContain("new look");
});
it("takes a look to PowerPoint and back", () => {
  const styled = restyled(deck, { theme: "ocean", fonts: "technical", accent: "#ffaa00" } as const);
  const file = deckToPptx(styled);
  const theme = strFromU8(unzipSync(file)["ppt/theme/theme1.xml"] as Uint8Array);
  expect(theme).toContain('<a:accent1><a:srgbClr val="FFAA00"/></a:accent1>');
  expect(theme).toContain('<a:majorFont><a:latin typeface="Courier New"/>');
  const { deck: back } = readPptx(file, "Plan.pptx");
  expect(back).toMatchObject({ theme: "ocean", fonts: "technical", accent: "#ffaa00" });
});
it("names a look, and reads only names given here", () => {
  for (const look of [
    { theme: "light" },
    { theme: "dusk", fonts: "technical" },
    { theme: "ocean", accent: "#123456" },
    { theme: "berry", fonts: "classic", accent: "#123456" },
  ] as const)
    expect(readLookName(lookName(look))).toEqual(look);
  expect(lookName({ theme: "light", accent: "red" })).toBe("Suite light");
  for (const name of ["", "Office Theme", "Suite", "Suite notes", "Office light"])
    expect(readLookName(name)).toBeUndefined();
});
