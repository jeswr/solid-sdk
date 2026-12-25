// AUTHORED-BY Claude Opus 5.6
// What scrolling a large library costs: only photos that come into reach are drawn.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LibraryPhoto } from "../src/apps/photos/lib/data/library";
import { act, h, mount } from "./drive-ui-dom";

const ROOT = "https://scroll.demo.pod/";
const drawn = vi.hoisted(() => ({ names: [] as string[] }));
const state = vi.hoisted(() => ({ usePhotos: vi.fn() }));
vi.mock("../src/apps/photos/state/photos-context", () => state);
// Every tile asks for its label once each time it is drawn.
vi.mock("../src/apps/photos/components/video-badge", async (original) => {
  const real = await original<typeof import("../src/apps/photos/components/video-badge")>();
  return {
    ...real,
    mediaLabel: (photo: LibraryPhoto) => {
      drawn.names.push(photo.name);
      return real.mediaLabel(photo);
    },
  };
});
vi.mock("next/navigation", () => ({
  usePathname: () => "/photos",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
const { PhotoGrid } = await import("../src/apps/photos/components/photo-grid");

const photos = Array.from({ length: 3000 }, (_, index): LibraryPhoto => {
  const id = String(index);
  return {
    url: `${ROOT}photos/items/${id}.ttl`,
    ref: `${ROOT}photos/items/${id}.ttl#it`,
    etag: `"${id}"`,
    readOnly: false,
    name: id,
    created: new Date(
      Date.UTC(2026, 9, 29, 12) - Math.floor(index / 10) * 86_400_000,
    ).toISOString(),
    contentUrl: `${ROOT}photos/originals/${id}.png`,
    keywords: [],
    exif: {},
  };
});
const observers: { callback: IntersectionObserverCallback; nodes: Set<Element> }[] = [];
let scrollTop = 0;
beforeEach(() => {
  scrollTop = 0;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      nodes = new Set<Element>();
      constructor(callback: IntersectionObserverCallback) {
        observers.push({ callback, nodes: this.nodes });
      }
      observe = (node: Element) => this.nodes.add(node);
      unobserve = (node: Element) => this.nodes.delete(node);
    },
  );
  // jsdom has no layout: a phone's window, 400 by 800.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return new DOMRect(0, this.classList.contains("pho-grid") ? -scrollTop : 0, 400, 800);
  });
  state.usePhotos.mockReturnValue({
    favourites: [],
    session: { storageUrl: ROOT, fetch: () => new Promise(() => {}) },
  });
});
afterEach(() => vi.restoreAllMocks());

async function library() {
  const grid = (selected: Set<string>) =>
    h(
      "div",
      { style: { overflowY: "auto" } },
      h(PhotoGrid, {
        photos,
        from: "/photos",
        selecting: true,
        selected,
        onSelection: () => {},
      }),
    );
  const view = await mount(grid(new Set()));
  const scroller = view.host.firstElementChild as HTMLElement;
  return {
    select: (ref: string) => view.render(grid(new Set([ref]))),
    shown: () =>
      [...view.host.querySelectorAll<HTMLInputElement>(".pho-tile input")].map((box) =>
        box.getAttribute("aria-label")?.slice("Select ".length),
      ),
    async scrollTo(top: number) {
      drawn.names = [];
      scrollTop = top;
      await act(async () => {
        scroller.dispatchEvent(new Event("scroll"));
        await new Promise((done) => setTimeout(done, 5));
      });
    },
  };
}

it("draws no tile again for a scroll within a step", async () => {
  const { scrollTo } = await library();
  expect(drawn.names.length).toBeGreaterThan(20);
  await scrollTo(3200);
  expect(drawn.names.length).toBeGreaterThan(0);
  await scrollTo(3300);
  expect(drawn.names).toEqual([]);
});

it("draws only the photos that come into reach when the page scrolls on", async () => {
  const { scrollTo, shown } = await library();
  await scrollTo(3200);
  const before = new Set(shown());
  await scrollTo(3360);
  const added = shown().filter((name) => !before.has(name));
  expect(added.length).toBeGreaterThan(0);
  expect([...drawn.names].sort()).toEqual([...added].sort());
});

it("draws only the photo that was chosen again", async () => {
  const { select } = await library();
  drawn.names = [];
  await select((photos[3] as LibraryPhoto).ref);
  expect(drawn.names).toEqual(["3"]);
});

it("watches every picture with one observer, until it is near or gone", async () => {
  const { scrollTo, shown } = await library();
  expect(observers).toHaveLength(1);
  const { callback, nodes } = observers[0] as (typeof observers)[number];
  expect(nodes.size).toBe(shown().length);
  const [first, second] = [...nodes] as [Element, Element];
  await act(async () =>
    callback(
      [
        { isIntersecting: true, target: first },
        { isIntersecting: false, target: second },
      ] as unknown as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    ),
  );
  expect(nodes.has(first)).toBe(false);
  expect(nodes.has(second)).toBe(true);
  await scrollTo(16_000);
  expect(nodes.has(second)).toBe(false);
  expect(observers).toHaveLength(1);
});
