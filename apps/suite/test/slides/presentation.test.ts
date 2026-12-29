// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { newSlide } from "@jeswr/solid-slides";
import { expect, it } from "vitest";
import {
  elapsedTime,
  isPresenterCommand,
  keepsKey,
  laserAt,
  placeOf,
  presentationStep,
  presenterChannel,
  presentingKey,
  readLaser,
  slideNumberKeys,
  startingSlide,
  swipeStep,
  visibleSlides,
} from "../../src/apps/slides/state/presentation";
import "../drive-ui-dom";

it("maps presenter keys and clamps every boundary", () => {
  for (const key of ["ArrowRight", "ArrowDown", " ", "Enter", "PageDown"]) {
    expect(presentationStep(key, 0, 3)).toBe(1);
    expect(presentationStep(key, 2, 3)).toBe(2);
  }
  for (const key of ["ArrowLeft", "ArrowUp", "Backspace", "PageUp"]) {
    expect(presentationStep(key, 2, 3)).toBe(1);
    expect(presentationStep(key, 0, 3)).toBe(0);
  }
  expect(presentationStep("Home", 2, 3)).toBe(0);
  expect(presentationStep("End", 0, 3)).toBe(2);
  expect(presentationStep("End", 0, 0)).toBe(0);
  expect(presentationStep("Escape", 0, 0)).toBe("exit");
  expect(presentationStep("x", 0, 3)).toBeUndefined();
  for (const key of ["b", "B", "."]) expect(presentationStep(key, 1, 3)).toBe("black");
  expect(isPresenterCommand({ key: "ArrowRight" })).toBe(true);
  for (const value of [null, 1, "hello", {}, { key: 3 }, { key: "x" }])
    expect(isPresenterCommand(value)).toBe(false);
});
it("skips hidden slides and formats a non-negative timer", () => {
  expect(
    visibleSlides([{ ...newSlide("hidden"), hidden: true }, newSlide("shown")]).map((s) => s.id),
  ).toEqual(["shown"]);
  expect(elapsedTime(1000, 0)).toBe("0:00");
  expect(elapsedTime(0, 125999)).toBe("2:05");
});
it("reads the presenter channel only from a presenter window's query", () => {
  expect(presenterChannel("?presenter=abc")).toBe("abc");
  expect(presenterChannel("?presenter=")).toBeNull();
  expect(presenterChannel("")).toBeNull();
});
it("leaves Space to focused controls and typing keys to text fields", () => {
  document.body.innerHTML =
    '<button id="b">Go</button><a id="a" href="#x">Link</a><input id="i"><div id="d" tabindex="-1"><span id="s"></span></div><div role="button" id="r"></div><div contenteditable="true" id="c"></div>';
  const at = (id: string) => document.getElementById(id);
  for (const id of ["b", "a", "i", "r", "c"]) expect(keepsKey(" ", at(id))).toBe(true);
  expect(keepsKey(" ", at("s"))).toBe(false);
  expect(keepsKey(" ", at("d"))).toBe(false);
  expect(keepsKey("ArrowRight", at("b"))).toBe(false);
  expect(keepsKey("Enter", at("b"))).toBe(true);
  expect(keepsKey("Enter", at("d"))).toBe(false);
  expect(keepsKey("ArrowRight", at("i"))).toBe(true);
  expect(keepsKey("Home", at("c"))).toBe(true);
  expect(keepsKey(" ", null)).toBe(false);
  expect(keepsKey(" ", window)).toBe(false);
  document.body.innerHTML = "";
});
it("starts at the slide being edited, or the next one that is shown", () => {
  const slides = ["a", "b", "c"].map((id) => ({ ...newSlide(id), hidden: id === "b" }));
  expect(startingSlide(slides, "a")).toBe(0);
  expect(startingSlide(slides, "b")).toBe(1);
  expect(startingSlide(slides, "c")).toBe(1);
  expect(startingSlide(slides, undefined)).toBe(0);
  expect(startingSlide(slides.slice(0, 2), "b")).toBe(0);
  expect(startingSlide([], "a")).toBe(0);
});
it("turns the page on a sideways swipe only", () => {
  expect(swipeStep(-80, 10)).toBe("ArrowRight");
  expect(swipeStep(80, 10)).toBe("ArrowLeft");
  expect(swipeStep(20, 0)).toBeUndefined();
  expect(swipeStep(60, 60)).toBeUndefined();
});
it("goes to a slide by its number, and stays within the presentation", () => {
  expect(presentationStep("#3", 0, 5)).toBe(2);
  expect(presentationStep("#99", 0, 5)).toBe(4);
  expect(presentationStep("#0", 3, 5)).toBe(0);
  expect(presentationStep("#", 3, 5)).toBeUndefined();
  expect(isPresenterCommand({ key: "#4" })).toBe(true);
  const numbered = slideNumberKeys();
  expect(["1", "2", "Enter"].map(numbered)).toEqual([undefined, undefined, "#12"]);
  expect(["Shift", "1", "Shift", "2", "Enter"].map(numbered).at(-1)).toBe("#12");
  // Enter alone still moves on, and any other key forgets the number.
  expect(numbered("Enter")).toBe("Enter");
  expect(["4", "ArrowRight", "Enter"].map(numbered)).toEqual([undefined, "ArrowRight", "Enter"]);
});
it("stays on the same slide while someone else adds, moves or deletes others", () => {
  const slides = (ids: string) => [...ids].map((id) => ({ id }));
  const at = { id: "c", order: [..."abcd"] };
  // Its place used to be remembered as a number only, so the audience saw another slide.
  expect(placeOf(slides("bcd"), at)).toBe(1);
  expect(placeOf(slides("xabcd"), at)).toBe(3);
  expect(placeOf(slides("abd"), at)).toBe(2);
  expect(placeOf(slides("ab"), at)).toBe(1);
  // The next one is c or d, whatever went before it at the same time.
  expect(placeOf(slides("d"), at)).toBe(0);
  expect(placeOf(slides("cd"), { ...at, id: "b" })).toBe(0);
  expect(placeOf(slides("xy"), at)).toBe(0);
  expect(placeOf(slides("ab"), { id: undefined, order: [] })).toBe(0);
  expect(placeOf([], at)).toBe(0);
});
it("goes to a typed slide number even when a button has the focus", () => {
  document.body.innerHTML = '<button id="b">Next</button><input id="i">';
  const target = document.getElementById("b");
  const numbered = slideNumberKeys();
  const press = (key: string, at: Element | null) => presentingKey(numbered, { key, target: at });
  // The button's own Enter used to win, so "3, Enter" went to the next slide.
  expect(["3", "Enter"].map((key) => press(key, target))).toEqual([undefined, "#3"]);
  // Without a number, Enter and Space press the button.
  expect(["Enter", " ", "ArrowRight"].map((key) => press(key, target))).toEqual([
    undefined,
    undefined,
    "ArrowRight",
  ]);
  // What is typed into a field is not a slide's number.
  press("7", document.getElementById("i"));
  expect(press("Enter", null)).toBe("Enter");
  document.body.innerHTML = "";
});
it("follows the pointer on the slide, and hides the laser beside it", () => {
  const slide = { left: 100, top: 50, width: 400, height: 200 };
  expect(laserAt(slide, { clientX: 200, clientY: 150 })).toEqual({ x: 0.25, y: 0.5 });
  expect(laserAt(slide, { clientX: 90, clientY: 150 })).toBeNull();
  expect(laserAt(slide, { clientX: 200, clientY: 251 })).toBeNull();
});
it("takes a laser position from presenter view, and nothing else", () => {
  expect(readLaser({ laser: { x: 0.2, y: 1 } })).toEqual({ x: 0.2, y: 1 });
  expect(readLaser({ laser: null })).toBeNull();
  for (const laser of [{ x: 2, y: 0 }, { x: "0", y: 0 }, { x: 0 }, "here"])
    expect(readLaser({ laser })).toBeNull();
  for (const other of [undefined, null, "ended", { key: "b" }])
    expect(readLaser(other)).toBeUndefined();
});
