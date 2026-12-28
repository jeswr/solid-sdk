// AUTHORED-BY Claude Opus 5.6
import { type Deck, newDeck, newSlide } from "@jeswr/solid-slides";
import { expect, it } from "vitest";
import { slideChanges } from "../../src/apps/slides/lib/version-changes";

const slides = ["One", "Two", "Three"].map((title, position) => ({
  ...newSlide(),
  title,
  position,
}));
const [one, two, three] = slides as [Deck["slides"][0], Deck["slides"][0], Deck["slides"][0]];
const earlier: Deck = { ...newDeck(), name: "Talk", slides };

it("says when nothing changed, whatever order a slide's details come in", () => {
  const copy = Object.fromEntries(Object.entries(one).reverse()) as unknown as typeof one;
  const { slides: marks, summary } = slideChanges(earlier, {
    ...earlier,
    slides: [copy, two, three],
  });
  expect(summary).toBe("Nothing has changed since this version.");
  expect([...marks.values()]).toEqual(["same", "same", "same"]);
});

it("counts changed, added and deleted slides without blaming the ones that only shifted", () => {
  const { slides: marks, summary } = slideChanges(earlier, {
    ...earlier,
    slides: [
      { ...newSlide(), position: 0 },
      { ...two, title: "New", position: 1 },
      { ...three, position: 2 },
    ],
  });
  expect(summary).toBe("Since this version: 1 slide changed, 1 slide added, 1 slide deleted.");
  expect([...marks.values()]).toEqual(["gone", "changed", "same"]);
});

it("notices moved slides, a new name and a new look", () => {
  const { summary } = slideChanges(earlier, {
    ...earlier,
    name: "Speech",
    aspectRatio: "4:3",
    slides: [three, one, two],
  });
  expect(summary).toBe("Since this version: slides moved, renamed, new look.");
  expect(
    slideChanges(earlier, { ...earlier, slides: slides.map((slide) => ({ ...slide, body: "x" })) })
      .summary,
  ).toBe("Since this version: 3 slides changed.");
});
