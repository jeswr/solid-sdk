// AUTHORED-BY Claude Opus 5.6
import { newDeck, type Slide, type SlideObject } from "@jeswr/solid-slides";
import { type ReactNode, useState } from "react";
import { expect, it, vi } from "vitest";
import { AnimateTool } from "../../src/apps/slides/components/animate-tool";
import { useObjects } from "../../src/apps/slides/components/use-objects";
import { act, click, h, mount } from "../drive-ui-dom";

// The test page has no portals. "Close" is where the focus is handed back.
const preventDefault = vi.fn();
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  Popover: ({ children }: { children: ReactNode }) => h("div", null, children),
  PopoverTrigger: () => null,
  PopoverContent: ({
    children,
    className,
    onCloseAutoFocus,
  }: {
    children: ReactNode;
    className: string;
    onCloseAutoFocus: (event: unknown) => void;
  }) =>
    h(
      "div",
      { className },
      children,
      h("button", { type: "button", onClick: () => onCloseAutoFocus({ preventDefault }) }, "Close"),
    ),
}));

const box = (id: string, more: Partial<SlideObject> = {}): SlideObject => ({
  id,
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  text: id,
  ...more,
});
/** The tool on a slide that keeps what is changed, as the editor does. */
async function shown(objects: SlideObject[], body = "") {
  const deck = newDeck();
  const start = { ...(deck.slides[0] as Slide), layout: "title-and-body" as const, body, objects };
  const now = {
    slide: start as Slide,
    editing: undefined as unknown as ReturnType<typeof useObjects>,
  };
  const announce = vi.fn();
  const focusStage = vi.fn();
  function Editor() {
    const [slide, setSlide] = useState<Slide>(start);
    now.slide = slide;
    now.editing = useObjects({
      slide,
      deck,
      own: undefined,
      sized: false,
      onSize: () => {},
      editSlide: (_, change) => setSlide(change),
      announce,
      focusStage,
    });
    return h(AnimateTool, {
      slide,
      editing: now.editing,
      open: true,
      setOpen: () => {},
      onPointByPoint: (on) => setSlide((slide) => ({ ...slide, pointByPoint: on })),
    });
  }
  await mount(h(Editor));
  const clicks = () => now.slide.objects?.map(({ entranceClick }) => entranceClick);
  return { now, announce, focusStage, clicks };
}
vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
const panel = () => document.querySelector(".sld-animate") as HTMLElement;
const radio = (name: string) => {
  const label = [...panel().querySelectorAll("label")].find(
    ({ textContent }) => textContent === name,
  );
  return document.getElementById(label?.getAttribute("for") ?? "") as HTMLElement;
};
const button = (name: string) =>
  [...panel().querySelectorAll("button")].find(
    (entry) => (entry.getAttribute("aria-label") ?? entry.textContent) === name,
  ) as HTMLButtonElement;

it("says what to do while nothing is chosen", async () => {
  await shown([box("a")]);
  expect(panel().textContent).toContain("Choose something on the slide to animate it.");
  expect(panel().textContent).toContain("Everything is there from the start.");
});

it("gives what is chosen an effect on a new click, and takes it away again", async () => {
  const { now, announce, clicks } = await shown([
    box("a", { entrance: "fade", entranceClick: 1 }),
    box("b"),
  ]);
  await act(async () => now.editing.choose(["b"]));
  expect(radio("None: there from the start").getAttribute("aria-checked")).toBe("true");
  expect(panel().querySelector("select")).toBeNull();
  await click(radio("Rise"));
  expect(now.slide.objects?.[1]).toMatchObject({ entrance: "rise", entranceClick: 2 });
  expect(announce).toHaveBeenLastCalledWith("Rise");
  expect([...panel().querySelectorAll("option")].map(({ textContent }) => textContent)).toEqual([
    "As the slide opens",
    "On click 1",
    "On click 2",
  ]);
  const when = panel().querySelector("select") as HTMLSelectElement;
  await act(async () => {
    when.value = "0";
    when.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(clicks()).toEqual([1, 0]);
  await click(radio("None: there from the start"));
  expect(now.slide.objects?.[1]).toEqual(box("b"));
});

it("chooses and moves what is in the list", async () => {
  const { now, announce, clicks } = await shown([
    box("a", { entrance: "fade", entranceClick: 1 }),
    box("b", { entrance: "grow", entranceClick: 2 }),
  ]);
  await click(button("On click 2, grow Text box: b"));
  expect(now.editing.chosen.map(({ id }) => id)).toEqual(["b"]);
  expect(button("Move Text box: b later").getAttribute("aria-disabled")).toBe("true");
  await click(button("Move Text box: b later"));
  expect(clicks()).toEqual([1, 2]);
  await click(button("Move Text box: b earlier"));
  expect(clicks()).toEqual([2, 1]);
  expect(announce).toHaveBeenLastCalledWith("On click 1");
  await act(async () => now.editing.choose(["a", "b"]));
  expect(panel().querySelector("select")?.selectedOptions[0]?.textContent).toBe(
    "At different times",
  );
});

it("hands the focus back to what is chosen, or else to its button", async () => {
  const { now, focusStage } = await shown([box("a")]);
  await click(button("Close"));
  expect(preventDefault).not.toHaveBeenCalled();
  await act(async () => now.editing.choose(["a"]));
  await click(button("Close"));
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(focusStage).toHaveBeenLastCalledWith("a");
});

it("shows the text one point at a time", async () => {
  const { now } = await shown([], "- One\n- Two");
  const box = radio("Show the text one point at a time");
  await click(box);
  expect(now.slide.pointByPoint).toBe(true);
  expect(panel().textContent).toContain("one point at a time, on clicks 1 to 2");
  await click(box);
  expect(now.slide.pointByPoint).toBe(false);
});
