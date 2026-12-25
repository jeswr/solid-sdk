// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  applyLight,
  type Corner,
  coverScale,
  drawMatrix,
  type Edit,
  editedName,
  frameSize,
  isEdited,
  lightFilter,
  MOST_PIXELS,
  mirror,
  moveCrop,
  outputSize,
  resizeCrop,
  shapeCrop,
  turnRight,
  UNEDITED,
  WHOLE,
} from "../src/apps/photos/lib/library/edit";

const PHOTO = { width: 400, height: 200 };
const change = (part: Partial<Edit>): Edit => ({ ...UNEDITED, ...part });
/** Where a pixel of the photo lands in the saved picture. */
function land(edit: Edit, x: number, y: number) {
  const [a, b, c, d, e, f] = drawMatrix(PHOTO, edit, outputSize(PHOTO, edit));
  return [a * x + c * y + e, b * x + d * y + f].map((value) => Math.round(value * 100) / 100 || 0);
}

describe("turning and mirroring", () => {
  it("puts the photo's corners where they are seen", () => {
    expect(land(UNEDITED, 0, 0)).toEqual([0, 0]);
    expect(land(UNEDITED, 400, 200)).toEqual([400, 200]);
    const right = turnRight(UNEDITED);
    expect(outputSize(PHOTO, right)).toEqual({ width: 200, height: 400 });
    expect(land(right, 0, 0)).toEqual([200, 0]);
    expect(land(right, 0, 200)).toEqual([0, 0]);
    expect(land(mirror(UNEDITED), 0, 0)).toEqual([400, 0]);
    // Turned first and mirrored then, and the other way round, are two different pictures.
    expect(land(mirror(right), 0, 0)).toEqual([0, 0]);
    expect(land(turnRight(mirror(UNEDITED)), 0, 0)).toEqual([200, 400]);
  });
  it("comes back to where it began", () => {
    const start = change({ angle: 7, crop: { left: 0.1, top: 0.2, right: 0.5, bottom: 0.9 } });
    const around = [1, 2, 3, 4].reduce(turnRight, start);
    const { crop, ...rest } = around;
    expect(rest).toEqual({ ...start, crop: undefined, ...rest });
    expect(around.turns).toBe(0);
    for (const edge of ["left", "top", "right", "bottom"] as const)
      expect(crop[edge]).toBeCloseTo(start.crop[edge]);
    expect(mirror(start).angle).toBe(-7);
    expect(mirror(mirror(start)).angle).toBe(7);
    expect(isEdited(mirror(mirror(UNEDITED)))).toBe(false);
    expect(isEdited(mirror(UNEDITED))).toBe(true);
  });
  it("keeps the same part of the photo in the crop", () => {
    const cropped = change({ crop: { left: 0, top: 0, right: 0.5, bottom: 1 } });
    // The photo's left half is the top half once it is turned to the right.
    expect(turnRight(cropped).crop).toEqual({ left: 0, top: 0, right: 1, bottom: 0.5 });
    expect(mirror(cropped).crop).toEqual({ left: 0.5, top: 0, right: 1, bottom: 1 });
    expect(land(cropped, 200, 200)).toEqual([200, 200]);
    expect(outputSize(PHOTO, cropped)).toEqual({ width: 200, height: 200 });
  });
});

describe("straightening", () => {
  it("draws the photo just large enough to leave no empty corner", () => {
    expect(coverScale(PHOTO, 0)).toBe(1);
    for (const angle of [-45, -10, 3, 30]) {
      const edit = change({ angle });
      const [a, b, c, d, e, f] = drawMatrix(PHOTO, edit, PHOTO);
      const by = a * d - b * c;
      const margins = [
        [0, 0],
        [400, 0],
        [0, 200],
        [400, 200],
      ].map(([x, y]) => {
        const [dx, dy] = [(x as number) - e, (y as number) - f];
        const [px, py] = [(d * dx - c * dy) / by, (a * dy - b * dx) / by];
        return Math.min(px, 400 - px, py, 200 - py);
      });
      const least = Math.min(...margins);
      expect(least).toBeGreaterThan(-1e-6);
      expect(least).toBeLessThan(1e-6);
    }
  });
  it("saves a square as a square, whatever a division leaves over", () => {
    // A square of a photo of 96 by 64 was once saved as 63 by 64.
    for (let width = 1; width < 400; width += 1) {
      const photo = { width, height: 64 };
      const side = Math.min(width, 64);
      const crop = shapeCrop(photo, 1);
      expect(outputSize(photo, { ...UNEDITED, crop })).toEqual({ width: side, height: side });
    }
  });
  it("saves no more pixels than the photo has there", () => {
    const { width, height } = outputSize(PHOTO, change({ angle: 10 }));
    expect(width).toBeLessThan(400);
    expect(width / height).toBeCloseTo(2, 1);
  });
});

describe("cropping", () => {
  it("makes the largest crop of a shape, near where the last one was", () => {
    expect(shapeCrop(PHOTO, 1)).toEqual({ left: 0.25, top: 0, right: 0.75, bottom: 1 });
    expect(shapeCrop(PHOTO, 4)).toEqual({ left: 0, top: 0.25, right: 1, bottom: 0.75 });
    const corner = { left: 0.9, top: 0, right: 1, bottom: 0.1 };
    expect(shapeCrop(PHOTO, 1, corner)).toEqual({ left: 0.5, top: 0, right: 1, bottom: 1 });
  });
  it("moves within the photo", () => {
    const crop = { left: 0.25, top: 0.25, right: 0.75, bottom: 0.75 };
    expect(moveCrop(crop, 0.125, -0.125)).toEqual({
      left: 0.375,
      top: 0.125,
      right: 0.875,
      bottom: 0.625,
    });
    expect(moveCrop(crop, 5, -5)).toEqual({ left: 0.5, top: 0, right: 1, bottom: 0.5 });
  });
  it.each<[Corner, number, number, object]>([
    ["top-left", 0.25, 0.5, { left: 0.25, top: 0.5, right: 1, bottom: 1 }],
    ["top-right", -0.25, 0.5, { left: 0, top: 0.5, right: 0.75, bottom: 1 }],
    ["bottom-left", 0.25, -0.5, { left: 0.25, top: 0, right: 1, bottom: 0.5 }],
    ["bottom-right", -0.25, -0.5, { left: 0, top: 0, right: 0.75, bottom: 0.5 }],
  ])("pulls the %s corner and leaves the one across from it", (corner, x, y, crop) => {
    expect(resizeCrop(WHOLE, corner, x, y, PHOTO)).toEqual(crop);
  });
  it("stays within the photo and keeps something of it", () => {
    expect(resizeCrop(WHOLE, "bottom-right", 1, 1, PHOTO)).toEqual(WHOLE);
    const least = resizeCrop(WHOLE, "top-left", 2, 2, PHOTO);
    expect(least.left).toBeCloseTo(0.95);
    expect(least.top).toBeCloseTo(0.95);
  });
  it("keeps its shape while it is pulled, as far as there is room", () => {
    const square = shapeCrop(PHOTO, 1);
    const smaller = resizeCrop(square, "bottom-right", -0.25, -0.25, PHOTO, 1);
    expect((smaller.right - smaller.left) * 400).toBeCloseTo((smaller.bottom - smaller.top) * 200);
    // One way alone is enough, as with an arrow key or a pull straight in.
    expect(resizeCrop(square, "bottom-right", -0.25, 0, PHOTO, 1)).toEqual({
      left: 0.25,
      top: 0,
      right: 0.5,
      bottom: 0.5,
    });
    expect(resizeCrop(square, "top-left", 0, 0.5, PHOTO, 1)).toEqual({
      left: 0.5,
      top: 0.5,
      right: 0.75,
      bottom: 1,
    });
    expect(shapeCrop({ width: 1023, height: 681 }, 1023 / 681)).toEqual(WHOLE);
    // Down has no more room, so it can't grow to the right either.
    expect(resizeCrop(square, "bottom-right", 0.25, 0, PHOTO, 1)).toEqual(square);
  });
  it("never makes a canvas that a phone can't hold", () => {
    const { width, height } = outputSize({ width: 12_000, height: 9_000 }, UNEDITED);
    expect(width * height).toBeLessThanOrEqual(MOST_PIXELS);
    expect(width / height).toBeCloseTo(4 / 3, 2);
    expect(
      outputSize({ width: 3, height: 3 }, change({ crop: { ...WHOLE, right: 0.05 } })),
    ).toEqual({ width: 1, height: 3 });
    expect(frameSize(PHOTO, { turns: 3 })).toEqual({ width: 200, height: 400 });
  });
});

describe("light", () => {
  const pixel = (light: Partial<Edit["light"]>, ...colour: number[]) => {
    const pixels = Uint8ClampedArray.from([...colour, 200]);
    applyLight(pixels, { ...UNEDITED.light, ...light });
    return [...pixels];
  };
  it("leaves the picture alone at nought", () => {
    expect(pixel({}, 10, 20, 30)).toEqual([10, 20, 30, 200]);
    expect(lightFilter(UNEDITED.light)).toBe("brightness(1) contrast(1) saturate(1)");
  });
  it("does what the CSS filter on the screen does", () => {
    expect(lightFilter({ brightness: 40, contrast: -20, colour: -100 })).toBe(
      "brightness(1.2) contrast(0.9) saturate(0)",
    );
    expect(pixel({ brightness: 100 }, 100, 200, 0)).toEqual([150, 255, 0, 200]);
    expect(pixel({ contrast: 100 }, 128, 0, 255)).toEqual([128, 0, 255, 200]);
    expect(pixel({ contrast: -100 }, 0, 255, 128)).toEqual([64, 191, 128, 200]);
    const [red, green, blue] = pixel({ colour: -100 }, 255, 0, 0);
    expect([red, green, blue]).toEqual([54, 54, 54]);
  });
});

it("names the copy after the photo", () => {
  expect(editedName("Beach.jpg", "image/jpeg")).toBe("Beach (edited).jpg");
  expect(editedName("Beach.heic", "image/heic")).toBe("Beach (edited).jpg");
  expect(editedName("Plan.PNG", "image/png")).toBe("Plan (edited).png");
  expect(editedName("Cat on the bed", "image/webp")).toBe("Cat on the bed (edited)");
  expect(editedName("Beach (edited).jpg", "image/jpeg")).toBe("Beach (edited).jpg");
});
