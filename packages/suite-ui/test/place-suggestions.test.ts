// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { placeSuggestions } from "../src/sharing/place-suggestions.js";

afterEach(() => vi.unstubAllGlobals());

function place({ top, content, screen }: { top: number; content: number; screen: number }) {
  vi.stubGlobal("visualViewport", { offsetTop: 0, height: screen });
  const row = document.createElement("div");
  const field = row.appendChild(document.createElement("input"));
  const list = document.createElement("div");
  row.getBoundingClientRect = () => ({ left: 16, width: 343 }) as DOMRect;
  field.getBoundingClientRect = () => ({ top, bottom: top + 44 }) as DOMRect;
  Object.defineProperty(list, "scrollHeight", { value: content });
  Object.defineProperty(list, "offsetHeight", {
    get: () => Math.min(content, Number.parseFloat(list.style.maxHeight)),
  });
  placeSuggestions(list, field);
  const { left, width, top: y, maxHeight } = list.style;
  return { left, width, top: y, maxHeight };
}

it("opens below the field, as wide as its row and no taller than a few people", () => {
  expect(place({ top: 100, content: 900, screen: 800 })).toEqual({
    left: "16px",
    width: "343px",
    top: "148px",
    maxHeight: "264px",
  });
});

it("opens above, against the field, when an on-screen keyboard leaves no room below", () => {
  expect(place({ top: 300, content: 120, screen: 380 })).toMatchObject({
    top: "176px",
    maxHeight: "264px",
  });
});

it("stays below and shrinks when there is less room above", () => {
  expect(place({ top: 60, content: 900, screen: 300 })).toMatchObject({
    top: "108px",
    maxHeight: "184px",
  });
});
