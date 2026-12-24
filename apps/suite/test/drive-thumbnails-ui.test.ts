// AUTHORED-BY Claude Opus 5.6
/** Pictures in a listing: asked for while on screen, let go when not, freed with the session. */
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DriveClient, DriveItem } from "../src/apps/drive/lib/client/client";
import { act, deferred, h, mount } from "./drive-ui-dom";

vi.mock("../src/apps/drive/lib/preview/thumbnail", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  makeThumbnail: vi.fn(async (_kind: string, blob: Blob) => ({ kind: "image", blob })),
}));

import { forgetThumbnails, useThumbnail } from "../src/apps/drive/state/thumbnails";

const watchers = new Map<Element, (visible: boolean) => void>();
beforeEach(() => {
  vi.stubGlobal("createImageBitmap", vi.fn());
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(readonly notify: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(element: Element) {
        watchers.set(element, (isIntersecting) => this.notify([{ isIntersecting }]));
      }
      disconnect() {}
    },
  );
  let made = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++made}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  watchers.clear();
  vi.restoreAllMocks();
});

const photo = (n: number): DriveItem => ({
  url: `https://pod.example/drive/${n}.jpg`,
  name: `${n}.jpg`,
  kind: "file",
  contentType: "image/jpeg",
  size: 1000,
});
function Card({ client, item }: { client: DriveClient; item: DriveItem }) {
  const element = useRef<HTMLDivElement>(null);
  const view = useThumbnail(client, item, "card", element, true);
  return h("div", { ref: element, id: item.name, "data-picture": view?.kind });
}
const cards = (client: DriveClient, count: number) =>
  Array.from({ length: count }, (_, n) =>
    h(Card, { key: n, client, item: photo(n) }),
  ) as unknown as ReturnType<typeof h>;
const show = (name: string, visible: boolean) =>
  act(async () => watchers.get(document.getElementById(name) as Element)?.(visible));
const pictured = (name: string) => document.getElementById(name)?.dataset.picture;

it("a picture that scrolls away and back before its turn is still drawn", async () => {
  const gate = deferred<void>();
  const readLimited = vi.fn(async () => {
    await gate.promise;
    return new Blob(["x"], { type: "image/webp" });
  });
  const client = { readLimited } as unknown as DriveClient;
  await mount(cards(client, 5));
  // Four are read at a time, so the fifth waits.
  for (let n = 0; n < 5; n += 1) await show(`${n}.jpg`, true);
  expect(readLimited).toHaveBeenCalledTimes(4);
  await show("4.jpg", false);
  await show("4.jpg", true);
  await act(async () => gate.resolve());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(pictured("4.jpg")).toBe("image");
  });
  expect(readLimited).toHaveBeenCalledTimes(5);
  forgetThumbnails(client);
});

it("a read that failed is tried again when the picture comes back on screen", async () => {
  const readLimited = vi.fn().mockRejectedValueOnce(new Error("offline"));
  readLimited.mockResolvedValue(new Blob(["x"], { type: "image/webp" }));
  const client = { readLimited } as unknown as DriveClient;
  await mount(cards(client, 1));
  await show("0.jpg", true);
  expect(pictured("0.jpg")).toBeUndefined();
  await show("0.jpg", false);
  await show("0.jpg", true);
  expect(pictured("0.jpg")).toBe("image");
});

it("pictures are freed when their account's client goes", async () => {
  const client = {
    readLimited: vi.fn(async () => new Blob(["x"], { type: "image/webp" })),
  } as unknown as DriveClient;
  await mount(cards(client, 2));
  await show("0.jpg", true);
  await show("1.jpg", true);
  forgetThumbnails(client);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:1");
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:2");
});

it("a drawing in SVG is kept as pixels, never as the SVG itself", async () => {
  const { makeThumbnail } = await vi.importActual<
    typeof import("../src/apps/drive/lib/preview/thumbnail")
  >("../src/apps/drive/lib/preview/thumbnail");
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      naturalWidth = 24;
      naturalHeight = 12;
      async decode() {}
    },
  );
  const drawImage = vi.fn();
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage }),
    toBlob: (done: (blob: Blob) => void, type: string) => done(new Blob(["pixels"], { type })),
  };
  vi.spyOn(document, "createElement").mockReturnValue(canvas as unknown as HTMLElement);
  const made = await makeThumbnail(
    "svg",
    new Blob(["<svg><script/></svg>"], { type: "image/svg+xml" }),
    new AbortController().signal,
  );
  expect(made).toMatchObject({ kind: "image", blob: { type: "image/webp" } });
  // It is read from an address that is no page of this site.
  expect(drawImage.mock.calls[0]?.[0].src).toMatch(/^data:image\/svg\+xml;base64,/);
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  // A small drawing is drawn large.
  expect(canvas.width).toBeGreaterThan(24);
  expect(drawImage).toHaveBeenCalledOnce();
});
