// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  cropKey,
  cropSize,
  dragCrop,
  HANDLES,
  isWhole,
  WHOLE,
} from "../../src/apps/slides/lib/crop-box";

const handle = (name: string) => HANDLES.find((entry) => entry.name === name);
const near = (crop: object) =>
  Object.fromEntries(
    Object.entries(crop).map(([side, by]) => [side, Math.round(by * 1000) / 1000]),
  );
it("moves only the sides a handle holds", () => {
  expect(near(dragCrop(WHOLE, handle("Top left corner"), 0.2, 0.1))).toEqual({
    ...WHOLE,
    left: 0.2,
    top: 0.1,
  });
  expect(near(dragCrop(WHOLE, handle("Bottom right corner"), -0.2, -0.1))).toEqual({
    ...WHOLE,
    right: 0.2,
    bottom: 0.1,
  });
  expect(near(dragCrop(WHOLE, handle("Right edge"), -0.3, -0.3))).toEqual({ ...WHOLE, right: 0.3 });
});
it("stays on the picture and always keeps some of it", () => {
  expect(dragCrop(WHOLE, handle("Left edge"), -1, 0)).toEqual(WHOLE);
  const crop = { ...WHOLE, right: 0.5 };
  expect(near(dragCrop(crop, handle("Left edge"), 2, 0))).toEqual({ ...crop, left: 0.45 });
});
it("moves the whole frame without changing its size", () => {
  const crop = { left: 0.1, right: 0.3, top: 0.2, bottom: 0.2 };
  expect(near(dragCrop(crop, undefined, 0.1, -0.1))).toEqual({
    left: 0.2,
    right: 0.2,
    top: 0.1,
    bottom: 0.3,
  });
  expect(near(dragCrop(crop, undefined, 1, -1))).toEqual({
    left: 0.4,
    right: 0,
    top: 0,
    bottom: 0.4,
  });
});
it("works from the keyboard, and says what is kept", () => {
  expect(cropKey("ArrowLeft", false)).toEqual({ x: -0.01, y: 0 });
  expect(cropKey("ArrowDown", true)).toEqual({ x: 0, y: 0.1 });
  expect(cropKey("a", false)).toBeUndefined();
  expect(isWhole(WHOLE)).toBe(true);
  expect(isWhole({ ...WHOLE, top: 0.01 })).toBe(false);
  expect(cropSize({ left: 0.1, right: 0.15, top: 0, bottom: 0.5 })).toBe(
    "Keeping 75% of the width and 50% of the height",
  );
});
