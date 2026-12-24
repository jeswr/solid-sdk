// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { LONGEST_SIDE, pixelsOf, pixelsOfPhoto } from "@/apps/wallet/lib/code-picture";

const context = {
  fillStyle: "",
  fillRect: vi.fn(),
  drawImage: vi.fn(),
  getImageData: vi.fn((_x: number, _y: number, width: number, height: number) => ({
    width,
    height,
  })),
};
const getContext = vi
  .spyOn(HTMLCanvasElement.prototype, "getContext")
  .mockReturnValue(context as unknown as null);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("scales a large photo down and leaves a small one alone", () => {
  const source = {} as CanvasImageSource;
  expect(pixelsOf(source, 300, 200)).toEqual({ width: 300, height: 200 });
  expect(pixelsOf(source, LONGEST_SIDE * 2, 1000)).toEqual({ width: LONGEST_SIDE, height: 500 });
  expect(pixelsOf(source, 1000, 1, 100)).toEqual({ width: 100, height: 1 });
  // Paper behind a see-through screenshot, before the picture.
  expect(context.fillStyle).toBe("white");
  expect(context.fillRect.mock.invocationCallOrder[0]).toBeLessThan(
    context.drawImage.mock.invocationCallOrder[0] as number,
  );
});
it("frees the photo once its pixels are read", async () => {
  const picture = { width: 30, height: 20, close: vi.fn() };
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => picture),
  );
  expect(await pixelsOfPhoto(new Blob())).toEqual({ width: 30, height: 20 });
  expect(picture.close).toHaveBeenCalledOnce();
  getContext.mockReturnValueOnce(null);
  await expect(pixelsOfPhoto(new Blob())).rejects.toThrow("No canvas");
  expect(picture.close).toHaveBeenCalledTimes(2);
});
