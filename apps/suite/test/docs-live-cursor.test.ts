// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import { liveCursor, validPosition } from "../src/apps/docs/lib/editor/live-cursor";

it("admits only bounded positions in the editor's text", () => {
  const id = { client: 1, clock: 0 };
  const anchor = { type: id, item: null, assoc: -1 };
  const head = { item: { client: 2, clock: 10 }, tname: "prosemirror" };
  expect(liveCursor({ anchor, head })).toEqual({ anchor, head });
  expect(validPosition({ tname: "prosemirror" })).toBe(true);
  expect(validPosition({ type: id, item: id, assoc: 0 })).toBe(true);
  expect(validPosition({ type: id, assoc: 1 })).toBe(true);
  for (const position of [
    null,
    undefined,
    0,
    "here",
    [],
    {},
    { tname: "another" },
    { type: null, item: null, tname: null },
    { type: "id" },
    { type: {} },
    { type: { client: 1 } },
    { type: { client: 1, extra: 0 } },
    { type: { clock: 1, extra: 0 } },
    { item: { client: true, clock: 0 } },
    { item: { client: 1, clock: "2" } },
    { item: { client: 1.1, clock: 1 } },
    { item: { client: 1, clock: Infinity } },
    { item: { client: -1, clock: 0 } },
    { type: { client: 1, clock: -1 } },
    { type: id, tname: "other" },
    { type: id, assoc: "1" },
    { type: id, assoc: 12345 },
    { item: id, other: "unrelated" },
  ]) {
    expect(validPosition(position)).toBe(false);
    expect(liveCursor({ anchor: position, head })).toBeUndefined();
    expect(liveCursor({ anchor, head: position })).toBeUndefined();
  }
  for (const cursor of [
    null,
    1,
    "here",
    {},
    { anchor },
    { head },
    { anchor, head, content: "words" },
  ])
    expect(liveCursor(cursor)).toBeUndefined();
});
