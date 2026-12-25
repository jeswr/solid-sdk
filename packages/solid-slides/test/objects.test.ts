// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  type Deck,
  duplicateSlide,
  duplicateSlides,
  movePictures,
  newDeck,
  newSlide,
  type SlideObject,
  slidePictures,
} from "../src/deck.js";
import { deckFromMarkdown, deckToMarkdown } from "../src/markdown.js";
import { buildDeck, entities, parseDeck, parseDeckDocument, serializeDeck } from "../src/model.js";

const url = "https://pod.example/slides/deck.ttl";
const at = new Date("2026-12-01T09:00:00Z");
const picture: SlideObject = {
  id: "a/b",
  x: -5,
  y: 10,
  width: 100,
  height: 50,
  image: "https://pod.example/slides/pier.png",
  alt: "A pier",
  rotation: 90,
};
const note: SlideObject = {
  id: "note",
  x: 1,
  y: 2,
  width: 300,
  height: 0,
  text: "Mind **the** gap\nplease",
  shape: "ellipse",
  fill: "accent",
  stroke: "#102030",
  strokeWidth: 3,
  textColour: "paper",
  textSize: 28,
  textAlign: "center",
  flip: "both",
  behindText: true,
};
const deck = (objects?: SlideObject[]): Deck => ({
  ...newDeck("Harbour", at),
  slides: [{ ...newSlide("one"), title: "Harbour", ...(objects ? { objects } : {}) }],
});

describe("objects placed on a slide", () => {
  it("keeps optional groups and entrances through the model and Markdown", async () => {
    const source = deck([
      { ...picture, group: "same", entrance: "rise", entranceClick: 0 },
      { ...note, group: "same", entrance: "another effect", entranceClick: 7 },
    ]);
    for (const pointByPoint of [true, false]) {
      const expected = {
        ...source,
        slides: source.slides.map((slide) => ({ ...slide, pointByPoint })),
      };
      expect(await parseDeckDocument(url, await serializeDeck(url, expected))).toEqual(expected);
      expect(deckFromMarkdown(deckToMarkdown(expected))).toEqual(expected);
    }
    for (const entranceClick of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => buildDeck(url, deck([{ ...picture, entranceClick }]))).toThrow();
    }
    expect(() => buildDeck(url, deck([{ ...picture, group: 1 as never }]))).toThrow();
    expect(() => buildDeck(url, deck([{ ...picture, entrance: true as never }]))).toThrow();
    expect(() =>
      buildDeck(url, { ...source, slides: [{ ...newSlide(), pointByPoint: "yes" as never }] }),
    ).toThrow();
  });
  it("writes a presentation without any exactly as before there were any", async () => {
    const before = `<${url}#it> a <http://schema.org/PresentationDigitalDocument>;
    <http://purl.org/dc/terms/created> "2026-12-01T09:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>;
    <http://purl.org/dc/terms/modified> "2026-12-01T09:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>;
    <http://schema.org/hasPart> <${url}#slide-one>;
    <http://schema.org/name> "Harbour";
    <https://jeswr.org/ns/slides#aspectRatio> "16:9";
    <https://jeswr.org/ns/slides#theme> "light".
<${url}#slide-one> a <https://jeswr.org/ns/slides#Slide>;
    <http://schema.org/name> "Harbour";
    <http://schema.org/position> 0;
    <http://schema.org/text> "";
    <https://jeswr.org/ns/slides#hidden> false;
    <https://jeswr.org/ns/slides#layout> "title-and-body";
    <https://jeswr.org/ns/slides#speakerNotes> "".
`;
    expect(await serializeDeck(url, deck())).toBe(before);
    expect(await serializeDeck(url, deck([]))).toBe(before);
    expect((await parseDeckDocument(url, before))?.slides[0]).not.toHaveProperty("objects");
  });
  it("keeps every field and the order", async () => {
    const saved = await serializeDeck(url, deck([note, picture]));
    expect(await parseDeckDocument(url, saved)).toEqual(deck([note, picture]));
    expect(parseDeck(url, buildDeck(url, deck([picture, note])))).toEqual(deck([picture, note]));
  });
  it("leaves what a slide says without them readable by apps that don't know them", () => {
    const { objectUrls, ...slide } = entities.Slide.parse(
      `${url}#slide-one`,
      buildDeck(url, deck([picture])),
    ) as NonNullable<ReturnType<typeof entities.Slide.parse>>;
    expect(objectUrls).toEqual([`${url}#slide-one/object-a%2Fb`]);
    expect({ ...slide, id: "one" }).toEqual(deck().slides[0]);
  });
  it("keeps the same identifier apart on two slides, as after duplicating one", () => {
    const { slides, ...rest } = deck([picture]);
    const twice = { ...rest, slides: duplicateSlide(slides, 0, "two") };
    expect(parseDeck(url, buildDeck(url, twice))).toEqual(twice);
  });
  it("gives each copy its own groups while keeping membership and click order", () => {
    const objects = [
      { ...note, group: "g", entranceClick: 4 },
      { ...picture, group: "g" },
      { ...note, id: "box", group: "" },
      { ...note, id: "shape", group: "" },
      { ...note, id: "alone" },
    ];
    const slides = [
      { ...newSlide("a"), objects },
      { ...newSlide("b"), objects },
    ];
    const names = new Set(["g", ""]);
    for (const copy of [
      duplicateSlide(slides, 1)[2],
      ...duplicateSlides(slides, new Set(["a", "b"])).slice(2),
    ]) {
      const [first, second, third, fourth, last] = copy?.objects ?? [];
      expect(first?.entranceClick).toBe(4);
      expect(first?.group).toBe(second?.group);
      expect(third?.group).toBe(fourth?.group);
      expect(last?.group).toBeUndefined();
      for (const group of [first?.group, third?.group]) {
        expect(group).toBeTypeOf("string");
        expect(names.has(group as string)).toBe(false);
        names.add(group as string);
      }
    }
    expect(objects.map(({ group }) => group)).toEqual(["g", "g", "", "", undefined]);
  });
  it("refuses two with one identifier, and files whose objects can't be read", () => {
    expect(() => buildDeck(url, deck([picture, picture]))).toThrow("unique");
    expect(() => buildDeck(url, deck([{ ...picture, width: -1 }]))).toThrow();
    const child = `${url}#slide-one`;
    const broken = (objects: string[]) => {
      const store = entities.Presentation.build(url, { ...newDeck(), slideUrls: [child] });
      store.addQuads([
        ...entities.Slide.build(child, { ...newSlide(), objectUrls: objects }),
        ...objects
          .filter((object) => !object.endsWith("gone"))
          .flatMap((object) => [
            ...entities.SlideObject.build(object, { ...picture, position: 0 }),
          ]),
      ]);
      return parseDeck(url, store);
    };
    expect(broken([`${child}/object-a`])?.slides[0]?.objects).toHaveLength(1);
    expect(broken([`${child}/object-gone`])).toBeUndefined();
    expect(broken(["https://evil.example/object-a"])).toBeUndefined();
    expect(broken([`${child}/object-%ZZ`])).toBeUndefined();
    expect(broken([`${child}/object-a`, `${child}/object-%61`])).toBeUndefined();
  });
  it("orders ties by identifier", () => {
    const child = `${url}#slide-one`;
    const objects = ["z", "a"].map((id) => `${child}/object-${id}`);
    const store = entities.Presentation.build(url, { ...newDeck(), slideUrls: [child] });
    store.addQuads([...entities.Slide.build(child, { ...newSlide(), objectUrls: objects })]);
    for (const object of objects)
      store.addQuads([...entities.SlideObject.build(object, { ...picture, position: 0 })]);
    expect(parseDeck(url, store)?.slides[0]?.objects?.map(({ id }) => id)).toEqual(["a", "z"]);
  });
  it("comes back from its own Markdown, line endings made the same", () => {
    const markdown = deckToMarkdown(deck([{ ...note, text: "One\r\ntwo" }, picture]));
    expect(deckFromMarkdown(markdown).slides[0]?.objects).toEqual([
      { ...note, text: "One\ntwo" },
      picture,
    ]);
  });
  it("lists each picture once and points them at copies", () => {
    const slide = { ...newSlide("one"), image: picture.image as string, objects: [picture, note] };
    expect(slidePictures(slide)).toEqual([picture.image]);
    expect(slidePictures({ ...newSlide(), image: "" })).toEqual([]);
    const copy = "https://pod.example/slides/copy.png";
    const moved = movePictures(slide, new Map([[picture.image as string, copy]]));
    expect(slidePictures(moved)).toEqual([copy]);
    expect(moved.objects?.[1]).toBe(note);
    expect(movePictures(slide, new Map())).toEqual(slide);
    expect(movePictures(newSlide("two"), new Map())).toEqual(newSlide("two"));
  });
});
