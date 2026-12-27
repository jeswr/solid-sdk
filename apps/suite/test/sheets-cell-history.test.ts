// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import type { SheetVersion } from "../src/apps/sheets/lib/versions";
import {
  type CellSaying,
  cellIn,
  changedHere,
  readCell,
} from "../src/apps/sheets/lib/versions/cell-history";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const { CellHistory, VERSIONS_AT_ONCE } = await import(
  "../src/apps/sheets/components/cell-history"
);

const book = (v: unknown) =>
  ({ sheets: { s1: { cellData: { 3: { 1: { v } } } } } }) as unknown as Snapshot;
const saved = (index: number, more: Partial<SheetVersion> = {}): SheetVersion => ({
  url: `https://pod.example/book/versions/${index}.meta.json`,
  created: new Date(Date.UTC(2026, 9, 20 - index, 10)).toISOString(),
  etag: '"v"',
  ...more,
});
const place = { sheetId: "s1", cell: "B4" };

it("finds what a cell says, also from a range, and where there is nothing", () => {
  expect(cellIn(book(4), place)).toBe("4");
  expect(cellIn(book(4), { sheetId: "s1", cell: "$B$4:C9" })).toBe("4");
  expect(cellIn(book(4), { sheetId: "s1", cell: "B5" })).toBe("");
  expect(cellIn(book(4), { sheetId: "s1", cell: "4:4" })).toBe("");
  expect(cellIn({ sheets: { s1: {} } }, place)).toBe("");
  expect(cellIn(book(4), { sheetId: "s2", cell: "B4" })).toBeUndefined();
});

it("reads versions one at a time, past one that can't be read, until told to stop", async () => {
  const stop = new AbortController();
  const found: CellSaying[] = [];
  const load = vi.fn(async (url: string) => {
    if (url.includes("/1.")) throw new Error("Gone");
    return book(4);
  });
  await readCell(
    { load },
    [saved(0), saved(1), saved(2), saved(3)],
    place,
    (saying) => {
      found.push(saying);
      if (found.length === 2) stop.abort();
    },
    stop.signal,
  );
  expect(found).toEqual([
    { version: saved(0), said: "4" },
    { version: saved(1), failed: true },
  ]);
  expect(load).toHaveBeenCalledTimes(3);
});

it("says where the cell changed, skipping versions that couldn't be read", () => {
  const sayings: CellSaying[] = [
    { version: saved(0), said: "5" },
    { version: saved(1), failed: true },
    { version: saved(2), said: "4" },
    { version: saved(3), said: "4" },
  ];
  expect([0, 1, 2, 3, 4].map((index) => changedHere(sayings, index))).toEqual([
    true,
    false,
    false,
    false,
    false,
  ]);
});

const items = () => [...document.querySelectorAll(".sht-cell-history li")];

it("lists what the cell said with dates, names and authors, some at a time", async () => {
  const versions = Array.from({ length: VERSIONS_AT_ONCE + 2 }, (_, index) =>
    saved(index, index === 0 ? { name: "Agreed", author: "https://pod.example/alice#me" } : {}),
  );
  const load = vi.fn(async (url: string) => {
    if (url.includes("/1.")) throw new Error("Gone");
    if (url.includes("/2.")) return book("");
    return url.includes("/3.") ? ({ sheets: {} } as Snapshot) : book(4);
  });
  const close = vi.fn();
  const ui = await mount(
    h(CellHistory, {
      history: { list: async () => versions, load },
      place,
      sheetName: "Budget",
      now: "5",
      close,
    }),
  );
  await vi.waitFor(async () => {
    await act(() => {});
    expect(items()).toHaveLength(1 + VERSIONS_AT_ONCE);
  });
  expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe(
    "Edit history of Budget B4",
  );
  expect(
    items()
      .slice(0, 5)
      .map((item) => item.firstElementChild?.textContent),
  ).toEqual(["5", "4", "Couldn't read this version", "Empty", "This sheet wasn't there yet"]);
  expect(items()[1]?.textContent).toMatch(/Agreed, .*2026.*, pod\.exampleChanged$/);
  expect(items()[1]?.querySelector("time")?.dateTime).toBe(versions[0]?.created);
  expect(items().at(-1)?.textContent).not.toContain("Changed");
  const more = [...document.querySelectorAll("button")].find(
    (node) => node.textContent === "Show earlier versions",
  );
  await click(more as HTMLButtonElement);
  await vi.waitFor(async () => {
    await act(() => {});
    expect(items()).toHaveLength(3 + VERSIONS_AT_ONCE);
  });
  expect(load).toHaveBeenCalledTimes(VERSIONS_AT_ONCE + 2);
  expect(document.body.textContent).not.toContain("Show earlier versions");
  const dismiss = [...document.querySelectorAll('[role="dialog"] button')].at(-1);
  await click(dismiss as HTMLButtonElement);
  expect(close).toHaveBeenCalled();
  await ui.unmount();
});

it("says when there are no versions, when they can't be loaded, and ignores a late list", async () => {
  const props = { place, sheetName: "Budget", now: undefined, close: () => {} };
  const load = async () => book(4);
  const none = await mount(h(CellHistory, { ...props, history: { list: async () => [], load } }));
  expect(document.body.textContent).toContain("No earlier versions yet");
  await none.unmount();
  const list = async () => {
    throw new Error("Offline");
  };
  const failed = await mount(h(CellHistory, { ...props, history: { list, load } }));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Couldn't load");
  await failed.unmount();
  for (const how of ["resolve", "reject"] as const) {
    const late = deferred<SheetVersion[]>();
    const ui = await mount(
      h(CellHistory, { ...props, history: { list: () => late.promise, load } }),
    );
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Loading");
    await ui.unmount();
    await act(() => (how === "resolve" ? late.resolve([]) : late.reject(new Error("Late"))));
  }
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it("describes a filled formula by its source and ignores recalculations", async () => {
  const filled = (f: string, v: number) =>
    ({
      sheets: {
        s1: {
          cellData: {
            0: { 1: { si: "group", f } },
            3: { 1: { si: "group", v } },
          },
        },
      },
    }) as unknown as Snapshot;
  const versions = [filled("=A1", 2), filled("=A1", 4), filled("=A1+1", 4), book("4"), book(4)];
  const found: CellSaying[] = [];
  await readCell(
    { load: async () => versions.shift() as Snapshot },
    Array.from({ length: 5 }, (_, i) => saved(i)),
    place,
    (value) => found.push(value),
    new AbortController().signal,
  );
  expect(found[0]).toMatchObject({ said: "Filled from B1 (=A1)" });
  expect(found.map((_, index) => changedHere(found, index))).toEqual([
    false,
    true,
    true,
    true,
    false,
  ]);
  expect(cellIn(filled("=A1", 1), { ...place, sheetId: "constructor" })).toBeUndefined();
});

it("compares the entered numbers even when rounded or reformatted", async () => {
  const rounded = (v: number, pattern: string) =>
    ({
      sheets: { s1: { cellData: { 3: { 1: { v, s: { n: { pattern } } } } } } },
    }) as unknown as Snapshot;
  const versions = [rounded(4.1, "0"), rounded(4.2, "0"), rounded(4.2, "0.00"), book(4.2)];
  const sayings: CellSaying[] = [];
  await readCell(
    { load: async () => versions.shift() as Snapshot },
    Array.from({ length: 4 }, (_, i) => saved(i)),
    place,
    (value) => sayings.push(value),
    new AbortController().signal,
  );
  expect(sayings.map((_, i) => changedHere(sayings, i))).toEqual([true, false, false, false]);
});

it("uses the remaining value for a filled cell without a readable source", () => {
  const missing = {
    sheets: {
      s1: {
        cellData: {
          0: null,
          1: { 0: null, 1: { f: "=A2", si: "other" } },
          3: { 1: { si: "lost", v: 2 } },
        },
      },
    },
  } as unknown as Snapshot;
  expect(cellIn(missing, place)).toBe("2");
});

it("includes the entered value in the current reading when its format rounds it", () => {
  const rounded = {
    sheets: { s1: { cellData: { 3: { 1: { v: 4.2, s: { n: { pattern: "0" } } } } } } },
  };
  expect(cellIn(rounded, place)).toBe("4 (4.2)");
});

it("reads only the selected cell and the current workbook after a switch", async () => {
  const load = vi.fn(async () => book("Text in B4"));
  const first = { list: async () => [saved(0)], load };
  const props = { place, sheetName: "Sheet 1", now: "Current", close: vi.fn() };
  const ui = await mount(h(CellHistory, { ...props, history: first }));
  expect(items()[1]?.textContent).toContain("Text in B4");
  const next = { ...props, place: { ...place, cell: "A1" } };
  await ui.render(h(CellHistory, { ...next, history: first }));
  expect(items()[1]?.textContent).toContain("Empty");
  const other = {
    list: async () => [saved(2)],
    load: vi.fn(async (_url: string) => book("Other")),
  };
  await ui.render(h(CellHistory, { ...props, history: other }));
  expect(other.load.mock.calls).toEqual([[saved(2).url]]);
  expect(items()[1]?.textContent).toContain("Other");
  await ui.unmount();
});
