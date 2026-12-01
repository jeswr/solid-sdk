// AUTHORED-BY Claude Fable 5.2
import { newDeck, newSlide } from "@jeswr/solid-slides";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, deferred, h, mount } from "../drive-ui-dom";

const reads = vi.hoisted(() => ({
  drawing: vi.fn(),
  image: vi.fn(),
}));
vi.mock("../../src/apps/slides/lib/data/drawing", () => ({ readSlideDrawing: reads.drawing }));
vi.mock("@jeswr/solid-slides", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-slides")>()),
  readSlideImage: reads.image,
}));

import { SlideCanvas, SlideSessionContext } from "../../src/apps/slides/components/slide-canvas";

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
  reads.drawing.mockResolvedValue(new Blob(["<svg/>"], { type: "image/svg+xml" }));
  for (const layout of ["title-and-body", "blank"] as const) {
    const view = await show({ layout, drawing });
    await act(async () => {});
    const picture = view.host.querySelector("img.sld-drawing");
    expect(picture?.getAttribute("alt")).toBe("Drawing");
    expect(picture?.getAttribute("src")).toMatch(/^blob:picture-/);
    await view.unmount();
  }
  expect(reads.drawing).toHaveBeenCalledWith(session, drawing, expect.any(AbortSignal));
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  expect(reads.image).not.toHaveBeenCalled();
});
it("says when a drawing is loading or unavailable", async () => {
  const pending = deferred<Blob>();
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
  reads.drawing.mockResolvedValue(new Blob(["<svg/>"]));
  const view = await show({ drawing, title: "Plan" }, true);
  await act(async () => {});
  expect(view.host.querySelector("img.sld-drawing")).not.toBeNull();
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
