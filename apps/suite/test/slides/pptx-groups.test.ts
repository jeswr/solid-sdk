// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
/** Groups of objects, and how objects come in, to PowerPoint and back, and from other apps. */
import { type Deck, newDeck, newSlide, type SlideObject } from "@jeswr/solid-slides";
import { strFromU8, unzipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { skippedLines } from "../../src/apps/slides/lib/import/files";
import { importPptx } from "../../src/apps/slides/lib/import/import-pptx";
import { readPptx } from "../../src/apps/slides/lib/import/pptx-read";
import { deckToPptx, type PptxImage, pptxExportWarning } from "../../src/apps/slides/lib/pptx";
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
it("keeps a standalone table in its frame as editable cells with one entrance", () => {
  const table = {
    text: "| Month | Visits |\n| --- | --: |\n| March | 60 |\n| April | 90 |",
    x: 240,
    y: 125,
    width: 480,
    height: 170,
    textSize: 24,
    entrance: "rise",
    entranceClick: 4,
    alt: "Visits by month",
  };
  const { all } = written([table]);
  expect(all("tbl")).toHaveLength(1);
  expect(all("tc")).toHaveLength(6);
  expect(back([table])).toMatchObject([{ ...table, entranceClick: 1 }]);
  const one = { ...table, text: "| Cost |\n| --- |", behindText: true };
  expect(back([one])).toMatchObject([{ ...one, entranceClick: 1 }]);
});
it("keeps table and entrance targets distinct even on a slide with thousands of objects", () => {
  const deck = deckOf([
    ...Array.from({ length: 2900 }, () => ({ image: "https://pod.example/unavailable.png" })),
    { x: 50, entrance: "grow", entranceClick: 1 },
    { x: 125, group: "a", entranceClick: 3 },
    { x: 220, group: "a", entranceClick: 3 },
  ]);
  Object.assign(deck.slides[0] as Deck["slides"][number], {
    layout: "title-and-body",
    pointByPoint: true,
    body: "| Month | Visits |\n| --- | --- |\n| March | 60 |",
  });
  const xml = strFromU8(unzipSync(file(deck))["ppt/slides/slide1.xml"] as Uint8Array);
  const root = new DOMParser().parseFromString(xml, "application/xml");
  const ids = Array.from(root.getElementsByTagNameNS("*", "cNvPr"), (tag) =>
    tag.getAttribute("id"),
  );
  expect(new Set(ids).size).toBe(ids.length);
  const targets = Array.from(root.getElementsByTagNameNS("*", "spTgt"), (tag) =>
    tag.getAttribute("spid"),
  );
  expect(new Set(targets).size).toBe(3);
});
it("keeps a movable table editable without a description", () => {
  const table = { text: "| Year | Count |\n| --- | --- |\n| 2030 | 9 |", width: 480, height: 170 };
  expect(back([table])).toMatchObject([table]);
});
it("keeps descriptions with shapes, lines and groups in PowerPoint", () => {
  const objects = [
    { alt: "A before and after comparison", group: "g" },
    { alt: "Flows into the tank", shape: "arrow", group: "g" },
    { alt: "Full charge", shape: "ellipse", text: "100%" },
  ];
  expect(back(objects).map(({ alt }) => alt)).toEqual(objects.map(({ alt }) => alt));
});
it("keeps an animated shape when a placeholder has no name", () => {
  const parts = unzipSync(file(deckOf([{ text: "First", entranceClick: 1 }])));
  const part = "ppt/slides/slide1.xml";
  const xml = strFromU8(parts[part] as Uint8Array).replace(' name="Title"', "");
  const { deck, skipped } = readPptx(zip({ ...parts, [part]: xml }), "Title.pptx");
  expect(deck.slides[0]).toMatchObject({
    title: "Title",
    objects: [{ text: "First", entranceClick: 1 }],
  });
  expect(skipped.size).toBe(0);
});
it("keeps named movable objects and their entrances when another editor removes extensions", () => {
  const table = {
    text: "| Year | Count |\n| --- | --- |\n| 2030 | 9 |",
    x: 240,
    y: 150,
    width: 480,
    height: 170,
    textSize: 24,
    entrance: "fade",
    entranceClick: 2,
  };
  const deck = deckOf([
    { shape: "rounded", text: "Start", entrance: "grow", entranceClick: 0 },
    { shape: "line" },
    { image: A, alt: "Petals" },
    { text: "Finish", behindText: true, entranceClick: 1 },
    table,
    { shape: "ellipse" },
  ]);
  const body = "First\n\n| Day | Cost |\n| --- | --- |\n| Wed | 8 |";
  Object.assign(deck.slides[0] as Deck["slides"][number], {
    layout: "title-and-body",
    body,
    pointByPoint: true,
  });
  const files = unzipSync(file(deck));
  const part = "ppt/slides/slide1.xml";
  const xml = strFromU8(files[part] as Uint8Array)
    .replaceAll(/<a:extLst>.*?<\/a:extLst>/g, "")
    .replaceAll(' userDrawn="1"', "")
    .replace('<p:ph type="body" idx="1"/>', "");
  const { deck: read, skipped } = readPptx(zip({ ...files, [part]: xml }), "Steps.pptx");
  expect(read.slides[0]).toMatchObject({
    title: "Title",
    body,
    pointByPoint: true,
    objects: [
      { text: "Finish", behindText: true, entranceClick: 1 },
      { shape: "rounded", text: "Start", entrance: "grow", entranceClick: 0 },
      { shape: "line" },
      { alt: "Petals" },
      table,
      { shape: "ellipse" },
    ],
  });
  expect(skipped.size).toBe(0);
});
it("keeps a rotated or grouped table with the shape it belongs to", () => {
  const table = { text: "| Day | Cost |\n| --- | --- |\n| Wed | 8 |", width: 440, height: 170 };
  const objects = [{ ...table, group: "g" }, { group: "g" }, { ...table, rotation: 30 }];
  expect(written(objects).all("tbl")).toHaveLength(0);
  expect(groupsOf(back(objects))).toBe("AA-");
});
const scores = {
  text: "| Name | Monday | Friday |\n| --- | --- | --- |\n| Alice |  | 90 |\n| Bob | 90 |  |",
  width: 480,
  height: 190,
  textSize: 24,
};
it("keeps the column of each value and empty cell when grouping a table", () => {
  const objects = [
    { ...scores, group: "g" },
    { text: "Scores", group: "g" },
  ];
  const read = back(objects);
  expect(groupsOf(read)).toBe("AA");
  expect(read).toMatchObject([scores, { text: "Scores" }]);
  expect(written(objects).all("tabLst")).toHaveLength(3);
  expect(pptxExportWarning(deckOf(objects), 0)).toBe(
    "PowerPoint shows some tables as text in columns.",
  );
  expect(pptxExportWarning(deckOf([scores]), 0)).toBeUndefined();
});
it("keeps table cells in rotated, decorated and small boxes alongside other paragraphs", () => {
  const prices = "| Item | Cost |\n| :-: | --: |\n| **A** | 3 |\n| B |  |";
  const objects = [
    { ...scores, rotation: 30 },
    { ...scores, fill: "soft", text: prices },
    { ...scores, height: 30 },
    { ...scores, text: `Before\n\n${prices}\n\nAfter\n\n${scores.text}` },
  ];
  expect(back(objects)).toMatchObject(objects);
});
function edited(objects: Partial<SlideObject>[], change: (xml: string) => string) {
  const parts = unzipSync(file(deckOf(objects)));
  const part = "ppt/slides/slide1.xml";
  return readPptx(
    zip({ ...parts, [part]: change(strFromU8(parts[part] as Uint8Array)) }),
    "Edited.pptx",
  );
}
const changedRow = (text: string) => (xml: string) =>
  xml.replace(/<a:p>.*?<\/a:p>/g, (line) =>
    line.includes("Alice") ? line.replace(/<a:r>.*<\/a:r>/, `<a:r><a:t>${text}</a:t></a:r>`) : line,
  );
it("reads the edited values when a row becomes a single run of text", () => {
  const { deck, skipped } = edited([{ ...scores, rotation: 15 }], (xml) =>
    changedRow("\tNew entry\t91\t")(xml).replace(' algn="l"', ""),
  );
  expect(skipped.size).toBe(0);
  expect(deck.slides[0]?.objects?.[0]?.text).toBe(
    scores.text.replace("Alice |  | 90", "New entry | 91 | "),
  );
});
it.each([
  "Row\t91",
  "\tRow\t91",
  "\tRow\t91\t\t92",
])("keeps the words and reports the table when an edit changes the columns (%s)", (text) => {
  const { deck, skipped } = edited([{ ...scores, rotation: 15 }], changedRow(text));
  expect(skipped.get("table")).toEqual([1]);
  const words = deck.slides[0]?.objects?.[0]?.text;
  expect(words).toContain("Row");
  expect(words).toContain("91");
  expect(words).toContain("Bob");
});
it("keeps the text and reports rows without their heading or tab stops", () => {
  for (const change of [
    (xml: string) => xml.replace("solid-slides:table-head", "other"),
    (xml: string) => xml.replace(/<a:tabLst>.*?<\/a:tabLst>/, ""),
  ]) {
    const { deck, skipped } = edited([{ ...scores, rotation: 15 }], change);
    expect(skipped.get("table")).toEqual([1]);
    expect(deck.slides[0]?.objects?.[0]?.text).toContain("Alice");
  }
});
it("keeps line breaks in the visible words when the table no longer fits its columns", () => {
  const { deck, skipped } = edited([{ ...scores, rotation: 15 }], (xml) =>
    changedRow("\tFirst")(xml).replace(
      "<a:t>\tFirst</a:t></a:r>",
      "<a:t>\tFirst</a:t></a:r><a:br/><a:r><a:t>Second</a:t></a:r>",
    ),
  );
  expect(skipped.get("table")).toEqual([1]);
  expect(deck.slides[0]?.objects?.[0]?.text).toContain("First  \nSecond");
});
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
it("gives each point its own entrance, together with any objects on that click", () => {
  const deck = deckOf([{ entranceClick: 2, entrance: "grow" }, { entranceClick: 20 }]);
  Object.assign(deck.slides[0] as Deck["slides"][number], {
    layout: "two-column",
    pointByPoint: true,
    body: "- First\n  - Detail\n- Second",
    secondBody: "Third\n\n| Label | Value |\n| --- | --- |\n| Count | 3 |\n\nLast",
  });
  const data = file(deck);
  const xml = strFromU8(unzipSync(data)["ppt/slides/slide1.xml"] as Uint8Array);
  const root = new DOMParser().parseFromString(xml, "application/xml");
  expect(root.querySelector("parsererror")).toBeNull();
  const effects = [...root.querySelectorAll('[presetClass="entr"]')];
  expect(effects.filter((step) => step.getAttribute("nodeType") === "clickEffect")).toHaveLength(6);
  expect(effects).toHaveLength(7);
  const targets = effects.map((effect) => effect.getElementsByTagNameNS("*", "spTgt")[0]);
  const range = (index: number) => targets[index]?.getElementsByTagNameNS("*", "pRg")[0];
  expect(range(0)?.getAttribute("st")).toBe("0");
  expect(range(0)?.getAttribute("end")).toBe("1");
  expect(range(1)?.getAttribute("st")).toBe("2");
  expect(targets[2]?.getAttribute("spid")).toBe("100");
  expect(targets[4]?.getAttribute("spid")).toBe("4001");
  const builds = [...root.getElementsByTagNameNS("*", "bldP")];
  expect(builds.filter((entry) => entry.getAttribute("spid") === "3")).toHaveLength(1);
  const { deck: read, skipped } = readPptx(data, "Points.pptx");
  expect(skipped.size).toBe(0);
  expect(read.slides[0]?.pointByPoint).toBe(true);
  expect(read.slides[0]?.objects?.map(({ entranceClick }) => entranceClick)).toEqual([2, 6]);
});
it("keeps a group behind a single entrance even with an empty group name", () => {
  const objects = [
    { group: "", entranceClick: 1 },
    { group: "", entranceClick: 1 },
  ];
  expect(groupsOf(back(objects))).toBe("AA");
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

const staggered = [
  { text: "First", group: "original-group", entrance: "fade", entranceClick: 1 },
  { text: "Second", group: "original-group", entrance: "grow", entranceClick: 2 },
];
it("restores one group with its individual entrances and click targets", () => {
  const read = back(staggered);
  expect(groupsOf(read)).toBe("AA");
  expect(read).toMatchObject([
    { text: "First", entrance: "fade", entranceClick: 1 },
    { text: "Second", entrance: "grow", entranceClick: 2 },
  ]);
  expect(written(staggered).xml).not.toContain("original-group");
  expect(read[0]?.group).not.toBe("original-group");
  expect(pptxExportWarning(deckOf(staggered), 0)).toBe(
    "PowerPoint separates grouped objects with different entrances.",
  );
  const together = staggered.map((object) => ({ ...object, entrance: "fade", entranceClick: 1 }));
  expect(pptxExportWarning(deckOf(together), 0)).toBeUndefined();
});
it("keeps groups distinct across pictures, tables, lines and either side of the text", () => {
  const objects = [
    { group: "", image: A, behindText: true },
    { group: "", shape: "line", behindText: true, entranceClick: 1 },
    ...staggered.map((object) => ({ ...object, entranceClick: 1 })),
    { ...scores, group: "marks", entranceClick: 1 },
    { group: "marks", entranceClick: 2, shape: "arrow" },
    { group: "marks", entranceClick: 2, text: "Last" },
    { group: "both" },
    { group: "both" },
  ];
  const read = back(objects);
  expect(groupsOf(read)).toBe("AABBCCCDD");
  expect(read[4]).toMatchObject(scores);
  expect(read.map((item) => item.entranceClick)).toEqual([
    undefined,
    1,
    1,
    1,
    1,
    2,
    2,
    undefined,
    undefined,
  ]);
});
it("starts a new group for a copy even when the first shape number is repeated", () => {
  const copies = staggered.map((object) => ({ ...object, group: "copy" }));
  const { deck, skipped } = edited([...staggered, ...copies], (xml) =>
    xml.replaceAll("solid-slides:group-102-", "solid-slides:group-100-"),
  );
  expect(skipped.size).toBe(0);
  expect(groupsOf(deck.slides[0]?.objects ?? [])).toBe("AABB");
});
it("keeps the objects and reports an incomplete group without joining unrelated shapes", () => {
  for (const change of [
    (xml: string) => xml.replace("group-100-0", "group-100-5"),
    (xml: string) => xml.replace("group-100-1", "group-100-3"),
    (xml: string) => xml.replace("group-100-1", "group-101-1"),
    (xml: string) => xml.replace("group-100-1", "group-invalid"),
  ]) {
    const { deck, skipped } = edited(staggered, change);
    const objects = deck.slides[0]?.objects ?? [];
    expect(groupsOf(objects)).toBe("--");
    expect(objects.map(({ text }) => text)).toEqual(["First", "Second"]);
    expect(skippedLines(skipped)).toEqual(["Object groups, on slide 1"]);
  }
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

it("keeps a group of words and an animated picture on a slide with just one picture", () => {
  const placed = group(3, words(4, "One", 2000000) + words(5, "Two", 3000000));
  const { objects, left } = read(
    placed + picture(6, "a", 5000000),
    effect(3, 'presetClass="entr" presetID="1"') + effect(6, 'presetClass="entr" presetID="10"'),
  );
  expect(left).toEqual([]);
  expect(groupsOf(objects)).toBe("AA-");
  expect(objects.map(({ text, entranceClick }) => [text, entranceClick])).toEqual([
    ["One", 1],
    ["Two", 1],
    [undefined, 2],
  ]);
  expect(groupsOf(read(placed).objects)).toBe("AA");
});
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
it("creates the first version with just the objects it can already show", async () => {
  const data = files(
    group(3, picture(4, "a", 0) + picture(5, "b", 3000000) + words(6, "One", 3000000)),
  );
  const { item, skipped } = await importPptx(
    new File([data as Uint8Array<ArrayBuffer>], "Two.pptx"),
    {
      create: async (deck: Deck) => ({ url: A, deck }),
      uploadImage: async () => {
        throw new Error("offline");
      },
    } as never,
  );
  expect(skipped.get("unsavedPicture")).toHaveLength(2);
  expect(item.deck.slides[0]?.objects).toMatchObject([{ text: "One" }]);
  expect(item.deck.slides[0]?.objects?.[0]?.group).toBeUndefined();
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
