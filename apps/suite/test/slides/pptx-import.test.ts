// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import {
  type Deck,
  type DeckRepository,
  newDeck,
  newSlide,
  type StoredDeck,
} from "@jeswr/solid-slides";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  ImportFileError,
  importProblem,
  isPresentationName,
  MAX_PPTX_BYTES,
  MAX_TEXT_BYTES,
  type Skipped,
  skip,
  skippedLines,
} from "../../src/apps/slides/lib/import/files";
import { importPptx, importPresentation } from "../../src/apps/slides/lib/import/import-pptx";
import {
  MAX_ELEMENTS,
  MAX_ENTRIES,
  MAX_XML_PART,
  openPackage,
} from "../../src/apps/slides/lib/import/package";
import {
  MAX_PICTURE_BYTES,
  MAX_POINTS,
  MAX_SLIDES,
  MAX_TEXT,
  readPptx,
} from "../../src/apps/slides/lib/import/pptx-read";
import { deckToPptx, type PptxImage } from "../../src/apps/slides/lib/pptx";
import type { PodSession } from "../../src/lib/session/pod-session";
import {
  cell,
  type Files,
  type FixtureSlide,
  frame,
  PNG,
  para,
  pic,
  powerPointFile,
  presentation,
  type Rel,
  rels,
  run,
  shape,
  slideXml,
  table,
  xfrm,
  zip,
} from "./pptx-fixtures";

const connect = vi.hoisted(() => vi.fn());
const crop = vi.hoisted(() => vi.fn());
vi.mock("../../src/apps/slides/lib/import/crop", () => ({ croppedPicture: crop }));
vi.mock("../../src/apps/slides/lib/data/connect", () => ({ connectSlides: connect }));

const read = (files: Files, name = "Plan.pptx") => readPptx(zip(files), name, new Date(0));
const only = (xml: string, more: Partial<FixtureSlide> = {}, extra: Files = {}) => {
  const imported = read(presentation([{ number: 1, xml, ...more }], { extra }));
  return {
    ...imported,
    slide: imported.deck.slides[0] as Deck["slides"][number],
    left: skippedLines(imported.skipped),
  };
};
const said = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(ImportFileError);
    return (error as Error).message;
  }
  throw new Error("It was read after all");
};
/** Nothing in a file may make a request. */
const network = vi.fn();
vi.stubGlobal("fetch", network);
vi.stubGlobal("XMLHttpRequest", network);
beforeEach(() => {
  network.mockReset();
});
afterEach(() => {
  expect(network).not.toHaveBeenCalled();
});

it("reads a PowerPoint file in the order it is shown, with what its layouts add", () => {
  const { deck, pictures, skipped } = read(powerPointFile(), "Harbour map.pptx");
  expect(deck).toMatchObject({ name: "Harbour map", aspectRatio: "16:9", theme: "light" });
  expect(deck.slides).toMatchObject([
    {
      layout: "title",
      title: "Harbour map",
      body: "Spring plan",
      notes: "Say hello\n\nThen begin",
      hidden: false,
    },
    {
      layout: "title-and-body",
      title: "What we do",
      body: "- Survey ***every*** pier\n  - On foot\n- See [the map](https://example.org/map)\n\n1. First\n2. Second\n\nThank you\n\n| Pier | Length |\n| --- | --- |\n| North | 90 m |",
      notes: "",
      hidden: true,
    },
    { layout: "image", title: "The pier", body: "- Built in 1902", imageAlt: "A long pier" },
  ]);
  expect([...pictures.keys()]).toEqual([deck.slides[2]?.id]);
  expect([...pictures.values()][0]).toMatchObject({
    name: "image1.png",
    file: { type: "image/png" },
  });
  expect(skippedLines(skipped)).toEqual([
    "1 chart, on slide 2",
    "Animations, on slide 2",
    "Slide transitions, on slide 2",
  ]);
});
it("reads a Google Slides file: every bullet spelled out, loose text boxes, a 4:3 size", () => {
  const bullet = (level: number, character = "●") =>
    `<a:pPr marL="${457200 * (level + 1)}" lvl="${level}" indent="-342900"><a:buSzPts val="1800"/>${character ? `<a:buChar char="${character}"/>` : "<a:buNone/>"}</a:pPr>`;
  const { deck, skipped } = read(
    presentation(
      [
        {
          number: 1,
          layout: "obj",
          xml: slideXml(
            shape('type="title"', para(run("Costs"))) +
              shape(
                'idx="1" type="body"',
                para(run("Food"), bullet(0)) +
                  para(run("Bread"), bullet(1, "○")) +
                  para(run("Rent"), bullet(0)) +
                  para(run("All paid"), bullet(0, "")),
              ),
          ),
          notes: para(run("Slow down", '<a:rPr><a:hlinkClick r:id="any"/></a:rPr>')),
        },
        {
          number: 2,
          layout: "blank",
          xml: slideXml(
            shape(undefined, para(run("Two sides")), {
              place: xfrm(311700, 445025, 8520600, 572700),
            }) +
              shape(undefined, para(run("Right")), {
                place: xfrm(4832400, 1152475, 3999900, 3416400),
              }) +
              shape(undefined, para(run("Left")), {
                place: xfrm(311700, 1152475, 3999900, 3416400),
              }),
          ),
        },
      ],
      { size: '<p:sldSz cx="9144000" cy="6858000" type="screen4x3"/>' },
    ),
    ".pptx",
  );
  expect(deck).toMatchObject({ name: "Untitled presentation", aspectRatio: "4:3" });
  expect(deck.slides).toMatchObject([
    { title: "Costs", body: "- Food\n  - Bread\n- Rent\n\nAll paid", notes: "Slow down" },
    { layout: "two-column", title: "Two sides", body: "Left", secondBody: "Right" },
  ]);
  expect(skipped.size).toBe(0);
});
it("gets back what Slides exported", () => {
  const picture: PptxImage = { type: "image/png", bytes: PNG };
  const url = "https://pod.example/slides/a.png";
  const slides: Partial<Deck["slides"][number]>[] = [
    { layout: "title", title: "Garden & 'plot'", body: "A **bold** start", notes: "One\n\nTwo " },
    {
      layout: "title-and-body",
      title: "Text",
      body: "Plain *slanted* ~~gone~~ `code` [link](https://example.org/a?b=1&c=2)\n\n- One\n  - Two\n    1. Deep\n- Three\n\n3. Third\n4. Fourth\n\n```\nlet a = 1;\nlet b;\n```\n\n---\n\n> Said *once*\n>\n> - and again\n>\n> ---\n\n## Costs\n\nIn all:\n\n| Item | Who | Cost |\n| --- | :-: | --: |\n| **Rope** | Ana<br>Ben | 40 |\n| a \\| b |  | [3](https://example.org/) |\n\nPaid",
      hidden: true,
    },
    { layout: "two-column", title: "Both", body: "- Left", secondBody: "Right" },
    { layout: "two-column", title: "", body: "", secondBody: "Only right" },
    { layout: "section", title: "Part two", body: "" },
    { layout: "image", title: "Seen", body: "Beside it", image: url, imageAlt: "Beds <4>" },
    { layout: "blank", title: "" },
    { layout: "title", title: "" },
    // On another app's slide this much text would mean it isn't an opening at all.
    { layout: "title", title: "Long", body: "- point\n".repeat(9).trim() },
    { layout: "section", title: "Table", body: "| a |\n| --- |\n| b |" },
  ];
  const deck: Deck = {
    ...newDeck("Garden"),
    theme: "warm",
    aspectRatio: "4:3",
    slides: slides.map((slide, position) => ({ ...newSlide(`${position}`), ...slide, position })),
  };
  const back = readPptx(deckToPptx(deck, new Map([[url, picture]])), "Garden.pptx");
  expect(back.skipped.size).toBe(0);
  expect(back.deck).toMatchObject({ name: "Garden", theme: "warm", aspectRatio: "4:3" });
  const plain = (slide: Deck["slides"][number]) => ({
    layout: slide.layout,
    title: slide.title,
    body: slide.body,
    secondBody: slide.secondBody,
    notes: slide.notes,
    hidden: slide.hidden,
    imageAlt: slide.imageAlt,
  });
  expect(back.deck.slides.map(plain)).toEqual(deck.slides.map(plain));
  expect([...back.pictures.keys()]).toEqual([back.deck.slides[5]?.id]);
});
it("puts loose text in reading order, inside groups too, and takes a title only from the top", () => {
  const box = (text: string, place: string) => shape(undefined, para(run(text)), { place });
  const group = (inner: string, transform: string) =>
    `<p:grpSp><p:nvGrpSpPr/><p:grpSpPr>${transform}</p:grpSpPr>${inner}</p:grpSp>`;
  const { slide } = only(
    slideXml(
      box("Last", xfrm(0, 6000000, 12000000, 100)) +
        shape(undefined, para(run("Nowhere"))) +
        group(
          box("Second", xfrm(500, 500, 1000, 10)),
          '<a:xfrm><a:off x="0" y="0"/><a:ext cx="12000000" cy="4000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000" cy="1000"/></a:xfrm>',
        ) +
        group(box("Heading", xfrm(0, 100, 12000000, 10)), "") +
        group(
          box("Flat", xfrm(0, 3000000, 12000000, 10)),
          '<a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></a:xfrm>',
        ),
    ),
  );
  expect(slide).toMatchObject({
    layout: "title-and-body",
    title: "Heading",
    body: "Second\n\nFlat\n\nLast\n\nNowhere",
  });
  const long = "word ".repeat(40).trim();
  expect(only(slideXml(box(long, xfrm(0, 0, 9, 9)))).slide).toMatchObject({
    title: "",
    body: long,
  });
  const list = shape(undefined, para(run("Point"), "<a:pPr><a:buBlip/></a:pPr>"));
  expect(only(slideXml(list)).slide).toMatchObject({ title: "", body: "- Point" });
});
it("handles empty, repeated and broken-up titles, and opening slides without a layout", () => {
  const { slide } = only(
    slideXml(
      shape('type="title"', para("")) +
        shape('type="title"', para(`${run("One")}<a:br/>${run("line")}`)) +
        shape('type="title"', para(run("Another"))),
    ),
  );
  expect(slide).toMatchObject({ title: "One\nline", body: "Another" });
  expect(only(slideXml(shape('type="subTitle"', para(run("Small print"))))).slide).toMatchObject({
    layout: "title-and-body",
    body: "Small print",
  });
  expect(only(slideXml(shape('type="ctrTitle"', para(run("Hi"))))).slide.layout).toBe("title");
  // The layout has no place for a title, so the master's is used.
  expect(
    only(
      slideXml(
        shape('type="title"', para(run("Below"))) +
          shape(undefined, para(run("Above")), { place: xfrm(0, 0, 9, 9) }),
      ),
      { layout: "blank" },
    ).slide,
  ).toMatchObject({ title: "Below", body: "Above" });
  expect(only(slideXml(""), { layout: "blank" }).slide.layout).toBe("blank");
  expect(only("<sld/>").slide).toMatchObject({ layout: "title-and-body", title: "", body: "" });
  const half = (idx: number, text: string) =>
    shape(`sz="half" idx="${idx}"`, para(text && run(text), "<a:pPr><a:buNone/></a:pPr>"));
  expect(only(slideXml(half(1, "") + half(2, "Right")), { layout: "twoObj" }).slide).toMatchObject({
    layout: "two-column",
    body: "",
    secondBody: "Right",
  });
});
it("keeps text out of trouble: automatic fields, unsafe links, odd spaces and equations", () => {
  const link = (id: string) => `<a:rPr><a:hlinkClick r:id="${id}"/></a:rPr>`;
  const { slide, left } = only(
    slideXml(
      shape(
        'type="body"',
        para(
          `${run("a\tb\u00a0c ")}<a:fld type="x"><a:t>2026</a:t></a:fld><a:endParaRPr/>${run("")}<a:r/>`,
        ) +
          para(run("one ", link("js")) + run("two ", link("jump")) + run("three", link("bad"))) +
          para(run("four", link("")) + run(" five", link("none"))) +
          para("<a:m><m:oMath xmlns:m='urn:m'><m:t>x</m:t></m:oMath></a:m>"),
      ) +
        `<p:sp><p:nvSpPr/><p:spPr/><p:txBody><a:p><a:m><m:oMath xmlns:m='urn:m'/></a:m></a:p></p:txBody></p:sp>` +
        shape('type="ftr"', para(run("Private"))) +
        shape('type="ftr"', "") +
        shape('type="dt"', para(run("Today"))),
    ),
    {
      rels: [
        ["js", "hyperlink", "javascript:alert(1)", true],
        ["jump", "slide", "slide2.xml"],
        ["bad", "hyperlink", "https://", true],
      ],
    },
  );
  expect(slide.body).toBe("a b\u00a0c 2026\n\none two three\n\nfour five");
  expect(left).toEqual([
    "2 equations, on slide 1",
    "5 links to other slides or files, on slide 1",
    "Footers, on slide 1",
  ]);
});
it("shows the largest picture that works and says what became of the others", () => {
  const webp = new Uint8Array([...new TextEncoder().encode("RIFF1234WEBPVP8 ")]);
  const at = (size: number) => ({ place: xfrm(0, 0, size, size) });
  const { slide, pictures, left } = only(
    slideXml(
      pic('r:embed="emf"', at(900)) +
        pic('r:embed="gone"', at(800)) +
        pic('r:embed="big"', at(700)) +
        `<p:sp><p:nvSpPr><p:cNvPr title="From its title"/></p:nvSpPr><p:spPr>${xfrm(0, 0, 600, 600)}<a:blipFill><a:blip r:embed="webp"/><a:srcRect l="0" r="1000"/></a:blipFill></p:spPr></p:sp>` +
        pic('r:embed="webp"', { fill: "<a:srcRect/>" }) +
        pic('r:link="web"') +
        pic('r:embed="web"') +
        pic("") +
        pic('r:embed="webp"', { nv: "<a:videoFile/>" }) +
        pic('r:embed="webp"', { nv: "<a:quickTimeFile/>" }) +
        pic('r:embed="webp"', { nv: "<a:audioFile/>" }) +
        pic('r:embed="webp"', { nv: "<a:wavAudioFile/>" }) +
        frame("http://schemas.openxmlformats.org/drawingml/2006/diagram") +
        frame("http://schemas.openxmlformats.org/presentationml/2006/ole") +
        "<p:graphicFrame/><p:cxnSp/><p:contentPart/><p:unknown/>" +
        "<p:sp><p:nvSpPr/><p:spPr/></p:sp>",
      {
        bg: '<p:bg><p:bgPr><a:blipFill><a:blip r:embed="webp"/></a:blipFill></p:bgPr></p:bg>',
        after: "<p:transition/><p:timing><p:cTn/></p:timing>",
      },
    ),
    {
      rels: [
        ["emf", "image", "../media/a.emf"],
        ["gone", "image", "NULL"],
        ["big", "image", "../media/big.png"],
        ["webp", "image", "../media/b.jpg"],
        ["web", "image", "https://tracker.example/x.png", true],
        ["talk", "comments", "../comments/comment1.xml"],
      ],
    },
    {
      "ppt/media/a.emf": "not a picture",
      "ppt/media/big.png": new Uint8Array(10 * 1024 * 1024 + 1),
      "ppt/media/b.jpg": webp,
    },
  );
  expect(slide).toMatchObject({ layout: "image", imageAlt: "From its title" });
  expect(pictures.get(slide.id)).toMatchObject({
    name: "b.webp",
    file: { type: "image/webp" },
    crop: { left: 0, top: 0, right: 0.01, bottom: 0 },
  });
  expect(left).toEqual([
    "1 diagram, on slide 1",
    "2 videos, on slide 1",
    "2 sounds, on slide 1",
    "2 embedded files, on slide 1",
    "1 ink drawing, on slide 1",
    "2 shapes or lines, on slide 1",
    "1 smaller picture, on slide 1",
    "1 picture of a type Slides can't show, on slide 1",
    "1 picture that is too large, on slide 1",
    "4 pictures that aren't in the file, on slide 1",
    "Background pictures, on slide 1",
    "Comments, on slide 1",
  ]);
});
it("takes a picture's place from its layout, and reads a shared picture once", () => {
  const inPlace = slideXml(
    pic('r:embed="p"', { nv: '<p:ph type="pic" idx="1"/>', alt: "Placed" }) +
      pic('r:embed="q"', { place: xfrm(0, 0, 10, 10), alt: "Small" }),
  );
  const slide = (number: number): FixtureSlide => ({
    number,
    layout: "obj",
    xml: inPlace,
    rels: [
      ["p", "image", "../media/a.png"],
      ["q", "image", "../media/b.png"],
    ],
  });
  const { deck, pictures } = read(
    presentation([slide(1), slide(2)], {
      extra: { "ppt/media/a.png": PNG, "ppt/media/b.png": PNG },
    }),
  );
  expect(deck.slides.map(({ imageAlt }) => imageAlt)).toEqual(["Placed", "Placed"]);
  expect(new Set(pictures.values()).size).toBe(1);
});
it("leaves out what LibreOffice spells out for nothing", () => {
  const { slide, left } = only(
    slideXml(
      shape('type="body"', para(run("Kept", '<a:rPr b="0" strike="noStrike"/>'))) +
        pic('r:embed="p"', { alt: "IMG_2041.png" }),
      { after: '<p:transition spd="slow"/>' },
    ),
    { rels: [["p", "image", "../media/a.png"]] },
    { "ppt/media/a.png": PNG },
  );
  expect(slide).toMatchObject({ body: "Kept", imageAlt: "" });
  expect(left).toEqual([]);
});
it("stops taking pictures at a total size", () => {
  const each = 10 * 1024 * 1024;
  const count = MAX_PICTURE_BYTES / each + 1;
  const big = new Uint8Array(each);
  big.set(PNG);
  const files = presentation(
    Array.from({ length: count }, (_, at) => ({
      number: at + 1,
      xml: slideXml(pic('r:embed="p"')),
      rels: [["p", "image", `../media/${at}.png`]],
    })),
    {
      extra: Object.fromEntries(
        Array.from({ length: count }, (_, at) => [`ppt/media/${at}.png`, big]),
      ),
    },
  );
  const { pictures, skipped } = readPptx(zip(files, 0), "Plan.pptx");
  expect(pictures.size).toBe(count - 1);
  expect(skippedLines(skipped)).toEqual([`1 picture that is too large, on slide ${count}`]);
}, 60_000);

it("refuses files that are locked, old, broken or something else, each in its own words", () => {
  const container = (text: string) =>
    new Uint8Array([
      0xd0,
      0xcf,
      0x11,
      0xe0,
      1,
      69,
      0,
      2,
      ...[...text].flatMap((char) => [char.charCodeAt(0), 0]),
    ]);
  expect(said(() => readPptx(container("EncryptedPackage"), "a.pptx"))).toMatch(/password/);
  expect(said(() => readPptx(container("PowerPoint Document"), "a.pptx"))).toMatch(/older/);
  const good = zip(powerPointFile());
  const locked = good.slice();
  const index = new DataView(locked.buffer).getUint32(locked.length - 6, true);
  locked[index + 8] = 1;
  expect(said(() => readPptx(locked, "a.pptx"))).toMatch(/password/);
  const torn = good.slice();
  torn[index] = 0;
  expect(said(() => readPptx(torn, "a.pptx"))).toMatch(/damaged/);
  const base = () => presentation([{ number: 1, xml: slideXml("") }]);
  const broken: Files[] = [
    {},
    { ...base(), "_rels/.rels": rels([]) },
    { ...base(), "ppt/presentation.xml": "<open>" },
    { ...base(), "ppt/_rels/presentation.xml.rels": rels([]) },
    { ...base(), "ppt/slides/slide1.xml": new Uint8Array([60, 0xff, 0xfe]) },
    {
      ...base(),
      "ppt/slides/slide1.xml":
        '<!DOCTYPE x [<!ENTITY a SYSTEM "https://tracker.example/">]><p:sld xmlns:p="urn:p">&a;</p:sld>',
    },
    { ...base(), "_rels/.rels": rels([["r", "officeDocument", "https://tracker.example/a.xml"]]) },
  ];
  for (const files of broken) expect(said(() => read(files))).toMatch(/damaged/);
  const missing = base();
  delete missing["ppt/slides/slide1.xml"];
  expect(said(() => read(missing))).toMatch(/damaged/);
  for (const data of [new Uint8Array(), new Uint8Array(70_000), good.slice(0, good.length / 2)])
    expect(said(() => readPptx(data, "a.pptx"))).toMatch(/damaged/);
  expect(said(() => read({ ...base(), "ppt/presentation.xml": "<document/>" }))).toMatch(
    /isn't a presentation/,
  );
  expect(said(() => read(presentation([])))).toMatch(/no slides/);
});
it("refuses a file that unpacks to more than it says, or than there is room for", () => {
  const files = presentation([{ number: 1, xml: slideXml(" ".repeat(100_000)) }]);
  const entry = (data: Uint8Array, name: string) => {
    const view = new DataView(data.buffer);
    let at = view.getUint32(data.length - 6, true);
    while (
      new TextDecoder().decode(data.subarray(at + 46, at + 46 + view.getUint16(at + 28, true))) !==
      name
    )
      at += 46 + view.getUint16(at + 28, true);
    return { view, at };
  };
  const part = "ppt/slides/slide1.xml";
  for (const size of [10, 200_000]) {
    const lying = zip(files);
    const { view, at } = entry(lying, part);
    view.setUint32(at + 24, size, true);
    expect(said(() => readPptx(lying, "a.pptx"))).toMatch(/damaged/);
  }
  const odd = zip(files);
  const { view, at } = entry(odd, part);
  view.setUint16(at + 10, 99, true);
  expect(said(() => readPptx(odd, "a.pptx"))).toMatch(/damaged/);
  expect(readPptx(zip(files, 0), "a.pptx").deck.slides).toHaveLength(1);

  const huge = { ...files, [part]: slideXml(" ".repeat(MAX_XML_PART)) };
  expect(said(() => read(huge))).toMatch(/too large/);
  const busy = { ...files, [part]: slideXml("<a/>".repeat(MAX_ELEMENTS)) };
  expect(said(() => read(busy))).toMatch(/too large/);
  const crowd = zip(files);
  new DataView(crowd.buffer).setUint16(crowd.length - 12, MAX_ENTRIES + 1, true);
  expect(said(() => readPptx(crowd, "a.pptx"))).toMatch(/too large/);
  const wordy = { ...files, [part]: slideXml(shape("", para(run("a".repeat(MAX_TEXT + 1))))) };
  expect(said(() => read(wordy))).toMatch(/too large/);
  const many = presentation(
    Array.from({ length: MAX_SLIDES + 1 }, (_, at) => ({ number: at + 1, xml: "" })),
  );
  expect(said(() => read(many))).toMatch(/more than 500 slides/);
}, 30_000);
it("looks parts up whatever the case of their names", () => {
  const file = openPackage(zip({ "PPT/A.xml": "<a/>" }));
  expect(file.xml("ppt/a.xml").localName).toBe("a");
  expect(file.relations("ppt/a.xml").size).toBe(0);
  const bare = openPackage(zip({ "_rels/a.rels": "<r><x/></r>" }));
  expect(bare.relations("a").get("")).toEqual({ type: "", target: "", external: false });
});

it("judges files by name and size, and words what was left out", () => {
  expect(isPresentationName("A.PPTX")).toBe(true);
  for (const [name, size, problem] of [
    ["a.pptx", MAX_PPTX_BYTES, undefined],
    ["a.pptx", MAX_PPTX_BYTES + 1, /100 MB/],
    ["a.md", MAX_TEXT_BYTES, undefined],
    ["a.txt", MAX_TEXT_BYTES + 1, /2 MB/],
    ["a.key", 1, /PowerPoint \(.pptx\), Markdown or text/],
  ] as const)
    if (problem) expect(importProblem({ name, size })).toMatch(problem);
    else expect(importProblem({ name, size })).toBeUndefined();
  const skipped: Skipped = new Map([
    ["animation", [1, 2, 3, 4, 5, 6]],
    ["table", [7, 3, 7]],
  ]);
  expect(skippedLines(skipped)).toEqual(["3 tables, on slides 3 and 7", "Animations, on 6 slides"]);
});

const file = (files: Files, name = "Harbour.pptx") => new File([zip(files)], name);
function pod() {
  const url = "https://pod.example/slides/new.ttl";
  let pictures = 0;
  return {
    url,
    create: vi.fn(async (deck: Deck): Promise<StoredDeck> => ({ url, etag: '"1"', deck })),
    save: vi.fn(
      async (_: StoredDeck, deck: Deck): Promise<StoredDeck> => ({ url, etag: '"2"', deck }),
    ),
    read: vi.fn(async (): Promise<StoredDeck> => {
      throw new Error("offline");
    }),
    remove: vi.fn(async (_: StoredDeck) => {}),
    uploadImage: vi.fn(
      async (_file: Blob, _name: string, _deck?: string) => `${url}-${++pictures}.png`,
    ),
    discardImage: vi.fn(async () => {}),
  };
}
it("saves the presentation, then its pictures, once each", async () => {
  const repository = pod();
  const progress = vi.fn();
  const { item, skipped } = await importPptx(file(powerPointFile()), repository, progress);
  expect(repository.uploadImage).toHaveBeenCalledExactlyOnceWith(
    expect.any(Blob),
    "image1.png",
    repository.url,
  );
  expect(item).toMatchObject({ url: repository.url, etag: '"2"' });
  expect(item.deck.slides.map(({ image }) => image)).toEqual([
    undefined,
    undefined,
    `${repository.url}-1.png`,
  ]);
  expect(progress.mock.calls).toEqual([
    [0, 1],
    [1, 1],
  ]);
  expect(skipped.has("unsavedPicture")).toBe(false);
});
it("keeps a presentation whose picture couldn't be saved, and says so", async () => {
  const repository = pod();
  repository.uploadImage.mockRejectedValue(new Error("full"));
  const { item, skipped } = await importPptx(file(powerPointFile()), repository);
  expect(item.etag).toBe('"1"');
  expect(repository.save).not.toHaveBeenCalled();
  expect(skippedLines(skipped)).toContain("1 picture that couldn't be saved, on slide 3");
});
it("writes nothing for a file it can't read, and takes back what it saved if saving fails", async () => {
  const repository = pod();
  await expect(importPptx(file({}), repository)).rejects.toThrow(/damaged/);
  await expect(importPptx(file({}, "a.key"), repository)).rejects.toThrow(/can't open/);
  expect(repository.create).not.toHaveBeenCalled();
  repository.save.mockRejectedValue(new Error("offline"));
  repository.discardImage.mockRejectedValue(new Error("offline"));
  await expect(importPptx(file(powerPointFile()), repository)).rejects.toThrow(/couldn't be saved/);
  expect(repository.remove).toHaveBeenCalledWith(expect.objectContaining({ etag: '"1"' }));
  expect(repository.discardImage).toHaveBeenCalledWith(repository.url, `${repository.url}-1.png`);
  const refused = pod();
  refused.create.mockRejectedValue(new Error("forbidden"));
  await expect(importPptx(file(powerPointFile()), refused)).rejects.toThrow(ImportFileError);
  expect(refused.remove).not.toHaveBeenCalled();
});
it("explains a refused import and keeps the original file available for a retry", async () => {
  for (const refusal of [{ status: 403 }, { status: 401 }, { code: "forbidden" }]) {
    const repository = pod();
    repository.create.mockRejectedValueOnce(refusal);
    await expect(importPptx(file(powerPointFile()), repository)).rejects.toThrow(/permission/i);
    expect(repository.create).toHaveBeenCalledOnce();
    expect(repository.uploadImage).not.toHaveBeenCalled();
  }
});
it("takes back a presentation whose last save arrived without its answer, before its pictures", async () => {
  const repository = pod();
  repository.save.mockRejectedValue(new Error("connection lost"));
  repository.remove.mockRejectedValueOnce(new Error("412"));
  repository.read.mockImplementation(async () => ({
    url: repository.url,
    etag: '"2"',
    deck: repository.save.mock.calls[0]?.[1] as Deck,
  }));
  await expect(importPptx(file(powerPointFile()), repository)).rejects.toThrow(ImportFileError);
  expect(repository.remove).toHaveBeenLastCalledWith(expect.objectContaining({ etag: '"2"' }));
  expect(repository.discardImage).toHaveBeenCalledOnce();

  // One that has to stay behind keeps its pictures.
  const stuck = pod();
  stuck.save.mockRejectedValue(new Error("connection lost"));
  stuck.remove.mockRejectedValue(new Error("412"));
  await expect(importPptx(file(powerPointFile()), stuck)).rejects.toThrow(ImportFileError);
  expect(stuck.discardImage).not.toHaveBeenCalled();
});
it("keeps the presentation and its pictures if a different edit followed the import", async () => {
  const repository = pod();
  repository.save.mockRejectedValue(new Error("connection lost"));
  repository.remove.mockRejectedValueOnce(new Error("412"));
  repository.read.mockImplementation(async () => {
    const deck = repository.save.mock.calls[0]?.[1] as Deck;
    return {
      url: repository.url,
      etag: '"3"',
      deck: { ...deck, slides: deck.slides.map((slide) => ({ ...slide, notes: "For tomorrow" })) },
    };
  });
  await expect(importPptx(file(powerPointFile()), repository)).rejects.toThrow(ImportFileError);
  expect(repository.read).toHaveBeenCalledWith(repository.url);
  expect(repository.remove).toHaveBeenCalledTimes(1);
  expect(repository.discardImage).not.toHaveBeenCalled();
});
it("says a presentation is too large when it can't be saved for its size", async () => {
  const repository = pod();
  repository.create.mockRejectedValue(new RangeError("too large"));
  await expect(importPptx(file(powerPointFile()), repository)).rejects.toThrow(/too large/i);
  const picture = pic('r:embed="p1"', { alt: "a".repeat(MAX_TEXT + 1) });
  const rels: Rel[] = [["p1", "image", "../media/image1.png"]];
  expect(said(() => only(slideXml(picture), { rels }))).toMatch(/too large/i);
});
it("leaves out what the author has hidden, and says so", () => {
  const secret = shape(undefined, para(run("SECRET"))).replace("<p:cNvPr", '<p:cNvPr hidden="1"');
  const { slide, left } = only(slideXml(secret + shape(undefined, para(run("Shown")))));
  expect(JSON.stringify(slide)).not.toContain("SECRET");
  expect(left).toEqual(["1 hidden object, on slide 1"]);
});
it("keeps the numbers of the lines in a table's cell", () => {
  const numbered = (text: string, start = "", level = 0) =>
    para(
      run(text),
      `<a:pPr lvl="${level}"><a:buAutoNum type="arabicPeriod"${start && ` startAt="${start}"`}/></a:pPr>`,
    );
  const { slide } = only(
    slideXml(
      table([
        cell(para(run("Steps"))) + cell(para(run("No."))),
        cell(
          numbered("Open") +
            numbered("Look", "", 1) +
            numbered("Close") +
            para(run("Then")) +
            numbered("Rest", "4"),
        ) + cell(numbered("Third", "3")),
      ]),
    ),
  );
  expect(slide.body?.split("\n").at(-1)).toBe(
    "| 1. Open<br>1. Look<br>2. Close<br>Then<br>4. Rest | 3. Third |",
  );
});
it("counts very many things left out without slowing down", () => {
  const skipped: Skipped = new Map();
  const started = performance.now();
  for (let count = 0; count < 200_000; count++) skip(skipped, "shape", 1);
  expect(performance.now() - started).toBeLessThan(2000);
  expect(skippedLines(skipped)).toEqual(["200000 shapes or lines, on slide 1"]);
});
it("imports for another app with only a session", async () => {
  const repository = { ...pod(), initialise: vi.fn(async () => {}) };
  connect.mockResolvedValue(repository as unknown as DeckRepository);
  const session = {} as PodSession;
  const { url, skipped } = await importPresentation(file(powerPointFile()), session);
  expect(connect).toHaveBeenCalledWith(session);
  expect(repository.initialise).toHaveBeenCalled();
  expect(url).toBe(repository.url);
  expect(skipped.get("chart")).toEqual([2]);
});

const body = (rows: string[], place?: string) => only(slideXml(table(rows, place)));
it("brings a table in with its headings, alignment and lines, and its captions as text", () => {
  const merged = (text: string) =>
    cell(para(run(text)), 'gridSpan="2"') + cell(para(""), 'hMerge="1"');
  const { slide, left } = body([
    merged("Costs this year"),
    cell(para(run("Item", '<a:rPr b="1" i="1"/>'))) + cell(para(run("Cost", '<a:rPr b="1"/>'))),
    cell(
      para(run("Rope"), '<a:pPr><a:buChar char="-"/></a:pPr>') +
        para("") +
        para(run("Lamps"), '<a:pPr><a:buChar char="-"/></a:pPr>'),
    ) + cell(para(run("40"), '<a:pPr algn="r"/>')),
    cell(para(run("One"), '<a:pPr><a:buChar char="-"/></a:pPr>')),
    merged("All paid"),
  ]);
  expect(slide.body).toBe(
    "Costs this year\n\n| *Item* | Cost |\n| --- | --: |\n| • Rope<br>• Lamps | 40 |\n| One |  |\n\nAll paid",
  );
  expect(left).toEqual([]);
});
it("reads odd tables without columns nobody sees, and counts one that is far too large", () => {
  const spread = (a: string, b: string) =>
    cell(para(run(a)), 'gridSpan="2"') + cell("", 'hMerge="1"') + cell(para(run(b)));
  expect(body([spread("a", "b"), spread("c", "d")]).slide.body).toBe(
    "| a | b |\n| --- | --- |\n| c | d |",
  );
  // One cell is a box around some text, and a table of nothing but captions is text too.
  expect(body([cell(para(run("Only this")) + para(run("and this")))]).slide).toMatchObject({
    title: "",
    body: "Only this\n\nand this",
  });
  const caption = cell(para(run("Words")), 'gridSpan="2"') + cell("", 'hMerge="1"');
  expect(body([caption, caption]).slide.body).toBe("Words\n\nWords");
  const equation = cell('<a:p><m:oMath xmlns:m="urn:m"/></a:p>') + cell(para(run("x")));
  expect(body([equation]).left).toEqual(["1 equation, on slide 1"]);
  // A row with nothing in it, and a note some other app left on a paragraph.
  const noted = cell(para(run("x"), "<a:pPr><a:extLst><a:ext/></a:extLst></a:pPr>"));
  expect(body(["", noted + cell(para(run("y")))]).slide.body).toBe(
    "|  |  |\n| --- | --- |\n| x | y |",
  );
  const wide = body([cell("").repeat(1500), cell("")]);
  expect(wide.left).toEqual(["1 table, on slide 1"]);
  expect(body([]).left).toEqual(["1 table, on slide 1"]);
});
it("puts a table where it stood among the text, and never takes it for the title", () => {
  const rows = [
    cell(para(run("a"))) + cell(para(run("b"))),
    cell(para(run("1"))) + cell(para(run("2"))),
  ];
  const small = pic('r:embed="p"', { place: xfrm(0, 0, 900000, 900000) });
  const media = {
    rels: [["p", "image", "../media/a.png"]] as Rel[],
  };
  const { slide, left } = only(
    slideXml(
      shape(undefined, para(run("Below it")), { place: xfrm(500000, 5000000, 9000000, 500000) }) +
        table(rows, xfrm(500000, 500000, 9000000, 2000000)) +
        small,
    ),
    media,
    { "ppt/media/a.png": PNG },
  );
  expect(slide).toMatchObject({
    layout: "title-and-body",
    title: "",
    body: "| a | b |\n| --- | --- |\n| 1 | 2 |\n\nBelow it",
  });
  // A logo would have taken half the slide from the table.
  expect(left).toEqual(["1 small picture beside a table, on slide 1"]);
});
it("gives a slide full of text its room, though its author used the title layout", () => {
  const titled = (lines: number, text = "Point") =>
    only(
      slideXml(
        shape('type="ctrTitle"', para(run("Common issues"))) +
          shape('type="subTitle" idx="1"', para(run(text)).repeat(lines)),
      ),
      { layout: "title" },
    ).slide;
  expect(titled(4).layout).toBe("title");
  expect(titled(5)).toMatchObject({ layout: "title-and-body", title: "Common issues" });
  expect(titled(1, "word ".repeat(60)).layout).toBe("title-and-body");
});
it("reads a diagram's words as a list, in order, and survives one that goes in circles", () => {
  const uri = "http://schemas.openxmlformats.org/drawingml/2006/diagram";
  const diagram = (ids: string) =>
    frame(uri).replace("/></a:graphic>", `>${ids}</a:graphicData></a:graphic>`);
  const D = 'xmlns:dgm="urn:dgm" xmlns:a="urn:a" xmlns:r="urn:r"';
  const point = (id: string, text = "", type = "") =>
    `<dgm:pt modelId="${id}"${type && ` type="${type}"`}><dgm:t>${
      text &&
      text
        .split("/")
        .map((line) => para(run(line)))
        .join("")
    }</dgm:t></dgm:pt>`;
  const line = (from: string, to: string, order: number, type = "") =>
    `<dgm:cxn srcId="${from}" destId="${to}" srcOrd="${order}"${type && ` type="${type}"`}/>`;
  const model = `<dgm:dataModel ${D}><dgm:ptLst>${point("root", "", "doc")}${point("b", "Second")}${point("a", "First/line")}${point("c", "Below").replace("<a:t>", '<a:rPr><a:hlinkClick r:id="web"/></a:rPr><a:t>')}${point("gap")}${point("d", "Under a gap")}</dgm:ptLst><dgm:cxnLst>${line("root", "b", 1)}${line("root", "a", 0, "parOf")}${line("a", "c", 0)}${line("root", "gap", 2)}${line("gap", "d", 0)}${line("c", "a", 0)}${line("root", "look", 0, "presOf")}</dgm:cxnLst></dgm:dataModel>`;
  const shown = (ids: string, rels: Rel[] = [["dm", "diagramData", "../diagrams/data1.xml"]]) =>
    only(slideXml(diagram(ids)), { rels }, { "ppt/diagrams/data1.xml": model });
  const ids = '<dgm:relIds xmlns:dgm="urn:dgm" r:dm="dm"/>';
  const { slide, left } = shown(ids);
  expect(slide.body).toBe("- First line\n  - Below\n    - First line\n- Second\n- Under a gap");
  expect(left).toEqual([
    "1 diagram, kept as a list, on slide 1",
    "1 link to another slide or file, on slide 1",
  ]);
  for (const missing of [
    shown(""),
    shown(ids, [["dm", "diagramData", "https://example.org/data.xml", true]]),
    shown(ids, [["dm", "diagramData", "../diagrams/gone.xml"]]),
  ])
    expect(missing.left).toEqual(["1 diagram, on slide 1"]);
  // One that would take minutes to read is left out as a whole.
  const huge = only(
    slideXml(diagram(ids)),
    { rels: [["dm", "diagramData", "../diagrams/data1.xml"]] },
    {
      "ppt/diagrams/data1.xml": `<dgm:dataModel ${D}><dgm:ptLst>${point("root", "", "doc")}</dgm:ptLst><dgm:cxnLst>${'<dgm:cxn srcId="z" destId="y"/>'.repeat(MAX_POINTS + 1)}</dgm:cxnLst></dgm:dataModel>`,
    },
  );
  expect(huge.left).toEqual(["1 diagram, on slide 1"]);
});
it("takes a crop from the file only where it leaves something", () => {
  const cropped = (edges: string) => {
    const { slide, pictures } = only(
      slideXml(pic('r:embed="p"', { fill: `<a:srcRect ${edges}/>` })),
      { rels: [["p", "image", "../media/a.png"]] },
      { "ppt/media/a.png": PNG },
    );
    return pictures.get(slide.id)?.crop;
  };
  expect(cropped('l="25000" t="10000" b="-5000"')).toEqual({
    left: 0.25,
    top: 0.1,
    right: 0,
    bottom: 0,
  });
  for (const none of ['l="0"', 'l="60000" r="40000"', 't="100000"'])
    expect(cropped(none)).toBeUndefined();
});
it("saves the part of a picture that was shown, once for each way it is cropped", async () => {
  const shown = (number: number, edges: string): FixtureSlide => ({
    number,
    xml: slideXml(pic('r:embed="p"', { fill: `<a:srcRect ${edges}/>` })),
    rels: [["p", "image", "../media/a.png"]],
  });
  const files = presentation(
    [shown(1, 'l="50000"'), shown(2, 'l="50000"'), shown(3, 't="50000"')],
    {
      extra: { "ppt/media/a.png": PNG },
    },
  );
  const cut = new Blob(["cut"], { type: "image/png" });
  crop.mockResolvedValue(cut);
  const repository = pod();
  const { skipped } = await importPptx(file(files), repository);
  expect(repository.uploadImage.mock.calls.map(([picture]) => picture)).toEqual([cut, cut]);
  expect(skipped.size).toBe(0);
  // Where it can't be cut, all of it is better than none.
  crop.mockResolvedValue(undefined);
  const whole = pod();
  const left = await importPptx(file(files), whole);
  expect(whole.uploadImage.mock.calls[0]?.[0].size).toBe(PNG.length);
  expect(skippedLines(left.skipped)).toEqual([
    "Picture cropping (the parts that were hidden now show), on slides 1, 2 and 3",
  ]);
});
