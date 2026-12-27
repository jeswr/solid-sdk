// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
/** Pictures, text boxes and shapes placed on a slide, to PowerPoint and back, and from other apps. */
import {
  type Deck,
  EXTRA_ACCENTS,
  newDeck,
  newSlide,
  PALETTES,
  type Slide,
  type SlideObject,
} from "@jeswr/solid-slides";
import { strFromU8, unzipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { skippedLines } from "../../src/apps/slides/lib/import/files";
import { importPptx } from "../../src/apps/slides/lib/import/import-pptx";
import { MAX_PLACED, readPptx } from "../../src/apps/slides/lib/import/pptx-read";
import { collectPptxImages, deckToPptx, type PptxImage } from "../../src/apps/slides/lib/pptx";
import {
  cell,
  type Files,
  type FixtureSlide,
  PNG,
  para,
  pic,
  presentation,
  run,
  shape,
  slideXml,
  table,
  xfrm,
  zip,
} from "./pptx-fixtures";

const [purple, green, orange, red, teal] = EXTRA_ACCENTS;
const { accent: yellow, ink: white, paper: black } = PALETTES.contrast;
/** A colour as PowerPoint writes it. */
const inFile = (colour: string) => colour.slice(1).toUpperCase();
const image: PptxImage = { type: "image/png", bytes: PNG };
const A = "https://pod.example/slides/a.png";
const B = "https://pod.example/slides/b.png";
const images = new Map([
  [A, image],
  [B, { ...image, bytes: new Uint8Array([...PNG, 0]) }],
]);
const deckOf = (...slides: Partial<Slide>[]): Deck => ({
  ...newDeck("Objects"),
  slides: slides.map((slide, position) => ({ ...newSlide(`${position}`), ...slide, position })),
});
const parts = (deck: Deck) => {
  const files = unzipSync(deckToPptx(deck, images));
  const text = (path: string) => strFromU8(files[path] as Uint8Array);
  return {
    files,
    slide: text("ppt/slides/slide1.xml"),
    rels: text("ppt/slides/_rels/slide1.xml.rels"),
  };
};
const back = (deck: Deck) => readPptx(deckToPptx(deck, images), "Objects.pptx");
const withoutIds = (objects: readonly SlideObject[] | undefined) =>
  objects?.map(({ id: _, image: __, ...object }) => object);

const PLACED: SlideObject[] = [
  {
    id: "under",
    x: 10,
    y: 20,
    width: 300,
    height: 200,
    shape: "ellipse",
    fill: "soft",
    behindText: true,
  },
  {
    id: "words",
    x: 40,
    y: 300,
    width: 320,
    height: 43,
    text: "Some **bold** words\n\n- One\n- Two",
    textSize: 24,
  },
  { id: "photo", x: 400, y: 100, width: 100, height: 50, image: B, alt: "Beds.png", rotation: 30 },
  {
    id: "said",
    x: 500,
    y: 200,
    width: 200,
    height: 130,
    shape: "rounded",
    fill: "accent",
    stroke: orange,
    strokeWidth: 5,
    text: "Inside",
    textColour: "paper",
    textAlign: "center",
    textSize: 18,
  },
  {
    id: "tinted",
    x: 0,
    y: 400,
    width: 320,
    height: 43,
    text: "On a colour",
    fill: "soft",
    textAlign: "end",
    textSize: 14,
  },
  {
    id: "star",
    x: 700,
    y: 20,
    width: 90,
    height: 90,
    shape: "star",
    fill: yellow,
    rotation: 15,
    flip: "vertical",
  },
  {
    id: "to",
    x: 100,
    y: 450,
    width: 200,
    height: 40,
    shape: "arrow",
    stroke: "ink",
    strokeWidth: 3,
    flip: "vertical",
  },
  {
    id: "line",
    x: 100,
    y: 500,
    width: 200,
    height: 0,
    shape: "line",
    stroke: "accent",
    strokeWidth: 8,
    flip: "none",
  },
];
it("gives back what was placed on a slide, where it was and in the same order", () => {
  for (const aspectRatio of ["16:9", "4:3"] as const) {
    const deck = { ...deckOf({ title: "Placed", body: "Text", objects: PLACED }), aspectRatio };
    const { deck: read, pictures, skipped } = back(deck);
    expect(skipped.size).toBe(0);
    const [slide] = read.slides as [Slide];
    expect(slide).toMatchObject({ title: "Placed", body: "Text", layout: "title-and-body" });
    const kept = withoutIds(slide.objects) as Partial<SlideObject>[];
    expect(kept).toEqual(withoutIds(PLACED));
    expect([...pictures.keys()]).toEqual([slide.objects?.[2]?.id]);
  }
});
it("keeps the slide's own picture its own once it was moved", () => {
  const deck = deckOf({
    layout: "image",
    title: "Moved",
    body: "Beside",
    image: A,
    imageAlt: "Beds",
    objects: [{ id: "picture", x: 600, y: 300, width: 200, height: 100, image: A, alt: "Beds" }],
  });
  const { slide: xml, rels } = parts(deck);
  expect(xml.match(/<p:pic>/g)).toHaveLength(1);
  expect(rels.match(/relationships\/image/g)).toHaveLength(1);
  const { deck: read, pictures } = back(deck);
  const [slide] = read.slides as [Slide];
  expect(slide).toMatchObject({ layout: "image", imageAlt: "Beds", body: "Beside" });
  expect(slide.objects).toHaveLength(1);
  expect(pictures.get(slide.id)).toBe(pictures.get(slide.objects?.[0]?.id as string));
});
it("draws a rule as a line across the text, and never enlarges a picture beside it", () => {
  const { slide } = parts(deckOf({ body: "Above\n\n---\n\nBelow" }));
  // It was once an empty gap.
  expect(slide).toMatch(
    /<a:tabLst><a:tab pos="\d+" algn="r"\/><\/a:tabLst>.*?u="sng".*?<a:t>\t<\/a:t>/,
  );
  const small = parts(deckOf({ layout: "image", image: A })).slide;
  expect(parts(deckOf({ layout: "image" })).slide).not.toContain("<p:pic>");
  // Ten by five on the slide, as in the app; it once filled the slide.
  expect(small).toContain('<a:ext cx="127000" cy="63500"/>');
});
it("leaves out what has nothing to show, and pictures the file can't hold", async () => {
  const deck = deckOf({
    image: A,
    objects: [
      { id: "a", x: 0, y: 0, width: 50, height: 50 },
      { id: "b", x: 0, y: 0, width: 50, height: 50, image: "https://pod.example/slides/c.webp" },
      { id: "c", x: 0, y: 0, width: 200, height: 60, text: "| a | b |\n| - | - |\n| 1 | 2 |" },
      { id: "d", x: 0, y: 0, width: 50, height: 50, shape: "cloud", stroke: "chartreuse" },
      { id: "e", x: 0, y: 0, width: 50, height: 0, shape: "line" },
      { id: "f", x: 0, y: 0, width: 50, height: 50, image: B, flip: "horizontal" },
    ],
  });
  const { slide, files } = parts(deck);
  expect(slide.match(/<p:cNvPr id="1\d\d"/g)).toHaveLength(4);
  expect(slide).toContain('prst="rect"');
  expect(slide).toContain('flipH="1"');
  const read = vi.fn(async () => new Blob([PNG], { type: "image/webp" }));
  // A picture its layout doesn't show isn't missed.
  expect((await collectPptxImages(deck, read)).skipped).toBe(2);
  expect(read.mock.calls.flat().sort()).toEqual([B, "https://pod.example/slides/c.webp"]);
  expect(withoutIds(back(deck).deck.slides[0]?.objects)?.[0]?.text).toBe(
    "| a | b |\n| --- | --- |\n| 1 | 2 |",
  );
  // Earlier files had tabs only between words, with no stops or row markers.
  const plain = slide.replace(/<a:tabLst>.*?<\/a:pPr><a:r>.*?<\/a:r>/g, "</a:pPr>");
  const older = readPptx(zip({ ...files, "ppt/slides/slide1.xml": plain }), "Older.pptx");
  expect(withoutIds(older.deck.slides[0]?.objects)?.[0]?.text).toBe(
    "**a** **b**  \n1 2".replace("  \n", "\n\n"),
  );
});

const only = (xml: string, more: Partial<FixtureSlide> = {}, extra: Files = {}) => {
  const imported = readPptx(
    zip(
      presentation(
        [
          {
            number: 1,
            xml,
            rels: [
              ["a", "image", "../media/a.png"],
              ["b", "image", "../media/b.png"],
            ],
            ...more,
          },
        ],
        {
          extra: {
            "ppt/media/a.png": PNG,
            "ppt/media/b.png": new Uint8Array([...PNG, 0]),
            ...extra,
          },
        },
      ),
    ),
    "Plan.pptx",
  );
  return {
    ...imported,
    slide: imported.deck.slides[0] as Slide,
    left: skippedLines(imported.skipped),
  };
};
const EMU = 12700;
const at = (x: number, y: number, w: number, h: number) => xfrm(x * EMU, y * EMU, w * EMU, h * EMU);
const drawn = (preset: string, place: string, look = "", more = "") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="9" name="Shape"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${place}<a:prstGeom prst="${preset}"/>${look}</p:spPr>${more}</p:sp>`;
const solid = (colour: string) => `<a:solidFill>${colour}</a:solidFill>`;
const words = (text: string, size = "") =>
  `<p:txBody><a:bodyPr/><a:lstStyle/>${para(run(text, size))}</p:txBody>`;
const THEME: Files = {
  "ppt/slideMasters/_rels/slideMaster1.xml.rels":
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="t" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>',
  "ppt/theme/theme1.xml": `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="111111"/></a:dk1><a:accent1><a:srgbClr val="${inFile(purple)}"/></a:accent1><a:accent2/></a:clrScheme></a:themeElements></a:theme>`,
};
it("keeps every picture of a slide with several, and its words and shapes, where they were", () => {
  const { slide, pictures, left } = only(
    slideXml(
      shape('type="title"', para(run("Two views")), { place: at(60, 20, 800, 60) }) +
        shape('idx="1"', para(run("What to look for")), { place: at(60, 400, 400, 60) }) +
        pic('r:embed="a"', { place: at(50, 100, 300, 150), alt: "Front" }) +
        pic('r:embed="b"', { place: at(400, 100, 200, 100), fill: '<a:srcRect l="50000"/>' }) +
        shape(undefined, para(run("After", '<a:rPr sz="1400"/>'), '<a:pPr algn="ctr"/>'), {
          place: at(400, 210, 200, 30),
        }) +
        drawn("ellipse", at(700, 100, 80, 80), solid('<a:schemeClr val="accent1"/>'), words("1")) +
        drawn(
          "rect",
          at(700, 200, 80, 80),
          solid(`<a:srgbClr val="${inFile(yellow)}"/>`),
          words("2"),
        ) +
        drawn("chevron", at(700, 300, 80, 80), solid('<a:schemeClr val="tx1"/>')) +
        drawn(
          "wedgeRectCallout",
          at(700, 400, 80, 80),
          solid('<a:schemeClr val="none"/>'),
          words("Mind the step"),
        ),
    ),
    { layout: "obj" },
    THEME,
  );
  expect(slide).toMatchObject({ title: "Two views", body: "", layout: "title-and-body" });
  expect(slide.image).toBeUndefined();
  expect(withoutIds(slide.objects)).toEqual([
    { x: 60, y: 400, width: 400, height: 60, text: "- What to look for", textSize: 18 },
    { x: 50, y: 100, width: 300, height: 150, alt: "Front" },
    { x: 400, y: 100, width: 200, height: 100 },
    { x: 400, y: 210, width: 200, height: 30, text: "After", textSize: 14, textAlign: "center" },
    {
      x: 700,
      y: 100,
      width: 80,
      height: 80,
      shape: "ellipse",
      fill: purple,
      text: "1",
      textSize: 18,
      textColour: white,
    },
    {
      x: 700,
      y: 200,
      width: 80,
      height: 80,
      shape: "rectangle",
      fill: yellow,
      text: "2",
      textSize: 18,
      textColour: black,
    },
    { x: 700, y: 400, width: 80, height: 80, text: "Mind the step", textSize: 18 },
  ]);
  expect(left).toEqual(["1 shape or line, on slide 1"]);
  const [, front, cut] = slide.objects as SlideObject[];
  expect(pictures.get(front?.id as string)).toMatchObject({ name: "a.png" });
  expect(pictures.get(cut?.id as string)).toMatchObject({ name: "b.png", crop: { left: 0.5 } });
});
it("reads lines in every direction, and the outline a shape takes from its style", () => {
  const two =
    pic('r:embed="a"', { place: at(0, 0, 100, 50) }) +
    pic('r:embed="b"', { place: at(200, 0, 100, 50) });
  const line = (transform: string, look = "", kind = "straightConnector1") =>
    `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="9" name="Line"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${transform}<a:prstGeom prst="${kind}"/>${look}</p:spPr></p:cxnSp>`;
  const turned = (attributes: string, w = 100, h = 40) =>
    at(100, 200, w, h).replace("<a:xfrm", `<a:xfrm ${attributes}`);
  const style = `<p:style><a:lnRef idx="1"><a:srgbClr val="${inFile(green)}"/></a:lnRef><a:fillRef idx="0"><a:srgbClr val="${inFile(red)}"/></a:fillRef></p:style>`;
  const { slide, left } = only(
    slideXml(
      two +
        line(at(100, 200, 100, 40)) +
        line(
          turned('flipV="1"'),
          `<a:ln w="25400"><a:solidFill><a:srgbClr val="${inFile(red)}"/></a:solidFill><a:tailEnd type="triangle"/></a:ln>`,
        ) +
        line(turned('flipH="1" flipV="1"'), '<a:ln><a:tailEnd type="none"/></a:ln>') +
        line(turned('flipH="1"'), '<a:ln><a:headEnd type="oval"/></a:ln>') +
        line(turned('rot="5400000"', 100, 0)) +
        drawn("line", at(300, 300, 50, 50)) +
        drawn("rect", turned('rot="-2700000" flipH="1"'), "", style) +
        drawn("rect", turned('flipH="1" flipV="1"'), "<a:noFill/><a:ln><a:noFill/></a:ln>", style) +
        drawn(
          "ellipse",
          at(0, 0, 9, 9),
          `<a:gradFill><a:gsLst><a:gs><a:srgbClr val="${inFile(teal)}"/></a:gs></a:gsLst></a:gradFill>`,
        ) +
        "<p:cxnSp/>",
    ),
  );
  expect(left).toEqual(["1 shape or line, on slide 1"]);
  expect(withoutIds(slide.objects)?.slice(2)).toEqual([
    { x: 100, y: 200, width: 100, height: 40, shape: "line", stroke: "ink", flip: "none" },
    {
      x: 100,
      y: 200,
      width: 100,
      height: 40,
      shape: "arrow",
      stroke: red,
      strokeWidth: 2,
      flip: "vertical",
    },
    { x: 100, y: 200, width: 100, height: 40, shape: "line", stroke: "ink", flip: "both" },
    // Its head was at its start, so it runs the other way.
    { x: 100, y: 200, width: 100, height: 40, shape: "arrow", stroke: "ink", flip: "vertical" },
    { x: 150, y: 150, width: 0, height: 100, shape: "line", stroke: "ink", flip: "none" },
    { x: 300, y: 300, width: 50, height: 50, shape: "line", stroke: "ink", flip: "none" },
    {
      x: 100,
      y: 200,
      width: 100,
      height: 40,
      shape: "rectangle",
      stroke: green,
      strokeWidth: 1,
      rotation: 315,
      flip: "horizontal",
    },
    { x: 100, y: 200, width: 100, height: 40, shape: "rectangle", flip: "both" },
    { x: 0, y: 0, width: 9, height: 9, shape: "ellipse", fill: teal },
  ]);
});
it("leaves a colour out when the file's theme is missing or empty", () => {
  const two =
    pic('r:embed="a"', { place: at(0, 0, 100, 50) }) +
    pic('r:embed="b"', { place: at(200, 0, 100, 50) }) +
    drawn("ellipse", at(0, 100, 50, 50), solid('<a:schemeClr val="accent1"/>')).replace(
      '<p:cNvPr id="9" name="Shape"/>',
      '<p:cNvPr id="9" name="Shape"><a:extLst><a:ext/></a:extLst></p:cNvPr>',
    );
  const { "ppt/theme/theme1.xml": theme, ...missing } = THEME;
  const empty = { ...missing, "ppt/theme/theme1.xml": "<theme/>" };
  expect(theme).toBeDefined();
  for (const files of [missing, empty])
    expect(only(slideXml(two), { layout: "obj" }, files).slide.objects?.[2]).toMatchObject({
      shape: "ellipse",
      width: 50,
    });
});
it("leaves an opening's subtitle in its place, and a table among small logos in the text", () => {
  const logos =
    pic('r:embed="a"', { place: at(0, 0, 40, 20) }) +
    pic('r:embed="b"', { place: at(900, 0, 40, 20) });
  const opening = only(
    slideXml(
      shape('type="ctrTitle"', para(run("Hello"))) +
        shape('type="subTitle" idx="1"', para(run("From us"))) +
        logos,
    ),
    { layout: "title" },
  ).slide;
  expect(opening).toMatchObject({ layout: "title", title: "Hello", body: "From us" });
  expect(opening.objects).toHaveLength(2);
  const prices = table(
    [cell(para(run("Item"))), cell(para(run("Rope")))].map((entry) => entry + entry),
    at(100, 100, 700, 200),
  );
  const tabled = only(slideXml(logos + prices));
  expect(tabled.slide.objects).toBeUndefined();
  expect(tabled.slide.body).toContain("| Item | Item |");
  const views =
    pic('r:embed="a"', { place: at(0, 300, 400, 200) }) +
    pic('r:embed="b"', { place: at(500, 300, 400, 200) });
  const both = only(slideXml(prices + views)).slide;
  expect(both.objects).toMatchObject([{ x: 100, y: 100 }, {}, {}]);
  expect(both.objects?.[0]?.text).toContain("| Item | Item |");
});
it("arranges a slide with more on it than can be placed, and survives absurd places", () => {
  const two =
    pic('r:embed="a"', { place: at(0, 0, 100, 50) }) +
    pic('r:embed="b"', { place: xfrm(1e30, -1e30, 1e30, 1e30) });
  expect(only(slideXml(two)).slide.objects).toMatchObject([
    {},
    { x: 20_000, y: -20_000, width: 20_000 },
  ]);
  const many = drawn("ellipse", at(0, 0, 10, 10)).repeat(MAX_PLACED);
  const { slide, left } = only(slideXml(two + many));
  expect(slide.objects).toBeUndefined();
  expect(slide.layout).toBe("image");
  expect(left).toEqual([
    `${MAX_PLACED} shapes or lines, on slide 1`,
    "1 smaller picture, on slide 1",
  ]);
});
it("saves each picture once, and leaves out an object whose picture couldn't be", async () => {
  const two =
    pic('r:embed="a"', { place: at(0, 0, 100, 50) }) +
    pic('r:embed="b"', { place: at(200, 0, 100, 50) });
  const file = new File(
    [
      zip(
        presentation(
          [
            {
              number: 1,
              xml: slideXml(two + drawn("star5", at(0, 100, 50, 50))),
              rels: [
                ["a", "image", "../media/a.png"],
                ["b", "image", "../media/b.png"],
              ],
            },
          ],
          { extra: { "ppt/media/a.png": PNG, "ppt/media/b.png": new Uint8Array([...PNG, 0]) } },
        ),
      ) as Uint8Array<ArrayBuffer>,
    ],
    "Two.pptx",
  );
  const url = "https://pod.example/slides/two.ttl";
  const save = vi.fn(async (_item: unknown, deck: Deck) => ({ url, deck }));
  const uploadImage = vi.fn(async (_file: Blob, name: string) => {
    if (name === "b.png") throw new Error("offline");
    return A;
  });
  const { skipped } = await importPptx(file, {
    create: async (deck: Deck) => ({ url, deck }),
    save,
    uploadImage,
  } as never);
  expect(save.mock.calls[0]?.[1].slides[0]?.objects).toMatchObject([
    { image: A },
    { shape: "star" },
  ]);
  expect(skippedLines(skipped)).toEqual(["1 picture that couldn't be saved, on slide 1"]);
});
