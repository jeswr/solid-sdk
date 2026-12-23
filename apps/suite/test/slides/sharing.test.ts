// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import { newDeck, newSlide } from "@jeswr/solid-slides";
import { expect, it, vi } from "vitest";
import { deckFromSearch, deckHref } from "../../src/apps/slides/lib/deck-link";

const loads = vi.hoisted(() => [] as string[]);
vi.mock("../../src/shell/share/verified-wac-adapter", () => ({
  VerifiedWacSharingAdapter: class {
    async load(url: string) {
      loads.push(url);
      return { people: [], general: { mode: "restricted" }, canManage: true };
    }
  },
}));

import {
  DeckSharingAdapter,
  deckDrawings,
  deckImages,
  isUploadedPicture,
} from "../../src/apps/slides/lib/sharing";
import { ShareError } from "../../src/shell/share/types";

const deck = "https://pod.example/slides/one.ttl";
const signal = new AbortController().signal;

const session = { storageUrl: "https://pod.example/" } as never;
const upload = "https://pod.example/slides/3f0c1f9e-8a0b-4c6d-9e2f-0123456789ab-plot.png";

it("shares only the presentation file it was opened for", async () => {
  const adapter = new DeckSharingAdapter(session, deck, newDeck("d", new Date(0)));
  await expect(adapter.load(deck, signal)).resolves.toMatchObject({ canManage: true });
  for (const url of ["https://pod.example/slides/", "https://pod.example/slides/other.ttl"])
    await expect(adapter.load(url, signal)).rejects.toMatchObject({ code: "unsupported" });
  await expect(
    new DeckSharingAdapter(session, "https://pod.example/slides/", newDeck("d", new Date(0))).load(
      "https://pod.example/slides/",
      signal,
    ),
  ).rejects.toBeInstanceOf(ShareError);
  expect(new Set(loads)).toEqual(new Set([deck]));
});
it("shares the pictures uploaded beside a presentation, and no other file it points at", () => {
  // Someone who can edit the presentation could point a slide at anything in the pod.
  const pointed = [
    upload,
    "https://pod.example/private/passport.png",
    "https://pod.example/slides/other.ttl",
    "https://pod.example/slides/3f0c1f9e-8a0b-4c6d-9e2f-0123456789ab-x/deep.png",
    "https://elsewhere.example/a.png",
  ];
  const slides = pointed.map((image, position) => ({
    ...newSlide(`${position}`),
    position,
    image,
  }));
  const adapter = new DeckSharingAdapter(session, deck, { ...newDeck("d", new Date(0)), slides });
  expect(adapter.pictures).toEqual([upload]);
  expect(isUploadedPicture(deck, upload)).toBe(true);
  expect(isUploadedPicture(deck, upload.replace("/slides/", "/photos/"))).toBe(false);
});
it("lists each pod image a deck shows once, leaving out images held elsewhere", () => {
  const image = (id: string, url?: string) => ({ ...newSlide(id), ...(url ? { image: url } : {}) });
  expect(
    deckImages(
      {
        ...newDeck("d", new Date(0)),
        slides: [
          image("a", "https://pod.example/slides/images/a.png"),
          image("b"),
          image("c", "https://elsewhere.example/c.png"),
          image("d", "https://pod.example/slides/images/a.png"),
          image("e", "https://pod.example/photos/e.png"),
        ],
      },
      "https://pod.example/",
    ),
  ).toEqual(["https://pod.example/slides/images/a.png", "https://pod.example/photos/e.png"]);
});
it("lists each pod drawing a deck links to once, so sharing can name them (review M2)", () => {
  const board = "https://pod.example/whiteboard/board.ttl";
  const slides = [
    { ...newSlide("a"), drawing: board, image: "https://pod.example/slides/images/a.png" },
    { ...newSlide("b"), drawing: "https://elsewhere.example/board.ttl" },
    { ...newSlide("c"), drawing: board },
    newSlide("d"),
  ];
  const linked = { ...newDeck("d", new Date(0)), slides };
  expect(deckDrawings(linked, "https://pod.example/")).toEqual([board]);
  expect(deckImages(linked, "https://pod.example/")).toEqual([
    "https://pod.example/slides/images/a.png",
  ]);
});
it("round-trips a presentation link and ignores anything that is not a web address", () => {
  const href = deckHref(`${deck}?a=1&b=2`);
  expect(href.startsWith("/slides?deck=")).toBe(true);
  expect(deckFromSearch(href.slice("/slides".length))).toBe(`${deck}?a=1&b=2`);
  expect(deckFromSearch("")).toBeNull();
  expect(deckFromSearch("?deck=")).toBeNull();
  expect(deckFromSearch("?deck=javascript:alert(1)")).toBeNull();
  expect(deckFromSearch("?deck=not%20a%20url")).toBeNull();
});
