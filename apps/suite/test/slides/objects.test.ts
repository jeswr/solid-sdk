// AUTHORED-BY Claude Opus 5.6
import { EXTRA_ACCENTS, newSlide, type Slide, type SlideObject } from "@jeswr/solid-slides";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  newShape,
  newTextBox,
  pastedText,
  pictureSize,
  UNKNOWN_SIZE,
  withCropped,
  withPictures,
  withReplaced,
} from "../../src/apps/slides/lib/adding";
import { isPlaced, keptMedia, shownMedia, slideRegions } from "../../src/apps/slides/lib/design";
import {
  aligned,
  around,
  bounds,
  cssColour,
  distributed,
  edgesOf,
  freePlace,
  holdsText,
  isTextBox,
  knownColour,
  layered,
  lineBetween,
  lineEnds,
  middleOf,
  objectName,
  outline,
  resized,
  SHAPES,
  type Shape,
  shapeOf,
  snap,
  snapLines,
  strokeOf,
  textRoom,
  textSizeOf,
  tiled,
  turnedTo,
  withObjects,
} from "../../src/apps/slides/lib/objects";

const box = (patch: Partial<SlideObject> = {}): SlideObject => ({
  id: "a",
  x: 100,
  y: 100,
  width: 200,
  height: 100,
  ...patch,
});
const picture = (width: number, height: number, name = "a") => ({
  url: `https://pod.example/slides/${name}.png`,
  width,
  height,
});
afterEach(() => vi.unstubAllGlobals());

it("carries a chart description into either kind of slide picture", () => {
  const chart = { ...picture(600, 300), alt: "Attendance doubled in April" };
  const text = { ...newSlide(), layout: "title-and-body" as const };
  expect(withPictures(text, [chart], "16:9")).toMatchObject({
    image: chart.url,
    imageAlt: chart.alt,
  });
  const placed = withPictures({ ...text, layout: "blank" }, [chart], "16:9");
  expect(placed.objects?.[0]).toMatchObject({ image: chart.url, alt: chart.alt });
  expect(placed.imageAlt).toBe(chart.alt);
});

describe("what an object looks like", () => {
  it("draws a shape it doesn't know as a rectangle, and leaves out a colour it doesn't know", () => {
    expect(shapeOf(box())).toBeUndefined();
    expect(shapeOf(box({ shape: "star" }))).toBe("star");
    expect(shapeOf(box({ shape: "cloud" }))).toBe("rectangle");
    expect(knownColour(undefined)).toBeUndefined();
    expect(knownColour("constructor")).toBeUndefined();
    expect(cssColour("accent")).toBe("var(--sld-accent)");
    const [purple] = EXTRA_ACCENTS;
    expect(cssColour(purple.toUpperCase())).toBe(purple.toUpperCase());
    expect(cssColour("red; background: url(x)")).toBeUndefined();
  });
  it("keeps sizes from a file within what can be drawn", () => {
    expect([textSizeOf(box()), textSizeOf(box({ textSize: 1 }))]).toEqual([24, 4]);
    expect(textSizeOf(box({ textSize: 9000 }))).toBe(400);
    expect([strokeOf(box()), strokeOf(box({ strokeWidth: 500 }))]).toEqual([3, 60]);
  });
  it("draws every shape inside its box, with its words inside the shape", () => {
    for (const shape of Object.keys(SHAPES) as Shape[]) {
      const path = outline(shape, 200, 100);
      expect(path).toMatch(/^M[\d. a-zA-Z-]+Z$/);
      if (!/a/i.test(path.slice(1, -1)))
        for (const pair of path.slice(1, -1).split("L")) {
          const [x, y] = pair.split(" ").map(Number) as [number, number];
          expect(x >= 0 && x <= 200 && y >= -0.01 && y <= 100, `${shape} ${pair}`).toBe(true);
        }
      const { x, y, w, h } = textRoom(box({ shape }));
      expect(x > 0 && y > 0 && x + w < 200 && y + h < 100, shape).toBe(true);
    }
    expect(textRoom(box({ width: 0, height: 0 }))).toMatchObject({ w: 1, h: 1 });
  });
  it("says what each is, in its own words where it has some", () => {
    expect(objectName(box())).toBe("Text box");
    expect(objectName(box({ text: "**Bold**\nplan" }))).toBe("Text box: Bold plan");
    expect(objectName(box({ text: "| Item | Cost |\n| --- | --: |\n| Lamp | 20 |" }))).toBe(
      "Table: Item Cost",
    );
    expect(objectName(box({ text: "|  |  |\n| --- | --- |" }))).toBe("Table");
    expect(objectName(box({ shape: "ellipse" }))).toBe("Ellipse");
    expect(objectName(box({ image: "https://x.example/a.png", alt: "A cat" }))).toBe(
      "Picture: A cat",
    );
  });
  it("tells text boxes, shapes, lines and pictures apart", () => {
    const image = "https://x.example/a.png";
    const all = [box(), box({ shape: "star" }), box({ shape: "line" }), box({ image })];
    expect(all.map(holdsText)).toEqual([true, true, false, false]);
    expect(all.map(isTextBox)).toEqual([true, false, false, false]);
  });
});
describe("lines", () => {
  it("keep their start and end in every direction", () => {
    for (const [from, to] of [
      [
        { x: 0, y: 0 },
        { x: 50, y: 30 },
      ],
      [
        { x: 50, y: 0 },
        { x: 0, y: 30 },
      ],
      [
        { x: 0, y: 30 },
        { x: 50, y: 0 },
      ],
      [
        { x: 50, y: 30 },
        { x: 0, y: 0 },
      ],
    ] as const)
      expect(lineEnds(box(lineBetween(from, to)))).toEqual([from, to]);
  });
});
describe("moving, resizing and turning", () => {
  it("keeps the opposite corner where it is", () => {
    expect(resized(box(), { x: 1, y: 1 }, { x: 20, y: 10 }, false)).toEqual({
      x: 100,
      y: 100,
      width: 220,
      height: 110,
    });
    expect(resized(box(), { x: -1, y: -1 }, { x: 20, y: 10 }, false)).toEqual({
      x: 120,
      y: 110,
      width: 180,
      height: 90,
    });
    expect(resized(box(), { x: 1, y: 0 }, { x: -500, y: 10 }, false)).toEqual({
      x: 100,
      y: 100,
      width: 12,
      height: 100,
    });
    // Turned a quarter, its right edge is pulled by moving down.
    const turned = resized(box({ rotation: 90 }), { x: 1, y: 0 }, { x: 0, y: 40 }, false);
    expect(turned).toEqual({ x: 80, y: 120, width: 240, height: 100 });
  });
  it("keeps a picture's proportions, whichever way it is pulled", () => {
    expect(resized(box(), { x: 1, y: 1 }, { x: 200, y: 0 }, true)).toMatchObject({
      width: 400,
      height: 200,
    });
    expect(resized(box(), { x: 0, y: 1 }, { x: 0, y: 100 }, true)).toMatchObject({
      width: 400,
      height: 200,
    });
    expect(resized(box(), { x: 1, y: 0 }, { x: -900, y: 0 }, true)).toMatchObject({
      width: 24,
      height: 12,
    });
    expect(resized(box({ height: 0 }), { x: 1, y: 1 }, { x: 10, y: 30 }, true)).toMatchObject({
      width: 210,
      height: 30,
    });
  });
  it("turns to the pointer, and settles on upright when close to it", () => {
    const at = (x: number, y: number, steps = false) => turnedTo(box(), { x, y }, steps);
    expect([at(200, 0), at(400, 150), at(200, 400), at(0, 150)]).toEqual([0, 90, 180, 270]);
    expect(at(203, 0)).toBe(0);
    expect(at(300, 50)).toBe(45);
    expect(at(230, 50)).toBe(17);
    expect(at(230, 50, true)).toBe(15);
  });
  it("measures the upright box around something turned", () => {
    expect(bounds(box({ rotation: 180 }))).toEqual({ x: 100, y: 100, width: 200, height: 100 });
    const { x, y, width, height } = bounds(box({ rotation: 90 }));
    expect([x, y, width, height].map(Math.round)).toEqual([150, 50, 100, 200]);
    expect(around([box(), box({ x: 0, y: 300 })])).toEqual({
      x: 0,
      y: 100,
      width: 300,
      height: 300,
    });
  });
  it("sticks to the nearest line within reach, on each axis by itself", () => {
    const lines = snapLines([box({ x: 700, y: 300 })], 540);
    const near = snap(edgesOf({ x: 377, y: 217, width: 200, height: 100 }), lines, 6);
    expect(near).toEqual({
      by: { x: 3, y: 3 },
      guides: [
        { axis: "x", at: 480 },
        { axis: "y", at: 270 },
      ],
    });
    expect(snap({ x: [698], y: [111] }, lines, 6)).toEqual({
      by: { x: 2, y: 0 },
      guides: [{ axis: "x", at: 700 }],
    });
    expect(snap({ x: [480], y: [270] }, lines, -1).guides).toEqual([]);
  });
  it("lines one up with the slide, and several with each other", () => {
    const place = (to: Parameters<typeof aligned>[1]) => aligned([box()], to, 540).get("a");
    expect(["left", "center", "right"].map((to) => place(to as "left"))).toEqual([
      { x: 0 },
      { x: 380 },
      { x: 760 },
    ]);
    expect(["top", "middle", "bottom"].map((to) => place(to as "top"))).toEqual([
      { y: 0 },
      { y: 220 },
      { y: 440 },
    ]);
    const two = [box(), box({ id: "b", x: 500, width: 50 })];
    expect([...aligned(two, "right", 540).values()]).toEqual([{ x: 350 }, { x: 500 }]);
  });
  it("makes gaps the same without moving the outer ones", () => {
    const row = [
      box({ id: "c", x: 700, y: 300, width: 100 }),
      box({ id: "a", x: 0, width: 100 }),
      box({ id: "b", x: 110, y: 120, width: 100 }),
    ];
    expect(Object.fromEntries(distributed(row, "x"))).toEqual({
      a: { x: 0 },
      b: { x: 350 },
      c: { x: 700 },
    });
    expect(distributed(row, "y").get("b")).toEqual({ y: 200 });
    expect(distributed([box()], "y").get("a")).toEqual({ y: 100 });
  });
});
describe("layers", () => {
  const pile = [box({ id: "under", behindText: true }), box({ id: "one" }), box({ id: "two" })];
  const order = (to: Parameters<typeof layered>[2], ...ids: string[]) =>
    layered(pile, ids, to).map(({ id, behindText }) => (behindText ? `(${id})` : id));
  it("steps past one thing at a time, the slide's own text among them", () => {
    expect(order("forward", "one")).toEqual(["(under)", "two", "one"]);
    expect(order("backward", "one")).toEqual(["(under)", "(one)", "two"]);
    expect(order("forward", "under")).toEqual(["under", "one", "two"]);
    expect(order("forward", "two")).toEqual(["(under)", "one", "two"]);
    expect(order("backward", "one", "two")).toEqual(["(under)", "(one)", "(two)"]);
  });
  it("goes all the way to the front or the back", () => {
    expect(order("front", "under")).toEqual(["one", "two", "under"]);
    expect(order("back", "two")).toEqual(["(two)", "(under)", "one"]);
  });
});
describe("the slide's own picture", () => {
  const image = "https://pod.example/slides/a.png";
  const slide = { ...newSlide("s"), layout: "image" as const, image, imageAlt: "A cat" };
  it("goes with the object that shows it, so apps that know only that picture show the right one", () => {
    expect([isPlaced(slide), shownMedia(slide).length, keptMedia(slide)]).toEqual([false, 1, 0]);
    const placed = withObjects({ ...slide, objects: [box({ image })] }, [
      box({ image, alt: "Dog" }),
    ]);
    expect(placed).toMatchObject({ image, imageAlt: "Dog" });
    expect([isPlaced(placed), shownMedia(placed).length, keptMedia(placed)]).toEqual([true, 0, 1]);
    const gone = withObjects(placed, []);
    expect(gone).toMatchObject({ image: "", imageAlt: "" });
    expect(gone.objects).toBeUndefined();
  });
  it("leaves the text where it was once the picture is moved away", () => {
    const text = { ...slide, body: "Words" };
    const placed = { ...text, objects: [box({ image })] };
    expect(slideRegions(placed, "16:9").body).toEqual(slideRegions(text, "16:9").body);
    expect(slideRegions(placed, "16:9").media).toEqual([]);
    expect(slideRegions({ ...text, image: "" }, "16:9", { placeholder: true }).media).toHaveLength(
      1,
    );
  });
});
describe("adding pictures", () => {
  const blank = { ...newSlide("s"), layout: "blank" as const };
  it("puts one beside the text where the layout has room for it", () => {
    const words = { ...newSlide("s"), body: "Words" };
    expect(withPictures(words, [picture(10, 10)], "16:9")).toMatchObject({
      layout: "image",
      image: picture(1, 1).url,
      body: "Words",
    });
  });
  it("places the next ones freely, never enlarged, where they were dropped", () => {
    const one = withPictures({ ...newSlide("s"), body: "Words" }, [picture(10, 10)], "16:9");
    const two = withPictures(one, [picture(100, 50, "b")], "16:9", { x: 700, y: 300 });
    expect(two.objects).toMatchObject([{ x: 650, y: 275, width: 100, height: 50 }]);
    expect(two.image).toBe(one.image);
    const three = withPictures(two, [picture(4000, 1000, "c")], "16:9");
    expect(three.objects?.[1]).toMatchObject({ x: 240, y: 210, width: 480, height: 120 });
    // The same picture twice is seen to be there twice.
    const four = withPictures(three, [picture(4000, 1000, "c")], "16:9");
    expect(four.objects?.[2]).toMatchObject({ x: 264, y: 234 });
  });
  it("lets one fill a blank slide", () => {
    const [object] = withPictures(blank, [picture(4000, 2000)], "16:9").objects as [SlideObject];
    expect(object).toMatchObject({ width: 864, height: 432 });
  });
  it("lays several out side by side without covering each other or the text", () => {
    const some = (count: number) =>
      Array.from({ length: count }, (_, at) => picture(800, 600, `${at}`));
    for (const [slide, count] of [
      [blank, 2],
      [blank, 5],
      [newSlide("s"), 3],
      [{ ...newSlide("s"), body: "Words" }, 4],
      [{ ...newSlide("s"), layout: "image" as const }, 2],
      [{ ...newSlide("s"), layout: "section" as const, title: "Part" }, 3],
    ] as const) {
      const next = withPictures(slide, some(count), "4:3");
      const objects = next.objects as SlideObject[];
      expect(objects).toHaveLength(count);
      for (const [at, one] of objects.entries()) {
        expect(one.x >= 0 && one.y >= 0 && one.x + one.width <= 960).toBe(true);
        expect(one.y + one.height <= 720).toBe(true);
        for (const other of objects.slice(at + 1))
          expect(
            one.x + one.width <= other.x ||
              other.x + other.width <= one.x ||
              one.y + one.height <= other.y,
          ).toBe(true);
        if (slide.body)
          expect(one.x).toBeGreaterThan(
            (({ x, w }) => x + w)(slideRegions(next, "4:3").body as { x: number; w: number }),
          );
      }
    }
    expect(tiled([picture(10, 10)], { x: 0, y: 0, w: 100, h: 100 })).toHaveLength(1);
  });
  it("shows another picture in the same room, and in older apps too", () => {
    const old = box({ image: picture(1, 1).url, alt: "Old" });
    const slide = {
      ...newSlide("s"),
      image: picture(1, 1).url,
      imageAlt: "Old",
      objects: [old, box({ id: "b" })],
    };
    const next = withReplaced(slide, "a", picture(100, 100, "b"));
    expect(next).toMatchObject({ image: picture(1, 1, "b").url, imageAlt: "" });
    expect(next.objects?.[0]).toEqual({
      id: "a",
      image: picture(1, 1, "b").url,
      x: 150,
      y: 100,
      width: 100,
      height: 100,
    });
    const { image: _, ...without } = slide;
    expect(withReplaced(without, "a", picture(100, 100, "b")).image).toBeUndefined();
    expect(withReplaced(newSlide("s"), "", picture(9, 9))).toMatchObject({ layout: "image" });
  });
  it("makes a tiny picture large enough to get hold of", () => {
    const { objects } = withPictures(
      { ...newSlide("s"), layout: "blank" },
      [picture(10, 5)],
      "16:9",
    );
    expect(objects?.[0]).toMatchObject({ width: 64, height: 32 });
  });
  it("measures a file, or takes a guess when it can't be read", async () => {
    const revoke = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: () => "blob:one", revokeObjectURL: revoke });
    const holding = (naturalWidth: number, naturalHeight: number) =>
      vi.stubGlobal(
        "Image",
        class {
          naturalWidth = naturalWidth;
          naturalHeight = naturalHeight;
          onload = () => {};
          onerror = () => {};
          set src(_address: string) {
            queueMicrotask(naturalWidth ? this.onload : this.onerror);
          }
        },
      );
    holding(20, 10);
    expect(await pictureSize(new Blob())).toEqual({ width: 20, height: 10 });
    holding(0, 0);
    expect(await pictureSize(new Blob())).toEqual(UNKNOWN_SIZE);
    // A file that isn't a picture is never given an address.
    expect(await pictureSize(new Blob([], { type: "text/html" }))).toEqual(UNKNOWN_SIZE);
    expect(revoke).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});
describe("cropping a picture on its slide", () => {
  const crop = { left: 0.25, right: 0.25, top: 0, bottom: 0.5 };
  const picture: SlideObject = { id: "p", image: "a", x: 100, y: 100, width: 200, height: 100 };
  const sole = (slide: Slide | undefined) => slide?.objects?.[0] as SlideObject;
  it("leaves what is kept exactly where it was", () => {
    const text: SlideObject = { id: "t", text: "Hi", x: 0, y: 0, width: 50, height: 20 };
    const slide = { ...newSlide("s"), objects: [picture, text] };
    const next = withCropped(slide, "p", "a", "b", crop);
    expect(next?.objects).toEqual([
      { ...picture, image: "b", x: 150, y: 100, width: 100, height: 50 },
      text,
    ]);
    // A quarter turn: what was cut from the bottom of the picture was at the left of the slide.
    const turned = { ...newSlide("s"), objects: [{ ...picture, rotation: 90 }] };
    const kept = sole(withCropped(turned, "p", "a", "b", crop));
    expect([kept.x + kept.width / 2, kept.y + kept.height / 2]).toEqual([225, 150]);
  });
  it("crops the picture beside the text, and the same one placed on the slide", () => {
    const slide = { ...newSlide("s"), image: "a" };
    expect(withCropped(slide, undefined, "a", "b", crop)?.image).toBe("b");
    const both = withCropped({ ...slide, objects: [picture] }, "p", "a", "b", crop);
    expect([both?.image, sole(both).image]).toEqual(["b", "b"]);
  });
  it("changes a slide's own picture where someone has put it meanwhile", () => {
    const slide = { ...newSlide("s"), image: "a", objects: [picture] };
    // The slide used to end up with both the old picture and the new one.
    for (const next of [
      withCropped(slide, undefined, "a", "b", crop),
      withReplaced(slide, "", { url: "b", width: 10, height: 10 }),
    ])
      expect([next?.image, sole(next).image]).toEqual(["b", "b"]);
  });
  it("changes nothing when the picture was replaced or removed meanwhile", () => {
    const slide = { ...newSlide("s"), image: "c", objects: [{ ...picture, image: "c" }] };
    expect(withCropped(slide, undefined, "a", "b", crop)).toBeUndefined();
    expect(withCropped(slide, "p", "a", "b", crop)).toBeUndefined();
    expect(withCropped(newSlide("s"), "p", "a", "b", crop)).toBeUndefined();
  });
});
describe("adding text and shapes", () => {
  it("starts in the middle, and moves on from what is already exactly there", () => {
    const slide = newSlide("s");
    const first = newTextBox(slide, "16:9");
    expect(first).toMatchObject({ x: 320, width: 320 });
    expect(newTextBox({ ...slide, objects: [first] }, "16:9").x).toBe(344);
    expect(newTextBox(slide, "16:9", "Words")).toMatchObject({ width: 480, text: "Words" });
    expect(middleOf({ aspectRatio: "4:3" })).toEqual({ x: 480, y: 360 });
    expect(freePlace({ width: 10, height: 10 }, { x: 5, y: 5 }, [])).toMatchObject({ x: 0, y: 0 });
  });
  it("fills shapes with the theme's colour and draws lines in its text colour", () => {
    const slide = newSlide("s");
    expect(newShape(slide, "16:9", "rectangle")).toMatchObject({ fill: "accent", width: 200 });
    expect(newShape(slide, "16:9", "arrow")).toMatchObject({ stroke: "ink", height: 0 });
  });
  it("shows pasted words as they are", () => {
    expect(pastedText("  One *two*\r\nthree\n\n\n# Four\n\n ")).toBe(
      "One \\*two\\*  \nthree\n\n\\# Four",
    );
    expect(pastedText(" \n ")).toBe("");
  });
});
