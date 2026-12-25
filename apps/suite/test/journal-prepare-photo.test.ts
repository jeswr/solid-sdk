// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom

import { PHOTO_MAX_BYTES } from "@jeswr/solid-journal";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { preparePhoto } from "../src/apps/journal/lib/prepare-photo";

const MB = 1024 * 1024;
const file = (type: string, size: number, name = "IMG_1.HEIC") => {
  const made = new File(["x"], name, { type, lastModified: 5 });
  Object.defineProperty(made, "size", { value: size });
  return made;
};
const close = vi.fn();
/** The size of each JPEG this browser draws, by its width. */
let drawn: (width: number) => number | null;
const widths: number[] = [];
let context: unknown;
beforeEach(() => {
  widths.length = 0;
  close.mockClear();
  drawn = () => 2 * MB;
  context = { fillRect: vi.fn(), drawImage: vi.fn() };
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width: 8000, height: 6000, close })),
  );
  const canvas = HTMLCanvasElement.prototype;
  vi.spyOn(canvas, "getContext").mockImplementation(() => context as never);
  vi.spyOn(canvas, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done) {
    widths.push(this.width);
    const size = drawn(this.width);
    const blob = new Blob(["y"], { type: "image/jpeg" });
    Object.defineProperty(blob, "size", { value: size });
    done(size === null ? null : blob);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps a photo that fits exactly as it is", async () => {
  const photo = file("image/png", 10 * MB, "a.png");
  expect(await preparePhoto(photo)).toBe(photo);
  expect(createImageBitmap).not.toHaveBeenCalled();
});

it("makes a photo that is too large smaller, and says it is a JPEG", async () => {
  const made = await preparePhoto(file("image/png", 14 * MB, "beach.day.png"));
  expect(made).toMatchObject({ name: "beach.day.jpg", type: "image/jpeg", lastModified: 5 });
  expect(widths).toEqual([4096]);
  expect(close).toHaveBeenCalledOnce();
});

it("draws a kind that only this device reads, trying smaller until it fits", async () => {
  drawn = (width) => (width > 2048 ? 11 * MB : MB);
  expect((await preparePhoto(file("image/heic", 3 * MB)))?.name).toBe("IMG_1.jpg");
  expect(widths).toEqual([4096, 3072, 2048]);
});

it("refuses what can't be read, drawn or made small enough", async () => {
  expect(await preparePhoto(file("image/jpeg", 0))).toBeUndefined();
  drawn = () => null;
  expect(await preparePhoto(file("image/heic", MB))).toBeUndefined();
  context = null;
  expect(await preparePhoto(file("image/heic", MB))).toBeUndefined();
  vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error("no"));
  expect(await preparePhoto(file("application/pdf", MB))).toBeUndefined();
});

it("refuses a GIF that is too large, rather than stop it moving", async () => {
  const gif = new File([new Uint8Array(PHOTO_MAX_BYTES + 1)], "wave.gif", { type: "image/gif" });
  expect(await preparePhoto(gif)).toBeUndefined();
});
