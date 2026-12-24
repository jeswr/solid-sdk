// AUTHORED-BY Claude Opus 5.6
import { type Deck, newDeck, newSlide, type Slide, type SlideObject } from "@jeswr/solid-slides";
import { describe, expect, it } from "vitest";
import { mergeDecks } from "../../src/apps/slides/lib/merge";

const box = (id: string, patch: Partial<SlideObject> = {}): SlideObject => ({
  id,
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  text: id,
  ...patch,
});
const deck = (...slides: Partial<Slide>[]): Deck => ({
  ...newDeck("Plan", new Date(0)),
  slides: slides.map((slide, position) => ({ ...newSlide(`${position}`), position, ...slide })),
});
const base = deck({ id: "a", title: "A" }, { id: "b", title: "B" }, { id: "c", title: "C" });
const change = (from: Deck, id: string, patch: Partial<Slide>): Deck => ({
  ...from,
  slides: from.slides.map((slide) => (slide.id === id ? { ...slide, ...patch } : slide)),
});
const order = (...ids: string[]): Deck => ({
  ...base,
  slides: ids.map((id, position) => ({
    ...(base.slides.find((slide) => slide.id === id) ?? { ...newSlide(id), title: id }),
    position,
  })),
});
const ids = (merged: Deck | undefined) => merged?.slides.map(({ id }) => id).join("");

describe("two people changing one presentation", () => {
  it("keeps changes to different slides, and to different parts of one", () => {
    const merged = mergeDecks(
      base,
      { ...change(base, "a", { title: "Mine" }), name: "Mine too" },
      { ...change(change(base, "b", { body: "Theirs" }), "a", { notes: "Say" }), theme: "warm" },
    );
    expect(merged).toMatchObject({ name: "Mine too", theme: "warm" });
    expect(merged?.slides).toMatchObject([
      { title: "Mine", notes: "Say", position: 0 },
      { title: "B", body: "Theirs", position: 1 },
      { title: "C", position: 2 },
    ]);
  });
  it("asks when both changed the same words differently, but not when they agree", () => {
    const mine = change(base, "a", { title: "Mine" });
    expect(mergeDecks(base, mine, change(base, "a", { title: "Theirs" }))).toBeUndefined();
    expect(mergeDecks(base, mine, change(base, "a", { title: "Mine" }))?.slides[0]?.title).toBe(
      "Mine",
    );
  });
  it("takes away what someone cleared, and tells a missing entry from no change", () => {
    const with2 = change(base, "a", { secondBody: "Two", hidden: true });
    const { secondBody: _, ...without } = with2.slides[0] as Slide;
    const theirs = { ...with2, slides: [without, ...with2.slides.slice(1)] };
    const merged = mergeDecks(with2, change(with2, "a", { title: "Mine" }), theirs);
    expect(merged?.slides[0]).not.toHaveProperty("secondBody");
    expect(merged?.slides[0]).toMatchObject({ title: "Mine", hidden: true });
    // An empty text and none at all are the same.
    expect(
      mergeDecks(base, change(base, "b", { body: "x" }), change(base, "b", { secondBody: "" }))
        ?.slides[1]?.body,
    ).toBe("x");
  });
  it("adds, deletes and moves slides, whoever did it", () => {
    expect(ids(mergeDecks(base, order("a", "x", "b", "c"), order("a", "b", "c", "y")))).toBe(
      "axbcy",
    );
    expect(ids(mergeDecks(base, order("n", "a", "b", "c"), order("c", "a", "b")))).toBe("ncab");
    expect(ids(mergeDecks(base, order("c", "b", "a"), order("a", "b", "z", "c")))).toBe("cbza");
    expect(ids(mergeDecks(base, order("a", "c"), base))).toBe("ac");
    expect(ids(mergeDecks(base, base, order("b", "c")))).toBe("bc");
    // A slide someone has just worked on isn't lost because the other deleted it.
    expect(ids(mergeDecks(base, order("a", "c"), change(base, "b", { title: "Theirs" })))).toBe(
      "abc",
    );
  });
  it("brings the objects on one slide together", () => {
    const was = change(base, "a", { objects: [box("p"), box("q")] });
    const mine = change(was, "a", { objects: [box("p", { x: 5 }), box("q"), box("r")] });
    const theirs = change(was, "a", { objects: [box("q"), box("p", { fill: "accent" })] });
    expect(mergeDecks(was, mine, theirs)?.slides[0]?.objects).toEqual([
      box("q"),
      box("r"),
      box("p", { x: 5, fill: "accent" }),
    ]);
    expect(
      mergeDecks(was, mine, change(was, "a", { objects: [box("p", { x: 9 }), box("q")] })),
    ).toBeUndefined();
    // Nothing is left when each deletes one.
    const none = mergeDecks(
      was,
      change(was, "a", { objects: [box("p")] }),
      change(was, "a", { objects: [box("q")] }),
    );
    expect(none?.slides[0]).not.toHaveProperty("objects");
    expect(
      mergeDecks(base, change(base, "a", { objects: [box("p")] }), change(base, "a", { body: "x" }))
        ?.slides[0],
    ).toMatchObject({ body: "x", objects: [box("p")] });
  });
  it("asks when both put a slide's own picture somewhere else", () => {
    const placed = (x: number) => change(base, "a", { objects: [box("picture", { x })] });
    // One of the two moves used to be dropped without a word.
    expect(mergeDecks(base, placed(1), placed(99))).toBeUndefined();
    expect(mergeDecks(base, placed(1), placed(1))?.slides[0]?.objects).toHaveLength(1);
    // Anything else new on both sides was saved by this person earlier.
    const own = (x: number) => change(base, "a", { objects: [box("n", { x })] });
    expect(mergeDecks(base, own(1), own(99))?.slides[0]?.objects?.[0]?.x).toBe(1);
  });
  it("takes one of two that are the same, and no list for an empty one", () => {
    const both = order("a", "b", "c", "x");
    expect(ids(mergeDecks(base, both, change(both, "x", { title: "Theirs" })))).toBe("abcx");
    const merged = mergeDecks(
      change(base, "a", { objects: [] }),
      change(base, "a", { title: "Mine" }),
      change(base, "b", { title: "Theirs" }),
    );
    expect(merged?.slides[0]).toMatchObject({ title: "Mine" });
  });
  it("lets other failures through", () => {
    const broken = {
      ...base,
      get slides(): Slide[] {
        throw new Error("broken");
      },
    };
    expect(() => mergeDecks(base, base, broken)).toThrow("broken");
  });
});
it("asks when one placed a picture and the other cropped or replaced it", () => {
  const start = change(base, "a", { image: "old.png", layout: "image" });
  const placed = change(start, "a", { objects: [box("p", { text: "", image: "old.png" })] });
  const cropped = change(start, "a", { image: "new.png" });
  // Both used to be kept, and the slide showed the picture twice.
  expect(mergeDecks(start, placed, cropped)).toBeUndefined();
  expect(mergeDecks(start, cropped, placed)).toBeUndefined();
  const described = change(start, "a", { imageAlt: "A plot" });
  expect(mergeDecks(start, described, placed)?.slides[0]).toMatchObject({
    imageAlt: "A plot",
    objects: [{ image: "old.png" }],
  });
});
