// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { type Deck, newDeck, newSlide, type Slide } from "@jeswr/solid-slides";
import { strFromU8, unzipSync } from "fflate";
import { expect, it } from "vitest";
import {
  collectPptxImages,
  deckToPptx,
  imageSize,
  isPptxImageType,
  markdownParagraphs,
  type PptxImage,
  pptxExportWarning,
  xmlText,
} from "../../src/apps/slides/lib/pptx";
import "../drive-ui-dom";

const png = (width: number, height: number): PptxImage => ({
  type: "image/png",
  bytes: new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    0,
    0,
    0,
    13,
    0x49,
    0x48,
    0x44,
    0x52,
    width >>> 24,
    (width >> 16) & 255,
    (width >> 8) & 255,
    width & 255,
    height >>> 24,
    (height >> 16) & 255,
    (height >> 8) & 255,
    height & 255,
  ]),
});
const gif = (width: number, height: number): PptxImage => ({
  type: "image/gif",
  bytes: new Uint8Array([
    0x47,
    0x49,
    0x46,
    0x38,
    0x39,
    0x61,
    width & 255,
    width >> 8,
    height & 255,
    height >> 8,
  ]),
});
const jpeg = (width: number, height: number, frame = 0xc0): PptxImage => ({
  type: "image/jpeg",
  bytes: new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0,
    4,
    1,
    2,
    0xff,
    0xc4,
    0,
    3,
    9,
    0xff,
    frame,
    0,
    8,
    8,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
  ]),
});
const slide = (id: string, position: number, patch: Partial<Slide> = {}): Slide => ({
  ...newSlide(id),
  position,
  ...patch,
});
const deck = (slides: Slide[], patch: Partial<Deck> = {}): Deck => ({
  ...newDeck("Deck", new Date(0)),
  slides,
  ...patch,
});
function open(bytes: Uint8Array) {
  const parts = unzipSync(bytes);
  const text = (path: string) => strFromU8(parts[path] as Uint8Array);
  const xml = (path: string) => {
    const parsed = new window.DOMParser().parseFromString(text(path), "application/xml");
    expect(parsed.querySelector("parsererror"), path).toBeNull();
    return parsed;
  };
  const rels = (path: string) => {
    const at = path.lastIndexOf("/");
    const file = `${path.slice(0, at + 1)}_rels/${path.slice(at + 1)}.rels`;
    return [...xml(file).querySelectorAll("Relationship")].map((rel) => ({
      id: rel.getAttribute("Id"),
      type: (rel.getAttribute("Type") as string).split("/").at(-1),
      target: new URL(rel.getAttribute("Target") as string, `https://x/${path}`).pathname.slice(1),
    }));
  };
  const texts = (path: string) =>
    [...xml(path).getElementsByTagName("a:t")].map((node) => node.textContent);
  return { parts, text, xml, rels, texts };
}
const image = "https://pod.example/slides/images/a.png";

it("escapes markup and replaces characters XML cannot carry", () => {
  expect(xmlText(`<a href="x">&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;");
  expect(xmlText("tab\there\nnew\rline")).toBe("tab\there\nnew\rline");
  expect(xmlText("a\u0000b\u0008c\u001fd")).toBe("a�b�c�d");
  expect(xmlText("x\ud800y\udfffz￾￿")).toBe("x�y�z��");
  expect(xmlText("emoji 😀 é")).toBe("emoji 😀 é");
});
it("reduces Markdown to headings, bullets with levels and plain lines", () => {
  expect(
    markdownParagraphs(
      "# Heading\r\n\r\n- One **bold** and __strong__\n  * Nested *em* _em_\n\t\t\t\t\t\t\t\t\t\t+ Deep\n1. First\n2) Second\n> Quote `code`\nSee [the site](https://x.example) ![alt](y.png)",
    ),
  ).toEqual([
    { text: "Heading", bullet: false, level: 0, bold: true },
    { text: "One bold and strong", bullet: true, level: 0, bold: false },
    { text: "Nested em em", bullet: true, level: 1, bold: false },
    { text: "Deep", bullet: true, level: 4, bold: false },
    {
      text: "First",
      bullet: true,
      level: 0,
      bold: false,
      numbered: { style: "arabicPeriod", start: 1 },
    },
    {
      text: "Second",
      bullet: true,
      level: 0,
      bold: false,
      numbered: { style: "arabicParenR", start: 2 },
    },
    { text: "Quote code", bullet: false, level: 0, bold: false },
    { text: "See the site alt", bullet: false, level: 0, bold: false },
  ]);
  expect(markdownParagraphs(" \n\n")).toEqual([]);
});
it("reads image sizes from PNG, GIF and JPEG headers and rejects anything else", () => {
  expect(imageSize(png(70000, 3))).toEqual({ width: 70000, height: 3 });
  expect(imageSize(gif(300, 513))).toEqual({ width: 300, height: 513 });
  expect(imageSize(jpeg(640, 480))).toEqual({ width: 640, height: 480 });
  expect(imageSize(jpeg(640, 480, 0xc2))).toEqual({ width: 640, height: 480 });
  // Not a frame marker, zero sizes, wrong signatures and truncated files.
  for (const frame of [0xc8, 0xcc, 0xda]) expect(imageSize(jpeg(640, 480, frame))).toBeUndefined();
  for (const broken of [
    png(0, 5),
    png(5, 0),
    gif(0, 0),
    jpeg(0, 9),
    { ...png(4, 4), bytes: png(4, 4).bytes.slice(0, 20) },
    { ...png(4, 4), bytes: png(4, 4).bytes.map((byte, at) => (at === 0 ? 0 : byte)) },
    { ...png(4, 4), bytes: png(4, 4).bytes.map((byte, at) => (at === 1 ? 0 : byte)) },
    { ...gif(4, 4), bytes: gif(4, 4).bytes.slice(0, 8) },
    { ...gif(4, 4), bytes: gif(4, 4).bytes.map((byte, at) => (at === 0 ? 0 : byte)) },
    { ...gif(4, 4), bytes: gif(4, 4).bytes.map((byte, at) => (at === 1 ? 0 : byte)) },
    { ...jpeg(4, 4), bytes: jpeg(4, 4).bytes.slice(0, 15) },
    { ...jpeg(4, 4), bytes: jpeg(4, 4).bytes.map((byte, at) => (at === 0 ? 0 : byte)) },
    { ...jpeg(4, 4), bytes: jpeg(4, 4).bytes.map((byte, at) => (at === 1 ? 0 : byte)) },
    { ...jpeg(4, 4), bytes: jpeg(4, 4).bytes.map((byte, at) => (at === 8 ? 0 : byte)) },
    { type: "image/jpeg" as const, bytes: new Uint8Array() },
  ])
    expect(imageSize(broken)).toBeUndefined();
  expect(isPptxImageType("image/png")).toBe(true);
  expect(isPptxImageType("image/webp")).toBe(false);
});
it("writes every part with content types and relationships that resolve", () => {
  const file = open(
    deckToPptx(
      deck(
        [
          slide("b", 1, {
            title: "Agenda",
            body: "- One\n- Two",
            notes: "Say <hello> & wave\nThen stop",
          }),
          slide("a", 0, { layout: "title", title: `Q3 <review> & "plans"`, body: "By the team" }),
          slide("c", 2, {
            layout: "image",
            title: "Chart",
            body: "Caption",
            image,
            imageAlt: `A "grey" <box>`,
          }),
        ],
        { name: "Deck <1> & co", description: "About <this>" },
      ),
      new Map([[image, png(200, 100)]]),
    ),
  );
  expect(Object.keys(file.parts)[0]).toBe("[Content_Types].xml");
  expect(Object.keys(file.parts).sort()).toEqual(
    [
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/core.xml",
      "ppt/_rels/presentation.xml.rels",
      "ppt/media/image1.png",
      "ppt/notesMasters/_rels/notesMaster1.xml.rels",
      "ppt/notesMasters/notesMaster1.xml",
      "ppt/presentation.xml",
      "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      "ppt/slideLayouts/slideLayout1.xml",
      "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      "ppt/slideMasters/slideMaster1.xml",
      ...[1, 2, 3].flatMap((n) => [
        `ppt/notesSlides/_rels/notesSlide${n}.xml.rels`,
        `ppt/notesSlides/notesSlide${n}.xml`,
        `ppt/slides/_rels/slide${n}.xml.rels`,
        `ppt/slides/slide${n}.xml`,
      ]),
      "ppt/theme/theme1.xml",
      "ppt/theme/theme2.xml",
    ].sort(),
  );
  // Every XML part is well formed, and has a content type by override or by extension.
  const types = file.xml("[Content_Types].xml");
  const overrides = new Set(
    [...types.querySelectorAll("Override")].map((node) => node.getAttribute("PartName")),
  );
  const defaults = new Set(
    [...types.querySelectorAll("Default")].map((node) => node.getAttribute("Extension")),
  );
  expect([...defaults].sort()).toEqual(["png", "rels", "xml"]);
  for (const path of Object.keys(file.parts)) {
    if (path.endsWith(".xml") || path.endsWith(".rels")) file.xml(path);
    if (path !== "[Content_Types].xml" && !path.endsWith(".rels") && !path.includes("media/"))
      expect(overrides.has(`/${path}`), path).toBe(true);
  }
  for (const part of overrides)
    expect(file.parts[(part as string).slice(1)], String(part)).toBeDefined();
  // Every relationship target exists.
  for (const path of Object.keys(file.parts).filter((entry) => entry.endsWith(".rels"))) {
    const owner = path.replace("_rels/", "").replace(/\.rels$/, "");
    for (const rel of file.rels(owner))
      expect(file.parts[rel.target], `${path} ${rel.id}`).toBeDefined();
  }
  expect(file.rels("")).toEqual([
    { id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" },
    { id: "rId2", type: "core-properties", target: "docProps/core.xml" },
  ]);
  expect(file.rels("ppt/presentation.xml").map((rel) => [rel.id, rel.type, rel.target])).toEqual([
    ["rId1", "slideMaster", "ppt/slideMasters/slideMaster1.xml"],
    ["rId2", "notesMaster", "ppt/notesMasters/notesMaster1.xml"],
    ["rId3", "theme", "ppt/theme/theme1.xml"],
    ["rId4", "slide", "ppt/slides/slide1.xml"],
    ["rId5", "slide", "ppt/slides/slide2.xml"],
    ["rId6", "slide", "ppt/slides/slide3.xml"],
  ]);
  const presentation = file.xml("ppt/presentation.xml");
  expect(
    [...presentation.getElementsByTagName("p:sldId")].map((node) => node.getAttribute("r:id")),
  ).toEqual(["rId4", "rId5", "rId6"]);
  expect(presentation.getElementsByTagName("p:sldSz")[0]?.getAttribute("cx")).toBe("12192000");
  expect(file.rels("ppt/slides/slide3.xml").map((rel) => [rel.id, rel.type, rel.target])).toEqual([
    ["rId1", "slideLayout", "ppt/slideLayouts/slideLayout1.xml"],
    ["rId2", "notesSlide", "ppt/notesSlides/notesSlide3.xml"],
    ["rId3", "image", "ppt/media/image1.png"],
  ]);
  expect(file.rels("ppt/slides/slide1.xml")).toHaveLength(2);
  expect(file.rels("ppt/notesSlides/notesSlide2.xml").map((rel) => [rel.type, rel.target])).toEqual(
    [
      ["notesMaster", "ppt/notesMasters/notesMaster1.xml"],
      ["slide", "ppt/slides/slide2.xml"],
    ],
  );
  // Slides follow their position, and text survives escaping exactly.
  expect(file.texts("ppt/slides/slide1.xml")).toEqual([`Q3 <review> & "plans"`, "By the team"]);
  expect(file.texts("ppt/slides/slide2.xml")).toEqual(["Agenda", "One", "Two"]);
  expect(file.texts("ppt/notesSlides/notesSlide2.xml")).toEqual([
    "Say <hello> & wave",
    "Then stop",
    "2",
  ]);
  expect(file.text("ppt/slides/slide1.xml")).toContain("Q3 &lt;review&gt; &amp; &quot;plans&quot;");
  const picture = file.xml("ppt/slides/slide3.xml").getElementsByTagName("p:pic")[0];
  expect(picture?.getElementsByTagName("p:cNvPr")[0]?.getAttribute("descr")).toBe(`A "grey" <box>`);
  expect(picture?.getElementsByTagName("a:blip")[0]?.getAttribute("r:embed")).toBe("rId3");
  const ext = picture?.getElementsByTagName("a:ext")[0];
  expect(Number(ext?.getAttribute("cx")) / Number(ext?.getAttribute("cy"))).toBeCloseTo(2, 3);
  expect(file.parts["ppt/media/image1.png"]).toEqual(png(200, 100).bytes);
  const core = file.xml("docProps/core.xml");
  expect(core.getElementsByTagName("dc:title")[0]?.textContent).toBe("Deck <1> & co");
  expect(core.getElementsByTagName("dc:description")[0]?.textContent).toBe("About <this>");
  expect(core.getElementsByTagName("dcterms:created")[0]?.textContent).toBe(
    "1970-01-01T00:00:00.000Z",
  );
});
it("exports each layout, hidden slides, 4:3 decks and theme colours", () => {
  const file = open(
    deckToPptx(
      deck(
        [
          slide("a", 0, {
            layout: "two-column",
            title: "Compare",
            body: "Left",
            secondBody: "Right",
          }),
          slide("b", 1, { layout: "section", title: "Part two", hidden: true }),
          slide("c", 2, { layout: "blank", title: "Unseen", body: "Unseen", notes: "Blank notes" }),
          slide("d", 3, { layout: "title" }),
          slide("e", 4, { layout: "title-and-body" }),
          {
            id: "f",
            position: 5,
            layout: "two-column",
          },
          { id: "g", position: 6, layout: "section" },
        ],
        { aspectRatio: "4:3", theme: "dark" },
      ),
    ),
  );
  expect(
    file.xml("ppt/presentation.xml").getElementsByTagName("p:sldSz")[0]?.getAttribute("cx"),
  ).toBe("9144000");
  expect(file.texts("ppt/slides/slide1.xml")).toEqual(["Compare", "Left", "Right"]);
  expect(file.text("ppt/slides/slide1.xml")).toContain('txBox="1"');
  expect(file.xml("ppt/slides/slide1.xml").documentElement.hasAttribute("show")).toBe(false);
  expect(file.xml("ppt/slides/slide2.xml").documentElement.getAttribute("show")).toBe("0");
  expect(file.text("ppt/slides/slide2.xml")).toContain('algn="ctr"');
  expect(file.xml("ppt/slides/slide3.xml").getElementsByTagName("p:sp")).toHaveLength(0);
  expect(file.texts("ppt/notesSlides/notesSlide3.xml")).toEqual(["Blank notes", "3"]);
  // Untitled slides have no title shape; missing text leaves an empty paragraph.
  for (const n of [4, 5, 6, 7]) {
    expect(file.text(`ppt/slides/slide${n}.xml`)).not.toContain('type="title"');
    expect(file.texts(`ppt/slides/slide${n}.xml`)).toEqual([]);
  }
  expect(file.xml("ppt/slides/slide6.xml").getElementsByTagName("p:sp")).toHaveLength(2);
  expect(file.texts("ppt/notesSlides/notesSlide6.xml")).toEqual(["", "6"]);
  expect(file.text("ppt/theme/theme1.xml")).toContain('<a:lt1><a:srgbClr val="111827"/></a:lt1>');
  expect(file.text("ppt/theme/theme2.xml")).toContain('<a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>');
});
it("embeds a shared picture once and leaves out pictures it cannot use", () => {
  const other = "https://pod.example/slides/images/b.gif";
  const photo = "https://pod.example/slides/images/c.jpg";
  const file = open(
    deckToPptx(
      deck([
        slide("a", 0, { layout: "image", image }),
        slide("b", 1, { layout: "image", image, imageAlt: "Again" }),
        slide("c", 2, { layout: "image", image: other }),
        slide("d", 3, { layout: "image", image: "https://pod.example/missing.png" }),
        slide("e", 4, { layout: "image", image: photo }),
        slide("f", 5, { layout: "image", image: "" }),
        slide("g", 6, { layout: "title-and-body", image }),
        slide("h", 7, { layout: "image", image: "https://pod.example/broken.png" }),
      ]),
      new Map([
        [image, png(50, 100)],
        [other, gif(10, 10)],
        [photo, jpeg(30, 10)],
        ["https://pod.example/broken.png", png(0, 0)],
      ]),
    ),
  );
  expect(Object.keys(file.parts).filter((path) => path.startsWith("ppt/media/"))).toEqual([
    "ppt/media/image1.png",
    "ppt/media/image2.gif",
    "ppt/media/image3.jpeg",
  ]);
  expect(file.text("[Content_Types].xml")).toContain(
    '<Default Extension="jpeg" ContentType="image/jpeg"/>',
  );
  const targets = (n: number) => file.rels(`ppt/slides/slide${n}.xml`).map((rel) => rel.target);
  expect(targets(1)[2]).toBe("ppt/media/image1.png");
  expect(targets(2)[2]).toBe("ppt/media/image1.png");
  expect(targets(3)[2]).toBe("ppt/media/image2.gif");
  expect(targets(5)[2]).toBe("ppt/media/image3.jpeg");
  for (const n of [4, 6, 7, 8]) {
    expect(targets(n)).toHaveLength(2);
    expect(file.xml(`ppt/slides/slide${n}.xml`).getElementsByTagName("p:pic")).toHaveLength(0);
  }
  // A tall picture is limited by the height of the image area.
  const ext = file
    .xml("ppt/slides/slide1.xml")
    .getElementsByTagName("p:pic")[0]
    ?.getElementsByTagName("a:ext")[0];
  expect(Number(ext?.getAttribute("cy")) / Number(ext?.getAttribute("cx"))).toBeCloseTo(2, 3);
  expect(
    file.xml("ppt/slides/slide1.xml").getElementsByTagName("p:cNvPr")[2]?.getAttribute("descr"),
  ).toBe("");
});
it("exports a deck with no slides", () => {
  const file = open(deckToPptx(deck([])));
  expect(file.text("ppt/presentation.xml")).not.toContain("sldIdLst");
  expect(Object.keys(file.parts).some((path) => path.startsWith("ppt/slides/"))).toBe(false);
  expect(file.text("docProps/core.xml")).not.toContain("dc:description");
});
it("collects each needed picture once and counts the ones it has to skip", async () => {
  const read = async (url: string) => {
    if (url.endsWith("gone.png")) throw new Error("gone");
    if (url.endsWith(".webp")) return new Blob([new Uint8Array(4)], { type: "image/webp" });
    if (url.endsWith("bad.png")) return new Blob([new Uint8Array(4)], { type: "image/png" });
    return new Blob([png(8, 4).bytes as BlobPart], { type: "image/png" });
  };
  const calls: string[] = [];
  const result = await collectPptxImages(
    deck([
      slide("a", 0, { layout: "image", image }),
      slide("b", 1, { layout: "image", image }),
      slide("c", 2, { layout: "image", image: "https://pod.example/x.webp" }),
      slide("d", 3, { layout: "image", image: "https://pod.example/gone.png" }),
      slide("e", 4, { layout: "image", image: "https://pod.example/bad.png" }),
      slide("f", 5, { layout: "title-and-body", image: "https://pod.example/unused.png" }),
      slide("g", 6, { layout: "image" }),
    ]),
    (url) => {
      calls.push(url);
      return read(url);
    },
  );
  expect(calls.sort()).toEqual([
    "https://pod.example/bad.png",
    "https://pod.example/gone.png",
    image,
    "https://pod.example/x.webp",
  ]);
  expect([...result.images.keys()]).toEqual([image]);
  expect(imageSize(result.images.get(image) as PptxImage)).toEqual({ width: 8, height: 4 });
  expect(result.skipped).toBe(3);
  expect(await collectPptxImages(deck([]), read)).toEqual({ images: new Map(), skipped: 0 });
});
it("keeps underscores and asterisks that are not emphasis (review L2)", () => {
  const texts = (markdown: string) => markdownParagraphs(markdown).map(({ text }) => text);
  expect(
    texts(
      "Call snake_case_name\n2 * 3 * 4 = 24\nA **strong** and __bold__ word\n*em* and _em_ and **_both_**\nfile_*name*",
    ),
  ).toEqual([
    "Call snake_case_name",
    "2 * 3 * 4 = 24",
    "A strong and bold word",
    "em and em and both",
    "file_*name*",
  ]);
});
it("numbers ordered items and continues a run (review L2)", () => {
  const numbered = (markdown: string) =>
    markdownParagraphs(markdown).map(({ text, level, numbered }) => ({ text, level, numbered }));
  expect(numbered("3. Three\n4. Four\n   1. Nested\n5. Five\n- Bullet\n0. Zero")).toEqual([
    { text: "Three", level: 0, numbered: { style: "arabicPeriod", start: 3 } },
    { text: "Four", level: 0, numbered: { style: "arabicPeriod", start: 3 } },
    { text: "Nested", level: 1, numbered: { style: "arabicPeriod", start: 1 } },
    { text: "Five", level: 0, numbered: { style: "arabicPeriod", start: 3 } },
    { text: "Bullet", level: 0, numbered: undefined },
    { text: "Zero", level: 0, numbered: { style: "arabicPeriod", start: 1 } },
  ]);
  expect(markdownParagraphs("99999. Big")[0]?.numbered?.start).toBe(32767);
  const file = open(
    deckToPptx(deck([slide("a", 0, { body: "1. One\n2. Two\n\n4) Four\n- Dot" })])),
  );
  const xml = file.text("ppt/slides/slide1.xml");
  expect(xml.match(/<a:buAutoNum type="arabicPeriod"\/>/g)).toHaveLength(2);
  expect(xml).toContain('<a:buAutoNum type="arabicParenR" startAt="4"/>');
  expect(xml).toContain('<a:buChar char="&#x2022;"/>');
  expect(file.texts("ppt/slides/slide1.xml")).toEqual(["One", "Two", "Four", "Dot"]);
});
it("drops code fences and keeps the code inside verbatim (review L2)", () => {
  expect(
    markdownParagraphs(
      "Before\n```ts\nconst a_b_c = 2 * 3 * 4;\n\n- not a bullet\n~~~\n````\nAfter **bold**\n~~~\n# kept\n~~~",
    ),
  ).toEqual([
    { text: "Before", bullet: false, level: 0, bold: false },
    { text: "const a_b_c = 2 * 3 * 4;", bullet: false, level: 0, bold: false },
    { text: "- not a bullet", bullet: false, level: 0, bold: false },
    { text: "~~~", bullet: false, level: 0, bold: false },
    { text: "After bold", bullet: false, level: 0, bold: false },
    { text: "# kept", bullet: false, level: 0, bold: false },
  ]);
});
it("warns about skipped images and drawings the export leaves out (review L3)", () => {
  const board = "https://pod.example/whiteboard/board.ttl";
  const plain = deck([slide("a", 0)]);
  expect(pptxExportWarning(plain, 0)).toBeUndefined();
  expect(pptxExportWarning(plain, 1)).toBe(
    "1 image couldn't be included. PowerPoint export supports PNG, JPEG and GIF images.",
  );
  expect(pptxExportWarning(plain, 3)).toBe(
    "3 images couldn't be included. PowerPoint export supports PNG, JPEG and GIF images.",
  );
  expect(pptxExportWarning(deck([slide("a", 0, { drawing: board })]), 0)).toBe(
    "1 slide's drawing isn't included. Linked drawings aren't exported to PowerPoint.",
  );
  expect(
    pptxExportWarning(
      deck([slide("a", 0, { drawing: board }), slide("b", 1, { drawing: board })]),
      1,
    ),
  ).toBe(
    "1 image couldn't be included. PowerPoint export supports PNG, JPEG and GIF images. 2 slides' drawings aren't included. Linked drawings aren't exported to PowerPoint.",
  );
});
