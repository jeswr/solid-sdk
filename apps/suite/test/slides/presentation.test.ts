// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { newSlide } from "@jeswr/solid-slides";
import { expect, it } from "vitest";
import {
  elapsedTime,
  isPresenterCommand,
  keepsKey,
  presentationStep,
  presenterChannel,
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
