// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
  save: vi.fn(async (_blob: Blob, _name: string, _type?: string) => true),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: mocks.toast,
}));
vi.mock("../src/lib/native/save-file", () => ({ saveBlob: mocks.save }));

import { ChartWorkspace } from "../src/apps/sheets/components/chart-workspace";
import { chartPicture, pictureDrawing } from "../src/apps/sheets/lib/charts/picture";
import { shiftChartRanges } from "../src/apps/sheets/lib/charts/range";
import { type ChartSpec, readCharts, withCharts } from "../src/apps/sheets/lib/charts/spec";
import {
  type AnchorDeletions,
  WorkbookCommentAnchors,
} from "../src/apps/sheets/lib/comments/anchors";
import type { GridLayout, GridView, SheetEngine, Snapshot } from "../src/apps/sheets/lib/contract";
import type { StructuralEdit } from "../src/apps/sheets/lib/refs";
import { act, click, h, mount } from "./drive-ui-dom";

vi.stubGlobal("XMLSerializer", window.XMLSerializer);
vi.stubGlobal("PointerEvent", window.PointerEvent);
const ends = (count: number, size: number) =>
  Array.from({ length: count }, (_, i) => (i + 1) * size);
const at = { dx: 0, dy: 0, width: 400, height: 200 };
const spec: ChartSpec = {
  id: "rent",
  sheetId: "data",
  range: "A1:B3",
  type: "column",
  title: "Rent",
  legend: true,
  series: "columns",
  place: { row: 5, column: 0, ...at },
};
const { place: _, ...unplaced } = spec;

function book(charts: ChartSpec[]): Snapshot {
  const sheet = { rowCount: 100, columnCount: 20 };
  return withCharts(
    {
      sheets: {
        data: {
          ...sheet,
          name: "Data",
          cellData: {
            0: { 0: { v: "Month" }, 1: { v: "Rent" } },
            1: { 0: { v: "Jan" }, 1: { v: 10 } },
            2: { 0: { v: "Feb" }, 1: { v: 20 } },
          },
        },
        other: { ...sheet, name: "Other", cellData: {} },
      },
    },
    charts,
  );
}

async function open(charts: ChartSpec[], { readOnly = false, panel = false, width = 1000 } = {}) {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  let data = book(charts);
  let layout: GridLayout | undefined = {
    sheetId: "data",
    scale: 1,
    rows: ends(100, 20),
    columns: ends(20, 100),
    cells: { left: 40, top: 20, width, height: 600 },
    frozen: { left: 0, top: 0, width: 0, height: 0 },
    scroll: { left: 0, top: 0 },
  };
  const layouts = new Set<() => void>();
  const values = new Set<() => void>();
  const structures = new Set<(edit: StructuralEdit) => void>();
  const view: GridView = {
    host,
    layout: () => layout,
    onLayout: (listener) => {
      layouts.add(listener);
      return () => layouts.delete(listener);
    },
    show: vi.fn(),
    wheel: vi.fn(),
  };
  const anchors = new WorkbookCommentAnchors(data);
  const engine = {
    trackCommentDraft: anchors.track.bind(anchors),
    snapshot: () => structuredClone(data),
    peek: () => ({ ...data }),
    view: () => view,
    setCharts: vi.fn((next) => {
      data = { ...data, charts: next };
      for (const listener of values) listener();
    }),
    onValuesChange: (listener: () => void) => {
      values.add(listener);
      return () => values.delete(listener);
    },
    selection: () => ({ sheetId: "data", range: "A1:B3" }),
    commitEdit: vi.fn(() => false),
    focus: vi.fn(),
    onStructure: (listener: (edit: StructuralEdit) => void) => {
      structures.add(listener);
      return () => structures.delete(listener);
    },
  };
  const onOpen = vi.fn();
  const onClose = vi.fn();
  const element = (shown: boolean) =>
    h(ChartWorkspace, {
      engine: engine as unknown as SheetEngine,
      snapshot: data,
      readOnly,
      open: shown,
      onOpen,
      onClose,
    });
  const ui = await mount(element(panel));
  return {
    ui,
    host,
    view,
    engine,
    onOpen,
    onClose,
    panel: (shown: boolean) => ui.render(element(shown)),
    look: (next: Partial<GridLayout> | undefined) =>
      act(() => {
        layout = next && ({ ...layout, ...next } as GridLayout);
        for (const listener of layouts) listener();
      }),
    change: (next: ChartSpec[]) => act(() => engine.setCharts(withCharts({}, next).charts)),
    charts: () => readCharts(data).charts,
    structures,
    anchors,
    structural(edit: StructuralEdit, inverse?: AnchorDeletions) {
      const removed = anchors.shift(edit);
      if (inverse) anchors.revive(inverse);
      for (const listener of structures) listener(edit);
      return removed;
    },
    /** Rows put in above everything, by this person or another. */
    insertRows: (count: number, sheet = "data") =>
      act(() => {
        const edit = { sheet, axis: "row", kind: "insert", index: 1, count } as const;
        anchors.shift(edit);
        engine.setCharts(
          withCharts({}, shiftChartRanges(readCharts(data).charts, sheet, edit)).charts,
        );
        for (const listener of structures) listener(edit);
      }),
    box: (id = "rent") => host.querySelector(`[data-chart="${id}"]`) as HTMLElement,
  };
}
type Opened = Awaited<ReturnType<typeof open>>;

const press = (element: Element, key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
    );
  });
async function pointer(element: Element, type: string, x: number, y: number, init = {}) {
  const box = element.closest("[data-chart]") as HTMLElement | null;
  if (box) box.setPointerCapture = vi.fn();
  await act(() => {
    element.dispatchEvent(
      new PointerEvent(`pointer${type}`, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        clientX: x,
        clientY: y,
        ...init,
      }),
    );
  });
}
async function drag(element: Element, x: number, y: number, init = {}) {
  await pointer(element, "down", 100, 100, init);
  await pointer(element, "move", 100 + x, 100 + y, init);
  await pointer(element, "up", 100 + x, 100 + y, init);
}
/** Choose from a chart's own menu. */
async function choose(o: Opened, item: string) {
  const trigger = o.box().querySelector("button") as HTMLElement;
  await press(trigger, "ArrowDown");
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const found = items().find((node) => node.textContent === item);
  if (!found) throw new Error(`Missing ${item}: ${items().map((node) => node.textContent)}`);
  await click(found);
}

it("draws the visible sheet's charts over its cells, and only those", async () => {
  const o = await open([spec, { ...spec, id: "far", sheetId: "other", title: "" }]);
  expect(o.host.querySelectorAll("[data-chart]")).toHaveLength(1);
  expect(o.box().style).toMatchObject({ left: "40px", top: "120px", width: "400px" });
  expect(o.box().querySelector("svg title")?.textContent).toBe("Rent");
  await o.look({ scroll: { left: 0, top: 150 }, scale: 0.5 });
  expect(o.box().style).toMatchObject({ top: "-5px", transform: "scale(0.5)" });
  expect(o.box().style.clipPath).toContain("inset(50px");
  await o.look({ sheetId: "other" });
  expect(o.host.querySelector("[data-chart]")?.getAttribute("aria-label")).toBe(
    "Chart: Untitled chart",
  );
  await o.look(undefined);
  expect(o.host.querySelector("[data-chart]")).toBeNull();
});

it("finds a place for an old chart without saving anything, and keeps it there", async () => {
  const o = await open([unplaced, { ...unplaced, id: "two" }]);
  const { left } = o.box().style;
  expect(left).toBe("264px");
  expect(o.box("two").style.left).toBe("40px");
  expect(o.engine.setCharts).not.toHaveBeenCalled();
  // Its range grew: it moves out of the way.
  await o.change([{ ...unplaced, range: "A1:D3" }]);
  expect(o.box().style.left).toBe("464px");
});

it("moves and sizes a chart with the mouse", async () => {
  const o = await open([spec]);
  await o.look({ scale: 2 });
  await pointer(o.box(), "down", 100, 100);
  expect(document.activeElement).toBe(o.box());
  expect(o.engine.commitEdit).toHaveBeenCalled();
  await pointer(o.box(), "move", 101, 101);
  await pointer(o.box(), "move", 160, 150, { pointerId: 9 });
  await pointer(o.box(), "move", 160, 150);
  expect(o.engine.setCharts).not.toHaveBeenCalled();
  expect(o.box().style.left).toBe("100px");
  await pointer(o.box(), "up", 160, 150, { pointerId: 9 });
  await pointer(o.box(), "up", 160, 150);
  expect(o.charts()[0]?.place).toEqual({ ...at, row: 6, column: 0, dx: 30, dy: 5 });
  await o.look({ scale: 1 });
  await drag(o.box().querySelector(".sht-chart-corner") as Element, -50, 20);
  expect(o.charts()[0]?.place).toMatchObject({ row: 6, width: 350, height: 220 });
  // Not with the other button, by a press alone, or when the drag is interrupted.
  o.engine.setCharts.mockClear();
  await drag(o.box(), 50, 50, { button: 2 });
  await drag(o.box(), 1, 1);
  await pointer(o.box(), "down", 100, 100);
  await pointer(o.box(), "move", 200, 200);
  await pointer(o.box(), "cancel", 200, 200);
  await drag(o.box(), -9999, 0);
  await drag(o.box(), -9999, 0);
  expect(o.engine.setCharts).toHaveBeenCalledTimes(1);
});

it("scrolls the sheet with a finger until a tap has chosen the chart", async () => {
  const o = await open([spec]);
  const touch = { pointerType: "touch" };
  await drag(o.box(), 5, -40, touch);
  expect(o.view.wheel).toHaveBeenCalledWith(expect.objectContaining({ deltaX: -5, deltaY: 40 }));
  expect(document.activeElement).not.toBe(o.box());
  await drag(o.box(), 0, 0, touch);
  expect(document.activeElement).toBe(o.box());
  await drag(o.box(), 0, 40, touch);
  expect(o.charts()[0]?.place).toMatchObject({ row: 7 });
});

it("moves, sizes, edits and leaves a chart with the keyboard, and takes a move back", async () => {
  const beside = { ...spec, id: "beside", sheetId: "other" };
  const o = await open([spec, beside]);
  await press(o.box(), "ArrowRight");
  expect(o.charts()[1]).toEqual(beside);
  await press(o.box(), "ArrowDown", { shiftKey: true });
  expect(o.charts()[0]?.place).toMatchObject({ dx: 10, height: 210 });
  await press(o.box(), "z", { ctrlKey: true });
  await press(o.box(), "Z", { metaKey: true });
  await press(o.box(), "z", { ctrlKey: true });
  expect(o.charts()[0]?.place).toEqual(spec.place);
  o.engine.setCharts.mockClear();
  await press(o.box(), "ArrowRight", { ctrlKey: true });
  await press(o.box(), "a");
  await press(o.box().querySelector("svg") as Element, "ArrowRight");
  expect(o.engine.setCharts).not.toHaveBeenCalled();
  await press(o.box(), "Escape");
  expect(o.engine.focus).toHaveBeenCalled();
  await press(o.box(), "Enter");
  expect(o.onOpen).toHaveBeenCalledOnce();
  await o.panel(true);
  expect((document.activeElement as HTMLInputElement).value).toBe("Rent");
});

it("opens the editor with a double click, and keeps a move made while it is open", async () => {
  const o = await open([spec], { panel: true });
  const twice = (element: Element) =>
    act(() => {
      element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
  await twice(o.box().querySelector("button") as Element);
  expect(document.querySelector("form")).toBeNull();
  await twice(o.box());
  await press(o.box(), "ArrowRight");
  await act(() => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(o.charts()[0]?.place?.dx).toBe(10);
  await o.change([unplaced]);
  await twice(o.box());
  await act(() => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(o.charts()).toEqual([unplaced]);
});

it("deletes a chart at once, with an Undo that keeps what else changed since", async () => {
  const other = { ...spec, id: "other", title: "" };
  const o = await open([spec, other]);
  await press(o.box(), "ArrowLeft");
  expect(o.charts()).toEqual([spec, other]);
  await press(o.box(), "Delete");
  expect(o.charts()).toEqual([other]);
  expect(o.engine.focus).toHaveBeenCalled();
  const [message, options] = mocks.toast.mock.lastCall as unknown as [
    string,
    { action: { onClick(): void } },
  ];
  expect(message).toBe("Deleted “Rent”");
  await act(() => options.action.onClick());
  await act(() => options.action.onClick());
  expect(o.charts()).toEqual([other, spec]);
  await press(o.box("other"), "Backspace");
  expect(mocks.toast.mock.lastCall?.[0]).toBe("Deleted the chart");
  await choose(o, "Edit chart");
  expect(o.onOpen).toHaveBeenCalledOnce();
  await choose(o, "Delete chart");
  expect(o.charts()).toEqual([]);
});

it("lets a viewer look, download and nothing else", async () => {
  const o = await open([spec], { readOnly: true });
  await drag(o.box(), 60, 60);
  for (const key of ["ArrowRight", "Delete", "Enter"]) await press(o.box(), key);
  await act(() => {
    o.box().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  expect(o.engine.setCharts).not.toHaveBeenCalled();
  expect(o.onOpen).not.toHaveBeenCalled();
  expect(o.box().querySelector(".sht-chart-corner")).toBeNull();
  await expect(choose(o, "Edit chart")).rejects.toThrow(
    "Missing Edit chart: Copy as picture,Download as picture",
  );
  await press(o.box(), "Escape");
  expect(o.engine.focus).toHaveBeenCalled();
});

it("puts a new chart beside its cells, closes the panel and gives it the keyboard", async () => {
  const right = { ...spec, place: { ...at, row: 0, column: 10 } };
  const o = await open([right, { ...unplaced, id: "old", sheetId: "other" }], { panel: true });
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((node) => node.textContent === text) as Element;
  await click(button("Insert chart"));
  await act(() => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  const added = o.charts()[2] as ChartSpec;
  expect(added.place).toMatchObject({ row: 0, column: 2, dx: 24 });
  expect(o.onClose).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(o.box(added.id));
  // The person went to another sheet meanwhile: it is placed when its own sheet is seen.
  await click(button("Insert chart"));
  await o.look({ sheetId: "other" });
  await act(() => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(o.charts()[3]).not.toHaveProperty("place");
  expect(o.view.show).toHaveBeenLastCalledWith("data", { row: 0, column: 0 });
  // Somebody else deleted it before it could be shown.
  await o.change([]);
  expect(o.view.show).toHaveBeenCalledOnce();
});

it("lists the charts of every sheet in the panel, and brings each on screen", async () => {
  const lost: ChartSpec = { ...unplaced, id: "lost", sheetId: "gone", range: null, title: "" };
  const far: ChartSpec = { ...spec, id: "far", sheetId: "other", title: "Far" };
  const o = await open([spec, far, lost], { panel: true });
  const rows = [...document.querySelectorAll("article")];
  expect(rows.map((row) => row.querySelector("p")?.textContent)).toEqual([
    "Column chart on Data, A1:B3",
    "Column chart on Other, A1:B3",
    "Column chart",
  ]);
  expect(rows[2]?.querySelector('[role="status"]')?.textContent).toContain("no longer available");
  // The picture is on the sheet, not here too.
  expect(rows[0]?.querySelector("svg")).toBeNull();
  const inRow = (row: number, text: string) => {
    const buttons = [...(rows[row]?.querySelectorAll("button") ?? [])];
    return click(buttons.find((node) => node.textContent === text) as Element);
  };
  const show = (row: number) => inRow(row, "Show on the sheet");
  await inRow(1, "Edit chart");
  expect((document.activeElement as HTMLInputElement).value).toBe("Far");
  await show(0);
  expect(document.activeElement).toBe(o.box());
  expect(o.view.show).not.toHaveBeenCalled();
  await o.look({ scroll: { left: 0, top: 500 } });
  await show(0);
  await act(() =>
    vi.waitFor(() => expect(o.view.show).toHaveBeenLastCalledWith("data", spec.place)),
  );
  await show(1);
  expect(o.view.show).toHaveBeenLastCalledWith("other", far.place);
  await o.look({ sheetId: "other", scroll: { left: 0, top: 0 } });
  expect(document.activeElement).toBe(o.box("far"));
  expect(o.onClose).not.toHaveBeenCalled();
  // On a phone the panel covers the cells.
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  await show(1);
  expect(o.onClose).toHaveBeenCalledOnce();
  vi.stubGlobal("matchMedia", undefined);
});

// The sheet used to jump to the chart, and its data left the screen, because the panel still took
// its room when the chart was added.
it("stays where it is for a chart that fits once the panel has closed", async () => {
  const o = await open([spec], { panel: true });
  await o.look({ cells: { left: 40, top: 20, width: 100, height: 600 } });
  const show = [...document.querySelectorAll("button")].find(
    ({ textContent }) => textContent === "Show on the sheet",
  );
  await click(show as Element);
  await o.look({ cells: { left: 40, top: 20, width: 1000, height: 600 } });
  await act(() => new Promise((resolve) => setTimeout(resolve, 350)));
  expect(o.view.show).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(o.box());
});

it("brings a chart on screen when the Tab key reaches it", async () => {
  const o = await open([spec]);
  await act(() => o.box().focus());
  expect(o.view.show).not.toHaveBeenCalled();
  await act(() => o.box().blur());
  for (const cells of [
    { left: 40, top: 20, width: 0, height: 600 },
    { left: 40, top: 20, width: 1000, height: 90 },
  ]) {
    await o.look({ cells });
    await act(() => o.box().focus());
    await act(() => o.box().blur());
  }
  expect(o.view.show).toHaveBeenCalledTimes(2);
  await o.look({
    cells: { left: 40, top: 20, width: 1000, height: 600 },
    scroll: { left: 0, top: 900 },
  });
  await act(() => (o.box().querySelector("button") as HTMLElement).focus());
  expect(o.view.show).toHaveBeenCalledTimes(2);
  await act(() => o.box().focus());
  expect(o.view.show).toHaveBeenCalledTimes(3);
});

it("says why a chart has nothing to draw", async () => {
  const o = await open([{ ...spec, range: null }]);
  expect(o.box().querySelector('[role="status"]')?.textContent).toContain("Data range deleted");
  await choose(o, "Download as picture");
  expect(mocks.save).not.toHaveBeenCalled();
  vi.stubGlobal("navigator", { clipboard: { write: vi.fn(async () => {}) } });
  vi.stubGlobal("ClipboardItem", class {});
  await choose(o, "Copy as picture");
  await vi.waitFor(() =>
    expect(mocks.toast.error).toHaveBeenCalledWith(
      expect.stringContaining("didn't let Sheets copy"),
    ),
  );
  expect(mocks.toast.success).not.toHaveBeenCalled();
});

it("downloads a chart as a picture, and says when it can't", async () => {
  const drawn: string[] = [];
  let decode = async () => {};
  vi.stubGlobal(
    "Image",
    class {
      set src(value: string) {
        drawn.push(decodeURIComponent(value));
      }
      decode = () => decode();
    },
  );
  let blob: Blob | null = new Blob(["png"]);
  const drawImage = vi.fn();
  const { prototype } = window.HTMLCanvasElement;
  const context = vi.spyOn(prototype, "getContext").mockReturnValue({ drawImage } as never);
  vi.spyOn(prototype, "toBlob").mockImplementation((done) => done(blob));
  const o = await open([{ ...spec, title: "Rent 1/2" }]);
  await choose(o, "Download as picture");
  await vi.waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(blob, "Rent 1-2.png", "image/png"),
  );
  expect(drawn[0]).toContain("Rent 1/2</text>");
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 960, 704);
  await o.change([{ ...spec, title: "" }]);
  await choose(o, "Download as picture");
  await vi.waitFor(() =>
    expect(mocks.save).toHaveBeenLastCalledWith(blob, "Chart.png", "image/png"),
  );
  await o.change([{ ...spec, title: "NUL.pdf" }]);
  await choose(o, "Download as picture");
  expect(mocks.save).toHaveBeenLastCalledWith(blob, "_NUL.pdf.png", "image/png");
  const wide = "週".repeat(150);
  await o.change([{ ...spec, title: `..\u202eCosts:\\${wide}` }]);
  await choose(o, "Download as picture");
  const file = mocks.save.mock.lastCall?.[1] as string;
  expect(file).toMatch(/^[-\s]*Costs-+週+\.png$/);
  expect(new TextEncoder().encode(file).length).toBeLessThanOrEqual(255);
  await o.change([{ ...spec, title: "" }]);
  // The browser is given the drawing to wait for, or says no.
  const copied: Promise<Blob>[] = [];
  const write = vi.fn(async ([item]: { data: Record<string, Promise<Blob>> }[]) => {
    copied.push(item?.data["image/png"] as Promise<Blob>);
  });
  vi.stubGlobal(
    "ClipboardItem",
    class {
      constructor(readonly data: Record<string, Promise<Blob>>) {}
    },
  );
  vi.stubGlobal("navigator", { clipboard: { write } });
  await choose(o, "Copy as picture");
  await vi.waitFor(() => expect(mocks.toast.success).toHaveBeenCalledOnce());
  expect(await copied[0]).toBe(blob);
  write.mockRejectedValue(new Error("No"));
  await choose(o, "Copy as picture");
  await vi.waitFor(() =>
    expect(mocks.toast.error).toHaveBeenCalledWith(
      expect.stringContaining("didn't let Sheets copy"),
    ),
  );
  blob = null;
  await expect(
    chartPicture(o.box().querySelector("svg") as SVGSVGElement, { title: "", legend: [] }),
  ).rejects.toThrow("No picture");
  context.mockReturnValue(null);
  blob = new Blob(["blank canvas"]);
  const chart = o.box().querySelector("svg") as SVGSVGElement;
  // The label under the pointer is not a part of the picture.
  const tip = document.createElementNS("http://www.w3.org/2000/svg", "text");
  tip.setAttribute("class", "sht-chart-tip");
  tip.textContent = "Under the pointer";
  chart.append(tip);
  expect(pictureDrawing(chart, { title: "", legend: [] }).markup).not.toContain(
    "Under the pointer",
  );
  tip.remove();
  await expect(chartPicture(chart, { title: "", legend: [] })).rejects.toThrow("No picture");
  decode = () => Promise.reject(new Error("broken"));
  await choose(o, "Download as picture");
  await vi.waitFor(() =>
    expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't download this chart. Try again."),
  );
});

it("keeps wide labels on the picture and encodes cell text as plain XML", () => {
  const chart = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const point = document.createElementNS(chart.namespaceURI, "text");
  point.textContent = "A\u0000&B\ud800";
  chart.append(point);
  const title = "Total cost ".repeat(11).trim();
  const name = "銘".repeat(110);
  const { markup, height } = pictureDrawing(chart, { title, legend: [{ name, colour: "red" }] });
  expect(height).toBeGreaterThan(352);
  expect(() => encodeURIComponent(markup)).not.toThrow();
  const xml = new window.DOMParser().parseFromString(markup, "image/svg+xml");
  expect(xml.querySelector("parsererror")).toBeNull();
  expect(xml.documentElement.textContent?.replaceAll(" ", "")).toContain(title.replaceAll(" ", ""));
  expect(xml.documentElement.textContent).toContain(name);
  expect(xml.documentElement.textContent).toContain("A�&B�");
});

it("measures the actual font when available and limits each key to a readable length", () => {
  const chart = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const context = { font: "", measureText: (text: string) => ({ width: text.length * 11 }) };
  vi.stubGlobal("CanvasRenderingContext2D", class {});
  const measure = vi
    .spyOn(window.HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(context as never);
  try {
    const { markup } = pictureDrawing(chart, {
      title: "Title",
      legend: Array.from({ length: 120 }, (_, i) => ({
        name: i % 2 === 0 ? "X".repeat(250) : "Key",
        colour: "blue",
      })),
    });
    expect(markup).toContain("…");
    expect(markup).toContain("more");
    expect(context.font).toContain("14px");
  } finally {
    vi.stubGlobal("CanvasRenderingContext2D", undefined);
    measure.mockRestore();
  }
});

it("bounds the output size for a large legend and counts the entries left out", () => {
  const chart = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const { markup, height } = pictureDrawing(chart, {
    title: "",
    legend: Array.from({ length: 9000 }, () => ({
      name: "A long name for one series of numbers",
      colour: "red",
    })),
  });
  expect(height).toBeLessThan(4096);
  const count = markup.match(/A long name/g)?.length ?? 0;
  expect(markup).toContain(`and ${9000 - count} more`);
});

it("writes a picture's colours out, and wraps a long legend", () => {
  const holder = document.createElement("div");
  holder.innerHTML = `<svg style="color: navy; background-color: silver"><title>x</title><rect fill="red"/><path fill="none" stroke="olive"/><text>Jan</text></svg>`;
  const chart = holder.querySelector("svg") as SVGSVGElement;
  document.body.append(holder);
  const plain = (colour: string) => {
    holder.style.color = colour;
    return getComputedStyle(holder).color;
  };
  const name = "A long name for one series of numbers";
  const { markup, height } = pictureDrawing(chart, {
    title: "",
    legend: [
      { name, colour: "teal" },
      { name, colour: "blue" },
    ],
  });
  expect(markup).toContain(`fill="none" stroke="${plain("olive")}"`);
  expect(markup).toContain(`fill="${plain("silver")}"`);
  expect(markup).toContain(`<text fill="${plain("navy")}" font-size="17">Jan`);
  expect(markup).not.toContain("<title>");
  expect(height).toBe(16 + 280 + 16 + 24 + 16);
  expect(pictureDrawing(chart, { title: "Rent", legend: [] }).height).toBe(320);
  // Nothing is left behind on the page, and a loose drawing is no trouble.
  expect(holder.children).toHaveLength(1);
  chart.remove();
  expect(pictureDrawing(chart, { title: "", legend: [] }).height).toBe(296);
});

// Ctrl+Z used to put it on its old row numbers, away from its cells.
it("takes a move back to the same cells after rows were added above", async () => {
  const o = await open([spec]);
  await press(o.box(), "ArrowRight");
  await o.insertRows(5);
  await o.insertRows(5, "other");
  await press(o.box(), "z", { ctrlKey: true });
  expect(o.charts()[0]?.place).toMatchObject({ row: 10, dx: 0 });
});

// Undo used to bring back a chart of whatever lies in its old cells now.
it("brings a deleted chart back with its own cells after rows were added above", async () => {
  const o = await open([spec]);
  await press(o.box(), "Delete");
  const [, options] = mocks.toast.mock.lastCall as unknown as [
    string,
    { action: { onClick(): void }; onAutoClose(): void },
  ];
  await o.insertRows(5);
  await act(() => options.action.onClick());
  expect(o.charts()).toMatchObject([{ range: "A6:B8", place: { row: 10 } }]);
  expect(o.structures.size).toBe(1);
  await press(o.box(), "Delete");
  expect(o.structures.size).toBe(2);
  const [, later] = mocks.toast.mock.lastCall as unknown as [string, { onAutoClose(): void }];
  later.onAutoClose();
  expect(o.structures.size).toBe(1);
});

const lastUndo = () =>
  (mocks.toast.mock.lastCall as unknown as [string, { action: { onClick(): void } }])[1].action
    .onClick;

it.each([
  ["row", 2],
  ["row", 1],
  ["column", 2],
  ["column", 1],
] as const)("restores the chart with its cells after undoing a %s deletion of size %i", async (axis, count) => {
  const original = { ...spec, range: "A1:B2", place: { row: 0, column: 0, ...at, dx: 4, dy: 7 } };
  const o = await open([original]);
  await press(o.box(), "Delete");
  const undo = lastUndo();
  const remove = { sheet: "data", axis, kind: "delete", index: 1, count } as const;
  const restore = { ...remove, kind: "insert" } as const;
  for (let pass = 0; pass < 2; pass++) {
    const deleted = o.structural(remove);
    o.structural(restore, deleted);
  }
  await act(undo);
  expect(o.charts()).toEqual([original]);
  expect(o.anchors.identitySnapshot().drafts).toEqual({});
  expect(o.anchors.snapshot()).toEqual({});
});

it("restores a rectangular chart source after its boundary rows change order", async () => {
  const o = await open([spec]);
  await press(o.box(), "Delete");
  const remove = { sheet: "data", axis: "row", kind: "delete", index: 1, count: 3 } as const;
  const deleted = o.structural(remove);
  o.structural({ ...remove, kind: "insert" }, deleted);
  o.structural({ ...remove, kind: "reorder", count: 1, destination: 4 });
  await act(lastUndo());
  expect(o.charts()[0]?.range).toBe("A1:B3");
});

it("keeps an unplaced chart with an already deleted source on Undo", async () => {
  const original = { ...unplaced, range: null };
  const o = await open([original]);
  await press(o.box(), "Delete");
  const undo = lastUndo();
  await o.insertRows(2);
  await act(undo);
  expect(o.charts()).toEqual([original]);
});

it("keeps a deleted chart source separate from new rows at the same address", async () => {
  const o = await open([spec]);
  await press(o.box(), "Delete");
  const remove = { sheet: "data", axis: "row", kind: "delete", index: 1, count: 3 } as const;
  o.structural(remove);
  o.structural({ ...remove, kind: "insert" });
  await act(lastUndo());
  expect(o.charts()[0]?.range).toBeNull();
});

it("marks charts with unfamiliar kinds or settings at their place on the sheet", async () => {
  const o = await open([spec]);
  for (const option of [
    { type: "radar" },
    { trend: "curve" },
    { place: { ...spec.place, snap: true } },
  ]) {
    await act(() => o.engine.setCharts({ version: 1, entries: [{ ...spec, ...option }] }));
    expect(o.box()?.textContent).toContain("This version of Sheets can’t draw this chart.");
    expect(o.box().getAttribute("aria-label")).toBe("Chart: Rent");
    expect(o.box().querySelector("svg, button")).toBeNull();
    await press(o.box(), "Enter");
    expect(o.onOpen).not.toHaveBeenCalled();
  }
});

it("restores the full saved chart including extra options on Undo", async () => {
  const whole = {
    ...spec,
    labels: { format: "number" },
    place: { ...(spec.place as NonNullable<ChartSpec["place"]>), radius: 5 },
  };
  const o = await open([whole]);
  await press(o.box(), "Delete");
  await act(lastUndo());
  expect(o.engine.snapshot().charts).toEqual({ version: 1, entries: [whole] });
});

it("keeps all the charts that arrived before Undo when no space remains", async () => {
  const o = await open([spec]);
  await press(o.box(), "Delete");
  const undo = lastUndo();
  const latest = Array.from({ length: 100 }, (_, i) => ({
    ...spec,
    id: String(i),
    sheetId: "other",
  }));
  await o.change(latest);
  await act(undo);
  expect(o.charts()).toEqual(latest);
});

it("ends Undo when the workbook closes", async () => {
  const o = await open([spec]);
  await press(o.box(), "Delete");
  const undo = lastUndo();
  await o.ui.unmount();
  await act(undo);
  expect(o.engine.setCharts).toHaveBeenCalledTimes(1);
  expect(o.structures.size).toBe(0);
});

it("leaves a chart restored by another editor in place when the undo notice closes", async () => {
  const o = await open([spec]);
  await press(o.box(), "Delete");
  const undo = lastUndo();
  const [, notice] = mocks.toast.mock.lastCall as unknown as [string, { onDismiss(): void }];
  const restored = { ...spec, title: "Updated" };
  await o.change([restored]);
  await act(undo);
  notice.onDismiss();
  expect(o.charts()).toEqual([restored]);
  expect(o.structures.size).toBe(1);
});

it("brings the revised chart into view before a keyboard deletion", async () => {
  const o = await open([spec]);
  const latest = book([{ ...spec, title: "Updated" }]);
  vi.spyOn(o.engine, "peek").mockReturnValue(latest);
  await press(o.box(), "Delete");
  expect(o.engine.setCharts).not.toHaveBeenCalled();
  expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringContaining("chart changed"));
  expect(o.box().textContent).toContain("Updated");
});

it.each(["drag", "undo"] as const)("keeps a newer chart position during %s", async (task) => {
  const o = await open([spec]);
  if (task === "drag") {
    await pointer(o.box(), "down", 100, 100);
    await pointer(o.box(), "move", 150, 100);
  } else await press(o.box(), "ArrowRight");
  const elsewhere = { ...spec, place: { row: 9, column: 2, ...at } };
  await o.change([elsewhere]);
  o.engine.setCharts.mockClear();
  if (task === "drag") await pointer(o.box(), "up", 150, 100);
  else await press(o.box(), "z", { ctrlKey: true });
  expect(o.charts()).toEqual([elsewhere]);
  expect(o.engine.setCharts).not.toHaveBeenCalled();
  expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringContaining("position"));
});

it("clears earlier move history only for the chart that moved elsewhere", async () => {
  const other = { ...spec, id: "second", title: "Balance", place: { row: 17, column: 2, ...at } };
  const o = await open([spec, other]);
  const second = () => o.box("second");
  await press(o.box(), "ArrowRight");
  await press(second(), "ArrowDown");
  await press(o.box(), "ArrowRight");
  const elsewhere = { ...spec, place: { row: 9, column: 2, ...at } };
  await o.change([elsewhere, o.charts()[1] as ChartSpec]);
  await press(o.box(), "z", { ctrlKey: true });
  expect(o.charts()[0]).toEqual(elsewhere);
  mocks.toast.error.mockClear();
  await press(o.box(), "z", { ctrlKey: true });
  expect(mocks.toast.error).not.toHaveBeenCalled();
  await press(second(), "z", { ctrlKey: true });
  expect(o.charts()).toEqual([elsewhere, other]);
});

it("leaves a restored chart of a newer kind in place on Undo", async () => {
  const o = await open([spec]);
  await press(o.box(), "Delete");
  const undo = lastUndo();
  const arrived = { version: 1, entries: [{ ...spec, type: "radar", markers: ["cross"] }] };
  await act(() => {
    o.engine.setCharts(arrived);
  });
  o.engine.setCharts.mockClear();
  await act(undo);
  expect(o.engine.snapshot().charts).toEqual(arrived);
  expect(o.engine.setCharts).not.toHaveBeenCalled();
});
