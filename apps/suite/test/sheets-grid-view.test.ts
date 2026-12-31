// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@univerjs/preset-sheets-core", () => ({
  IRenderManagerService: "renders",
  DeviceType: { Touch: 3 },
  IShortcutService: "shortcuts",
  SHEET_VIEWPORT_KEY: { VIEW_MAIN: "main" },
  SheetSkeletonManagerService: "skeletons",
}));

import { scrollByTouch } from "../src/apps/sheets/lib/engine/touch";
import { gridView } from "../src/apps/sheets/lib/engine/view";
import "./drive-ui-dom";

const ends = (count: number, size: number) =>
  Array.from({ length: count }, (_, i) => (i + 1) * size);

function grid() {
  const container = document.createElement("div");
  const area = document.createElement("section");
  const canvas = document.createElement("canvas");
  canvas.id = "univer-sheet-main-canvas_book";
  area.append(canvas);
  container.append(area);
  document.body.append(container);
  Object.defineProperties(area, { clientWidth: { value: 812 }, clientHeight: { value: 512 } });
  const events = new Map<string, () => void>();
  let scrolled: () => void = () => {};
  const unsubscribe = vi.fn();
  const viewport = () => ({
    viewportScrollX: 0,
    viewportScrollY: 40,
    // biome-ignore lint/style/useNamingConvention: Univer observable
    onScrollAfter$: {
      subscribeEvent: (listener: () => void) => {
        scrolled = listener;
        return { unsubscribe };
      },
    },
  });
  const state = {
    drawn: true,
    main: viewport(),
    freeze: { startRow: -1, startColumn: -1, xSplit: 0, ySplit: 0 },
    range: { startRow: 4, endRow: 5, startColumn: 1, endColumn: 2 } as object | null,
    active: "data",
  };
  const scrollToCell = vi.fn();
  const sheet = () => ({
    getSheetId: () => state.active,
    getSheet: () => ({ getFreeze: () => state.freeze }),
    getActiveRange: () => (state.range ? { getRange: () => state.range } : null),
    scrollToCell,
  });
  const opened = vi.fn();
  const workbook = {
    startEditing: opened,
    getId: () => "book",
    getActiveSheet: sheet,
    getSheetBySheetId: (id: string) => (id === "gone" ? null : sheet()),
    setActiveSheet: vi.fn((id: string) => {
      state.active = id;
    }),
  };
  const skeleton = {
    rowHeightAccumulation: ends(100, 20),
    columnWidthAccumulation: ends(20, 100),
    rowHeaderWidth: 40,
    columnHeaderHeight: 20,
  };
  const held = { dispose: vi.fn() };
  const shortcuts = { forceDisable: vi.fn(() => held) };
  const clicks = {
    subscribeEvent: vi.fn(
      (_observer: {
        priority: number;
        next(
          pair: [{ deviceType: number }, { skipNextObservers: boolean; stopPropagation(): void }],
        ): void;
      }) => ({ unsubscribe: vi.fn() }),
    ),
  };
  const renders = {
    getRenderUnitById: () =>
      state.drawn
        ? {
            mainComponent: {
              // biome-ignore lint/style/useNamingConvention: Univer observable
              onDblclick$: clicks,
            },
            with: () => ({ getCurrentSkeleton: () => skeleton }),
            scene: {
              getViewport: () => state.main,
              getAncestorScale: () => ({ scaleX: 1, scaleY: 1 }),
            },
          }
        : undefined,
  };
  const stopped = vi.fn();
  const view = gridView(
    container,
    {
      Event: {
        SheetZoomChanged: "zoom",
        SheetSkeletonChanged: "skeleton",
        ActiveSheetChanged: "sheet",
        LifeCycleChanged: "stage",
      },
      addEvent: (name: string, listener: () => void) => {
        events.set(name, listener);
        return { dispose: stopped };
      },
    } as never,
    { get: (token: string) => (token === "shortcuts" ? shortcuts : renders) } as never,
    () => workbook as never,
  );
  const wheels: WheelEvent[] = [];
  canvas.addEventListener("wheel", (event) => wheels.push(event));
  return {
    container,
    area,
    canvas,
    clicks,
    opened,
    view,
    state,
    events,
    scroll: () => scrolled(),
    viewport,
    unsubscribe,
    workbook,
    scrollToCell,
    shortcuts,
    held,
    stopped,
    wheels,
  };
}

beforeEach(() => {
  document.body.replaceChildren();
  vi.stubGlobal("WheelEvent", window.WheelEvent);
  vi.stubGlobal("PointerEvent", window.PointerEvent);
});

describe("the view of the cells", () => {
  it("has a place above the cells once they are drawn, and says where the cells are", () => {
    const g = grid();
    g.state.drawn = false;
    expect(g.view.layout()).toBeUndefined();
    expect(g.view.host.isConnected).toBe(false);
    g.state.drawn = true;
    expect(g.view.layout()).toMatchObject({
      sheetId: "data",
      scale: 1,
      cells: { left: 40, top: 20, width: 760, height: 480 },
      frozen: { left: 0, top: 0, width: 0, height: 0 },
      scroll: { left: 0, top: 40 },
    });
    expect(g.view.host.parentElement).toBe(g.area);
    g.state.freeze = { startRow: 3, startColumn: 2, xSplit: 1, ySplit: 1 };
    expect(g.view.layout()?.frozen).toEqual({ left: 100, top: 40, width: 100, height: 20 });
  });

  it("moves drawings to the new canvas even when no selection event follows a replacement", () => {
    const g = grid();
    const seen: string[] = [];
    const read = () => seen.push(g.view.layout()?.sheetId ?? "");
    g.view.onLayout(read);
    read();
    const next = document.createElement("section");
    next.append(g.canvas);
    g.area.replaceWith(next);
    g.state.active = "remaining";
    g.state.main = g.viewport();
    g.view.refresh();
    expect(g.view.host.parentElement).toBe(next);
    expect(seen).toEqual(["data", "remaining"]);
    expect(g.unsubscribe).toHaveBeenCalledOnce();
    g.view.dispose();
  });

  it("tells of scrolling, zooming and another sheet, until it is let go", () => {
    const g = grid();
    const listener = vi.fn();
    const stop = g.view.onLayout(listener);
    g.view.layout();
    g.view.layout();
    g.scroll();
    g.events.get("zoom")?.();
    g.events.get("sheet")?.();
    expect(listener).toHaveBeenCalledTimes(3);
    // Another workbook in the same grid has cells of its own.
    g.state.main = g.viewport();
    g.view.layout();
    expect(g.unsubscribe).toHaveBeenCalledOnce();
    stop();
    g.scroll();
    expect(listener).toHaveBeenCalledTimes(3);
    g.view.dispose();
    expect(g.unsubscribe).toHaveBeenCalledTimes(2);
    expect(g.stopped).toHaveBeenCalledTimes(4);
    expect(g.view.host.isConnected).toBe(false);
  });

  // The engine's shortcuts hear every key on the page: Delete on a chart emptied the cells too.
  // Restoring a version replaces the grid: asking the old one where its cells are broke the page.
  it("has no cells to point at once it is let go", () => {
    const g = grid();
    expect(g.view.layout()).toBeDefined();
    g.view.dispose();
    expect(g.view.layout()).toBeUndefined();
  });

  it("keeps the engine's shortcuts off while something over the cells has the keyboard", () => {
    const g = grid();
    g.view.layout();
    const chart = document.createElement("button");
    const other = document.createElement("button");
    g.view.host.append(chart, other);
    chart.focus();
    other.focus();
    expect(g.shortcuts.forceDisable).toHaveBeenCalledTimes(2);
    expect(g.held.dispose).toHaveBeenCalledTimes(1);
    other.blur();
    expect(g.held.dispose).toHaveBeenCalledTimes(2);
  });

  // Firefox and Safari send no focusout for it, and the grid's shortcuts stayed off.
  it("gives the shortcuts back when the chart with the keyboard is taken away", async () => {
    const g = grid();
    g.view.layout();
    const chart = document.createElement("button");
    g.view.host.append(chart);
    chart.focus();
    g.view.host.append(document.createElement("i"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(g.held.dispose).not.toHaveBeenCalled();
    const quiet = (event: Event) => event.stopImmediatePropagation();
    window.addEventListener("focusout", quiet, true);
    chart.remove();
    window.removeEventListener("focusout", quiet, true);
    await new Promise((resolve) => setTimeout(resolve));
    expect(g.held.dispose).toHaveBeenCalledOnce();
  });

  it("shows a cell of any sheet", () => {
    const g = grid();
    g.view.show("data", { row: 7, column: 2 });
    expect(g.workbook.setActiveSheet).not.toHaveBeenCalled();
    expect(g.scrollToCell).toHaveBeenLastCalledWith(7, 2);
    g.view.show("other", { row: 0, column: 0 });
    expect(g.workbook.setActiveSheet).toHaveBeenCalledWith("other");
    g.view.show("gone", { row: 1, column: 1 });
    expect(g.scrollToCell).toHaveBeenCalledTimes(2);
  });

  it("gives the cells the wheel turned over a chart", () => {
    const g = grid();
    g.view.layout();
    const turn = new WheelEvent("wheel", { deltaY: 30, ctrlKey: true, cancelable: true });
    g.view.host.dispatchEvent(turn);
    expect(turn.defaultPrevented).toBe(true);
    expect(g.wheels[0]).toMatchObject({ deltaY: 30, ctrlKey: true });
    g.canvas.remove();
    g.view.wheel({ deltaY: 1 });
    expect(g.wheels).toHaveLength(1);
  });
});

function finger(target: Element, type: string, x: number, y: number, time = 0, init = {}) {
  const event = new PointerEvent(`pointer${type}`, {
    bubbles: true,
    cancelable: true,
    pointerType: "touch",
    pointerId: 5,
    isPrimary: true,
    clientX: x,
    clientY: y,
    ...init,
  });
  Object.defineProperty(event, "timeStamp", { value: time });
  target.dispatchEvent(event);
}
/** What the engine is told. */
function heard(canvas: Element) {
  const events: string[] = [];
  for (const type of ["down", "move", "up"])
    canvas.addEventListener(`pointer${type}`, (event) => {
      events.push(`${type} ${(event as PointerEvent).clientX},${(event as PointerEvent).clientY}`);
    });
  return events;
}

// A finger used to select cells and nothing else, so a phone could only move by the scroll bar.
describe("a finger on the cells", () => {
  it("scrolls them, and selects nothing", () => {
    const g = grid();
    const engine = heard(g.canvas);
    finger(g.canvas, "down", 300, 400);
    finger(g.canvas, "move", 300, 396, 10);
    expect(g.wheels).toHaveLength(0);
    finger(g.canvas, "move", 290, 350, 20);
    finger(g.canvas, "move", 290, 348, 30);
    finger(g.canvas, "up", 290, 348, 500);
    expect(g.wheels.map(({ deltaX, deltaY }) => [deltaX, deltaY])).toEqual([
      [10, 50],
      [0, 2],
    ]);
    expect(engine).toEqual([]);
  });

  it("selects a cell with a tap", () => {
    const g = grid();
    const engine = heard(g.canvas);
    finger(g.canvas, "down", 300, 400);
    finger(g.canvas, "move", 302, 401, 10);
    finger(g.canvas, "up", 302, 401, 20);
    expect(engine).toEqual(["down 300,400", "up 300,400"]);
    expect(g.wheels).toEqual([]);
  });

  // The second tap only chose the cell again, and what was typed next replaced its text.
  it("opens a cell with two taps, once", async () => {
    vi.useFakeTimers();
    try {
      const g = grid();
      const tap = (x: number, time: number, init = {}) => {
        finger(g.canvas, "down", x, 400, time, init);
        finger(g.canvas, "up", x, 400, time + 40, init);
        vi.runAllTimers();
      };
      const cells = { startRow: 0, endRow: 99, startColumn: 0, endColumn: 99 };
      g.state.range = null;
      tap(300, 100);
      tap(300, 200);
      // The cell under the second tap isn't the one under the first.
      g.state.range = { ...cells, startRow: 98 };
      tap(300, 5000);
      tap(300, 5100);
      g.state.range = cells;
      tap(300, 7000);
      expect(g.opened).not.toHaveBeenCalled();
      tap(304, 7200);
      expect(g.opened).toHaveBeenCalledOnce();
      // A third tap starts again.
      tap(304, 7400);
      // Not on the headings.
      tap(10, 9000);
      tap(10, 9200);
      // Too late, too far away, a mouse, or a finger that moved between.
      tap(100, 20_000);
      tap(100, 21_000);
      tap(200, 21_200);
      tap(200, 21_300, { pointerType: "mouse" });
      finger(g.canvas, "down", 200, 400, 21_350);
      finger(g.canvas, "move", 200, 300, 21_360);
      finger(g.canvas, "up", 200, 300, 21_370);
      tap(200, 21_400);
      expect(g.opened).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    200, 141,
  ])("starts editing within the second tap after the grid receives it at %s", (x) => {
    const g = grid();
    const engine = heard(g.canvas);
    const whenOpened: number[] = [];
    g.opened.mockImplementation(() => {
      whenOpened.push(engine.length);
    });
    for (const time of [0, 140]) {
      finger(g.canvas, "down", x, 80, time);
      finger(g.canvas, "up", x, 80, time + 40);
    }
    expect(whenOpened).toEqual([4]);
    g.view.dispose();
  });

  it("stops as soon as the finger lifts with reduced motion", () => {
    const before = Object.getOwnPropertyDescriptor(window, "matchMedia");
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({ matches: query.includes("reduced-motion") }),
    });
    const frame = vi.spyOn(globalThis, "requestAnimationFrame");
    try {
      const g = grid();
      frame.mockClear();
      finger(g.canvas, "down", 300, 400);
      finger(g.canvas, "move", 300, 360, 16);
      finger(g.canvas, "up", 300, 360, 20);
      expect(g.wheels).toHaveLength(1);
      expect(frame).not.toHaveBeenCalled();
      g.view.dispose();
    } finally {
      frame.mockRestore();
      if (before) Object.defineProperty(window, "matchMedia", before);
      else Reflect.deleteProperty(window, "matchMedia");
    }
  });

  it("glides on when it leaves the sheet moving, until the next touch", async () => {
    const g = grid();
    finger(g.canvas, "down", 300, 400);
    finger(g.canvas, "move", 300, 360, 16);
    finger(g.canvas, "up", 300, 360, 20);
    await vi.waitFor(() => expect(g.wheels.length).toBeGreaterThan(3));
    expect(g.wheels[1]?.deltaY).toBeCloseTo(40);
    expect(g.wheels[2]?.deltaY).toBeCloseTo(37.6);
    finger(g.canvas, "down", 300, 400);
    const { length } = g.wheels;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(g.wheels).toHaveLength(length);
  });

  it("comes to rest by itself", async () => {
    const wheel = vi.fn();
    const canvas = document.createElement("canvas");
    canvas.id = "univer-sheet-main-canvas_book";
    document.body.append(canvas);
    const stop = scrollByTouch(document.body, { wheel, tap: vi.fn() }, () => false);
    finger(canvas, "down", 0, 0);
    finger(canvas, "move", 0, 10, 200);
    finger(canvas, "up", 0, 10, 210);
    await vi.waitFor(() => expect(wheel.mock.calls.length).toBeGreaterThan(4));
    await vi.waitFor(async () => {
      const { length } = wheel.mock.calls;
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(wheel.mock.calls).toHaveLength(length);
    });
    stop();
  });

  it("still selects from the selected cells, fills from their corner and sizes the headings", () => {
    const g = grid();
    const engine = heard(g.canvas);
    // B5:C6 is at 140,60 to 340,100 while the sheet is scrolled by 40.
    for (const [x, y] of [
      [200, 80],
      [350, 105],
      [20, 80],
      [200, 10],
    ] as const) {
      finger(g.canvas, "down", x, y);
      finger(g.canvas, "move", x + 50, y + 50);
    }
    expect(engine).toHaveLength(8);
    expect(g.wheels).toEqual([]);
    // From the edge the engine would carry the cells off.
    finger(g.canvas, "down", 141, 80);
    finger(g.canvas, "move", 141, 40);
    expect(engine).toHaveLength(8);
    expect(g.wheels).toHaveLength(1);
    g.state.range = null;
    finger(g.canvas, "down", 200, 80);
    expect(engine).toHaveLength(8);
    // Nothing is drawn yet: the engine deals with it.
    g.state.drawn = false;
    finger(g.canvas, "down", 200, 80);
    expect(engine).toHaveLength(9);
  });

  it("leaves the mouse, other fingers, other parts and an interrupted touch alone", () => {
    const g = grid();
    const engine = heard(g.container);
    finger(g.canvas, "down", 300, 400, 0, { pointerType: "mouse" });
    finger(g.canvas, "down", 300, 400, 0, { isPrimary: false });
    finger(g.area, "down", 300, 400);
    finger(g.area, "up", 300, 400);
    expect(engine).toHaveLength(4);
    finger(g.canvas, "down", 300, 400);
    finger(g.canvas, "cancel", 300, 400);
    finger(g.canvas, "up", 300, 400);
    expect(engine).toHaveLength(5);
    g.view.dispose();
    finger(g.canvas, "down", 300, 400);
    expect(engine).toHaveLength(6);
  });
});

it("allows the engine to place a mouse caret and leaves touch editing to cell hit testing", () => {
  const g = grid();
  g.view.layout();
  const handle = g.clicks.subscribeEvent.mock.calls[0]?.[0];
  expect(handle?.priority).toBeLessThan(-1);
  const stop = { skipNextObservers: false, stopPropagation: vi.fn() };
  handle?.next([{ deviceType: 2 }, stop]);
  expect(stop.skipNextObservers).toBe(false);
  expect(stop.stopPropagation).not.toHaveBeenCalled();
  handle?.next([{ deviceType: 3 }, stop]);
  expect(stop.skipNextObservers).toBe(true);
  expect(stop.stopPropagation).toHaveBeenCalledOnce();
  g.state.main = g.viewport();
  g.view.layout();
  expect(g.clicks.subscribeEvent.mock.results[0]?.value.unsubscribe).toHaveBeenCalledOnce();
  g.view.dispose();
  expect(g.clicks.subscribeEvent.mock.results[1]?.value.unsubscribe).toHaveBeenCalledOnce();
});

it("keeps a drag back to the same spot and a cancelled press out of a tap sequence", () => {
  vi.useFakeTimers();
  try {
    const g = grid();
    g.state.range = { startRow: 0, endRow: 99, startColumn: 0, endColumn: 99 };
    const tap = (at: number) => {
      finger(g.canvas, "down", 300, 400, at);
      finger(g.canvas, "up", 300, 400, at + 20);
    };
    tap(0);
    finger(g.canvas, "down", 300, 400, 100);
    finger(g.canvas, "move", 300, 330, 110);
    finger(g.canvas, "move", 300, 400, 145);
    finger(g.canvas, "up", 300, 400, 170);
    vi.runAllTimers();
    expect(g.opened).not.toHaveBeenCalled();
    tap(1000);
    finger(g.canvas, "down", 300, 400, 1100);
    finger(g.canvas, "cancel", 300, 400, 1110);
    finger(g.canvas, "up", 300, 400, 1120);
    tap(1200);
    vi.runAllTimers();
    expect(g.opened).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("uses the pressed cell even when a finger lifts just over a row line", () => {
  const g = grid();
  g.state.range = { startRow: 4, endRow: 4, startColumn: 1, endColumn: 1 };
  finger(g.canvas, "down", 175, 78, 0);
  finger(g.canvas, "up", 175, 81, 40);
  g.state.range = { startRow: 5, endRow: 5, startColumn: 1, endColumn: 1 };
  finger(g.canvas, "down", 175, 82, 110);
  finger(g.canvas, "up", 175, 82, 140);
  expect(g.opened).not.toHaveBeenCalled();
  g.view.dispose();
});

it("requires both taps to select the same address when rows scroll between taps", () => {
  const g = grid();
  g.state.range = { startRow: 4, endRow: 4, startColumn: 1, endColumn: 1 };
  finger(g.canvas, "down", 175, 70, 0);
  finger(g.canvas, "up", 175, 70, 40);
  g.state.main.viewportScrollY = 60;
  g.state.range = { startRow: 5, endRow: 5, startColumn: 1, endColumn: 1 };
  finger(g.canvas, "down", 175, 70, 110);
  finger(g.canvas, "up", 175, 70, 140);
  expect(g.opened).not.toHaveBeenCalled();
  g.view.dispose();
});

it("drops an intercepted release when the grid closes or another press starts", () => {
  const g = grid();
  const tap = vi.fn();
  g.view.dispose();
  const stop = scrollByTouch(g.container, { wheel: vi.fn(), tap }, () => true);
  const interrupted = (at: number) => {
    g.canvas.addEventListener("pointerup", (event) => event.stopImmediatePropagation(), {
      once: true,
    });
    finger(g.canvas, "down", 175, 78, at);
    finger(g.canvas, "up", 175, 81, at + 40);
  };
  interrupted(0);
  finger(g.canvas, "down", 175, 78, 100);
  finger(g.canvas, "up", 175, 81, 140);
  expect(tap).toHaveBeenCalledExactlyOnceWith({ x: 175, y: 78 }, undefined);
  interrupted(300);
  stop();
  finger(g.canvas, "up", 175, 81, 400);
  expect(tap).toHaveBeenCalledOnce();
});
