// AUTHORED-BY Claude Opus 5.6
import {
  type Deck,
  newDeck,
  newSlide,
  renderSlideMarkdown,
  type Slide,
  type SlideObject,
} from "@jeswr/solid-slides";
import { expect, it, vi } from "vitest";
import { SlideCanvas } from "../../src/apps/slides/components/slide-canvas";
import {
  entranceOf,
  lastClick,
  lastObjectClick,
  markPoints,
  pointsOf,
} from "../../src/apps/slides/lib/reveal";
import {
  readShown,
  revealStep,
  type Showing,
  showNext,
} from "../../src/apps/slides/state/presentation";
import { h, mount } from "../drive-ui-dom";

vi.stubGlobal("matchMedia", () => ({ matches: false }));
const object = (id: string, more: Partial<SlideObject> = {}): SlideObject => ({
  id,
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  text: id,
  ...more,
});
const slide = (id: string, more: Partial<Slide> = {}): Slide => ({
  ...newSlide(id),
  layout: "title-and-body",
  title: id,
  ...more,
});
const TABLE = "| a | b |\n| --- | --- |\n| 1 | 2 |";

it("knows how an object comes in, and that a way it has never heard of just appears", () => {
  expect(entranceOf(object("a"))).toBeUndefined();
  expect(entranceOf(object("a", { entrance: "fade" }))).toBeUndefined();
  expect(entranceOf(object("a", { entranceClick: 0 }))).toBe("appear");
  expect(entranceOf(object("a", { entranceClick: 1, entrance: "grow" }))).toBe("grow");
  expect(entranceOf(object("a", { entranceClick: 1, entrance: "toString" }))).toBe("appear");
  expect(lastObjectClick({})).toBe(0);
  expect(lastObjectClick({ objects: [object("a", { entranceClick: 3 }), object("b")] })).toBe(3);
});
it.each([
  ["nothing", "", 0],
  ["a paragraph", "One", 1],
  ["list items, with what is under them", "- One\n  - Under it\n- Two\n\n  More", 2],
  ["numbers and quotes", "1. One\n2. Two\n\n> Said\n>\n> - so\n\n---\n\n```\n- code\n```", 5],
  ["a table between other text", `Before\n\n${TABLE}\n\n- After`, 3],
  ["words outside any block", "#### Small\n\nText\n\n<div>*a* <b>b</b> c</div>\n\n- Item", 4],
  ["a line break in a paragraph", "One  \ntwo **three**", 1],
])("counts the points of %s", (_, markdown, points) => {
  expect(pointsOf(markdown)).toBe(points);
});
it("marks points without changing the words", () => {
  const mark = (html: string) => markPoints(html, (point) => ` data-p="${point}"`).html;
  expect(mark('<ol start="3">\n<li>a<ul><li>b</li></ul></li>\n<li>c</li>\n</ol><hr />')).toBe(
    '<ol start="3">\n<li data-p="1">a<ul><li>b</li></ul></li>\n<li data-p="2">c</li>\n</ol><hr data-p="3" />',
  );
  expect(mark("Loose <em>words</em><br /> here\n<p>Then</p>")).toBe(
    '<span data-p="1">Loose <em>words</em><br /> here\n</span><p data-p="2">Then</p>',
  );
  expect(mark("<strong>Last</strong> words")).toBe(
    '<span data-p="1"><strong>Last</strong> words</span>',
  );
  const tricky = renderSlideMarkdown('- [a](https://a.example "x > y")\n- 1 < 2 > 0');
  expect(markPoints(tricky, () => "")).toEqual({ html: tricky, points: 2 });
});
it("finds a slide's last click from its objects, and its points where they are shown", () => {
  const objects = [object("a", { entranceClick: 2 })];
  const body = "- One\n- Two\n- Three";
  expect(lastClick(slide("a", { body }))).toBe(0);
  expect(lastClick(slide("a", { body, objects }))).toBe(2);
  expect(lastClick(slide("a", { body, objects, pointByPoint: true }))).toBe(3);
  const two = { body, secondBody: "Four", pointByPoint: true };
  expect(lastClick(slide("a", { ...two, layout: "two-column" }))).toBe(4);
  expect(lastClick(slide("a", two))).toBe(3);
  expect(lastClick(slide("a", { ...two, layout: "blank" }))).toBe(0);
  const empty: Slide = { id: "a", position: 0, layout: "two-column", pointByPoint: true };
  expect(lastClick(empty)).toBe(0);
});
it("goes through the clicks of a slide and then to the next, and back the same way", () => {
  const slides = [slide("a", { body: "- One\n- Two", pointByPoint: true }), slide("b")];
  const step = (key: string, index: number, click: number) =>
    revealStep(key, { index, click }, slides);
  expect(step("ArrowRight", 0, 0)).toEqual({ index: 0, click: 1 });
  expect(step(" ", 0, 1)).toEqual({ index: 0, click: 2 });
  expect(step("PageDown", 0, 2)).toEqual({ index: 1, click: 0 });
  expect(step("ArrowRight", 1, 0)).toEqual({ index: 1, click: 0 });
  // An earlier slide is found complete, and then taken apart.
  expect(step("ArrowLeft", 1, 0)).toEqual({ index: 0, click: 2 });
  expect(step("Backspace", 0, 2)).toEqual({ index: 0, click: 1 });
  expect(step("ArrowLeft", 0, 0)).toEqual({ index: 0, click: 0 });
  for (const key of ["Home", "#1"]) expect(step(key, 0, 2)).toEqual({ index: 0, click: 0 });
  expect(step("End", 0, 1)).toEqual({ index: 1, click: 0 });
  expect(step("Escape", 0, 1)).toBe("exit");
  expect(step("b", 0, 1)).toBe("black");
  expect(step("x", 0, 1)).toBeUndefined();
  expect(revealStep("ArrowRight", { index: 0, click: 0 }, [])).toEqual({ index: 0, click: 0 });
});
it("each press shows or hides a point or a set of objects, even with gaps", () => {
  const objects = [
    object("late", { entranceClick: Number.MAX_SAFE_INTEGER }),
    object("earlier", { entranceClick: 5 }),
    object("together", { entranceClick: 5 }),
    object("start", { entranceClick: 0 }),
    object("always"),
  ];
  const slides = [
    slide("a", { objects, pointByPoint: true, body: "- One\n- Two" }),
    slide("b", { objects }),
  ];
  const places = [
    { index: 0, click: 0 },
    { index: 0, click: 1 },
    { index: 0, click: 2 },
    { index: 0, click: 5 },
    { index: 0, click: Number.MAX_SAFE_INTEGER },
    { index: 1, click: 0 },
    { index: 1, click: 5 },
    { index: 1, click: Number.MAX_SAFE_INTEGER },
  ];
  for (const [at, place] of places.entries()) {
    expect(revealStep(" ", place, slides)).toEqual(places[at + 1] ?? place);
    expect(revealStep("ArrowLeft", place, slides)).toEqual(places[at - 1] ?? place);
  }
});
it("plays only what going forward brings", () => {
  const at = (id: string, index: number, click: number, black = false) => ({
    id,
    index,
    click,
    black,
  });
  const from = (arriving = false): Showing => ({ ...at("b", 1, 1), arriving });
  const plays = (now: ReturnType<typeof at>, before = from()) => showNext(before, now).arriving;
  expect(plays(at("b", 1, 2))).toBe(true);
  expect(plays(at("b", 1, 0), from(true))).toBe(false);
  // The same place as before: what was playing goes on, unless the screen went black.
  expect(plays(at("b", 1, 1), from(true))).toBe(true);
  expect(plays(at("b", 2, 1))).toBe(false);
  expect(plays(at("b", 1, 1, true), from(true))).toBe(false);
  expect(plays(at("c", 2, 0))).toBe(true);
  expect(plays(at("a", 0, 0))).toBe(false);
  expect(plays(at("a", 0, 2))).toBe(false);
});
it("reads what presenter view is told, with the click, and nothing else", () => {
  const deck: Deck = {
    ...newDeck("Deck", new Date(0)),
    slides: [slide("a", { pointByPoint: true, objects: [object("o", { entranceClick: 2 })] })],
  };
  const shown = { deck, url: "https://pod.example/a.ttl", index: 0, click: 2, started: 5 };
  const read = (more: object = {}) => readShown(JSON.stringify({ ...shown, ...more }));
  expect(read()).toMatchObject({ index: 0, click: 2, started: 5, black: false });
  expect(read()?.url).toBe(shown.url);
  expect(lastClick(read()?.deck.slides[0] as Slide)).toBe(2);
  expect(read({ black: true, url: "javascript:1" })).toMatchObject({ black: true, url: "" });
  for (const click of [undefined, null, -1, 1.5, "1"]) expect(read({ click })).toBeUndefined();
  expect(read({ index: -1 })).toBeUndefined();
  expect(read({ started: "now" })).toBeUndefined();
  expect(read({ deck: {} })).toBeUndefined();
  expect(readShown("not JSON")).toBeUndefined();
});
it("draws a slide as it is at a click, and complete without one", async () => {
  const deck = newDeck("Deck", new Date(0));
  const shown = slide("a", {
    layout: "two-column",
    body: `One\n\n${TABLE}`,
    secondBody: "- Three\n- Four",
    pointByPoint: true,
    objects: [
      object("start"),
      object("opening", { entranceClick: 0 }),
      object("second", { entranceClick: 2, entrance: "rise", behindText: true }),
      object("third", { entranceClick: 3, entrance: "grow" }),
    ],
  });
  const draw = (more: object) => h(SlideCanvas, { slide: shown, deck, ...more });
  const view = await mount(draw({}));
  const words = (selector: string) =>
    [...view.host.querySelectorAll(selector)].map((element) => element.textContent?.trim());
  const waiting = () => words("[data-waiting]");
  expect(waiting()).toEqual([]);
  await view.render(draw({ click: 0, arriving: true }));
  expect(waiting()).toEqual(["second", "One", "ab12", "Three", "Four", "third"]);
  expect(words('[data-enter="appear"]')).toEqual(["opening"]);
  await view.render(draw({ click: 2, arriving: true }));
  expect(waiting()).toEqual(["Three", "Four", "third"]);
  expect(words('[data-enter="rise"]')).toEqual(["second"]);
  expect(words('[data-enter="fade"]')).toEqual(["ab12"]);
  // Going back to the same click plays nothing.
  await view.render(draw({ click: 2 }));
  expect(words("[data-enter]")).toEqual([]);
  await view.render(draw({ click: 4, arriving: true }));
  expect(waiting()).toEqual([]);
  expect(words('[data-enter="fade"]')).toEqual(["Four"]);
});
