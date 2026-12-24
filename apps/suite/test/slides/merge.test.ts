// AUTHORED-BY Claude Opus 5.6
import { type Deck, newDeck, newSlide, renumber, type Slide } from "@jeswr/solid-slides";
import { describe, expect, it } from "vitest";
import { DeckHistory } from "../../src/apps/slides/state/history";
import { mergeDecks, mergeText } from "../../src/apps/slides/state/merge";

describe("two people's words", () => {
  it.each([
    [
      "the gate is open",
      "the gate is open today",
      "the old gate is open",
      "the old gate is open today",
    ],
    ["one\ntwo\nthree", "one\nthree", "one\ntwo\nthree\nfour", "one\nthree\nfour"],
    ["same", "same", "theirs", "theirs"],
    ["same", "mine", "same", "mine"],
    ["same", "both", "both", "both"],
    // In the same place, one after the other, with a space between.
    ["Bring", "Bring tea", "Bring cake", "Bring cake tea"],
    ["", "tea", "cake", "cake tea"],
    ["", "tea ", "cake ", "cake tea "],
    // One person rewrites what the other corrects in two places: nothing either wrote is lost.
    ["a b c d e", "a x c y e", "a z e", "a z x y e"],
    ["a b c d e", "a z e", "a x c y e", "a x y z e"],
    // A later save of the same typing, whichever side it comes from.
    ["", "By the ga", "By the gate", "By the gate"],
    ["", "By the gate", "By the ga", "By the gate"],
    ["a b", "a", "a b c", "a c"],
  ])("%j with %j and %j", (before, mine, theirs, joined) => {
    expect(mergeText(before, mine, theirs)).toBe(joined);
  });
  it("treats very long texts with nothing in common as rewritten", () => {
    const words = (word: string) => Array.from({ length: 2100 }, (_, i) => word + i).join(" ");
    const joined = mergeText(
      `start ${words("a")} end`,
      `start ${words("b")} end`,
      `x start ${words("a")} end`,
    );
    expect(joined).toBe(`x start ${words("b")} end`);
  });
});

const slide = (id: string, patch: Partial<Slide> = {}): Slide => ({
  ...newSlide(id),
  title: id,
  ...patch,
});
const deck = (slides: Slide[], patch: Partial<Deck> = {}): Deck => ({
  ...newDeck("Plan", new Date(0)),
  slides: renumber(slides),
  ...patch,
});
const ids = (merged: Deck | undefined) => merged?.slides.map(({ id }) => id).join("");

describe("two people's presentations", () => {
  const before = deck([slide("a"), slide("b"), slide("c")]);
  it("keeps edits to different slides, and to different parts of one", () => {
    const mine = deck(
      [slide("a", { body: "Mine" }), slide("b"), slide("c", { layout: "section" })],
      {
        theme: "dark",
      },
    );
    const theirs = deck([slide("a", { notes: "Theirs" }), slide("b", { title: "B" }), slide("c")], {
      name: "Our plan",
    });
    const merged = mergeDecks(before, mine, theirs) as Deck;
    expect(merged).toMatchObject({ theme: "dark", name: "Our plan" });
    expect(merged.slides[0]).toMatchObject({ body: "Mine", notes: "Theirs" });
    expect(merged.slides[1]?.title).toBe("B");
    expect(merged.slides[2]?.layout).toBe("section");
  });
  it("keeps slides either added where they were put, and takes out what either deleted", () => {
    const mine = deck([slide("a"), slide("x"), slide("b"), slide("c")]);
    const theirs = deck([slide("a"), slide("c"), slide("y")]);
    expect(ids(mergeDecks(before, mine, theirs))).toBe("axcy");
    expect(ids(mergeDecks(before, theirs, mine))).toBe("axcy");
    expect(mergeDecks(before, mine, theirs)?.slides.map(({ position }) => position)).toEqual([
      0, 1, 2, 3,
    ]);
    expect(
      ids(mergeDecks(before, deck([slide("n"), slide("a"), slide("b"), slide("c")]), theirs)),
    ).toBe("nacy");
  });
  it("follows whoever moved a slide", () => {
    const moved = deck([slide("c"), slide("a"), slide("b")]);
    const added = deck([slide("a"), slide("b"), slide("z"), slide("c")]);
    expect(ids(mergeDecks(before, moved, added))).toBe("cabz");
    expect(ids(mergeDecks(before, added, moved))).toBe("cabz");
  });
  it("keeps a slide one person deleted while the other was changing it", () => {
    const fewer = deck([slide("a"), slide("c")]);
    const edited = deck([slide("a"), slide("b", { body: "Still needed" }), slide("c")]);
    expect(ids(mergeDecks(before, fewer, edited))).toBe("abc");
    expect(ids(mergeDecks(before, edited, fewer))).toBe("abc");
  });
  it("takes this person's version of a slide that both have and neither had before", () => {
    const [mine, theirs] = ["Mine", "Theirs"].map((body) => deck([slide("d", { body })]));
    expect(mergeDecks(deck([]), mine as Deck, theirs as Deck)?.slides[0]?.body).toBe("Mine");
  });
  it("knows a deleted slide was untouched although the pod leaves out what is empty", () => {
    const { body: _, notes: _n, hidden: _h, ...bare } = slide("b");
    expect(
      ids(mergeDecks(before, deck([slide("a"), slide("c")]), deck([slide("a"), bare, slide("c")]))),
    ).toBe("ac");
  });
  it("takes in words where there were none, and lets go of words that went", () => {
    const { body: _, notes: _n, ...bare } = slide("a");
    const said = deck([slide("a", { body: "Mine" })]);
    expect(mergeDecks(deck([bare]), said, deck([bare]))?.slides[0]?.body).toBe("Mine");
    expect(mergeDecks(said, deck([bare]), said)?.slides[0]?.body).toBe("");
    expect(mergeDecks(said, deck([bare]), deck([bare]))?.slides[0]?.body).toBe("");
  });
  it("lets the last choice stand, and takes a picture away", () => {
    const picture = deck([slide("a", { image: "https://pod.example/a.png" })]);
    const { image: _, ...without } = slide("a", { image: "" });
    const mine = deck([without]);
    const theirs = deck([slide("a", { image: "https://pod.example/a.png", layout: "blank" })]);
    const merged = mergeDecks(picture, mine, theirs)?.slides[0];
    expect(merged?.image).toBeUndefined();
    expect(merged?.layout).toBe("blank");
    expect(
      mergeDecks(picture, deck([slide("a", { layout: "section" })]), theirs)?.slides[0]?.layout,
    ).toBe("section");
  });
  it("joins things placed on one slide one by one", () => {
    const placed = (...objects: object[]) => deck([{ ...slide("a"), objects } as Slide]);
    const box = { id: "box", x: 0, text: "Hello" };
    const merged = mergeDecks(
      placed(box),
      placed({ ...box, x: 40 }, { id: "mine", x: 1 }),
      placed({ ...box, text: "Hello all" }, { id: "theirs", x: 2 }),
    )?.slides[0];
    expect(merged).toMatchObject({
      objects: [{ id: "box", x: 40, text: "Hello all" }, { id: "mine" }, { id: "theirs" }],
    });
    // The first and the last thing on it.
    expect(
      mergeDecks(deck([slide("a")]), placed(box), deck([slide("a")]))?.slides[0],
    ).toMatchObject({
      objects: [box],
    });
    expect(mergeDecks(placed(box), deck([slide("a")]), placed(box))?.slides[0]).toMatchObject({
      objects: [],
    });
  });
  it("leaves two different new names to the people", () => {
    const [mine, theirs] = [deck([], { name: "Mine" }), deck([], { name: "Theirs" })];
    expect(mergeDecks(before, mine, theirs)).toBeUndefined();
    expect(mergeDecks(before, mine, before)?.name).toBe("Mine");
    expect(mergeDecks(before, mine, { ...theirs, name: "Mine" })?.name).toBe("Mine");
  });
});

it("undoes this person's edits only, once someone else's are in", () => {
  const before = deck([slide("a"), slide("b")]);
  const mine = deck([slide("a", { body: "Mine" }), slide("b")]);
  const theirs = deck([slide("a"), slide("b", { body: "Theirs" })]);
  const history = new DeckHistory();
  history.record(before);
  history.rebase((step) => mergeDecks(before, step, theirs));
  const undone = history.undo(mergeDecks(before, mine, theirs) as Deck);
  expect(undone?.slides[0]?.body).toBe("");
  expect(undone?.slides[1]?.body).toBe("Theirs");
  history.rebase(() => undefined);
  expect([history.canUndo, history.canRedo]).toEqual([false, false]);
});
