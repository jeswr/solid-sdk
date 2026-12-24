// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DrawingError } from "../../src/apps/slides/lib/data/drawing";
import {
  choosePicture,
  forgetPictures,
  isChosen,
  loadPicture,
  onChosen,
  PICTURE_CACHE_LIMIT,
  PICTURE_READS,
  picturePlace,
  privatePicture,
} from "../../src/apps/slides/lib/data/pictures";
import { sharedTransport } from "../../src/apps/slides/lib/data/shared-transport";
import type { PodSession } from "../../src/lib/session/pod-session";

const reads = vi.hoisted(() => ({ drawing: vi.fn(), image: vi.fn() }));
vi.mock("../../src/apps/slides/lib/data/drawing", async (original) => ({
  ...(await original<typeof import("../../src/apps/slides/lib/data/drawing")>()),
  loadSlideDrawing: reads.drawing,
}));
vi.mock("@jeswr/solid-slides", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-slides")>()),
  readSlideImage: reads.image,
}));
const signIn = (mode = "solid") =>
  ({
    mode,
    storageUrl: "https://bob.example/",
    fetch: vi.fn(),
    publicFetch: vi.fn(),
  }) as unknown as PodSession & { publicFetch: typeof fetch };
const deck = "https://alice.example/slides/plan.ttl";
beforeEach(() => {
  reads.image.mockImplementation(async () => new Blob(["x"]));
  reads.drawing.mockImplementation(async () => ({ picture: new Blob(["x"]) }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  reads.image.mockReset();
  reads.drawing.mockReset();
});

it("tells pictures in the reader's pod, beside a shared presentation, and anywhere else apart", () => {
  const session = signIn();
  const place = (kind: "image" | "drawing", url: string, from: string | undefined = deck) =>
    picturePlace(session, from, kind, url);
  expect(place("image", "https://bob.example/x.png")).toBe("own");
  expect(place("image", "https://alice.example/slides/images/x.png")).toBe("beside");
  // A drawing is kept in its own folder on the same site; an image elsewhere there is not vouched for.
  expect(place("drawing", "https://alice.example/whiteboard/b.ttl")).toBe("beside");
  expect(place("image", "https://alice.example/photos/x.png")).toBe("outside");
  expect(place("image", "https://tracker.example/x.png")).toBe("outside");
  // In your own presentation, or without one, everything outside your pod is outside.
  expect(
    place("image", "https://alice.example/slides/x.png", "https://bob.example/slides/d.ttl"),
  ).toBe("outside");
  expect(picturePlace(session, undefined, "drawing", "https://alice.example/b.ttl")).toBe(
    "outside",
  );
});
it("remembers which outside pictures the reader chose, for that session only", () => {
  const session = signIn();
  const heard = vi.fn();
  const stop = onChosen(heard);
  expect(isChosen(session, "https://a.example/1.png")).toBe(false);
  choosePicture(session, "https://a.example/1.png");
  choosePicture(session, "https://a.example/2.png");
  expect(isChosen(session, "https://a.example/1.png")).toBe(true);
  expect(isChosen(signIn(), "https://a.example/1.png")).toBe(false);
  stop();
  choosePicture(session, "https://a.example/3.png");
  expect(heard).toHaveBeenCalledTimes(2);
});
it("reads each picture once, with the reader's account only in their own pod", async () => {
  const session = signIn();
  const own = "https://bob.example/slides/a.png";
  await Promise.all([
    loadPicture(session, "own", "image", own),
    loadPicture(session, "own", "image", own),
  ]);
  expect(reads.image).toHaveBeenCalledTimes(1);
  expect(reads.image).toHaveBeenLastCalledWith(session.fetch, own);
  const outside = "https://tracker.example/x.png";
  await loadPicture(session, "outside", "image", outside);
  expect(reads.image).toHaveBeenLastCalledWith(session.publicFetch, outside);
  // Beside a shared presentation the session's own rules decide: nothing goes without consent.
  const beside = "https://alice.example/slides/b.png";
  await loadPicture(session, "beside", "image", beside);
  expect(reads.image).toHaveBeenLastCalledWith(session.fetch, beside);
});
it("tries a picture again after a failure, and forgets the oldest beyond a limit", async () => {
  const session = signIn();
  const url = (at: number) => `https://bob.example/${at}.png`;
  reads.image.mockRejectedValueOnce(new Error("offline"));
  await expect(loadPicture(session, "own", "image", url(0))).rejects.toThrow("offline");
  for (let at = 0; at <= PICTURE_CACHE_LIMIT; at++)
    await loadPicture(session, "own", "image", url(at));
  expect(reads.image).toHaveBeenCalledTimes(PICTURE_CACHE_LIMIT + 2);
  await loadPicture(session, "own", "image", url(PICTURE_CACHE_LIMIT));
  expect(reads.image).toHaveBeenCalledTimes(PICTURE_CACHE_LIMIT + 2);
  await loadPicture(session, "own", "image", url(0));
  expect(reads.image).toHaveBeenCalledTimes(PICTURE_CACHE_LIMIT + 3);
});
it("reads a few pictures at a time from each site", async () => {
  const session = signIn();
  const waiting: (() => void)[] = [];
  reads.image.mockImplementation(
    () => new Promise((resolve) => waiting.push(() => resolve(new Blob(["x"])))),
  );
  const all = Array.from({ length: PICTURE_READS + 3 }, (_, at) =>
    loadPicture(session, "beside", "image", `https://slow.example/slides/${at}.png`),
  );
  await vi.waitFor(() => expect(reads.image).toHaveBeenCalledTimes(PICTURE_READS));
  // A slow site doesn't hold up the reader's own pictures.
  const own = loadPicture(session, "own", "image", "https://bob.example/quick.png");
  await vi.waitFor(() => expect(reads.image).toHaveBeenCalledTimes(PICTURE_READS + 1));
  while (reads.image.mock.calls.length < PICTURE_READS + 4 || waiting.length) {
    for (const finish of waiting.splice(0)) finish();
    await Promise.resolve();
  }
  await Promise.all([...all, own]);
});
it("reads someone else's drawing from their site only, and none from anywhere else", async () => {
  const session = signIn();
  await loadPicture(session, "own", "drawing", "https://bob.example/b.ttl");
  expect(reads.drawing).toHaveBeenLastCalledWith(session, "https://bob.example/b.ttl");
  for (const board of ["https://alice.example/b.ttl", "https://alice.example/c.ttl"])
    await loadPicture(session, "beside", "drawing", board);
  const [first, second] = reads.drawing.mock.calls.slice(-2).map(([given]) => given);
  expect(first).toEqual({ fetch: session.fetch, storageUrl: "https://alice.example/" });
  expect(second).toBe(first);
  await expect(
    loadPicture(session, "outside", "drawing", "https://other.example/b.ttl"),
  ).rejects.toThrow("outside");
  expect(reads.drawing).toHaveBeenCalledTimes(3);
});
it("names the address a pod refused, so exactly that can be asked for", () => {
  const url = "https://alice.example/slides/a.png";
  const canvas = "https://alice.example/whiteboard/b.excalidraw";
  expect(privatePicture(new DrawingError(401, canvas), url)).toBe(canvas);
  expect(privatePicture(Object.assign(new Error("no"), { status: 401 }), url)).toBe(url);
  expect(privatePicture(new DrawingError(403, canvas), url)).toBeUndefined();
  expect(privatePicture(new Error("offline"), url)).toBeUndefined();
  expect(privatePicture("no", url)).toBeUndefined();
});
it("reads other people's pods without identifying the reader until they agree", async () => {
  const web = vi.fn(async (_input: unknown, _init?: RequestInit) => new Response());
  vi.stubGlobal("fetch", web);
  const solid = signIn();
  // The signed-in session holds back credentials itself until consent for the exact address.
  expect(sharedTransport(solid)).toBe(solid.fetch);
  const extension = signIn("extension");
  expect(sharedTransport(extension)).toBe(extension.publicFetch);
  const demo = signIn("demo");
  const read = sharedTransport(demo);
  await read("https://bea.demo.pod/slides/a.ttl");
  await read(new Request("https://bea.demo.pod/slides/a.ttl"));
  expect(demo.fetch).toHaveBeenCalledTimes(2);
  expect(web).not.toHaveBeenCalled();
  await read(new URL("https://alice.example/a.ttl"), { method: "PUT", credentials: "include" });
  expect(demo.fetch).toHaveBeenCalledTimes(2);
  expect(web.mock.calls[0]?.[1]).toEqual({
    method: "PUT",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
});
// A picture still loading when the reader agreed once stayed private: the next read joined the
// one that had been sent without their account, and was refused with it.
it("asks again after consent instead of waiting for the read that was sent without it", async () => {
  const session = signIn();
  const url = "https://alice.example/slides/a.png";
  let refuse: (error: Error) => void = () => {};
  reads.image.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        refuse = reject;
      }),
  );
  const before = loadPicture(session, "beside", "image", url);
  forgetPictures(session);
  const after = loadPicture(session, "beside", "image", url);
  refuse(Object.assign(new Error("no"), { status: 401 }));
  await expect(before).rejects.toThrow("no");
  await expect(after).resolves.toMatchObject({ picture: expect.any(Blob) });
  // The late refusal leaves the picture that did load where the next slide finds it.
  await loadPicture(session, "beside", "image", url);
  expect(reads.image).toHaveBeenCalledTimes(2);
});
