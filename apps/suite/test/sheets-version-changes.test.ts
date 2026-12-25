// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  GridLayout,
  MountEngine,
  SheetEngine,
  Snapshot,
} from "../src/apps/sheets/lib/contract";
import type { SheetVersion } from "../src/apps/sheets/lib/versions";
import type { ChangedCell } from "../src/apps/sheets/lib/versions/compare";
import { act, click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ mount: vi.fn<MountEngine>() }));
vi.mock("../src/apps/sheets/lib/engine", () => ({ loadEngine: async () => mocks.mount }));
vi.mock("../src/apps/sheets/components/chart-workspace", () => ({ ChartWorkspace: () => null }));

const { MOST_LISTED, VersionChanges } = await import(
  "../src/apps/sheets/components/version-changes"
);
const { SheetVersionHistory } = await import("../src/apps/sheets/components/version-history");

const ends = (size: number, count: number) =>
  Array.from({ length: count }, (_, i) => size * (i + 1));
const place = { left: 0, top: 0, width: 0, height: 0 };
let layout: GridLayout | undefined;
let host: HTMLElement;
let moved: (() => void) | undefined;
const stop = vi.fn();
const show = vi.fn();
const selectCell = vi.fn();
const engine = {
  dispose: vi.fn(),
  selectCell,
  view: () => ({
    host,
    layout: () => layout,
    onLayout: (listener: () => void) => {
      moved = listener;
      return stop;
    },
    show,
    wheel: vi.fn(),
  }),
} as unknown as SheetEngine;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.mount.mockResolvedValue(engine);
  host = document.createElement("div");
  document.body.append(host);
  layout = {
    sheetId: "s1",
    scale: 1,
    rows: ends(20, 100),
    columns: ends(80, 10),
    cells: { left: 40, top: 20, width: 400, height: 200 },
    frozen: place,
    scroll: { left: 0, top: 0 },
  };
});
afterEach(() => host.remove());

const change = (cell: string, row: number, column: number, more: Partial<ChangedCell> = {}) =>
  ({
    sheetId: "s1",
    sheet: "Budget",
    cell,
    row,
    column,
    before: "4",
    after: "5",
    visible: true,
    ...more,
  }) satisfies ChangedCell;
const named = (name: string) => {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === name,
  );
  if (!found) throw new Error(`Missing ${name}`);
  return found;
};
const status = () => document.querySelector('[aria-label="Changed cells"] [role="status"]');
const marks = () => [...host.querySelectorAll<HTMLElement>(".sht-changed")];

it("outlines the changed cells on screen and follows the grid", async () => {
  const ui = await mount(
    h(VersionChanges, {
      engine,
      changes: [
        change("A1", 0, 0),
        change("B3", 2, 1),
        change("A50", 49, 0),
        change("J1", 0, 9),
        change("C1", 0, 2, { visible: false }),
        change("A1", 0, 0, { sheetId: "s2" }),
      ],
    }),
  );
  expect(marks().map((mark) => mark.dataset.cell)).toEqual(["A1", "B3"]);
  expect(marks()[1]?.style.left).toBe("120px");
  expect(marks()[1]?.style.top).toBe("60px");
  expect(status()?.textContent).toBe("Cells that have changed since are outlined.");
  layout = { ...(layout as GridLayout), scroll: { left: 0, top: 900 } };
  await act(() => moved?.());
  expect(marks().map((mark) => mark.dataset.cell)).toEqual(["A50"]);
  layout = undefined;
  await act(() => moved?.());
  expect(marks()).toEqual([]);
  await ui.unmount();
  expect(stop).toHaveBeenCalled();
});

it("goes to the next and previous change, round the ends, and says each one", async () => {
  await mount(
    h(VersionChanges, {
      engine,
      changes: [
        change("A1", 0, 0),
        change("B3", 2, 1, { before: "", after: "" }),
        change("A1", 0, 0, { sheetId: "s2", sheet: "New", before: "", visible: false }),
      ],
    }),
  );
  await click(named("Next change"));
  expect(status()?.textContent).toBe("1 of 3: Budget A1, 4, now 5.");
  expect(selectCell).toHaveBeenLastCalledWith({ sheetId: "s1", cell: "A1", deleted: false });
  expect(show).toHaveBeenLastCalledWith("s1", { row: 0, column: 0 });
  expect(marks()[0]?.dataset.current).toBe("true");
  expect(marks()[0]?.dataset.below).toBe("true");
  expect(marks()[0]?.textContent).toBe("Now 5");
  await click(named("Next change"));
  expect(marks()[1]?.textContent).toBe("Now empty");
  await click(named("Next change"));
  expect(status()?.textContent).toBe(
    "3 of 3: New A1, empty, now 5. This version doesn't show that cell.",
  );
  expect(show).toHaveBeenCalledTimes(2);
  await click(named("Next change"));
  expect(status()?.textContent).toContain("1 of 3");
  await click(named("Previous change"));
  expect(status()?.textContent).toContain("3 of 3");
});

it("starts from the last change when going back first", async () => {
  await mount(h(VersionChanges, { engine, changes: [change("A1", 0, 0), change("B3", 2, 1)] }));
  await click(named("Previous change"));
  expect(status()?.textContent).toContain("2 of 2: Budget B3");
});

it("lists the changes, and says when there are more than it lists", async () => {
  const changes = Array.from({ length: MOST_LISTED + 1200 }, (_, row) =>
    change(`A${row + 1}`, row, 0),
  );
  layout = { ...(layout as GridLayout), rows: ends(0.1, 2000) };
  await mount(h(VersionChanges, { engine, changes }));
  expect(marks()).toHaveLength(1000);
  expect(named("List changes").getAttribute("aria-expanded")).toBe("false");
  await click(named("List changes"));
  const items = document.querySelectorAll<HTMLButtonElement>(".sht-changes-list button");
  expect(items).toHaveLength(MOST_LISTED);
  expect(items[1]?.textContent).toBe("Budget A2 4, now 5");
  expect(document.querySelector(".sht-changes-list > p")?.textContent).toContain("1,200 more");
  await click(items[1] as HTMLButtonElement);
  expect(items[1]?.getAttribute("aria-current")).toBe("true");
  expect(status()?.textContent).toContain("2 of 1,400: Budget A2");
  await click(named("Hide list"));
  expect(document.querySelector(".sht-changes-list")).toBeNull();
});

it("works without a place to draw, and shows nothing when nothing changed", async () => {
  const plain = { ...engine, view: undefined, selectCell: undefined } as unknown as SheetEngine;
  const ui = await mount(h(VersionChanges, { engine: plain, changes: [change("A1", 0, 0)] }));
  await click(named("Next change"));
  expect(status()?.textContent).toContain("1 of 1");
  await ui.render(h(VersionChanges, { engine: plain, changes: [] }));
  expect(status()).toBeNull();
});

it("shows what changed since the version that is previewed", async () => {
  const book = (v: number) =>
    ({ sheets: { s1: { name: "Budget", cellData: { 1: { 1: { v } } } } } }) as unknown as Snapshot;
  const version: SheetVersion = {
    url: "https://pod.example/book/versions/one.meta.json",
    created: "2026-11-01T10:00:00Z",
    etag: '"v1"',
  };
  await mount(
    h(SheetVersionHistory, {
      history: {
        list: async () => [version],
        load: async () => book(4),
        name: async () => {},
        capture: async () => {},
      },
      readOnly: false,
      prepare: async () => {},
      restore: async () => {},
      copy: async () => {},
      close: () => {},
      current: () => book(5),
    }),
  );
  await click(named("Next change"));
  expect(status()?.textContent).toBe("1 of 1: Budget B2, 4, now 5.");
  expect(marks().map((mark) => mark.dataset.cell)).toEqual(["B2"]);
});

it("outlines the selected change even when a thousand others are visible", async () => {
  const changes = Array.from({ length: 1200 }, (_, row) => change(`A${row + 1}`, row, 0));
  layout = { ...(layout as GridLayout), rows: ends(0.1, 2000) };
  await mount(h(VersionChanges, { engine, changes }));
  await click(named("Previous change"));
  expect(marks()).toHaveLength(1000);
  expect(
    marks()
      .filter((mark) => mark.dataset.current)
      .map((mark) => mark.dataset.cell),
  ).toEqual(["A1200"]);
});
