// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { EventHeader } from "../../src/apps/events/components/event-view";
import { PictureField } from "../../src/apps/events/components/picture-field";
import { act, click, deferred, h, mount } from "../drive-ui-dom";

const made = vi.hoisted(() => ({ picture: vi.fn() }));
vi.mock("../../src/apps/events/components/event-picture", () => ({ eventPicture: made.picture }));
vi.mock("@/shell/app-frame", () => ({ AppHeading: () => null }));
const PICTURE = "data:image/webp;base64,UklGRg==";
beforeEach(() => void made.picture.mockReset());

const choose = (host: HTMLElement, file: File) =>
  act(async () => {
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
const file = (name: string) => new File(["x"], name, { type: "image/png" });

it("keeps the last picture chosen, and says why one can't be used", async () => {
  const onChange = vi.fn();
  const onBusy = vi.fn();
  const view = await mount(h(PictureField, { value: undefined, onChange, onBusy }));
  const slow = deferred<string>();
  made.picture.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(PICTURE);
  await choose(view.host, file("slow.png"));
  expect(view.host.textContent).toContain("Adding picture…");
  expect(onBusy).toHaveBeenLastCalledWith(true);
  await choose(view.host, file("quick.png"));
  expect(onBusy).toHaveBeenLastCalledWith(false);
  await act(async () => slow.resolve("data:image/webp;base64,AAAA"));
  expect(onChange.mock.calls).toEqual([[PICTURE]]);
  made.picture.mockRejectedValueOnce(new Error("This browser can't open that picture."));
  await choose(view.host, file("odd.heic"));
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain("can't open");
  expect(onChange).toHaveBeenCalledTimes(1);
  await view.render(h(PictureField, { value: PICTURE, shared: true, onChange, onBusy }));
  expect(view.host.textContent).toContain("Your guests will see this picture once you save.");
  expect(view.host.querySelector("img")?.src).toBe(PICTURE);
  const remove = [...view.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Remove picture",
  );
  await click(remove as HTMLElement);
  expect(onChange).toHaveBeenLastCalledWith(undefined);
  expect(document.activeElement?.textContent).toBe("Change picture");
});
it("shows guests a picture that came with the event, without asking anyone for it", async () => {
  const event = {
    name: "Supper",
    startDate: new Date("2099-02-01T18:00:00Z"),
    publication: "published",
    image: PICTURE,
  } as never;
  const view = await mount(h(EventHeader, { event }));
  expect(view.host.querySelector("img")?.src).toBe(PICTURE);
  expect(view.host.textContent).not.toContain("Load cover image");
});
it("takes a photo with the camera, and says nothing of guests who can't see it yet", async () => {
  const onChange = vi.fn();
  const props = { onChange, onBusy: vi.fn() };
  const view = await mount(h(PictureField, { ...props, value: undefined }));
  const camera = view.host.querySelector("input[capture]") as HTMLInputElement;
  expect(camera.getAttribute("capture")).toBe("environment");
  for (const [label, input] of [
    ["Take a photo", camera],
    ["Add a picture", view.host.querySelector("input:not([capture])") as HTMLInputElement],
  ] as const) {
    const opened = vi.spyOn(input, "click").mockImplementation(() => {});
    const button = [...view.host.querySelectorAll("button")].find((b) => b.textContent === label);
    await click(button as HTMLElement);
    expect(opened).toHaveBeenCalledOnce();
  }
  made.picture.mockResolvedValueOnce(PICTURE);
  Object.defineProperty(camera, "files", { value: [file("new.jpg")], configurable: true });
  await act(async () => {
    camera.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  expect(onChange).toHaveBeenCalledWith(PICTURE);
  await view.render(h(PictureField, { ...props, value: PICTURE }));
  expect(view.host.textContent).not.toContain("Your guests will see");
});
