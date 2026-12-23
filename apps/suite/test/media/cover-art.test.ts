// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  coverDesign,
  fitTitle,
  LINE_HEIGHT,
  PALETTES,
  shorten,
  textWidth,
} from "../../src/apps/media/lib/cover-art";

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
it.each(PALETTES)("sets a title in $ink on $paper that can be read", ({ paper, ink }) => {
  const [dark, light] = [luminance(paper), luminance(ink)].sort((a, b) => a - b) as [
    number,
    number,
  ];
  expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5);
});
it("draws the same cover for the same title every time, and different ones for others", () => {
  expect(coverDesign(" Paper  Moons", "film")).toEqual(coverDesign("paper  moons ", "film"));
  const many = Array.from({ length: 60 }, (_, n) => coverDesign(`Volume ${n} of it`, "book"));
  expect(new Set(many.map((design) => design.palette)).size).toBeGreaterThan(8);
  expect(new Set(many.map(({ motif }) => motif)).size).toBeGreaterThan(3);
  expect(new Set(many.map(({ layout }) => layout)).size).toBe(3);
  expect(new Set(many.map(({ serif }) => serif)).size).toBe(2);
  expect(coverDesign("Volume 1", "game").serif).toBe(false);
});
it("draws what the title names", () => {
  expect(coverDesign("The Last Lighthouse", "film").motif).toBe("sea");
  expect(coverDesign("Letters", "book").motif).toBe("letters");
  expect(coverDesign("Night Ferry", "game").motif).toBe("moon");
});
it("sets a title as large as its space allows, whole lines only", () => {
  const space = { width: 160, height: 120, lines: 3, largest: 40 };
  const short = fitTitle("Moss", space);
  expect(short).toEqual({ size: 40, lines: ["Moss"] });
  const long = fitTitle("Birds of the Harbour Wall", space);
  expect(long.lines.join(" ")).toBe("Birds of the Harbour Wall");
  expect(long.size).toBeLessThan(40);
  expect(long.lines.length * long.size * LINE_HEIGHT).toBeLessThanOrEqual(120);
  for (const line of long.lines) expect(textWidth(line, long.size)).toBeLessThanOrEqual(160);
});
it("shortens what cannot fit, in any script", () => {
  const space = { width: 100, height: 60, lines: 2, largest: 30 };
  const cut = fitTitle("An exceedingly long title that goes on and on for ever", space);
  expect(cut.lines).toHaveLength(2);
  expect(cut.lines[1]).toMatch(/…$/);
  expect(fitTitle("Llanfairpwllgwyngyllgogerychwyrndrobwll", space).lines[0]).toMatch(/…$/);
  expect(fitTitle("長い長い長い長い長い長い長い題名", space).lines[0]).toMatch(/…$/);
  expect(shorten("ok", 10, 100)).toBe("ok");
  expect(shorten("mmmm", 10, 1)).toBe("…");
});
