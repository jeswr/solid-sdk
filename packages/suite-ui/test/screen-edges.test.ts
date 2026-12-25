// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { screenEdges, underSystemBars } from "../src/lib/screen-edges.js";

afterEach(() => {
  document.documentElement.removeAttribute("style");
  window.dispatchEvent(new Event("resize"));
  vi.unstubAllGlobals();
});

it("keeps menus off the system bars, and measures again once the screen turns", () => {
  expect(screenEdges()).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });
  expect(underSystemBars()).toBe(false);
  document.documentElement.style.setProperty("--phone-top", "44px");
  document.documentElement.style.setProperty("--phone-bottom", "34px");
  const before = screenEdges();
  expect(before).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });
  expect(screenEdges()).toBe(before);
  window.dispatchEvent(new Event("resize"));
  expect(screenEdges()).toEqual({ top: 52, right: 8, bottom: 42, left: 8 });
  expect(underSystemBars()).toBe(true);
});

it("needs no window", () => {
  vi.stubGlobal("window", undefined);
  expect(screenEdges()).toBe(8);
  expect(underSystemBars()).toBe(false);
  vi.unstubAllGlobals();
});
