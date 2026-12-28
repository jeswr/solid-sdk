// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { joinCardPhotos } from "@/apps/wallet/lib/card-photos";
import { MAX_FILE_BYTES } from "@/apps/wallet/state/offline-files";

const photo = new Blob(["image"], { type: "image/jpeg" });
const image = (width: number, height: number) => ({ width, height, close: vi.fn() });
const open = vi.fn();
const drawImage = vi.fn();
const fillRect = vi.fn();
let made: Blob | null;
let width: number;
let height: number;
let canvas: HTMLCanvasElement;
beforeEach(() => {
  made = photo;
  vi.stubGlobal("createImageBitmap", open);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
    fillRect,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    done,
    mime,
  ) {
    canvas = this;
    width = this.width;
    height = this.height;
    expect(mime).toBe("image/jpeg");
    done(made);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
it("fits the two sides above one another in one image and releases the originals", async () => {
  const front = image(4096, 2048);
  const back = image(1000, 1200);
  open.mockResolvedValueOnce(front).mockResolvedValueOnce(back);
  expect(await joinCardPhotos(photo, photo)).toBe(photo);
  expect(width).toBe(2048);
  expect(height).toBe(1024 + 1200 + 8);
  expect(fillRect).toHaveBeenCalledWith(0, 0, width, height);
  expect(drawImage).toHaveBeenNthCalledWith(1, front, 0, 0, 2048, 1024);
  expect(drawImage).toHaveBeenNthCalledWith(2, back, 524, 1032, 1000, 1200);
  expect(front.close).toHaveBeenCalledOnce();
  expect(back.close).toHaveBeenCalledOnce();
  expect(canvas.width).toBe(0);
  expect(canvas.height).toBe(0);
});
it.each([
  "front",
  "back",
  "canvas",
  "join",
  "size",
])("never hands a partial file to the saver when %s fails", async (kind) => {
  const front = image(120, 60);
  const back = image(60, 120);
  open.mockImplementationOnce(async () => {
    if (kind === "front") throw new Error("decode");
    return front;
  });
  open.mockImplementationOnce(async () => {
    if (kind === "back") throw new Error("decode");
    return back;
  });
  if (kind === "canvas")
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null);
  if (kind === "join") made = null;
  if (kind === "size")
    made = new Blob([new Uint8Array(MAX_FILE_BYTES + 1)], { type: "image/jpeg" });
  await expect(joinCardPhotos(photo, photo)).rejects.toThrow(/join these photos/);
  if (kind !== "front") expect(front.close).toHaveBeenCalledOnce();
  if (!["front", "back"].includes(kind)) expect(back.close).toHaveBeenCalledOnce();
});
