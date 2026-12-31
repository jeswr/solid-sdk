// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { mergeSnapshots } from "../src/apps/sheets/lib/collaboration/merge";
import type { Snapshot } from "../src/apps/sheets/lib/contract";

type Json = Record<string, unknown>;
const axes = (rows: string, cols: string) => ({ rowIds: [...rows], colIds: [...cols] });
const sheet = (extra: Json = {}): Json => ({ id: "s", name: "S", cellData: {}, ...extra });
const book = (extra: Json = {}): Json => ({
  id: "b",
  name: "Book",
  sheetOrder: ["s"],
  styles: {},
  sheets: { s: sheet() },
  ...extra,
});
/** Row and column identities travel in `at`, one per side, so a test can say who moved what. */
function merge(
  base: Json,
  mine: Json,
  theirs: Json,
  options: { live?: boolean; at?: ReturnType<typeof axes>[]; logUnchanged?: boolean } = {},
) {
  const sides = [base, mine, theirs];
  return mergeSnapshots(
    {
      base: base as Snapshot,
      mine: mine as Snapshot,
      theirs: theirs as Snapshot,
      live: options.live ?? true,
      axesOf: (snapshot) => options.at?.[sides.indexOf(snapshot as Json)],
    },
    options.logUnchanged ?? false,
  );
}
const merged = (...args: Parameters<typeof merge>) => {
  const result = merge(...args);
  if (!result) throw new Error("Not merged");
  return result;
};
const inSheet = (result: { snapshot: Snapshot }, id = "s") =>
  (result.snapshot.sheets as Record<string, Json>)[id] as Json;
const withSheet = (extra: Json) => book({ sheets: { s: sheet(extra) } });

describe("mergeSnapshots", () => {
  it("refuses two different workbooks", () => {
    expect(merge(book(), book(), book({ id: "restored" }))).toBeUndefined();
    expect(merge(book({ id: "other" }), book(), book())).toBeUndefined();
  });

  it("changes nothing when only this screen changed", () => {
    const mine = withSheet({ name: "Mine", cellData: { 0: { 0: { v: 1 } } } });
    const result = merged(book(), mine, book());
    expect(result.adopted).toBe(false);
    expect(result.snapshot).toEqual(mine);
  });

  it("reads only numbered rows and columns, so no cell reaches a shared prototype", () => {
    const odd = JSON.parse(
      '{"0":{"0":{"v":1},"__proto__":{"v":"x"}},"__proto__":{"seen":{"v":2}}}',
    );
    const rows = JSON.parse('{"1":{"h":30},"__proto__":{"seen":1}}');
    const result = merged(book(), book(), withSheet({ cellData: odd, rowData: rows }), {
      live: false,
    });
    expect(({} as Json).seen).toBeUndefined();
    expect(inSheet(result)).toMatchObject({
      cellData: { 0: { 0: { v: 1 } } },
      rowData: { 1: { h: 30 } },
    });
    expect(JSON.stringify(inSheet(result))).not.toContain("seen");
  });

  it("takes what they changed, keeps what this screen changed, and prefers this screen", () => {
    const base = withSheet({ tabColor: "red", freeze: { x: 0, y: 0 }, hidden: 0 });
    const result = merged(
      base,
      withSheet({ tabColor: "blue", freeze: { x: 1, y: 0 }, hidden: 0 }),
      withSheet({ tabColor: "green", freeze: { x: 2, y: 3 }, hidden: 1, rightToLeft: 1 }),
    );
    expect(result.adopted).toBe(true);
    expect(inSheet(result)).toMatchObject({
      tabColor: "blue",
      freeze: { x: 1, y: 3 },
      hidden: 1,
      rightToLeft: 1,
    });
  });

  it("lets either person clear a field", () => {
    const base = withSheet({ a: 1, b: 2 });
    const result = merged(base, withSheet({ a: 1 }), withSheet({ b: 2 }));
    expect(inSheet(result)).not.toHaveProperty("a");
    expect(inSheet(result)).not.toHaveProperty("b");
    const nested = merged(
      withSheet({ freeze: { x: 1, y: 1 } }),
      withSheet({ freeze: { x: 2, y: 1 } }),
      withSheet({ freeze: { x: 1 } }),
    );
    expect(inSheet(nested).freeze).toEqual({ x: 2 });
  });

  it("merges lists by identity, and keeps this screen's when entries have none", () => {
    const chart = (id: string, title: string) => ({ id, title });
    const base = book({ charts: [chart("a", "A"), chart("b", "B")], tags: ["x"] });
    const mine = book({
      charts: [chart("a", "A2"), chart("b", "B"), chart("m", "M")],
      tags: ["y"],
    });
    const theirs = book({ charts: [chart("t", "T"), chart("a", "A")], tags: ["z"] });
    const result = merged(base, mine, theirs);
    expect(result.snapshot.charts).toEqual([chart("t", "T"), chart("a", "A2"), chart("m", "M")]);
    expect(result.snapshot.tags).toEqual(["y"]);
    // Both added a list where there was none.
    expect(
      merged(book(), book({ charts: [chart("m", "M")] }), book({ charts: [chart("t", "T")] }))
        .snapshot.charts,
    ).toHaveLength(2);
    // Both added a different object under one name.
    expect(merged(book(), book({ x: { a: 1 } }), book({ x: { b: 2 } })).snapshot.x).toEqual({
      a: 1,
      b: 2,
    });
  });

  it("adds, removes and orders sheets", () => {
    const other = (id: string, extra: Json = {}) => ({ id, name: id, cellData: {}, ...extra });
    const base = book({ sheetOrder: ["s", "gone"], sheets: { s: sheet(), gone: other("gone") } });
    const mine = book({
      sheetOrder: ["m", "s", "gone"],
      sheets: { s: sheet(), gone: other("gone", { scrollTop: 9 }), m: other("m") },
    });
    const theirs = book({ sheetOrder: ["s", "t"], sheets: { s: sheet(), t: other("t") } });
    const result = merged(base, mine, theirs);
    expect(result.snapshot.sheetOrder).toEqual(["m", "s", "t"]);
    expect(Object.keys(result.snapshot.sheets as Json).sort()).toEqual(["m", "s", "t"]);
    expect(result.adopted).toBe(true);
    // The other way round: a sheet removed here stays removed, unless they changed it since.
    expect(Object.keys(merged(base, theirs, base).snapshot.sheets as Json)).toEqual(["s", "t"]);
    const edited = book({
      sheetOrder: ["s", "gone"],
      sheets: { s: sheet(), gone: other("gone", { cellData: { 0: { 0: { v: 1 } } } }) },
    });
    expect(merged(base, theirs, edited).snapshot.sheets).toHaveProperty("gone");
    expect(merged(base, edited, theirs).snapshot.sheets).toHaveProperty("gone");
  });

  it("keeps this screen's sheet order when both moved sheets, and theirs when only they did", () => {
    const sheets = Object.fromEntries(["a", "b", "c"].map((id) => [id, sheet({ id })]));
    const order = (...sheetOrder: string[]) => book({ sheetOrder, sheets });
    const base = order("a", "b", "c");
    expect(merged(base, order("c", "a", "b"), order("b", "a", "c")).snapshot.sheetOrder).toEqual([
      "c",
      "a",
      "b",
    ]);
    const followed = merged(base, order("a", "b", "c"), order("b", "a", "c"));
    expect(followed.snapshot.sheetOrder).toEqual(["b", "a", "c"]);
    expect(followed.adopted).toBe(true);
  });

  it("names a sheet's rows as the person who added it saved them", () => {
    const named = (id: string, rows: string) => ({ [id]: axes(rows, "x") });
    const base = book({ collaboration: { stateVector: "", sheets: named("s", "1") } });
    const mine = book({
      collaboration: { stateVector: "m", sheets: { ...named("s", "12"), ...named("t", "late") } },
    });
    const theirs = book({
      sheetOrder: ["s", "t"],
      sheets: { s: sheet(), t: sheet({ id: "t" }), u: sheet({ id: "u" }) },
      collaboration: { stateVector: "t", sheets: { ...named("s", "1"), ...named("t", "early") } },
    });
    expect(merged(base, mine, theirs).snapshot.collaboration).toEqual({
      stateVector: "m",
      sheets: { ...named("s", "12"), ...named("t", "early") },
    });
  });

  it("follows rows and columns that moved", () => {
    const base = withSheet({
      rowData: { 0: { h: 20 }, 1: { h: 30 } },
      columnData: { 0: { w: 50 } },
    });
    // This screen inserted row X above; they made the second row taller and measured others.
    const mine = withSheet({
      rowData: { 1: { h: 20, ah: 7 }, 2: { h: 30 } },
      columnData: { 0: { w: 50 } },
    });
    const theirs = withSheet({
      rowData: { 0: { h: 20, ah: 9 }, 1: { h: 90 }, 2: { h: 5 }, 3: {} },
      columnData: { 0: { w: 80 }, 1: null },
    });
    const at = [axes("ab", "xy"), axes("Xab", "xy"), axes("abZ", "xy")];
    const result = inSheet(merged(base, mine, theirs, { at }));
    expect(result.rowData).toEqual({ 1: { h: 20, ah: 7 }, 2: { h: 90 } });
    expect(result.columnData).toEqual({ 0: { w: 80 } });
    const beyond = withSheet({ rowData: { 9: { h: 1 } } });
    expect(inSheet(merged(base, mine, beyond, { at })).rowData).not.toHaveProperty("9");
    const tall = withSheet({ rowData: { 0: { h: 20, hd: 1 } } });
    expect(inSheet(merged(tall, tall, withSheet({ rowData: { 0: { h: 20 } } }))).rowData).toEqual({
      0: { h: 20 },
    });
    // Without identities, coordinates are all there is.
    expect(inSheet(merged(base, base, theirs)).rowData).toMatchObject({
      1: { h: 90 },
      2: { h: 5 },
    });
  });

  it("merges merged cells", () => {
    const range = (startRow: number, endRow: number, startColumn = 0, endColumn = 1) => ({
      startRow,
      endRow,
      startColumn,
      endColumn,
    });
    const base = withSheet({ mergeData: [range(0, 0), range(4, 4)] });
    const mine = withSheet({ mergeData: [range(0, 0), range(4, 4), range(6, 7)] });
    const theirs = withSheet({ mergeData: [range(4, 4), range(7, 8), range(2, 2)] });
    const result = merged(base, mine, theirs);
    // Theirs at rows 7 to 8 would overlap this screen's.
    expect(inSheet(result).mergeData).toEqual([range(4, 4), range(6, 7), range(2, 2)]);
    // One removed here, untouched there, stays removed.
    expect(inSheet(merged(base, withSheet({ mergeData: [] }), base)).mergeData).toEqual([]);
    expect(
      inSheet(merged(withSheet({}), withSheet({}), withSheet({ mergeData: [range(0, 1)] })))
        .mergeData,
    ).toEqual([range(0, 1)]);
    const at = [axes("abcd", "xy"), axes("Nabdc", "xy"), axes("abcd", "xyz")];
    const placed = inSheet(
      merged(
        withSheet({}),
        withSheet({ mergeData: [] }),
        withSheet({ mergeData: [range(0, 1), range(2, 3), range(0, 0, 2, 2), range(9, 9)] }),
        { at },
      ),
    );
    // Moved down by this screen's new row; turned inside out or without a place, left out.
    expect(placed.mergeData).toEqual([range(1, 2)]);
    const flipped = [axes("a", "xy"), axes("a", "yx"), axes("a", "xy")];
    expect(
      inSheet(
        merged(
          withSheet({}),
          withSheet({ mergeData: [] }),
          withSheet({ mergeData: [range(0, 0)] }),
          { at: flipped },
        ),
      ).mergeData,
    ).toEqual([]);
  });

  it("merges rules, and keeps each person's filter to themselves", () => {
    const resources = (entries: Record<string, unknown>) => ({
      resources: Object.entries(entries).map(([name, data]) => ({
        name,
        data: typeof data === "string" ? data : JSON.stringify(data),
      })),
    });
    const base = book(resources({ RULES: { s: [{ uid: "1", v: 1 }] }, KEEP: { a: 1 }, OLD: {} }));
    const mine = book(
      resources({ RULES: { s: [{ uid: "1", v: 2 }] }, KEEP: { a: 1 }, RAW: "not json" }),
    );
    const theirs = book(
      resources({
        RULES: {
          s: [
            { uid: "1", v: 1 },
            { uid: "2", v: 9 },
          ],
        },
        KEEP: { a: 1 },
        OLD: {},
        EMPTY: "",
      }),
    );
    const result = merged(base, mine, theirs);
    expect(result.adopted).toBe(true);
    const data = Object.fromEntries(
      (result.snapshot.resources as { name: string; data: string }[]).map((r) => [r.name, r.data]),
    );
    expect(JSON.parse(data.RULES as string)).toEqual({
      s: [
        { uid: "1", v: 2 },
        { uid: "2", v: 9 },
      ],
    });
    expect(data).toMatchObject({ KEEP: '{"a":1}', RAW: "not json", EMPTY: "" });
    expect(data).not.toHaveProperty("OLD");
    const filtered = merged(
      book(),
      book({ resources: [] }),
      book(resources({ SHEET_FILTER_PLUGIN: { s: {} } })),
    );
    expect(filtered.adopted).toBe(false);
    expect(filtered.snapshot.resources).toHaveLength(1);
    expect(merged(book(), book({ resources: [] }), book()).snapshot.resources).toEqual([]);
    expect(merged(book(), book(), book({ resources: [] })).snapshot.resources).toEqual([]);
  });

  it("keeps each person's own view and grid size", () => {
    const base = withSheet({ scrollTop: 0, zoomRatio: 1, rowCount: 5 });
    const result = merged(
      base,
      withSheet({ scrollTop: 40, zoomRatio: 1, rowCount: 6 }),
      withSheet({ scrollTop: 90, zoomRatio: 2, rowCount: 5, columnCount: 3 }),
    );
    expect(result.adopted).toBe(false);
    expect(inSheet(result)).toMatchObject({
      scrollTop: 40,
      zoomRatio: 1,
      rowCount: 6,
      columnCount: 3,
    });
  });

  it("merges cells itself once the editor is closed", () => {
    const cell = (v: unknown) => ({ v });
    const base = withSheet({
      cellData: { 0: { 0: cell("a"), 1: cell("b") }, 1: { 0: cell("gone") } },
    });
    const mine = withSheet({
      cellData: { 1: { 0: cell("a"), 1: cell("mine") }, 2: { 0: cell("gone") } },
    });
    const theirs = withSheet({
      cellData: { 0: { 0: cell("theirs"), 1: cell("theirs") }, 2: { 0: cell("new") } },
    });
    const at = [axes("ab", "xy"), axes("Nab", "xy"), axes("abZ", "xy")];
    const result = inSheet(merged(base, mine, theirs, { live: false, at }));
    expect(result.cellData).toEqual({ 1: { 0: cell("theirs"), 1: cell("mine") } });
    const holes = withSheet({ cellData: { 0: null, 1: { 0: cell("b") } } });
    expect(inSheet(merged(holes, holes, holes, { live: false })).cellData).toEqual({
      1: { 0: cell("b") },
    });
    const plain = inSheet(merged(base, base, theirs, { live: false }));
    expect(plain.cellData).toEqual(inSheet({ snapshot: theirs as Snapshot }).cellData);
    expect(
      inSheet(merged(book(), withSheet({ cellData: null }), book(), { live: false })).cellData,
    ).toEqual({});
  });

  it("asks when cells were written without the edit log", () => {
    const cells = (cellData: Json, styles: Json = {}) => ({ ...withSheet({ cellData }), styles });
    const base = cells({ 0: { 0: { v: 1 }, 1: { f: "=A1", v: 1 } } });
    const theirs = cells({ 0: { 0: { v: 2 }, 1: { f: "=A1", v: 1 } } });
    expect(merge(base, base, theirs, { logUnchanged: true })).toBeUndefined();
    expect(merge(base, base, cells({}), { logUnchanged: true })).toBeUndefined();
    expect(
      merge({ ...base, styles: undefined }, base, theirs, { logUnchanged: true }),
    ).toBeUndefined();
    // Already the same here, or only a formula's result differs: nothing is lost.
    expect(merge(base, theirs, theirs, { logUnchanged: true })).toBeDefined();
    const recalculated = cells({ 0: { 0: { v: 1 }, 1: { f: "=A1", v: 7 }, 2: null } });
    expect(merge(base, base, recalculated, { logUnchanged: true })).toBeDefined();
    // The log moved on, or this editor is closed and merges cells itself.
    expect(merge(base, base, theirs)).toBeDefined();
    expect(merge(base, base, theirs, { logUnchanged: true, live: false })).toBeDefined();
    // A sheet that is new, or has no cells at all.
    const added = {
      ...theirs,
      sheets: { s: sheet({ cellData: { 0: { 0: { v: 1 }, 1: { f: "=A1", v: 1 } } } }), n: sheet() },
    };
    expect(merge(base, base, added, { logUnchanged: true })).toBeDefined();
    const bare = book({ sheets: { s: { id: "s" } }, styles: undefined });
    expect(merge(book(), book(), bare, { logUnchanged: true })).toBeDefined();
    expect(
      merge(cells({}), { ...cells({}), styles: undefined }, cells({ 3: { 0: { v: 1 } } }), {
        logUnchanged: true,
      }),
    ).toBeUndefined();
  });

  it("keeps the language and app version this screen has, or takes theirs", () => {
    const result = merged(
      book({ note: 1, styles: undefined }),
      book({ locale: "enUS", note: 1 }),
      book({ locale: "frFR", appVersion: "2" }),
    );
    expect(result.snapshot).toMatchObject({ locale: "enUS", appVersion: "2" });
    expect(result.snapshot).not.toHaveProperty("note");
  });

  it("copes with a damaged list of sheets", () => {
    expect(merged({ id: "b" }, { id: "b" }, { id: "b" }).snapshot).toEqual({ id: "b" });
    expect(merged(book({ sheets: { s: 1 } }), book(), book()).snapshot.sheets).toHaveProperty("s");
  });
});

it("keeps resource metadata and original text while merging independent edits", () => {
  const item = { name: "FUTURE_PLUGIN", data: '{"a":1}', id: "one", config: { labels: true } };
  const edited = { ...item, data: '{ "a": 2 }' };
  const fresh = { ...item, config: { labels: true, enabled: true } };
  const imported = { name: "MORE_PLUGIN", data: '"plain text"', version: 5 };
  const opaque = { name: "TEXT_PLUGIN", data: "a string outside JSON" };
  const result = merged(
    book({ resources: [item] }),
    book({ resources: [edited] }),
    book({ resources: [fresh, imported, opaque] }),
  );
  expect(result.snapshot.resources).toEqual([{ ...fresh, data: edited.data }, imported, opaque]);
  expect(result.adopted).toBe(true);
});

it("retains explicit nulls from a newer file through an unrelated edit", () => {
  const original = { name: "SETTINGS", data: '{"scale":1}' };
  const changed = { ...original, data: '{ "scale": 1, "limit": null }', config: null };
  const base = book({ resources: [original], options: { mode: "auto" } });
  const newer = {
    ...base,
    resources: [changed, { name: "OTHER", data: "null" }],
    options: { mode: "auto", limit: null },
    emptySetting: null,
  };
  const result = merged(base, { ...base, ...withSheet({ name: "Notes" }) }, newer);
  expect(result.snapshot).toEqual({ ...newer, ...withSheet({ name: "Notes" }) });
  expect(result.adopted).toBe(true);
});
