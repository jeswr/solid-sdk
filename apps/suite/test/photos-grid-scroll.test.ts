// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// What scrolling a large library costs: only photos that come into reach are drawn.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LibraryPhoto } from "../src/apps/photos/lib/data/library";
import { act, deferred, h, key, mount } from "./drive-ui-dom";

const ROOT = "https://scroll.demo.pod/";
const drawn = vi.hoisted(() => ({ names: [] as string[] }));
const state = vi.hoisted(() => ({ usePhotos: vi.fn() }));
const encoded = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/refs", async (original) => {
  const real = await original<typeof import("../src/lib/refs")>();
  return {
    ...real,
    encodeRef: (ref: string) => {
      encoded(ref);
      return real.encodeRef(ref);
    },
  };
});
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
const { DateScrubber } = await import("../src/apps/photos/components/date-scrubber");
const { PhotoImage } = await import("../src/apps/photos/components/photo-image");
const { clearMediaCaches } = await import("../src/apps/photos/lib/browser/media-cache");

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
afterEach(() => {
  clearMediaCaches();
  vi.restoreAllMocks();
});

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
      encoded.mockClear();
      scrollTop = top;
      await act(async () => {
        scroller.dispatchEvent(new Event("scroll"));
        await new Promise((done) => setTimeout(done, 5));
      });
    },
  };
}

it("lets the keyboard scroll within one long month and announces each position", async () => {
  const scroller = document.createElement("div");
  const grid = document.createElement("div");
  grid.className = "pho-grid";
  const section = { top: 0, height: 4000, newest: "2026-10", oldest: "2026-10", days: [] };
  const view = await mount(
    h(DateScrubber, {
      flow: { sections: [section], height: section.height },
      viewport: { top: 0, width: 400, height: 800 },
      label: () => "October 2026",
      grid: { current: grid },
      scroller: { current: scroller },
    }),
  );
  const rail = view.host.querySelector<HTMLElement>('[role="slider"]');
  if (!rail) throw new Error("Missing slider");
  const press = async (name: string) => {
    await key(rail, name);
    scrollTop = scroller.scrollTop;
    await act(async () => {
      scroller.dispatchEvent(new Event("scroll"));
      await new Promise((done) => setTimeout(done, 5));
    });
  };
  await press("End");
  expect(scrollTop).toBe(3200);
  await press("Home");
  expect(scrollTop).toBe(0);
  expect(rail.getAttribute("aria-valuenow")).toBe("1");
  expect(rail.getAttribute("aria-valuemax")).toBe("5");
  await press("ArrowDown");
  expect(scrollTop).toBe(800);
  expect(rail.getAttribute("aria-valuetext")).toMatch(/October 2026.*2 of 5/);
  await press("ArrowUp");
  expect(scrollTop).toBe(0);
  await view.unmount();
});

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
  expect(encoded).toHaveBeenCalledTimes(added.length);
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

const preview = (url = `${ROOT}thumbs/one.jpg`) => h(PhotoImage, { url, name: "Harbour" });
const picture = () => new Response("jpeg", { headers: { "content-type": "image/jpeg" } });
const source = (fetch: typeof globalThis.fetch) =>
  state.usePhotos.mockReturnValue({ session: { storageUrl: ROOT, fetch } });
const reveal = async (host: HTMLElement) => {
  const target = host.querySelector(".pho-image");
  const observer = observers[0] as (typeof observers)[number];
  expect(observer.nodes.has(target as Element)).toBe(true);
  await act(() =>
    observer.callback(
      [{ isIntersecting: true, target }] as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    ),
  );
  expect(observer.nodes.has(target as Element)).toBe(false);
};

it("fills the same thumbnail once in reach, uses the cache and releases it on leaving", async () => {
  const fetch = vi.fn(async () => picture());
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:one");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  source(fetch);
  const view = await mount(preview());
  const node = view.host.querySelector("img") as HTMLImageElement;
  expect(node.alt).toBe("Harbour");
  expect(node.hasAttribute("src")).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  await reveal(view.host);
  expect(view.host.querySelector("img")).toBe(node);
  expect(node.src).toBe("blob:one");
  await view.unmount();
  expect(node.hasAttribute("src")).toBe(false);
  const back = await mount(preview());
  expect(back.host.querySelector("img")?.src).toBe("blob:one");
  expect(fetch).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledOnce();
  await back.unmount();
  clearMediaCaches();
  expect(revoke).toHaveBeenCalledWith("blob:one");
});

it.each(["account", "photo"])("ignores a late picture after changing %s", async (change) => {
  const late = deferred<Response>();
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:new");
  let signal: AbortSignal | null | undefined;
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementationOnce((_url, init) => {
      signal = init?.signal;
      return late.promise;
    })
    .mockImplementation(async () => picture());
  source(fetch);
  const view = await mount(preview());
  await reveal(view.host);
  expect(signal?.aborted).toBe(false);
  if (change === "account") source(async () => picture());
  await view.render(preview(change === "photo" ? `${ROOT}thumbs/two.jpg` : undefined));
  expect(signal?.aborted).toBe(true);
  const current = view.host.querySelector("img") as HTMLImageElement;
  expect(current.hasAttribute("src")).toBe(false);
  await reveal(view.host);
  expect(current.src).toBe("blob:new");
  await act(() => late.resolve(picture()));
  expect(current.src).toBe("blob:new");
  expect(create).toHaveBeenCalledOnce();
});

it.each([
  "refused",
  "unsupported",
  "decode",
  "unsafe URL",
])("names an unavailable thumbnail (%s)", async (failure) => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:one");
  const fetch = vi.fn(async () => {
    if (failure === "refused") return new Response(null, { status: 403 });
    if (failure === "unsupported")
      return new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } });
    return picture();
  });
  source(fetch);
  const view = await mount(preview(failure === "unsafe URL" ? "data:text/plain,one" : undefined));
  if (failure === "unsafe URL") expect(fetch).not.toHaveBeenCalled();
  else await reveal(view.host);
  if (failure === "decode")
    await act(() => view.host.querySelector("img")?.dispatchEvent(new Event("error")));
  expect(view.host.querySelector("img")).toBeNull();
  expect(view.host.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(
    "Harbour: preview unavailable",
  );
});
