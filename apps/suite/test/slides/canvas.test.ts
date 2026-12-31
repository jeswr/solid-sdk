// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { newDeck, newSlide, PALETTES, TEXT_COLOURS } from "@jeswr/solid-slides";
import type { Editor } from "@tiptap/react";
import { use } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, deferred, h, mount } from "../drive-ui-dom";

const reads = vi.hoisted(() => ({
  drawing: vi.fn(),
  image: vi.fn(),
}));
vi.mock("../../src/apps/slides/lib/data/drawing", async (original) => ({
  ...(await original<typeof import("../../src/apps/slides/lib/data/drawing")>()),
  loadSlideDrawing: reads.drawing,
}));
vi.mock("@jeswr/solid-slides", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-slides")>()),
  readSlideImage: reads.image,
}));

import { SlideCanvas } from "../../src/apps/slides/components/slide-canvas";
import { SlideTextField, SlideTitleField } from "../../src/apps/slides/components/slide-fields";
import {
  DRAWING_ALT,
  SharedDeckContext,
  SlideSessionContext,
} from "../../src/apps/slides/components/slide-picture";
import { FitText, RefitContext } from "../../src/apps/slides/components/slide-text";
import { DrawingError } from "../../src/apps/slides/lib/data/drawing";

vi.stubGlobal("matchMedia", () => ({ matches: false }));
const deck = newDeck("Deck", new Date(0));
const drawing = "https://pod.example/whiteboard/board.ttl";
/** Pictures are remembered per session, so every view here signs in afresh. */
const signIn = () => ({ mode: "demo", storageUrl: "https://pod.example/", fetch: vi.fn() });
let session = signIn();
const show = (slide: object, thumbnail = false, value?: unknown) =>
  mount(
    h(
      SlideSessionContext,
      { value: (value === undefined ? session : value) as never },
      h(SlideCanvas, {
        slide: { ...newSlide("a"), ...slide },
        deck,
        mode: thumbnail ? "thumbnail" : "stage",
      }),
    ),
  );
beforeEach(() => {
  session = signIn();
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
  expect(view.host.textContent).toContain("Drawing unavailable. Check that it still exists");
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
  expect(view.host.textContent).toContain("Picture unavailable. Check that it still exists");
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
  expect(view.host.textContent).toContain(
    "This picture is on another website, images.example.org.",
  );
  const button = [...view.host.querySelectorAll("button")].find(
    (element) => element.textContent === "Load picture",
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
it("asks for a private picture in someone else's presentation, and again once allowed", async () => {
  const url = "https://alice.example/slides/plan.ttl";
  const image = "https://alice.example/slides/plot.png";
  const onPrivate = vi.fn();
  const node = (allowed: number) =>
    h(
      SlideSessionContext,
      { value: session as never },
      h(
        SharedDeckContext,
        { value: { url, allowed, onPrivate } },
        h(SlideCanvas, {
          slide: { ...newSlide("a"), layout: "image", image, imageAlt: "Plot" },
          deck,
        }),
      ),
    );
  reads.image.mockRejectedValueOnce(new DrawingError(401, image));
  const view = await mount(node(0));
  await act(async () => {});
  expect(view.host.textContent).toContain("This picture is private.");
  expect(onPrivate).toHaveBeenCalledWith(image);
  reads.image.mockResolvedValue(new Blob(["png"]));
  await view.render(node(1));
  await act(async () => {});
  expect(view.host.querySelector("img")?.getAttribute("alt")).toBe("Plot");
  await view.unmount();
});

it("shows the same ink and highlight on the slide and in a table cell", async () => {
  const words = `<mark style="background-color:${PALETTES.dark.paper}">In <span style="color:${TEXT_COLOURS.Lilac}">colour</span></mark>`;
  const css = (colour: string) => {
    const el = document.createElement("span");
    el.style.color = colour;
    return el.style.color;
  };
  const view = await show({
    layout: "title-and-body",
    body: `${words}\n\n| Title |\n| --- |\n| ${words} |`,
  });
  const marks = [...view.host.querySelectorAll("mark")];
  expect(marks).toHaveLength(2);
  for (const mark of marks) {
    expect(mark.textContent).toBe("In colour");
    expect(mark.style.backgroundColor).toBe(css(PALETTES.dark.paper));
    expect(mark.style.color).toBe(css(TEXT_COLOURS.White));
    expect(mark.querySelector("span")?.style.color).toBe(css(TEXT_COLOURS.Lilac));
  }
  await view.unmount();
});

it("keeps joined cells across the heading and names each column when showing the slide", async () => {
  const view = await show({
    layout: "title-and-body",
    body: "| <!--sld-merge:1x2-->Time | <!--sld-merge:2x1-->Days |  |\n| --- | --- | --- |\n|  | Sat | Sun |\n| 10 | <!--sld-merge:2x1-->Open |  |",
  });
  const table = view.host.querySelector("table");
  const headings = [...(table?.querySelectorAll("th") ?? [])];
  expect(headings.map((th) => [th.scope, th.colSpan, th.rowSpan, th.textContent])).toEqual([
    ["col", 1, 2, "Time"],
    ["col", 2, 1, "Days"],
  ]);
  expect(table?.querySelectorAll("tbody > tr")).toHaveLength(3);
  expect(table?.querySelector("td[colspan='2']")?.textContent).toBe("Open");
  await view.unmount();
});

it("shows a table as one, with its headings, links and columns to one side", async () => {
  // A table used to lose its lines and cells: "ItemCostRope40".
  const view = await show({
    title: "Costs",
    body: "Before\n\n| Item | Cost |\n| --- | --: |\n| **Rope** &lt;b&gt;<br>[shop](https://x.example/) | 40 |\n\n- After",
  });
  const table = view.host.querySelector("table");
  const cells = (name: string) =>
    [...(table?.querySelectorAll(name) ?? [])].map((cell) => cell.innerHTML);
  expect(cells("thead th")).toEqual(["Item", "Cost"]);
  expect(cells("tbody td")).toEqual([
    '<strong>Rope</strong> &lt;b&gt;<br><a href="https://x.example/" rel="noopener noreferrer">shop</a>',
    "40",
  ]);
  expect(table?.querySelectorAll("td")[1]?.style.textAlign).toBe("right");
  const order = [...view.host.querySelectorAll(".sld-markdown")].map(
    (part) => part.firstElementChild?.localName,
  );
  expect(order).toEqual(["p", "table", "ul"]);
  await view.unmount();
});
it("fits text to its box again once it is there: on opening a slide, and after an undo", async () => {
  // The box was measured while the editor was still empty, so a long slide opened running off it.
  const refit = vi.fn();
  const field = (value: string) =>
    h(
      RefitContext,
      { value: refit },
      h(SlideTextField, {
        value,
        label: "Slide text",
        placeholder: "",
        onChange: () => {},
        onEditor: () => {},
        onLink: () => {},
      }),
    );
  const seen: (string | null)[] = [];
  let host: HTMLElement | undefined;
  refit.mockImplementation(() =>
    seen.push((host ?? document.body).querySelector(".tiptap")?.textContent ?? null),
  );
  const view = await mount(field("Many lines"));
  host = view.host;
  expect(refit).toHaveBeenCalled();
  seen.length = 0;
  await view.render(field("As before"));
  expect(seen).toEqual(["As before"]);
  await view.unmount();
  // The box hands its own fitting down to what is inside it.
  let given: (() => void) | undefined;
  const Inside = () => {
    given = use(RefitContext);
    return null;
  };
  const onFit = vi.fn();
  const box = { x: 0, y: 0, w: 100, h: 50 };
  const fitted = await mount(
    h(FitText, { box, size: 20, className: "", watch: "", onFit, children: h(Inside) }),
  );
  onFit.mockClear();
  given?.();
  expect(onFit).toHaveBeenCalledOnce();
  await fitted.unmount();
});

// The cursor went to the end of a title, and from a paragraph into the next one.
it("keeps the cursor beside its words when someone else's arrive in the same text", async () => {
  const title = (value: string) =>
    h(SlideTitleField, { value, onChange: () => {}, onEnter: () => {} });
  const heading = await mount(title("The gate opens"));
  const field = heading.host.querySelector("textarea") as HTMLTextAreaElement;
  field.focus();
  field.setSelectionRange(4, 8);
  await heading.render(title("Today: The gate opens at noon"));
  expect([field.selectionStart, field.selectionEnd]).toEqual([11, 15]);
  await heading.unmount();

  const onChange = vi.fn();
  let editor: Editor | null = null;
  const body = (value: string) =>
    h(SlideTextField, {
      value,
      label: "Slide text",
      placeholder: "",
      onChange,
      onEditor: (next: Editor | null) => {
        editor = next;
      },
      onLink: () => {},
    });
  const view = await mount(body("The gate opens\n\nSecond paragraph"));
  const goTo = (place: number) =>
    act(async () => {
      editor?.commands.setTextSelection(place);
    });
  await goTo(15);
  await view.render(body("The gate opens at noon\n\nSecond paragraph"));
  await act(async () => {
    editor?.view.dispatch(editor.state.tr.insertText("!"));
  });
  expect(onChange).toHaveBeenLastCalledWith("The gate opens! at noon\n\nSecond paragraph");
  await goTo(33);
  await view.render(body("Bring tea\n\nThe gate opens! at noon\n\nSecond paragraph"));
  await act(async () => {
    editor?.view.dispatch(editor.state.tr.insertText("?"));
  });
  expect(onChange.mock.lastCall?.[0]).toMatch(
    /^Bring tea\n\nThe gate opens! at noon\n\nSecond.*\?/,
  );
  await view.unmount();
});
