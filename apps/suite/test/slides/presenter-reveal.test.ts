// AUTHORED-BY Claude Opus 5.6
/** Presenting one click at a time, and presenter view beside it. */
import { type Deck, newDeck, newSlide } from "@jeswr/solid-slides";
import { expect, it, vi } from "vitest";
import { Presenter, PresenterWindow } from "../../src/apps/slides/components/presenter";
import { act, h, mount } from "../drive-ui-dom";

/** Both windows, in one page. */
class Channel {
  static all = new Set<Channel>();
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor() {
    Channel.all.add(this);
  }
  postMessage(data: unknown) {
    for (const other of Channel.all) if (other !== this) other.onmessage?.({ data });
  }
  close() {
    Channel.all.delete(this);
  }
}
vi.stubGlobal("matchMedia", () => ({ matches: false }));
vi.stubGlobal("BroadcastChannel", Channel);
vi.stubGlobal("addEventListener", window.addEventListener.bind(window));
vi.stubGlobal("removeEventListener", window.removeEventListener.bind(window));

const points = { layout: "title-and-body", pointByPoint: true } as const;
const deck: Deck = {
  ...newDeck("Deck", new Date(0)),
  slides: [
    { ...newSlide("a"), ...points, title: "First", body: "- One\n- Two" },
    { ...newSlide("b"), ...points, title: "Second", body: "- Three" },
  ].map((slide, position) => ({ ...slide, position })),
};
const show = (value: Deck) =>
  h(Presenter, {
    deck: value,
    url: "https://pod.example/deck.ttl",
    from: "a",
    channelId: "test",
    onClose: () => {},
  });
const press = (key: string) =>
  act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key })));
const words = (root: ParentNode | null, selector: string) =>
  [...(root?.querySelectorAll(selector) ?? [])].map((element) => element.textContent);
const status = (root: ParentNode | null) => words(root, "[role=status]")[0];
const stage = () => document.querySelector(".sld-present");
const waiting = () => words(stage(), "[data-waiting]");

it("shows points one press at a time, in both windows, and takes them away again", async () => {
  await mount(show(deck));
  const speaker = (await mount(h(PresenterWindow, { channelId: "test" }))).host;
  const current = () => speaker.querySelector('[aria-label="Current slide"]');
  expect(waiting()).toEqual(["One", "Two"]);
  expect(status(stage())).toBe("Slide 1 of 2. Step 0 of 2");
  expect(words(current(), "[data-waiting]")).toEqual(["One", "Two"]);
  await press("ArrowRight");
  expect(waiting()).toEqual(["Two"]);
  expect(words(stage(), "[data-enter]")).toEqual(["One"]);
  expect(words(current(), "[data-waiting]")).toEqual(["Two"]);
  expect(status(speaker)).toBe("Slide 1 of 2. Step 1 of 2");
  await press("ArrowRight");
  await press("ArrowRight");
  expect(status(stage())).toBe("Slide 2 of 2. Step 0 of 1");
  expect(waiting()).toEqual(["Three"]);
  // An earlier slide is complete, and nothing on it plays again.
  await press("ArrowLeft");
  expect(status(stage())).toBe("Slide 1 of 2. Step 2 of 2");
  expect(waiting()).toEqual([]);
  expect(words(stage(), "[data-enter]")).toEqual([]);
  expect(words(current(), "[data-enter]")).toEqual([]);
  await press("Home");
  expect(waiting()).toEqual(["One", "Two"]);
});
it("says what the buttons do, and stops at the very end", async () => {
  await mount(show(deck));
  const button = (name: string) =>
    stage()?.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
  const off = (name: string) => button(name)?.getAttribute("aria-disabled") === "true";
  expect(off("Previous slide")).toBe(true);
  await act(async () => button("Show the next thing")?.click());
  expect(waiting()).toEqual(["Two"]);
  expect(off("Hide the last thing shown")).toBe(false);
  await press("End");
  expect(off("Previous slide")).toBe(false);
  await act(async () => button("Show the next thing")?.click());
  expect(waiting()).toEqual([]);
  expect(off("Next slide")).toBe(true);
});
it("stays within the slide while someone else takes points away or deletes it", async () => {
  const view = await mount(show(deck));
  await press("ArrowRight");
  await press("ArrowRight");
  const [first, second] = deck.slides as [Deck["slides"][0], Deck["slides"][0]];
  await view.render(show({ ...deck, slides: [{ ...first, body: "- One" }, second] }));
  expect(status(stage())).toBe("Slide 1 of 2. Step 1 of 1");
  await view.render(show({ ...deck, slides: [second] }));
  expect(status(stage())).toBe("Slide 1 of 1. Step 0 of 1");
  expect(waiting()).toEqual(["Three"]);
});
it("counts the steps that show something and follows a change to the current step", async () => {
  const withClicks = (...clicks: number[]): Deck => ({
    ...deck,
    slides: [
      {
        ...newSlide("a"),
        objects: clicks.map((entranceClick) => ({
          id: String(entranceClick),
          x: 0,
          y: 0,
          width: 40,
          height: 20,
          text: String(entranceClick),
          entranceClick,
        })),
      },
    ],
  });
  const view = await mount(show(withClicks(3, 7, 42)));
  const speaker = (await mount(h(PresenterWindow, { channelId: "test" }))).host;
  expect(status(stage())).toBe("Slide 1 of 1. Step 0 of 3");
  await press("ArrowRight");
  await press("ArrowRight");
  expect(waiting()).toEqual(["42\n"]);
  expect(status(speaker)).toBe("Slide 1 of 1. Step 2 of 3");
  await view.render(show(withClicks(3, 42)));
  expect(status(stage())).toBe("Slide 1 of 1. Step 1 of 2");
  await press("ArrowLeft");
  expect(waiting()).toEqual(["3\n", "42\n"]);
  expect(status(speaker)).toBe("Slide 1 of 1. Step 0 of 2");
});
it("does not play anything again after a black screen", async () => {
  await mount(show(deck));
  await press("ArrowRight");
  expect(words(stage(), "[data-enter]")).toEqual(["One"]);
  await press("b");
  await press("b");
  expect(words(stage(), "[data-enter]")).toEqual([]);
  expect(waiting()).toEqual(["Two"]);
});
