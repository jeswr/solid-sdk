// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cropSide,
  drawCrop,
  MAX_ZOOM,
  moveCrop,
  startCrop,
  zoomCrop,
} from "../src/apps/contacts/state/photo-crop";
import {
  ContactPhotos,
  PHOTO_SHOWN_BYTES,
  PHOTOS_AT_ONCE,
  PHOTOS_KEPT,
  readPicture,
} from "../src/apps/contacts/state/photos";

const jpeg = (size = 10) => {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return new Blob([bytes], { type: "image/jpeg" });
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const created: string[] = [];
const revoked: string[] = [];
beforeEach(() => {
  created.length = 0;
  revoked.length = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    const url = `blob:${created.length}`;
    created.push(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
});
afterEach(() => vi.restoreAllMocks());

/** Photos whose reads finish when the test says so. */
function held() {
  const reads = new Map<string, (blob?: Blob) => void>();
  const order: string[] = [];
  const photos = new ContactPhotos(
    (url) => {
      order.push(url);
      return new Promise((resolve) => reads.set(url, resolve));
    },
    (url) => url.startsWith("p"),
  );
  const finish = async (url: string, blob?: Blob) => {
    reads.get(url)?.(blob);
    await settle();
  };
  return { photos, order, finish };
}

describe("the photos shown beside names", () => {
  it("are read a few at a time, and not at all once they scroll away unread", async () => {
    const { photos, order, finish } = held();
    const changed = vi.fn();
    const stop = Array.from({ length: PHOTOS_AT_ONCE + 2 }, (_, index) =>
      photos.subscribe(`p${index}`, changed),
    );
    expect(order).toEqual(["p0", "p1", "p2", "p3"]);
    stop[PHOTOS_AT_ONCE]?.();
    await finish("p0", jpeg());
    expect(photos.get("p0")).toBe("blob:0");
    expect(changed).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["p0", "p1", "p2", "p3", "p5"]);
  });
  it("are read once for the visit, however often they show", async () => {
    const { photos, order, finish } = held();
    const first = photos.subscribe("p", () => {});
    const second = photos.subscribe("p", () => {});
    await finish("p", jpeg());
    first();
    second();
    photos.subscribe("p", () => {});
    expect(photos.get("p")).toBe("blob:0");
    expect(order).toEqual(["p"]);
  });
  it("are tried again when one that couldn't be read shows again", async () => {
    const { photos, order, finish } = held();
    const stop = photos.subscribe("p", () => {});
    await finish("p");
    expect(photos.get("p")).toBeUndefined();
    stop();
    photos.subscribe("p", () => {})();
    await finish("p");
    photos.subscribe("p", () => {});
    expect(order).toEqual(["p", "p", "p"]);
    const failing = new ContactPhotos(
      () => Promise.reject(new TypeError("offline")),
      () => true,
    );
    failing.subscribe("p", () => {});
    await settle();
    expect(failing.get("p")).toBeUndefined();
  });
  it("never include one on another host", () => {
    const { photos, order } = held();
    photos.subscribe("https://elsewhere.example/p.jpg", () => {})();
    expect(order).toEqual([]);
  });
  it("are limited to the most recent once they no longer show", async () => {
    const photos = new ContactPhotos(
      async () => jpeg(),
      () => true,
    );
    for (let index = 0; index <= PHOTOS_KEPT; index++) {
      const stop = photos.subscribe(`p${index}`, () => {});
      await vi.waitFor(() => expect(photos.get(`p${index}`)).toBeDefined());
      stop();
    }
    expect(revoked).toEqual(["blob:0"]);
    expect(photos.get("p0")).toBeUndefined();
    expect(photos.get("p1")).toBe("blob:1");
  });
  it("are all let go of at the end of the visit", async () => {
    const { photos, order, finish } = held();
    const stop = photos.subscribe("p1", () => {});
    photos.subscribe("p2", () => {});
    await finish("p1", jpeg());
    photos.clear();
    expect(revoked).toEqual(["blob:0"]);
    // One still being read is not published afterwards.
    await finish("p2", jpeg());
    expect(created).toEqual(["blob:0"]);
    stop();
    photos.subscribe("p1", () => {});
    expect(order).toEqual(["p1", "p2", "p1"]);
  });
  it("go by their content, and are never very large", async () => {
    const { signal } = new AbortController();
    const read = (body: BodyInit | null, init?: ResponseInit) =>
      readPicture(async () => new Response(body, init), "https://pod.example/p", signal);
    expect((await read(jpeg(), { headers: { "content-type": "text/html" } }))?.type).toBe(
      "image/jpeg",
    );
    expect(await read("<svg/>", { headers: { "content-type": "image/png" } })).toBeUndefined();
    expect(await read(null, { status: 404 })).toBeUndefined();
    const length = { headers: { "content-length": String(PHOTO_SHOWN_BYTES + 1) } };
    expect(await read(jpeg(), length)).toBeUndefined();
    expect(await read(jpeg(PHOTO_SHOWN_BYTES + 1))).toBeUndefined();
  });
});

describe("cutting a square from a picture", () => {
  const wide = { width: 400, height: 200 };
  it("starts in the middle, as large as it can be", () => {
    const crop = startCrop(wide);
    expect(crop).toEqual({ zoom: 1, x: 200, y: 100 });
    expect(cropSide(wide, crop)).toBe(200);
  });
  it("moves and zooms, and never leaves the picture", () => {
    const crop = startCrop(wide);
    expect(moveCrop(wide, crop, 0.25, 0.25)).toEqual({ zoom: 1, x: 250, y: 100 });
    expect(moveCrop(wide, crop, -9, 0).x).toBe(100);
    const near = zoomCrop(wide, crop, 2);
    expect(cropSide(wide, near)).toBe(100);
    expect(moveCrop(wide, near, 9, 9)).toEqual({ zoom: 2, x: 350, y: 150 });
    // Zooming out again from a corner brings the square back inside.
    expect(zoomCrop(wide, { zoom: 2, x: 350, y: 150 }, 1)).toEqual({ zoom: 1, x: 300, y: 100 });
    expect(zoomCrop(wide, crop, 99).zoom).toBe(MAX_ZOOM);
  });
  it("draws just that square", () => {
    const context = { fillRect: vi.fn(), drawImage: vi.fn(), fillStyle: "" };
    const image = { ...wide } as unknown as ImageBitmap;
    const canvas = { width: 80, height: 80, getContext: () => context };
    const crop = startCrop(wide);
    expect(drawCrop(canvas as unknown as HTMLCanvasElement, image, crop)).toBe(true);
    expect(context.drawImage).toHaveBeenCalledWith(image, 100, 0, 200, 200, 0, 0, 80, 80);
    const none = { getContext: () => null } as unknown as HTMLCanvasElement;
    expect(drawCrop(none, image, crop)).toBe(false);
  });
});
