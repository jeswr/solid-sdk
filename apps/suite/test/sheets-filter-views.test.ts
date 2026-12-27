// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";
import { beforeEach, expect, it, vi } from "vitest";
import {
  deleteView,
  type FilterView,
  matchRows,
  saveView,
  type ViewRule,
  viewArea,
  viewList,
} from "../src/apps/sheets/lib/data/filter-views";

const grid = {
  rows: 20,
  columns: 6,
  cell: (r: number, c: number) =>
    [
      ["Fruit", "Count", "Where"],
      ["Apple", 4, "North"],
      ["Pear", 2, "South"],
      ["APPLE", 9, "North"],
      ["Pear", "10 kits", "West"],
      ["", 0, "South"],
    ][r]?.[c] ?? "",
};
const rule: ViewRule = { column: 0, test: "is", value: "apple" };
const view: FilterView = { name: "Apples", range: "A1:C6", header: true, rules: [rule] };
const scope = { account: "one", book: "alpha", sheet: "fruit" };
beforeEach(() => localStorage.clear());

it("combines conditions, keeps headings and leaves rows outside the range alone", () => {
  expect(viewArea(grid, view)).toMatchObject({
    columns: [
      { index: 0, label: "Fruit (A)" },
      { index: 1, label: "Count (B)" },
      { index: 2, label: "Where (C)" },
    ],
  });
  expect(matchRows(grid, view)).toMatchObject({ hidden: new Set([2, 4, 5]), total: 5 });
  expect(
    matchRows(grid, { ...view, rules: [rule, { column: 1, test: "greater", value: "4.5" }] }),
  ).toMatchObject({ hidden: new Set([1, 2, 4, 5]) });
  expect(
    matchRows(grid, {
      ...view,
      header: false,
      range: "B2:B4",
      rules: [{ column: 1, test: "less", value: "4" }],
    }),
  ).toMatchObject({ hidden: new Set([1, 3]), total: 3 });
});

it.each([
  ["contains", "p", [5]],
  ["excludes", "p", [1, 2, 3, 4]],
  ["isNot", "pear", [2, 4]],
  ["empty", "", [1, 2, 3, 4]],
  ["filled", "", [5]],
] as const)("checks %s with blank and mixed-case cells", (test, value, hidden) => {
  expect(matchRows(grid, { ...view, rules: [{ column: 0, test, value }] })).toMatchObject({
    hidden: new Set(hidden),
  });
});

it("asks for the range and values again if the sheet changes or a condition is not complete", () => {
  for (const range of [
    "not cells",
    "1:3",
    "A:C",
    "A1:D21",
    "A1:G2",
    "B4:A1",
    "Other!A1:C4",
    "A1:A1",
  ]) {
    expect(viewArea(grid, { ...view, range })).toHaveProperty("error");
  }
  for (const change of [
    { column: 4 },
    { value: "  " },
    { test: "greater", value: "09x" },
    { test: "greater", value: "1e999" },
  ] as const)
    expect(matchRows(grid, { ...view, rules: [{ ...rule, ...change }] })).toHaveProperty("error");
  expect(matchRows(grid, { ...view, range: "A1:ZZ9999999" })).toHaveProperty("error");
});

it("finds a visible neighbour outside an empty result while keeping the range intact", () => {
  const limited = { ...view, range: "A3:C6", header: false, rules: [{ ...rule, value: "mango" }] };
  expect(matchRows(grid, limited)).toMatchObject({ target: 6, shown: 0, total: 4 });
  const end = { ...grid, rows: 6, visible: (row: number) => row !== 1 };
  expect(matchRows(end, limited)).toMatchObject({ target: 0, shown: 0, total: 4 });
  expect(matchRows({ ...end, visible: () => false }, limited).error).toContain("hide every row");
});

it("keeps named views separate across accounts, books, sheets and simultaneous tabs", () => {
  const other = { ...view, name: "Other" };
  saveView(scope, view);
  saveView(scope, other);
  for (const change of [{ account: "two" }, { book: "other" }, { sheet: "next" }])
    expect(viewList({ ...scope, ...change })).toEqual([]);
  const views = viewList(scope);
  expect(views.map(({ view }) => view)).toEqual([view, other]);
  const first = views[0];
  if (!first) throw new Error("Missing view");
  deleteView(scope, first);
  expect(viewList(scope).map(({ view }) => view)).toEqual([other]);
  expect(() => deleteView(scope, first)).toThrow();
});

it("keeps a new workbook at a previous address separate from the original views", () => {
  const first = { ...scope, instance: "original" };
  const second = { ...scope, instance: "replacement" };
  const entry = saveView(first, view);
  expect(viewList(second)).toEqual([]);
  expect(() => deleteView(second, entry)).toThrow();
  expect(viewList(first)).toEqual([entry]);
});

it("ignores broken entries, keeps newer data and reports blocked or full storage", () => {
  saveView(scope, view);
  const [first] = viewList(scope);
  const key = localStorage.key(0);
  if (!key || !first) throw new Error("Missing stored view");
  for (const text of [
    "{",
    JSON.stringify({ ...view, newer: true }),
    JSON.stringify({ ...view, rules: [{ column: 0, test: "external" }] }),
  ]) {
    localStorage.setItem(key, text);
    expect(viewList(scope)).toEqual([]);
    expect(() => deleteView(scope, first)).toThrow();
    expect(localStorage.getItem(key)).toBe(text);
  }
  const full = vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  expect(() => saveView(scope, view)).toThrow();
  full.mockRestore();
});

it("clears private view choices only when their last account signs out", async () => {
  const { purgeDeviceKeys } = await import("../src/lib/session/device-storage");
  const account = {
    id: "one",
    webId: "https://pod.example/me",
    storageUrl: "https://pod.example/",
    kind: "solid" as const,
  };
  const first = { ...scope, account: account.webId, book: "https://pod.example/book/" };
  const second = { ...first, account: `${account.webId}2` };
  saveView(first, view);
  saveView(second, view);
  purgeDeviceKeys(account, [account], [localStorage]);
  expect(viewList(first)).toHaveLength(1);
  purgeDeviceKeys(account, [], [localStorage]);
  expect(viewList(first)).toHaveLength(0);
  expect(viewList(second)).toHaveLength(1);
});
