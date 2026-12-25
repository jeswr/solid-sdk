// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
/** Groups of objects, and how objects come in, to PowerPoint and back, and from other apps. */
import { type Deck, newDeck, newSlide, type SlideObject } from "@jeswr/solid-slides";
import { strFromU8, unzipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { skippedLines } from "../../src/apps/slides/lib/import/files";
import { importPptx } from "../../src/apps/slides/lib/import/import-pptx";
import { readPptx } from "../../src/apps/slides/lib/import/pptx-read";
import { deckToPptx, type PptxImage } from "../../src/apps/slides/lib/pptx";
import { PNG, para, pic, presentation, run, shape, slideXml, xfrm, zip } from "./pptx-fixtures";

const A = "https://pod.example/slides/a.png";
const image: PptxImage = { type: "image/png", bytes: PNG };
const deckOf = (objects: Partial<SlideObject>[]): Deck => ({
  ...newDeck("Groups"),
  slides: [
    {
      ...newSlide("0"),
      title: "Title",
      body: "Body",
      position: 0,
      objects: objects.map((object, at) => ({
        id: `o${at}`,
        x: 10 * at,
        y: 20,
        width: 100,
        height: 50,
        ...(object.text || object.image ? {} : { shape: "rectangle", fill: "accent" }),
        ...object,
      })),
    },
  ],
});
const file = (deck: Deck) => deckToPptx(deck, new Map([[A, image]]));
const written = (objects: Partial<SlideObject>[]) => {
  const xml = strFromU8(unzipSync(file(deckOf(objects)))["ppt/slides/slide1.xml"] as Uint8Array);
  const root = new DOMParser().parseFromString(xml, "application/xml");
  expect(root.querySelector("parsererror")).toBeNull();
  const all = (name: string) => [...root.getElementsByTagNameNS("*", name)];
  const ids = all("cNvPr").map((node) => node.getAttribute("id"));
  expect(new Set(ids).size).toBe(ids.length);
  const steps = all("cTn").map((node) => Number(node.getAttribute("id")));
  expect(steps).toEqual(steps.map((_, at) => at + 1));
  for (const target of all("spTgt")) expect(ids).toContain(target.getAttribute("spid"));
  return { xml, all };
};
const back = (objects: Partial<SlideObject>[]) => {
  const { deck, skipped } = readPptx(file(deckOf(objects)), "Groups.pptx");
  expect(skipped.size).toBe(0);
  const slide = deck.slides[0] as Deck["slides"][number];
  expect(slide).toMatchObject({ title: "Title", body: "Body" });
  return slide.objects as SlideObject[];
};
/** The groups as letters, in the order they are met. */
const groupsOf = (objects: readonly SlideObject[]) => {
  const met: string[] = [];
  return objects
    .map(({ group }) => {
      if (group === undefined) return "-";
      if (!met.includes(group)) met.push(group);
      return "ABCDEF"[met.indexOf(group)];
    })
    .join("");
};

it("writes neighbours of one group as a group, in the slide's own space", () => {
  const { xml, all } = written([
    { group: "a", x: 100, y: 40 },
    { group: "a", x: 300, y: 20, height: 100 },
    {},
  ]);
  expect(all("grpSp")).toHaveLength(1);
  const place = 'x="1270000" y="254000"/>';
  const size = 'cx="3810000" cy="1270000"/>';
  expect(xml).toContain(
    `<a:xfrm><a:off ${place}<a:ext ${size}<a:chOff ${place}<a:chExt ${size}</a:xfrm>`,
  );
  expect(all("grpSp")[0]?.children).toHaveLength(4);
});
it("gives back groups, where each object was", () => {
  const objects: Partial<SlideObject>[] = [
    { group: "under", behindText: true },
    { group: "a", x: 300, y: 200, rotation: 30 },
    { group: "under", behindText: true, shape: "line", height: 0 },
    { group: "a", image: A, x: 500 },
    { group: "a", text: "Words", textSize: 20 },
    { group: "b" },
    { group: "b" },
    {},
  ];
  const read = back(objects);
  expect(groupsOf(read)).toBe("AABBBCC-");
  expect(read.map(({ x }) => x)).toEqual([0, 20, 300, 500, 40, 50, 60, 70]);
  expect(read[2]).toMatchObject({ y: 200, width: 100, height: 50, rotation: 30 });
});
it("writes a valid file for a group of one, and for members that are apart", () => {
  const apart = [{ group: "a" }, {}, { group: "a" }, { group: "b" }];
  expect(written(apart).all("grpSp")).toHaveLength(0);
  expect(groupsOf(back(apart))).toBe("----");
  // A picture that isn't in the file leaves one behind.
  const gone = [{ group: "a" }, { group: "a", image: "https://pod.example/gone.png" }];
  expect(written(gone).all("grpSp")).toHaveLength(0);
});

it("gives back how things come in, a click at a time", () => {
  const objects: Partial<SlideObject>[] = [
    { entrance: "grow", entranceClick: 2 },
    { entrance: "fade", entranceClick: 0 },
    { entrance: "rise", entranceClick: 1, text: "Words" },
    { entrance: "appear", entranceClick: 2, image: A },
    { entrance: "appear", entranceClick: 0, shape: "line" },
    { entrance: "grow", entranceClick: 5, group: "a" },
    { entrance: "grow", entranceClick: 5, group: "a" },
    { entrance: "spin", entranceClick: 1, fill: "accent", text: "Words" },
    { entrance: "fade" },
  ];
  const { all, xml } = written(objects);
  const effects = all("cTn").filter((node) => node.hasAttribute("presetID"));
  expect(
    effects.map((node) =>
      ["presetID", "presetSubtype", "nodeType"].map((name) => node.getAttribute(name)).join(" "),
    ),
  ).toEqual([
    "10 0 afterEffect",
    "1 0 withEffect",
    "2 4 clickEffect",
    "1 0 withEffect",
    "23 16 clickEffect",
    "1 0 withEffect",
    "23 16 clickEffect",
  ]);
  expect(
    all("bldP").map((node) => [node.getAttribute("spid"), node.getAttribute("animBg")]),
  ).toEqual([
    ["100", "1"],
    ["101", "1"],
    ["102", null],
    ["107", "1"],
  ]);
  expect(xml).toMatch(/<\/p:clrMapOvr><p:timing>.*<\/p:timing><\/p:sld>$/);
  expect(back(objects).map(({ entrance, entranceClick }) => [entrance, entranceClick])).toEqual([
    ["grow", 2],
    ["fade", 0],
    ["rise", 1],
    ["appear", 2],
    ["appear", 0],
    // Nothing waits for clicks 3 and 4.
    ["grow", 3],
    ["grow", 3],
    ["appear", 1],
    [undefined, undefined],
  ]);
});
it("writes no build list without shapes, and no timing when all is there from the start", () => {
  expect(written([{ shape: "line", entranceClick: 1 }]).xml).not.toContain("bldLst");
  expect(written([{}]).xml).not.toContain("p:timing");
});
it("leaves a group apart when its members come in differently", () => {
  const objects = [
    { group: "a", entranceClick: 1 },
    { group: "a", entranceClick: 2 },
  ];
  expect(written(objects).all("grpSp")).toHaveLength(0);
  expect(back(objects).map(({ entranceClick }) => entranceClick)).toEqual([1, 2]);
  const ways = objects.map((object, at) => ({
    ...object,
    entranceClick: 1,
    ...(at ? { entrance: "fade" } : {}),
  }));
  expect(written(ways).all("grpSp")).toHaveLength(0);
});

const numbered = (xml: string, id: number) => xml.replace(/id="\d+"/, `id="${id}"`);
const picture = (id: number, name: string, x: number) =>
  numbered(pic(`r:embed="${name}"`, { place: xfrm(x, 1000000, 2000000, 1000000) }), id);
const group = (id: number, inner: string) =>
  `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="Group"/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:grpSp>`;
const choice = (inner: string) =>
  `<mc:AlternateContent xmlns:mc="urn:mc"><mc:Choice>${inner}</mc:Choice></mc:AlternateContent>`;
const words = (id: number, text: string, y: number) =>
  numbered(shape(undefined, para(run(text)), { place: xfrm(0, y, 3000000, 400000) }), id);
const effect = (spid: number, preset: string, trigger = "clickEffect", inside = "") =>
  `<p:cTn ${preset} nodeType="${trigger}"><p:tgtEl><p:spTgt spid="${spid}">${inside}</p:spTgt></p:tgtEl></p:cTn>`;
const files = (xml: string, effects = "", others = "") =>
  zip(
    presentation(
      [
        {
          number: 1,
          xml: slideXml(xml, {
            after: `<p:timing><p:cTn nodeType="mainSeq">${effects}</p:cTn>${others}</p:timing>`,
          }),
          rels: [
            ["a", "image", "../media/a.png"],
            ["b", "image", "../media/b.png"],
          ],
        },
      ],
      { extra: { "ppt/media/a.png": PNG, "ppt/media/b.png": new Uint8Array([...PNG, 0]) } },
    ),
  );
const read = (...of: Parameters<typeof files>) => {
  const { deck, skipped } = readPptx(files(...of), "Other.pptx");
  const { title, objects = [] } = deck.slides[0] as Deck["slides"][number];
  return { title, objects, left: skippedLines(skipped) };
};

it("reads another app's groups, with those inside them as one", () => {
  const { title, objects } = read(
    words(2, "Heading", 0) +
      group(3, picture(4, "a", 0) + choice(group(5, picture(6, "b", 3000000)))) +
      choice(group(7, words(8, "One", 3000000) + words(9, "Two", 4000000))) +
      group(10, words(11, "Alone", 5000000)),
  );
  expect(title).toBe("Heading");
  expect(objects.map(({ text = "picture" }) => text)).toEqual([
    "picture",
    "picture",
    "One",
    "Two",
    "Alone",
  ]);
  expect(groupsOf(objects)).toBe("AABB-");
});
it("reads the entrances it knows, and says so when there are others", () => {
  const entr = (id: number, subtype = 0) =>
    `presetClass="entr" presetID="${id}" presetSubtype="${subtype}"`;
  const shapes =
    words(2, "Heading", 0) +
    group(3, picture(4, "a", 0) + picture(5, "b", 3000000)) +
    words(6, "One", 3000000) +
    words(7, "Two", 4000000) +
    words(8, "Three", 5000000);
  const known = read(
    shapes,
    effect(6, entr(1), "withEffect") +
      effect(3, entr(53, 16)) +
      effect(7, entr(2, 4)) +
      effect(8, entr(10), "afterEffect"),
  );
  expect(known.left).toEqual([]);
  expect(known.objects.map(({ entrance, entranceClick }) => [entrance, entranceClick])).toEqual([
    ["grow", 1],
    ["grow", 1],
    ["appear", 0],
    ["rise", 2],
    ["fade", 2],
  ]);
  const others = read(
    shapes,
    // From the left, away again, a line at a time, onto the title, onto nothing, and twice.
    effect(6, entr(2, 8)) +
      effect(6, 'presetClass="exit" presetID="1"') +
      effect(6, entr(1), "clickEffect", "<p:txEl/>") +
      effect(2, entr(1)) +
      effect(99, entr(1)) +
      `<p:cTn ${entr(1)} nodeType="clickEffect"/>` +
      effect(7, entr(1)) +
      effect(7, entr(10)),
    effect(8, entr(1)),
  );
  expect(others.left).toEqual(["Animations, on slide 1"]);
  expect(others.objects.map(({ entranceClick }) => entranceClick)).toEqual([
    undefined,
    undefined,
    undefined,
    1,
    undefined,
  ]);
});
it("keeps no group for the one left when a picture couldn't be saved", async () => {
  const data = files(
    group(3, picture(4, "a", 0) + picture(5, "b", 3000000)) + words(6, "One", 3000000),
  );
  const url = "https://pod.example/slides/two.ttl";
  const save = vi.fn(async (_item: unknown, deck: Deck) => ({ url, deck }));
  await importPptx(new File([data as Uint8Array<ArrayBuffer>], "Two.pptx"), {
    create: async (deck: Deck) => ({ url, deck }),
    save,
    uploadImage: async (_file: Blob, name: string) => {
      if (name === "b.png") throw new Error("offline");
      return A;
    },
  } as never);
  const objects = save.mock.calls[0]?.[1].slides[0]?.objects as SlideObject[];
  expect(objects.length).toBeGreaterThan(0);
  expect(groupsOf(objects)).toMatch(/^-+$/);
});
