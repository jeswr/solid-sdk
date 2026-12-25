// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import { newDeck, newSlide } from "@jeswr/solid-slides";
import { expect, it, vi } from "vitest";
import { deckFromSearch, deckHref } from "../../src/apps/slides/lib/deck-link";
import { mayOpenAddress } from "../../src/lib/other-pods/address";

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
  shareNewPictures,
} from "../../src/apps/slides/lib/sharing";
import { ShareError } from "../../src/shell/share/types";

const deck = "https://pod.example/slides/one.ttl";
const none = async () => [];
const signal = new AbortController().signal;

const session = { storageUrl: "https://pod.example/" } as never;
const upload = "https://pod.example/slides/3f0c1f9e-8a0b-4c6d-9e2f-0123456789ab-one.ttl-plot.png";

it("shares only the presentation file it was opened for", async () => {
  const adapter = new DeckSharingAdapter(session, deck, newDeck("d", new Date(0)), none);
  await expect(adapter.load(deck, signal)).resolves.toMatchObject({ canManage: true });
  for (const url of ["https://pod.example/slides/", "https://pod.example/slides/other.ttl"])
    await expect(adapter.load(url, signal)).rejects.toMatchObject({ code: "unsupported" });
  await expect(
    new DeckSharingAdapter(
      session,
      "https://pod.example/slides/",
      newDeck("d", new Date(0)),
      none,
    ).load("https://pod.example/slides/", signal),
  ).rejects.toBeInstanceOf(ShareError);
  expect(new Set(loads)).toEqual(new Set([deck]));
});
it("shares the pictures uploaded beside a presentation, and no other file it points at", () => {
  // Someone who can edit the presentation could point a slide at anything in the pod.
  const pointed = [
    upload,
    // Uploaded to another presentation, or before uploads said which one they were for.
    upload.replace("one.ttl", "two.ttl"),
    upload.replace("one.ttl-", ""),
    "https://pod.example/private/passport.png",
    "https://pod.example/slides/other.ttl",
    "https://pod.example/slides/3f0c1f9e-8a0b-4c6d-9e2f-0123456789ab-one.ttl-x/deep.png",
    "https://elsewhere.example/a.png",
  ];
  const slides = pointed.map((image, position) => ({
    ...newSlide(`${position}`),
    position,
    image,
  }));
  const adapter = new DeckSharingAdapter(
    session,
    deck,
    { ...newDeck("d", new Date(0)), slides },
    none,
  );
  expect(adapter.pictures).toEqual([upload]);
});
/** Access rules held in memory: who may read each file, and which files are open by link. */
function files(people: Record<string, string[]>, links: string[] = []) {
  const broken = new Set<string>();
  const adapter = {
    load: async (url: string) => {
      if (broken.has(url)) throw new Error("offline");
      return {
        people: (people[url] ?? []).map((webId) => ({ webId, role: "viewer" })),
        general: links.includes(url) ? { mode: "link", role: "viewer" } : { mode: "restricted" },
        canManage: true,
      };
    },
    setPerson: vi.fn(async (url: string, webId: string, role: string | null) => {
      people[url] = [
        ...(people[url] ?? []).filter((entry) => entry !== webId),
        ...(role ? [webId] : []),
      ];
    }),
    setGeneral: vi.fn(async (url: string, general: { mode: string }) => {
      if (general.mode === "link") links.push(url);
      else links.splice(links.indexOf(url), 1);
    }),
  };
  return { people, links, broken, adapter };
}
const bob = "https://bob.example/#me";
const cara = "https://cara.example/#me";
const former = upload.replace("plot", "old");
function shared(held: ReturnType<typeof files>) {
  const slides = [{ ...newSlide("a"), image: upload }];
  return new DeckSharingAdapter(
    session,
    deck,
    { ...newDeck("d", new Date(0)), slides },
    async () => [upload, former],
    held.adapter as never,
  );
}
// Until its owner opened Share again, a new picture was missing for everyone else.
it("lets the presentation's readers see a picture as soon as it is added, and nobody else", async () => {
  const secret = "https://pod.example/private/passport.png";
  const held = files({ [deck]: [bob, cara] }, [deck]);
  await shareNewPictures(session, deck, [upload, secret], held.adapter as never);
  expect(held.people[upload]).toEqual([bob, cara]);
  expect(held.links).toContain(upload);
  expect(held.people[secret]).toBeUndefined();
  // They may look, whatever they may do with the presentation.
  expect(held.adapter.setPerson.mock.calls.map(([, , role]) => role)).toEqual(["viewer", "viewer"]);
  const alone = files({});
  await shareNewPictures(session, deck, [upload], alone.adapter as never);
  expect(alone.adapter.setPerson).not.toHaveBeenCalled();
  expect(alone.adapter.setGeneral).not.toHaveBeenCalled();
  const plain = new DeckSharingAdapter(session, deck, newDeck("d", new Date(0)), undefined);
  await expect(plain.load(deck, signal)).resolves.not.toHaveProperty("updateWarning");
});
// A replaced picture kept everyone who could read it, whoever was removed later.
it("takes a removed person off the pictures that have left the presentation too", async () => {
  const held = files({ [deck]: [bob, cara], [upload]: [bob, cara], [former]: [bob, cara] });
  const adapter = shared(held);
  await adapter.load(deck, signal);
  await adapter.setPerson(deck, bob, null);
  expect(held.people).toEqual({ [deck]: [cara], [upload]: [cara], [former]: [cara] });
  // Someone new gets what the slides show, not what was taken off them.
  await adapter.setPerson(deck, bob, "viewer");
  expect(held.people).toEqual({
    [deck]: [cara, bob],
    [upload]: [cara, bob],
    [former]: [cara],
  });
  expect(await adapter.load(deck, signal)).not.toHaveProperty("updateWarning");
});
it("closes the link to former pictures too, and says when that couldn't be confirmed", async () => {
  const held = files({}, [deck, upload, former]);
  const adapter = shared(held);
  await adapter.load(deck, signal);
  held.broken.add(former);
  await adapter.setGeneral(deck, { mode: "restricted" });
  expect(held.links).toEqual([former]);
  expect((await adapter.load(deck, signal)).updateWarning).toContain(former);
  held.broken.clear();
  held.adapter.setGeneral.mockImplementation(async () => {});
  await adapter.setGeneral(deck, { mode: "restricted" });
  expect((await adapter.load(deck, signal)).updateWarning).toContain(former);
});
it("leaves former pictures alone when nobody can read them", async () => {
  const held = files({}, [deck, upload]);
  const adapter = shared(held);
  await adapter.load(deck, signal);
  await adapter.setGeneral(deck, { mode: "restricted" });
  expect(held.links).toEqual([]);
  expect(held.adapter.setGeneral.mock.calls.map(([url]) => url)).not.toContain(former);
});
it("opens a link to what the slides show, and not to former pictures", async () => {
  const held = files({});
  const adapter = shared(held);
  await adapter.load(deck, signal);
  await adapter.setGeneral(deck, { mode: "link", role: "viewer" });
  expect(held.links.toSorted()).toEqual([deck, upload].toSorted());
});
it("follows links to public addresses, the reader's own server and the demo only", () => {
  const solid = { mode: "solid", storageUrl: "http://localhost:3000/bob/" } as const;
  expect(mayOpenAddress(solid, "https://alice.example/slides/a.ttl")).toBe(true);
  expect(mayOpenAddress(solid, "http://localhost:3000/alice/slides/a.ttl")).toBe(true);
  for (const url of [
    "http://alice.example/a.ttl",
    "http://192.168.0.1/a.ttl",
    "https://10.0.0.2/a.ttl",
    "https://localhost/a.ttl",
  ])
    expect(mayOpenAddress(solid, url)).toBe(false);
  expect(mayOpenAddress({ ...solid, mode: "demo" }, "http://bea.demo.pod/a.ttl")).toBe(true);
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
