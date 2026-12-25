// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { trackKeyboard } from "../src/shell/phone/keyboard";

const root = document.documentElement;
const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 });
let stop = () => {};
beforeEach(() => {
  vi.stubGlobal("innerHeight", 800);
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("visualViewport", viewport);
  document.body.innerHTML = "<input id=name>";
  stop = trackKeyboard();
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});
function keyboard(height: number, offsetTop = 0) {
  Object.assign(viewport, { height: 800 - height, offsetTop });
  viewport.dispatchEvent(new Event(offsetTop ? "scroll" : "resize"));
}
const inset = () => root.style.getPropertyValue("--keyboard-inset");

it("says how much of the page the keyboard covers, also once the page has moved up", () => {
  keyboard(300);
  expect(root.hasAttribute("data-phone-keyboard")).toBe(false);
  document.getElementById("name")?.focus();
  expect(root.hasAttribute("data-phone-keyboard")).toBe(true);
  expect(inset()).toBe("300px");
  keyboard(300, 120);
  expect(inset()).toBe("180px");
  keyboard(0);
  expect(root.hasAttribute("data-phone-keyboard")).toBe(false);
  expect(inset()).toBe("0px");
});

it("covers nothing where the keyboard makes the page shorter", () => {
  document.getElementById("name")?.focus();
  vi.stubGlobal("innerHeight", 500);
  keyboard(300);
  expect(root.hasAttribute("data-phone-keyboard")).toBe(true);
  expect(inset()).toBe("0px");
  stop();
  expect(inset()).toBe("");
});
