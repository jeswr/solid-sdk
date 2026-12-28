// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { anchorHeight } from "@/apps/docs/components/editor-anchor";

it("sits below or above a selection that leaves room", () => {
  expect(anchorHeight(100, 130, 900)).toBe(30);
  expect(anchorHeight(500, 880, 900)).toBe(380);
});

it("covers the lower part of a picture that leaves no room under or over it", () => {
  expect(anchorHeight(183, 709, 900)).toBe(337);
});

it("keeps the whole selection where the window is too low for the form anyway", () => {
  expect(anchorHeight(200, 390, 400)).toBe(190);
  expect(anchorHeight(50, 50, 900)).toBe(1);
});

it("leaves room for a picture's caption, replacement and both actions", () => {
  const top = 280;
  const bottom = 562;
  const height = 900;
  const needed = 490;
  expect(height - top - anchorHeight(top, bottom, height, needed)).toBeGreaterThanOrEqual(needed);
  expect(anchorHeight(180, 295, height, needed)).toBe(115);
});
