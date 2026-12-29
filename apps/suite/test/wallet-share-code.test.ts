// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { codePicture, sharePicture } from "@/apps/wallet/lib/share-code";

const saveBlob = vi.hoisted(() => vi.fn(async (_blob: Blob, _name: string) => true));
vi.mock("@/lib/native/save-file", () => ({ saveBlob }));
const context = {
  fillStyle: "",
  fillRect: vi.fn(),
  fillText: vi.fn(),
  translate: vi.fn(),
  scale: vi.fn(),
  fill: vi.fn(),
};
const picture = new Blob(["png"], { type: "image/png" });
const made = vi.fn((_width: number, _height: number): Blob | null => picture);
let getContext: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  getContext = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(context as unknown as null);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    done,
  ) {
    done(made(this.width, this.height));
  });
  vi.stubGlobal(
    "Path2D",
    class {
      constructor(readonly path: string) {}
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  for (const name of ["canShare", "share"]) Reflect.deleteProperty(navigator, name);
});

it("draws bars in whole pixels, with the name above and the number below", async () => {
  const bars = { ok: true as const, text: "A1", bars: [{ x: 11, width: 2 }], width: 100 };
  expect(await codePicture({ shape: "bars", bars }, "Gym", "A1")).toBe(picture);
  expect(context.fillText.mock.calls.map(([text]) => text)).toEqual(["Gym", "A1"]);
  expect(context.fillRect).toHaveBeenLastCalledWith(99, 0, 18, 260);
  expect(context.translate).toHaveBeenCalledWith(40, 96);
  // White paper under everything.
  const [width, height] = made.mock.calls[0] as [number, number];
  expect(context.fillRect.mock.calls[0]).toEqual([0, 0, width, height]);
});
it("draws a square code, wide enough however many dots it has, and no empty number", async () => {
  await codePicture({ shape: "matrix", path: "M4 4h1v1h-1z", width: 30, height: 30 }, "Play", "");
  expect(context.scale).toHaveBeenCalledWith(30, 30);
  expect(context.fill.mock.calls[0]?.[0]).toMatchObject({ path: "M4 4h1v1h-1z" });
  expect(context.fillText).toHaveBeenCalledOnce();
  await codePicture({ shape: "matrix", path: "", width: 600, height: 20 }, "Play", undefined);
  expect(context.scale).toHaveBeenLastCalledWith(2, 2);
  expect(made.mock.calls.at(-1)?.[0]).toBe(1280);
});
it("cuts a name that would be too small to read", async () => {
  await codePicture({ shape: "matrix", path: "", width: 30, height: 30 }, "Long ".repeat(20), "7");
  expect(context.fillText.mock.calls[0]?.[0]).toBe(`${"Long ".repeat(9)}Lo…`);
});
it("says so when the browser can't draw", async () => {
  const drawing = { shape: "matrix" as const, path: "", width: 30, height: 30 };
  made.mockReturnValueOnce(null);
  await expect(codePicture(drawing, "Play", undefined)).rejects.toThrow("empty");
  getContext.mockReturnValueOnce(null);
  await expect(codePicture(drawing, "Play", undefined)).rejects.toThrow("No canvas");
});

const sharing = (share: () => Promise<void>) =>
  Object.assign(navigator, { canShare: () => true, share: vi.fn(share) });
it("offers the picture to the device's own apps", async () => {
  const { share } = sharing(async () => {});
  expect(await sharePicture(picture, 'Gym: "A/B"')).toBe("shared");
  const [{ files }] = vi.mocked(share).mock.calls[0] as unknown as [{ files: File[] }];
  expect(files[0]?.name).toBe("Gym- -A-B-.png");
  expect(saveBlob).not.toHaveBeenCalled();
});
it("does nothing more when the person closes the choice", async () => {
  sharing(() => Promise.reject(new DOMException("", "AbortError")));
  expect(await sharePicture(picture, "Gym")).toBe("nothing");
  expect(saveBlob).not.toHaveBeenCalled();
});
it("saves the picture where it can't be shared, or the browser refuses", async () => {
  expect(await sharePicture(picture, "Gym")).toBe("saved");
  expect(saveBlob).toHaveBeenCalledWith(picture, "Gym.png");
  sharing(() => Promise.reject(new DOMException("", "NotAllowedError")));
  expect(await sharePicture(picture, "Gym")).toBe("saved");
  saveBlob.mockResolvedValueOnce(false);
  const { share } = sharing(async () => {});
  // The phone app has a way of its own, which the person can close as well.
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  expect(await sharePicture(picture, "Gym")).toBe("nothing");
  expect(share).not.toHaveBeenCalled();
});
