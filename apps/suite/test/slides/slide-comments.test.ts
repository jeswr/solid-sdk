// AUTHORED-BY Claude Opus 5.6
import type { CommentThread } from "@jeswr/solid-docs/comments";
import { type Deck, newDeck, newSlide } from "@jeswr/solid-slides";
import { expect, it } from "vitest";
import {
  commentedSlide,
  openComments,
  slideAnchor,
  threadsBySlide,
} from "../../src/apps/slides/lib/slide-comments";

const deck: Deck = {
  ...newDeck(),
  slides: [
    { ...newSlide("a"), title: "Why \n now", position: 0 },
    { ...newSlide("b"), title: " ", position: 1 },
  ],
};
const [first, second] = deck.slides as [Deck["slides"][0], Deck["slides"][0]];
const thread = (url: string, slide?: string, resolved = false): CommentThread => ({
  root: {
    url,
    etag: null,
    text: "?",
    creator: "https://a.example/#me",
    created: "2026-12-24T10:00:00.000Z",
    target: "https://a.example/deck.ttl",
    kind: "root",
    resolved,
    ...(slide
      ? { anchor: { exact: "Old title", prefix: "", suffix: "", start: slide, end: slide } }
      : {}),
  },
  replies: [],
});

it("remembers the slide by its id, and its title for when it is gone", () => {
  expect(slideAnchor(first)).toMatchObject({ exact: "Why now", start: "a", end: "a" });
  expect(slideAnchor(second).exact).toBe("Untitled");
});

it("puts conversations in slide order under the slide's present name", () => {
  const list = [thread("gone", "x"), thread("two", "b"), thread("odd"), thread("one", "a")];
  const ordered = threadsBySlide(deck, list);
  expect(ordered.map(({ root }) => [root.url, root.anchor?.exact])).toEqual([
    ["one", "Slide 1: Why now"],
    ["two", "Slide 2: Untitled"],
    ["gone", "Old title"],
    ["odd", undefined],
  ]);
  expect(ordered.map(({ root }) => commentedSlide(deck, root)?.id)).toEqual([
    "a",
    "b",
    undefined,
    undefined,
  ]);
});

it("counts what is still open on each slide", () => {
  const counts = openComments([
    thread("1", "a"),
    thread("2", "a"),
    thread("3", "a", true),
    thread("4", "b", true),
    thread("5"),
  ]);
  expect([...counts]).toEqual([["a", 2]]);
});
