// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** Where the cells are on screen, and a place above them for the suite's own drawings. */
import {
  DeviceType,
  IRenderManagerService,
  IShortcutService,
  SHEET_VIEWPORT_KEY,
  SheetSkeletonManagerService,
  type Viewport,
} from "@univerjs/preset-sheets-core";
import type { FUniver, Univer } from "@univerjs/presets";
import { cellsRect, onScreen } from "../charts/place";
import type { GridLayout, GridView } from "../contract";
import { scrollByTouch } from "./touch";

/** The scroll bars, which the engine draws over the last cells. */
const SCROLL_BAR = 12;
/** How near a finger has to be to the corner that fills cells, and stay from the edges. */
const CORNER = 16;
const EDGE = 6;

export function gridView(
  container: HTMLElement,
  api: FUniver,
  injector: ReturnType<Univer["__getInjector"]>,
  current: () => ReturnType<FUniver["createWorkbook"]>,
): GridView & { refresh(): void; dispose(): void } {
  const host = document.createElement("div");
  host.className = "sht-chart-layer";
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  const events = [
    api.Event.SheetZoomChanged,
    api.Event.SheetSkeletonChanged,
    api.Event.ActiveSheetChanged,
    api.Event.LifeCycleChanged,
  ].map((event) => api.addEvent(event, changed));
  // Straight from the cells' own viewport: the engine's Scroll event isn't always connected.
  let watched: Viewport | undefined;
  let scrolled: { unsubscribe(): void } | undefined;
  let clicks: { unsubscribe(): void } | undefined;
  const resized = new ResizeObserver(changed);
  resized.observe(host);
  // The engine's shortcuts listen to the whole window: Delete on a chart would empty the cells.
  const shortcuts = injector.get(IShortcutService);
  let held: { dispose(): void } | undefined;
  const release = () => {
    held?.dispose();
    held = undefined;
  };
  host.addEventListener("focusin", () => {
    held ??= shortcuts.forceDisable();
  });
  host.addEventListener("focusout", release);
  // Not every browser says that a focused chart lost the keyboard when it is taken off the page.
  const taken = new MutationObserver(() => {
    if (!host.contains(document.activeElement)) release();
  });
  taken.observe(host, { childList: true, subtree: true });
  const canvas = () =>
    container.querySelector<HTMLElement>('canvas[id^="univer-sheet-main-canvas"]') ?? undefined;
  const wheel = (event: WheelEventInit) => {
    canvas()?.dispatchEvent(new WheelEvent("wheel", { ...event, cancelable: true }));
  };
  host.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const { deltaX, deltaY, deltaMode, clientX, clientY, ctrlKey, metaKey, shiftKey } = event;
      wheel({ deltaX, deltaY, deltaMode, clientX, clientY, ctrlKey, metaKey, shiftKey });
    },
    { passive: false },
  );
  let disposed = false;
  const layout = (): GridLayout | undefined => {
    // A grid being replaced goes before the drawings over it are told.
    if (disposed) return undefined;
    const workbook = current();
    const area = canvas()?.parentElement;
    const render = injector.get(IRenderManagerService).getRenderUnitById(workbook.getId());
    const skeleton = render?.with(SheetSkeletonManagerService).getCurrentSkeleton();
    const main = render?.scene.getViewport(SHEET_VIEWPORT_KEY.VIEW_MAIN);
    if (!area || !render || !skeleton || !main) return undefined;
    if (watched !== main) {
      scrolled?.unsubscribe();
      clicks?.unsubscribe();
      watched = main;
      scrolled = main.onScrollAfter$.subscribeEvent(changed);
      // Univer counts taps by distance alone, even across a row boundary. A mouse
      // can place the caret under the pointer. Touch uses the cell check below.
      clicks = render.mainComponent?.onDblclick$.subscribeEvent({
        priority: -2,
        next: ([event, state]) => {
          if (event.deviceType !== DeviceType.Touch) return;
          state.skipNextObservers = true;
          state.stopPropagation();
        },
      });
    }
    // Another workbook has another canvas.
    if (host.parentElement !== area) area.append(host);
    const scale = render.scene.getAncestorScale().scaleX;
    const { rowHeightAccumulation: rows, columnWidthAccumulation: columns } = skeleton;
    const end = (ends: ArrayLike<number>, index: number) => ends[index - 1] ?? 0;
    const { startRow, startColumn, xSplit, ySplit } = workbook
      .getActiveSheet()
      .getSheet()
      .getFreeze();
    const frozenLeft = end(columns, startColumn - xSplit);
    const frozenTop = end(rows, startRow - ySplit);
    const left = skeleton.rowHeaderWidth * scale;
    const top = skeleton.columnHeaderHeight * scale;
    return {
      sheetId: workbook.getActiveSheet().getSheetId(),
      scale,
      rows,
      columns,
      cells: {
        left,
        top,
        width: Math.max(0, area.clientWidth - SCROLL_BAR - left),
        height: Math.max(0, area.clientHeight - SCROLL_BAR - top),
      },
      frozen: {
        left: frozenLeft,
        top: frozenTop,
        width: xSplit > 0 ? end(columns, startColumn) - frozenLeft : 0,
        height: ySplit > 0 ? end(rows, startRow) - frozenTop : 0,
      },
      scroll: { left: main.viewportScrollX, top: main.viewportScrollY },
    };
  };
  const onHeadings = ({ x, y }: { x: number; y: number }, now: GridLayout) =>
    x < now.cells.left || y < now.cells.top;
  let lastCell: string | undefined;
  const tap = (at: { x: number; y: number }, first?: { x: number; y: number }) => {
    const previous = lastCell;
    lastCell = undefined;
    const now = layout();
    if (!now || onHeadings(at, now)) return;
    const sheet = current().getActiveSheet();
    const range = sheet.getActiveRange()?.getRange();
    if (!range) return;
    // The same point can belong to a different cell if a row scrolls or resizes.
    const address = JSON.stringify([sheet.getSheetId(), range.startRow, range.startColumn]);
    if (!first) {
      lastCell = address;
      return;
    }
    if (address !== previous) return;
    const rect = cellsRect(range, now);
    const { left, top } = onScreen(rect, now);
    const x = first.x - left;
    const y = first.y - top;
    if (x >= 0 && y >= 0 && x <= rect.width * now.scale && y <= rect.height * now.scale)
      current().startEditing();
  };
  const stopTouch = scrollByTouch(container, { wheel, tap }, ({ x, y }) => {
    const now = layout();
    const range = current().getActiveSheet().getActiveRange()?.getRange();
    if (!now || onHeadings({ x, y }, now)) return true;
    if (!range) return false;
    const rect = cellsRect(range, now);
    const { left, top } = onScreen(rect, now);
    const right = left + rect.width * now.scale;
    const bottom = top + rect.height * now.scale;
    return (
      Math.hypot(x - right, y - bottom) < CORNER ||
      // A drag from the edge would carry the cells off, which a finger does by accident.
      (x > left + EDGE && x < right - EDGE && y > top + EDGE && y < bottom - EDGE)
    );
  });
  return {
    host,
    layout,
    refresh: changed,
    onLayout(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    show(sheetId, { row, column }) {
      const workbook = current();
      const sheet = workbook.getSheetBySheetId(sheetId);
      if (!sheet) return;
      if (workbook.getActiveSheet().getSheetId() !== sheetId) workbook.setActiveSheet(sheetId);
      sheet.scrollToCell(row, column);
    },
    wheel,
    dispose() {
      disposed = true;
      release();
      taken.disconnect();
      stopTouch();
      listeners.clear();
      scrolled?.unsubscribe();
      clicks?.unsubscribe();
      resized.disconnect();
      for (const event of events) event.dispose();
      host.remove();
    },
  };
}
