// AUTHORED-BY Claude Opus 5.6
import { DOMParser } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { openContext } from "../../src/context.ts";
import { ICONS, type IconName } from "../../src/figures/icons.ts";
import { crossesRect, type Port, type Rect, route, segments } from "../../src/figures/route.ts";
import { arrow, icon, svg, text } from "../../src/figures/svg.ts";
import { textWidth, wrap } from "../../src/figures/text.ts";
import { FORMAL } from "../../src/names.ts";

const canvas: Rect = { x: 0, y: 0, w: 400, h: 400 };
const right = (x: number, y: number): Port => ({ x, y, side: "right" });
const left = (x: number, y: number): Port => ({ x, y, side: "left" });

describe("arrows", () => {
  it("are straight where the way is free", () => {
    expect(route([right(50, 100)], [left(300, 100)], [], [], canvas)).toEqual([
      right(50, 100),
      left(300, 100),
    ]);
  });

  it("go around a box in the way", () => {
    const box = { x: 150, y: 60, w: 50, h: 80 };
    const path = route([right(50, 100)], [left(300, 100)], [box], [], canvas) ?? [];
    expect(path.length).toBeGreaterThan(2);
    expect(segments(path).some(([a, b]) => crossesRect(a, b, box, 5))).toBe(false);
    for (const [a, b] of segments(path)) expect(a.x === b.x || a.y === b.y).toBe(true);
  });

  it("do not run along each other", () => {
    const first = [right(50, 100), left(300, 100)];
    const second = route([right(50, 100)], [left(300, 100), left(300, 130)], [], [first], canvas);
    expect(second?.at(-1)).toMatchObject({ x: 300, y: 130 });
  });

  it("are missing where there is no room", () => {
    const wall = { x: 150, y: -10, w: 50, h: 420 };
    expect(route([right(50, 100)], [left(300, 100)], [wall], [], canvas)).toBeUndefined();
  });
});

describe("text", () => {
  it("is measured without a browser", () => {
    expect(textWidth("", { size: 14 })).toBe(0);
    expect(textWidth("iii", { size: 14 })).toBeLessThan(textWidth("mmm", { size: 14 }));
    expect(textWidth("abc", { size: 14 })).toBeLessThan(textWidth("abc", { size: 14, bold: true }));
    expect(textWidth("iii", { size: 10, mono: true })).toBeCloseTo(18.06);
  });

  it("wraps at spaces and keeps the breaks that it has", () => {
    expect(wrap("one two\nthree", 40, { size: 14 })).toEqual(["one", "two", "three"]);
  });
});

/** A browser refuses to open a file with any of these faults by itself. */
function parseXml(source: string) {
  const onError = (_: string, message: string) => {
    throw new Error(message);
  };
  return new DOMParser({ onError }).parseFromString(source, "image/svg+xml");
}

describe("the files", () => {
  const context = openContext();
  it.each(context.list(`${FORMAL}/figures/drawn/*.svg`))("%s is well-formed XML", (file) => {
    expect(parseXml(context.read(file)).documentElement?.tagName).toBe("svg");
  });

  it("are well-formed with every icon", () => {
    const names = Object.keys(ICONS) as IconName[];
    const body = names.map((name) => icon(name, { x: 0, y: 0 }, 24, "blue")).join("");
    const file = svg({ body, width: 10, height: 10, title: "T", description: "D" }, "print");
    expect(parseXml(file).documentElement?.tagName).toBe("svg");
    expect(() => parseXml(file.replace(/ xmlns:c2pa="[^"]*"/, ""))).toThrow("prefix");
  });

  it("escape what the graph says", () => {
    expect(text(0, 0, `<a href="x">&`, { size: 14 })).toContain(
      "&lt;a href=&quot;x&quot;&gt;&amp;",
    );
  });

  it("have one set of colors in print, and follow the reader's theme on a screen", () => {
    const picture = {
      body: arrow(
        [
          { x: 0, y: 0 },
          { x: 9, y: 0 },
        ],
        "blue",
      ),
      width: 10,
      height: 10,
      title: "T",
      description: "D",
    };
    expect(svg(picture, "print")).not.toContain("prefers-color-scheme");
    expect(svg(picture, "screen")).toContain("prefers-color-scheme:dark");
    expect(svg(picture, "print")).toContain('<desc id="description">D</desc>');
  });

  it("say what a figure leaves out", () => {
    const page = openContext().read(`${FORMAL}/figures/drawn/mortgage-application.md`);
    expect(page).toContain("## Some of what the figure leaves out");
    expect(page).toContain("Rocket Mortgage's agent");
    expect(page).toContain("The published rule names its key.");
  });
});
