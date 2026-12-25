// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { croppedPicture } from "../../src/apps/slides/lib/import/crop";
import { PICTURE_LIMIT } from "../../src/apps/slides/lib/picture-files";
import "../drive-ui-dom";

const crop = { left: 0.25, top: 0.1, right: 0.25, bottom: 0 };
const picture = (type = "image/jpeg") => new Blob(["picture"], { type });
const read = vi.fn();
const close = vi.fn();
const drawImage = vi.fn();
const toBlob = vi.fn();
const getContext = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { createImageBitmap: read });
  read.mockResolvedValue({ width: 400, height: 200, close });
  getContext.mockReturnValue({ drawImage });
  toBlob.mockImplementation((done, type) => done(new Blob(["cut"], { type })));
  Object.assign(document.createElement("canvas").constructor.prototype, { getContext, toBlob });
});
afterEach(() => {
  vi.clearAllMocks();
  Reflect.deleteProperty(globalThis, "createImageBitmap");
});

it("cuts out the part of a picture that was shown, in the picture's own format", async () => {
  const cut = await croppedPicture(picture(), crop);
  expect(cut?.type).toBe("image/jpeg");
  const canvas = toBlob.mock.contexts[0] as HTMLCanvasElement;
  expect([canvas.width, canvas.height]).toEqual([200, 180]);
  expect(drawImage.mock.calls[0]?.slice(1)).toEqual([-100, -20]);
  expect(close).toHaveBeenCalledOnce();
});
it("leaves a picture whole where it can't be cut", async () => {
  // One frame of a moving picture would be worse than its edges.
  expect(await croppedPicture(picture("image/gif"), crop)).toBeUndefined();
  expect(await croppedPicture(picture(), { ...crop, left: 0.75 })).toBeUndefined();
  getContext.mockReturnValueOnce(null);
  expect(await croppedPicture(picture(), crop)).toBeUndefined();
  for (const made of [null, { size: PICTURE_LIMIT + 1 }]) {
    toBlob.mockImplementationOnce((done) => done(made));
    expect(await croppedPicture(picture(), crop)).toBeUndefined();
  }
  expect(close).toHaveBeenCalledTimes(4);
  read.mockRejectedValueOnce(new Error("not a picture"));
  expect(await croppedPicture(picture(), crop)).toBeUndefined();
});
