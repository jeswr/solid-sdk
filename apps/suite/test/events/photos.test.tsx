// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { EventPhoto } from "../../src/apps/events/components/event-photo";
import { PhotoField } from "../../src/apps/events/components/photo-field";
import { photoOf } from "../../src/apps/events/state/covers";
import { act, click, deferred, h, mount } from "../drive-ui-dom";

const shrink = vi.hoisted(() => vi.fn());
vi.mock("@/apps/recipes/components/shrink-picture", () => ({ shrinkPicture: shrink }));

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const url = "https://host.example/events/e/index.ttl";
const image = `https://host.example/events/e/cover-${"b".repeat(32)}.png`;
const own = { url, image };
const served = () => vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(PNG));
beforeEach(() => {
  let made = 0;
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: vi.fn(() => `blob:photo-${++made}`),
      revokeObjectURL: vi.fn(),
    }),
  );
  shrink.mockReset();
});

it("shows an event's own photo with the event's own fetch, and forgets its address after", async () => {
  const fetch = served();
  const view = await mount(h(EventPhoto, { event: own, fetch, className: "x" }));
  await vi.waitFor(() => expect(view.host.querySelector("img")?.src).toBe("blob:photo-1"));
  expect(fetch).toHaveBeenCalledOnce();
  expect(String(fetch.mock.lastCall?.[0])).toBe(image);
  expect(view.host.querySelector("img")?.alt).toBe("");
  await view.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo-1");
});
it("asks for nothing when there is no photo, or it is on another website", async () => {
  const fetch = served();
  for (const event of [{ url }, { url, image: "https://images.example/a.jpg" }]) {
    const view = await mount(h(EventPhoto, { event, fetch, className: "x" }));
    expect(view.host.innerHTML).toBe("");
  }
  expect(fetch).not.toHaveBeenCalled();
});
it("leaves no gap for a photo that can't be read, and reads it again the next time", async () => {
  const fetch = served().mockResolvedValueOnce(new Response(null, { status: 403 }));
  const view = await mount(h(EventPhoto, { event: own, fetch, className: "x" }));
  await vi.waitFor(() => expect(view.host.innerHTML).toBe(""));
  await expect(photoOf(fetch, own)).resolves.toMatchObject({ type: "image/png" });
  await photoOf(fetch, own);
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("waits until the photo is near the window", async () => {
  let seen: (entries: { isIntersecting: boolean }[]) => void = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof seen) {
        seen = callback;
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
  const fetch = served();
  const view = await mount(h(EventPhoto, { event: own, fetch, className: "x" }));
  await act(() => seen([{ isIntersecting: false }]));
  expect(fetch).not.toHaveBeenCalled();
  await act(() => seen([{ isIntersecting: true }]));
  await vi.waitFor(() => expect(view.host.querySelector("img")).not.toBeNull());
  expect(disconnect).toHaveBeenCalled();
  vi.stubGlobal("IntersectionObserver", undefined);
});
it("doesn't show a photo that arrives after the event was closed", async () => {
  const late = deferred<Response>();
  const view = await mount(
    h(EventPhoto, { event: own, fetch: () => late.promise, className: "x" }),
  );
  await view.unmount();
  await act(async () => late.resolve(new Response(PNG)));
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  const refused = deferred<Response>();
  const again = await mount(
    h(EventPhoto, { event: own, fetch: () => refused.promise, className: "x" }),
  );
  await again.unmount();
  await act(async () => refused.reject(new Error("offline")));
});

const field = (patch = {}) => {
  const onChange = vi.fn();
  const onBusy = vi.fn();
  const props = { photo: undefined, kept: undefined, fetch: served(), shared: false };
  return { onChange, onBusy, element: h(PhotoField, { ...props, onChange, onBusy, ...patch }) };
};
const choose = (host: ParentNode, file: File) =>
  act(async () => {
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    Object.defineProperty(input, "value", { value: "", writable: true, configurable: true });
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
const file = (name: string) => new File([PNG], name, { type: "image/png" });

it("hands on the last photo chosen, made small, and holds saving meanwhile", async () => {
  const slow = deferred<Blob>();
  const small = new Blob([PNG]);
  shrink.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(small);
  const { element, onChange, onBusy } = field();
  const { host } = await mount(element);
  await choose(host, file("first.png"));
  expect(onBusy).toHaveBeenLastCalledWith(true);
  expect(host.textContent).toContain("Adding the photo…");
  await choose(host, file("second.png"));
  expect(onBusy).toHaveBeenLastCalledWith(false);
  await act(async () => slow.resolve(new Blob(["late"])));
  expect(onChange.mock.calls).toEqual([[small]]);
});
it("explains a photo that can't be used, and keeps the one there was", async () => {
  shrink
    .mockRejectedValueOnce(new Error("That isn't a photo."))
    .mockResolvedValueOnce({ size: 3 * 1024 * 1024 });
  const { element, onChange } = field();
  const { host } = await mount(element);
  await choose(host, file("a.png"));
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("That isn't a photo.");
  await choose(host, file("b.png"));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("too large");
  expect(onChange).not.toHaveBeenCalled();
});
it("shows a chosen photo, says guests will see it, and takes it off from the keyboard", async () => {
  const { element, onChange } = field({
    photo: new Blob([PNG], { type: "image/png" }),
    shared: true,
  });
  const { host } = await mount(element);
  expect(host.querySelector("img")?.src).toBe("blob:photo-1");
  expect(host.textContent).toContain("Your guests will see this photo once you save.");
  const remove = [...host.querySelectorAll("button")].find((node) =>
    node.textContent?.includes("Remove photo"),
  );
  await click(remove as Element);
  expect(onChange).toHaveBeenCalledWith(undefined);
  expect(document.activeElement).toBe(host.querySelector('input[type="file"]'));
});
