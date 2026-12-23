// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { newDeck, newSlide } from "@jeswr/solid-slides";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, deferred, h, mount } from "../drive-ui-dom";

const reads = vi.hoisted(() => ({
  drawing: vi.fn(),
  image: vi.fn(),
}));
vi.mock("../../src/apps/slides/lib/data/drawing", () => ({ loadSlideDrawing: reads.drawing }));
vi.mock("@jeswr/solid-slides", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-slides")>()),
  readSlideImage: reads.image,
}));

import {
  DRAWING_ALT,
  SlideCanvas,
  SlideSessionContext,
} from "../../src/apps/slides/components/slide-canvas";

const deck = newDeck("Deck", new Date(0));
const drawing = "https://pod.example/whiteboard/board.ttl";
const session = { mode: "demo", storageUrl: "https://pod.example/", fetch: vi.fn() };
const show = (slide: object, thumbnail = false, value: unknown = session) =>
  mount(
    h(
      SlideSessionContext,
      { value: value as never },
      h(SlideCanvas, { slide: { ...newSlide("a"), ...slide }, deck, thumbnail }),
    ),
  );
beforeEach(() => {
  let count = 0;
  URL.createObjectURL = vi.fn(() => `blob:picture-${++count}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  reads.drawing.mockReset();
  reads.image.mockReset();
});

it("draws a slide's linked drawing on every layout, including blank", async () => {
  reads.drawing.mockResolvedValue({ picture: new Blob(["<svg/>"], { type: "image/svg+xml" }) });
  for (const layout of ["title-and-body", "blank"] as const) {
    const view = await show({ layout, drawing });
    await act(async () => {});
    const picture = view.host.querySelector("img.sld-drawing");
    expect(picture?.getAttribute("alt")).toBe(DRAWING_ALT);
    // SVG is shown from a data: URL, whose origin is opaque, and never from a blob: URL.
    expect(picture?.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/);
    await view.unmount();
  }
  expect(reads.drawing).toHaveBeenCalledWith(session, drawing);
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(reads.image).not.toHaveBeenCalled();
});
it("says when a drawing is loading or unavailable", async () => {
  const pending = deferred<{ picture: Blob }>();
  reads.drawing.mockReturnValue(pending.promise);
  const view = await show({ drawing });
  expect(view.host.textContent).toContain("Loading drawing…");
  await act(async () => pending.reject(new Error("gone")));
  expect(view.host.textContent).toContain("Drawing unavailable.");
  expect(view.host.querySelector("img")).toBeNull();
  await view.unmount();
});
it("shows a drawing in thumbnails once loaded and stays quiet otherwise", async () => {
  reads.drawing.mockRejectedValueOnce(new Error("gone"));
  const failed = await show({ drawing }, true);
  await act(async () => {});
  expect(failed.host.querySelector("img, p")).toBeNull();
  await failed.unmount();
  reads.drawing.mockResolvedValue({ picture: new Blob(["<svg/>"]), title: "Board" });
  const view = await show({ drawing, title: "Plan" }, true);
  await act(async () => {});
  // A thumbnail is decorative: it adds nothing to the sorter button's name (review L7).
  expect(view.host.querySelector("img.sld-drawing")?.getAttribute("alt")).toBe("");
  expect(view.host.textContent).toContain("Plan");
  await view.unmount();
});
it("keeps loading slide images as before, and loads nothing without a session", async () => {
  reads.image.mockResolvedValue(new Blob(["png"], { type: "image/png" }));
  const image = "https://pod.example/slides/images/a.png";
  const view = await show({ layout: "image", image, imageAlt: "Chart" });
  await act(async () => {});
  const picture = view.host.querySelector("img");
  expect(picture?.getAttribute("alt")).toBe("Chart");
  expect(picture?.className).toBe("");
  await act(async () => {
    picture?.dispatchEvent(new Event("error"));
  });
  expect(view.host.textContent).toContain("Image unavailable. Check the URL or reconnect.");
  await view.unmount();
  const signedOut = await show({ drawing }, false, null);
  await act(async () => {});
  expect(signedOut.host.textContent).toContain("Loading drawing…");
  expect(reads.drawing).not.toHaveBeenCalled();
  await signedOut.unmount();
  const plain = await show({ title: "No pictures" });
  expect(plain.host.querySelector("img, p[role='status']")).toBeNull();
  await plain.unmount();
});
it("names the drawing on the canvas by its board's title (review L7)", async () => {
  reads.drawing.mockResolvedValue({ picture: new Blob(["<svg/>"]), title: "Roadmap" });
  const view = await show({ drawing });
  await act(async () => {});
  expect(view.host.querySelector("img.sld-drawing")?.getAttribute("alt")).toBe("Drawing: Roadmap");
  await view.unmount();
});
it("loads a thumbnail's drawing only once it scrolls into view (review M1)", async () => {
  const observers: { callback: IntersectionObserverCallback; observed: Element[]; off: boolean }[] =
    [];
  const scope = globalThis as { IntersectionObserver?: unknown };
  const original = scope.IntersectionObserver;
  scope.IntersectionObserver = class {
    record: (typeof observers)[number];
    constructor(callback: IntersectionObserverCallback) {
      this.record = { callback, observed: [], off: false };
      observers.push(this.record);
    }
    observe(element: Element) {
      this.record.observed.push(element);
    }
    disconnect() {
      this.record.off = true;
    }
  };
  try {
    reads.drawing.mockResolvedValue({ picture: new Blob(["<svg/>"]) });
    const view = await show({ drawing }, true);
    await act(async () => {});
    expect(reads.drawing).not.toHaveBeenCalled();
    const [observer] = observers;
    expect(observer?.observed[0]?.className).toBe("sld-picture-slot");
    const fire = (isIntersecting: boolean) =>
      act(async () => {
        observer?.callback([{ isIntersecting } as IntersectionObserverEntry], {} as never);
      });
    await fire(false);
    expect(reads.drawing).not.toHaveBeenCalled();
    await fire(true);
    expect(reads.drawing).toHaveBeenCalledTimes(1);
    expect(observer?.off).toBe(true);
    expect(view.host.querySelector("img.sld-drawing")).not.toBeNull();
    await view.unmount();
    // The full-size canvas does not wait.
    const canvas = await show({ drawing });
    await act(async () => {});
    expect(reads.drawing).toHaveBeenCalledTimes(2);
    await canvas.unmount();
  } finally {
    scope.IntersectionObserver = original;
  }
});
// AUTHORED-BY Claude Opus 5.5 (test below)
it("loads a slide image outside the pod only after a click (sst-lxmv)", async () => {
  reads.image.mockResolvedValue(new Blob(["png"], { type: "image/png" }));
  const image = "https://images.example.org/beacon.png";
  const view = await show({ layout: "image", image, imageAlt: "Chart" });
  await act(async () => {});
  expect(reads.image).not.toHaveBeenCalled();
  expect(view.host.querySelector("img")).toBeNull();
  expect(view.host.textContent).toContain("This image is stored outside your pod.");
  const button = [...view.host.querySelectorAll("button")].find(
    (element) => element.textContent === "Load external image",
  );
  await act(async () => {
    button?.click();
  });
  await act(async () => {});
  expect(reads.image).toHaveBeenCalledTimes(1);
  expect(reads.image.mock.calls[0]?.[1]).toBe(image);
  expect(view.host.querySelector("img")?.getAttribute("alt")).toBe("Chart");
  await view.unmount();
});
