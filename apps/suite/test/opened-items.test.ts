// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it } from "vitest";
import {
  forgetOpenedItem,
  readOpenedItems,
  rememberOpenedItem,
} from "../src/lib/other-pods/opened-items";
import "./drive-ui-dom";

const storage = () => localStorage;
const blocked = () => {
  throw new Error("blocked");
};
const url = (id: number | string) => `https://alice.example/slides/${id}.ttl`;
beforeEach(() => localStorage.clear());

it("lists opened items with the last opened first, keeping a known owner", () => {
  rememberOpenedItem(storage, "k", { url: url(1), name: "One", owner: "Alice", opened: 1 });
  rememberOpenedItem(storage, "k", { url: url(2), name: "Two", opened: 2 });
  // Its pod may not say who owns it the next time.
  rememberOpenedItem(storage, "k", { url: url(1), name: "One again", opened: 3 });
  expect(readOpenedItems(storage, "k")).toEqual([
    { url: url(1), name: "One again", owner: "Alice", opened: 3 },
    { url: url(2), name: "Two", opened: 2 },
  ]);
  expect(readOpenedItems(storage, "other account")).toEqual([]);
  expect(forgetOpenedItem(storage, "k", url(1))).toHaveLength(1);
  expect(forgetOpenedItem(storage, "k", url(2))).toEqual([]);
  expect(localStorage.getItem("k")).toBeNull();
});
it("keeps the latest fifty", () => {
  for (let at = 0; at < 55; at++)
    rememberOpenedItem(storage, "k", { url: url(at), name: `${at}`, opened: at });
  const kept = readOpenedItems(storage, "k");
  expect(kept).toHaveLength(50);
  expect(kept[0]?.name).toBe("54");
});
it("ignores anything on the device that is not such a list, and works without storage", () => {
  const good = { url: url(1), name: "One", opened: 1 };
  localStorage.setItem(
    "k",
    JSON.stringify([
      good,
      null,
      "x",
      { ...good, url: "javascript:alert(1)" },
      { ...good, name: 4 },
      { ...good, opened: "soon" },
      { ...good, owner: { html: "x" } },
    ]),
  );
  expect(readOpenedItems(storage, "k")).toEqual([good, good]);
  localStorage.setItem("k", "{");
  expect(readOpenedItems(storage, "k")).toEqual([]);
  localStorage.setItem("k", '{"a":1}');
  expect(readOpenedItems(storage, "k")).toEqual([]);
  expect(readOpenedItems(blocked, "k")).toEqual([]);
  expect(rememberOpenedItem(blocked, "k", good)).toEqual([good]);
});
