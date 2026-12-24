// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it } from "vitest";
import {
  forgetSharedDeck,
  readSharedDecks,
  rememberSharedDeck,
} from "../../src/apps/slides/state/shared-decks";
import "../drive-ui-dom";

const storage = () => localStorage;
const blocked = () => {
  throw new Error("blocked");
};
const url = (id: number | string) => `https://alice.example/slides/${id}.ttl`;
beforeEach(() => localStorage.clear());

it("lists shared presentations with the last opened first, keeping a known owner", () => {
  rememberSharedDeck(storage, "k", { url: url(1), name: "One", owner: "Alice", opened: 1 });
  rememberSharedDeck(storage, "k", { url: url(2), name: "Two", opened: 2 });
  // Its pod may not say who owns it the next time.
  rememberSharedDeck(storage, "k", { url: url(1), name: "One again", opened: 3 });
  expect(readSharedDecks(storage, "k")).toEqual([
    { url: url(1), name: "One again", owner: "Alice", opened: 3 },
    { url: url(2), name: "Two", opened: 2 },
  ]);
  expect(readSharedDecks(storage, "other account")).toEqual([]);
  expect(forgetSharedDeck(storage, "k", url(1))).toHaveLength(1);
  expect(forgetSharedDeck(storage, "k", url(2))).toEqual([]);
  expect(localStorage.getItem("k")).toBeNull();
});
it("keeps the latest fifty", () => {
  for (let at = 0; at < 55; at++)
    rememberSharedDeck(storage, "k", { url: url(at), name: `${at}`, opened: at });
  const kept = readSharedDecks(storage, "k");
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
  expect(readSharedDecks(storage, "k")).toEqual([good, good]);
  localStorage.setItem("k", "{");
  expect(readSharedDecks(storage, "k")).toEqual([]);
  localStorage.setItem("k", '{"a":1}');
  expect(readSharedDecks(storage, "k")).toEqual([]);
  expect(readSharedDecks(blocked, "k")).toEqual([]);
  expect(rememberSharedDeck(blocked, "k", good)).toEqual([good]);
});
