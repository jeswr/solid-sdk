// AUTHORED-BY Claude Opus 5.6
import { type DeckRepository, newDeck, newSlide } from "@jeswr/solid-slides";
import { beforeEach, expect, it, vi } from "vitest";
import { useCopyDeck } from "../../src/apps/slides/components/use-copy-deck";
import {
  COPY_BYTES,
  COPY_PICTURES,
  copyPictures,
  picturesToCopy,
} from "../../src/apps/slides/lib/copy";
import { SlidesContext } from "../../src/apps/slides/state/slides-context";
import type { SlidesStore } from "../../src/apps/slides/state/slides-store";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, click, deferred, h, mount } from "../drive-ui-dom";

const read = vi.hoisted(() => vi.fn());
vi.mock("../../src/apps/slides/lib/data/pictures", async (original) => ({
  ...(await original<typeof import("../../src/apps/slides/lib/data/pictures")>()),
  loadPicture: read,
}));
const session = { mode: "solid", storageUrl: "https://bob.example/" } as PodSession;
const theirs = "https://alice.example/slides/plan.ttl";
const copy = "https://bob.example/slides/copy.ttl";
const picture = (size = 1) => ({ picture: { size, type: "image/png" } });
const uploadImage = vi.fn(async (_file: Blob, _name: string, _deck?: string) => {
  return `https://bob.example/slides/${uploadImage.mock.calls.length}.png`;
});
const repository = { uploadImage } as unknown as DeckRepository;
const store = { whenSaved: vi.fn(), replacePictures: vi.fn() };
const run = (pictures: string[], copied?: (pictures: readonly string[]) => void) =>
  copyPictures(
    { store: store as unknown as SlidesStore, repository, session },
    theirs,
    "draft",
    pictures,
    copied,
  );
const beside = (at: number) => `https://alice.example/slides/${at}.png`;
beforeEach(() => {
  read.mockReset().mockResolvedValue(picture());
  uploadImage.mockClear();
  store.whenSaved.mockReset().mockResolvedValue(copy);
  store.replacePictures
    .mockReset()
    .mockImplementation((_url, copies: Map<string, string>) => [...copies.values()]);
});

it("copies pictures kept with the original, and leaves every other one where it is", () => {
  const own = "https://bob.example/slides/plan.ttl";
  const upload =
    "https://bob.example/slides/3f0c1f9e-8a0b-4c6d-9e2f-0123456789ab-plan.ttl-plot.png";
  const others = [
    undefined,
    "https://bob.example/photos/a.png",
    upload.replace("plan.ttl", "secret.ttl"),
    "https://elsewhere.example/a.png",
  ];
  expect(picturesToCopy(session, own, [...others, upload, upload])).toEqual([upload]);
  expect(picturesToCopy(session, theirs, [...others, beside(1)])).toEqual([beside(1)]);
});
it("uploads them to the copy, and counts the ones that couldn't be read", async () => {
  read.mockRejectedValueOnce(new Error("gone"));
  const copied = vi.fn();
  read.mockRejectedValueOnce(new Error("gone"));
  await expect(run([beside(3)], copied)).resolves.toBe(1);
  expect(copied).not.toHaveBeenCalled();
  store.replacePictures.mockClear();
  await expect(run([beside(1), beside(2)], copied)).resolves.toBe(1);
  expect(copied).toHaveBeenCalledWith(["https://bob.example/slides/1.png"]);
  expect(uploadImage.mock.calls).toEqual([[picture().picture, "picture.png", copy]]);
  expect(store.replacePictures).toHaveBeenCalledWith(
    copy,
    new Map([[beside(2), "https://bob.example/slides/1.png"]]),
  );
});
it("shares only the pictures still in the presentation when copying finishes", async () => {
  const copied = vi.fn();
  store.replacePictures
    .mockReturnValueOnce([])
    .mockReturnValueOnce([`${session.storageUrl}slides/2.png`]);
  await run([beside(1)], copied);
  expect(copied).not.toHaveBeenCalled();
  await run([beside(2), beside(3)], copied);
  expect(copied).toHaveBeenCalledExactlyOnceWith([`${session.storageUrl}slides/2.png`]);
});
it("keeps the original pictures when the copy can't be saved yet", async () => {
  store.whenSaved.mockResolvedValue(undefined);
  await expect(run([beside(1)])).resolves.toBe(1);
  expect(read).not.toHaveBeenCalled();
});
it("allows a copy to collect replacements before saving them without sharing any", async () => {
  const copied = vi.fn();
  store.replacePictures.mockReturnValueOnce(undefined);
  await expect(run([beside(1)], copied)).resolves.toBe(0);
  expect(store.replacePictures).toHaveBeenCalledWith(
    copy,
    new Map([[beside(1), "https://bob.example/slides/1.png"]]),
  );
  expect(copied).not.toHaveBeenCalled();
});
it("never copies more than a limit of pictures or data", async () => {
  const many = Array.from({ length: COPY_PICTURES + 5 }, (_, at) => beside(at));
  await expect(run(many)).resolves.toBe(5);
  expect(uploadImage).toHaveBeenCalledTimes(COPY_PICTURES);
  uploadImage.mockClear();
  read.mockResolvedValue(picture(COPY_BYTES / 2));
  await expect(run(many.slice(0, 6))).resolves.toBe(4);
  expect(uploadImage).toHaveBeenCalledTimes(2);
});
it("copies one at a time, however often the button is pressed", async () => {
  const saved = deferred<string>();
  store.whenSaved.mockReturnValue(saved.promise);
  const add = vi.fn(() => "draft");
  const snapshot = {};
  const deck = {
    ...newDeck("Plan", new Date(0)),
    slides: [{ ...newSlide("a"), image: beside(1) }],
  };
  function CopyButton() {
    const { copying, copy: start } = useCopyDeck();
    return h("button", { disabled: copying, onClick: () => void start(theirs, deck) }, "Copy");
  }
  const value = {
    store: { ...store, add, subscribe: () => () => {}, getSnapshot: () => snapshot },
    repository,
    session,
  } as never;
  const view = await mount(h(SlidesContext, { value }, h(CopyButton)));
  const button = view.host.querySelector("button") as HTMLButtonElement;
  await act(async () => {
    button.click();
    button.click();
  });
  expect(add).toHaveBeenCalledTimes(1);
  expect(button.disabled).toBe(true);
  await act(async () => saved.resolve(copy));
  await vi.waitFor(() => expect(button.disabled).toBe(false));
  await click(button);
  expect(add).toHaveBeenCalledTimes(2);
  await view.unmount();
});
