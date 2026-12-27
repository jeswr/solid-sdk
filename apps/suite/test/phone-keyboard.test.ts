// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { trackKeyboard, watchKeyboardFields } from "../src/shell/phone/keyboard";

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

it("keeps a panned overlay in place between losing focus and the button click", () => {
  const action = document.body.appendChild(document.createElement("button"));
  document.getElementById("name")?.focus();
  keyboard(420, 120);
  action.focus();
  expect(root.hasAttribute("data-phone-keyboard")).toBe(true);
  expect(inset()).toBe("300px");
  expect(root.style.getPropertyValue("--keyboard-offset")).toBe("120px");
  keyboard(0);
  expect(root.hasAttribute("data-phone-keyboard")).toBe(false);
  expect(inset()).toBe("0px");
  expect(root.style.getPropertyValue("--keyboard-offset")).toBe("0px");
});

it("follows typed fields without ResizeObserver, except during zoom and after closing", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  const form = document.createElement("form");
  expect(watchKeyboardFields(null)).toBeUndefined();
  expect(watchKeyboardFields(form)).toBeUndefined();
  const dialog = document.body.appendChild(document.createElement("div"));
  dialog.dataset.slot = "dialog-content";
  dialog.append(form);
  const input = form.appendChild(document.createElement("textarea"));
  const button = form.appendChild(document.createElement("button"));
  input.scrollIntoView = vi.fn();
  button.scrollIntoView = vi.fn();
  const disconnect = watchKeyboardFields(form);
  document.getElementById("name")?.focus();
  keyboard(400);
  input.focus();
  expect(input.scrollIntoView).toHaveBeenCalledOnce();
  button.focus();
  expect(button.scrollIntoView).not.toHaveBeenCalled();
  Object.assign(viewport, { scale: 2 });
  input.focus();
  expect(input.scrollIntoView).toHaveBeenCalledOnce();
  Object.assign(viewport, { scale: 1 });
  disconnect?.();
  button.focus();
  input.focus();
  expect(input.scrollIntoView).toHaveBeenCalledOnce();
});
