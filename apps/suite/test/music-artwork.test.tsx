// AUTHORED-BY Codex GPT-6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before importing browser components.
import { act, deferred, h, mount } from "./drive-ui-dom";
import { afterEach, expect, it, vi } from "vitest";
import { Artwork } from "../src/apps/music/components/artwork";
const state = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../src/apps/music/state/music-context", () => ({ useMusic: () => ({}) }));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session }),
}));
const session = { storageUrl: "https://artwork.test/", fetch: state.fetch };
afterEach(() => vi.restoreAllMocks());
it("shares one authenticated cover URL across album rows and revokes after the last unmount", async () => {
  const response = deferred<Response>();
  state.fetch.mockReturnValue(response.promise);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:shared-cover");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const rows = (count: number) =>
    h(
      "div",
      {},
      ...Array.from({ length: count }, (_, i) =>
        h(Artwork, { key: i, name: "Album", image: "https://artwork.test/cover.png" }),
      ),
    );
  const view = await mount(rows(30));
  expect(state.fetch).toHaveBeenCalledTimes(1);
  await act(async () =>
    response.resolve(new Response("cover", { headers: { "Content-Type": "image/png" } })),
  );
  expect(view.host.querySelectorAll('img[src="blob:shared-cover"]')).toHaveLength(30);
  await view.render(rows(1));
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  await view.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:shared-cover");
});

it("cancels the last pending cover and revokes a late object URL", async () => {
  const { acquireCoverUrl } = await import("../src/apps/music/lib/browser/object-url");
  const response = deferred<Response>();
  const fetch = vi.fn(() => response.promise);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:late-cover");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const cover = acquireCoverUrl(fetch, session.storageUrl, "https://artwork.test/late.png");
  const shared = acquireCoverUrl(fetch, session.storageUrl, "https://artwork.test/late.png");
  cover.release();
  cover.release();
  expect(fetch.mock.calls).toHaveLength(1);
  shared.release();
  response.resolve(new Response("cover", { headers: { "content-type": "image/png" } }));
  await cover.promise;
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:late-cover");
});
it("does not share cover bytes between authenticated sessions and releases failed requests", async () => {
  const { acquireCoverUrl } = await import("../src/apps/music/lib/browser/object-url");
  const denied = vi.fn(async () => new Response(null, { status: 403 }));
  const other = vi.fn(
    async () => new Response("other cover", { headers: { "content-type": "image/png" } }),
  );
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:other-cover");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const first = acquireCoverUrl(denied, session.storageUrl, "https://artwork.test/cover.png");
  const second = acquireCoverUrl(other, session.storageUrl, "https://artwork.test/cover.png");
  await expect(first.promise).rejects.toThrow("File unavailable");
  expect(await second.promise).toBe("blob:other-cover");
  first.release();
  second.release();
  expect(denied).toHaveBeenCalledOnce();
  expect(other).toHaveBeenCalledOnce();
});

it("draws a cover in pixels for the lock screen, or says that it could not", async () => {
  const { pixelCover } = await import("../src/apps/music/lib/browser/object-url");
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      decode = async () => {};
    },
  );
  const drawImage = vi.fn();
  const canvas = vi.mocked(window.HTMLCanvasElement.prototype);
  vi.spyOn(canvas, "getContext").mockReturnValue({ drawImage } as never);
  let drawn: Blob | null = new Blob(["pixels"], { type: "image/png" });
  vi.spyOn(canvas, "toBlob").mockImplementation((done) => done(drawn));
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pixels");
  expect(await pixelCover("data:image/svg+xml,x", 64)).toBe("blob:pixels");
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 64, 64);
  drawn = null;
  await expect(pixelCover("data:image/svg+xml,x")).rejects.toThrow("could not be drawn");
});

it("makes a square cover of a chosen picture, no larger than one needs to be", async () => {
  const { coverPicture } = await import("../src/apps/music/lib/browser/object-url");
  const size = { naturalWidth: 3000, naturalHeight: 2000 };
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      naturalWidth = size.naturalWidth;
      naturalHeight = size.naturalHeight;
      decode = async () => {};
    },
  );
  const context = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
  const canvas = vi.mocked(window.HTMLCanvasElement.prototype);
  const getContext = vi.spyOn(canvas, "getContext").mockReturnValue(context as never);
  let drawn: Blob | null = new Blob(["cover"], { type: "image/jpeg" });
  vi.spyOn(canvas, "toBlob").mockImplementation((done) => done(drawn));
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:chosen");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const picture = new Blob(["picture"], { type: "image/png" });
  expect(await coverPicture(picture)).toBe(drawn);
  // The middle of it, on white, because a JPEG has no transparency.
  expect(context.fillStyle).toBe("white");
  expect(context.drawImage.mock.calls[0]?.slice(1)).toEqual([500, 0, 2000, 2000, 0, 0, 1000, 1000]);
  Object.assign(size, { naturalWidth: 300, naturalHeight: 400 });
  await coverPicture(picture);
  expect(context.drawImage.mock.calls[1]?.slice(1)).toEqual([0, 50, 300, 300, 0, 0, 300, 300]);

  drawn = null;
  await expect(coverPicture(picture)).rejects.toThrow("could not be drawn");
  getContext.mockReturnValue(null);
  await expect(coverPicture(picture)).rejects.toThrow("could not be drawn");
  getContext.mockReturnValue(context as never);
  Object.assign(size, { naturalWidth: 0, naturalHeight: 0 });
  await expect(coverPicture(picture)).rejects.toThrow("could not be drawn");
  expect(revoke.mock.calls).toEqual(Array.from({ length: 5 }, () => ["blob:chosen"]));
  vi.unstubAllGlobals();
});
