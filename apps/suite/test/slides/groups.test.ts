// AUTHORED-BY GPT-6.3 Astra
import type { SlideObject } from "@jeswr/solid-slides";
import { expect, it } from "vitest";
import {
  groupedObjects,
  groupMembers,
  groupNames,
  groupsOf,
  pastedObjects,
  ungroupedObjects,
  withoutLoneGroups,
} from "../../src/apps/slides/lib/groups";
import {
  aligned,
  distributed,
  layered,
  resizedGroup,
  turnedGroup,
} from "../../src/apps/slides/lib/objects";

function box(id: string, x = 0, more: Partial<SlideObject> = {}): SlideObject {
  return { id, x, y: 50, width: 100, height: 50, shape: "rectangle", ...more };
}
const a = box("a", 50, { group: "g", text: "One", textSize: 18, entranceClick: 2 });
const b = box("b", 250, { group: "g", strokeWidth: 2, stroke: "ink" });
const c = box("c", 500);
const d = box("d", 700);
const ids = (objects: readonly SlideObject[]) => objects.map(({ id }) => id);
const order = (objects: readonly SlideObject[]) =>
  objects.map(({ id, behindText }) => (behindText ? `(${id})` : id));
it("groups just once in the place of the frontmost selection and keeps each entrance", () => {
  const low = box("low", 0, { behindText: true });
  const inputs = [a, low, c, b, d];
  const placed = groupedObjects(inputs, ["a", "low"], "all");
  expect(order(placed)).toEqual(["c", "low", "a", "b", "d"]);
  expect(placed.slice(1, 4).map(({ group }) => group)).toEqual(["all", "all", "all"]);
  expect(placed[2]).toMatchObject({ entranceClick: 2 });
  expect(ungroupedObjects(placed, ["b"]).map(({ group }) => group)).toEqual(
    Array(5).fill(undefined),
  );
  expect(groupedObjects(inputs, ["a"], "new")).toEqual(inputs);
  expect(order(inputs)).toEqual(["a", "(low)", "c", "b", "d"]);
  const under = groupedObjects(
    [low, c, box("high", 0, { behindText: true }), d],
    ["low", "high"],
    "below",
  );
  expect(order(under)).toEqual(["(low)", "(high)", "c", "d"]);
});
it("chooses every member and names each group without using its stored identifier", () => {
  const odd = [
    a,
    box("g"),
    b,
    box("empty", 0, { group: "" }),
    box("other", 0, { group: "" }),
    box("alone", 0, { group: "solo" }),
  ];
  expect(groupsOf(odd).map(ids)).toEqual([["a", "b"], ["g"], ["empty", "other"], ["alone"]]);
  expect(groupMembers(odd, ["b"])).toEqual(["a", "b"]);
  expect(groupMembers(odd, ["empty", "g"])).toEqual(["g", "empty", "other"]);
  expect(groupMembers(odd, ["missing"])).toEqual([]);
  expect(Object.fromEntries(groupNames(odd))).toEqual({
    a: "Group 1, item 1 of 2",
    b: "Group 1, item 2 of 2",
    empty: "Group 2, item 1 of 2",
    other: "Group 2, item 2 of 2",
  });
  expect(withoutLoneGroups(odd).at(-1)).toEqual(box("alone"));
  expect(ungroupedObjects(odd, ["g"])).toEqual(odd);
});
it("steps past a whole group, the slide's text, or another member while inside", () => {
  const pile = [c, a, b, d];
  expect(order(layered(pile, ["c"], "forward"))).toEqual(["a", "b", "c", "d"]);
  expect(order(layered(pile, ["a", "b"], "back"))).toEqual(["(a)", "(b)", "c", "d"]);
  expect(order(layered(pile, ["a", "b"], "forward"))).toEqual(["c", "d", "a", "b"]);
  expect(order(layered(pile, ["a"], "front", true))).toEqual(["c", "b", "a", "d"]);
  expect(order(layered(pile, ["b"], "backward", true))).toEqual(["c", "b", "a", "d"]);
  expect(order(layered([box(""), c], ["c"], "backward"))).toEqual(["c", ""]);
});
it("lines up and spaces a group as one, including turned members", () => {
  expect(Object.fromEntries(aligned([a, b], "center", 540))).toEqual({
    a: { x: 330 },
    b: { x: 530 },
  });
  expect(Object.fromEntries(aligned([a, b, c], "right", 540))).toEqual({
    a: { x: 300 },
    b: { x: 500 },
    c: { x: 500 },
  });
  expect(Object.fromEntries(distributed([c, d, a, b], "x"))).toEqual({
    a: { x: 50 },
    b: { x: 250 },
    c: { x: 475 },
    d: { x: 700 },
  });
  expect(aligned([{ ...a, rotation: 90 }, b], "top", 540).get("b")).toEqual({ y: 25 });
});
it("scales every member relative to the opposite corner, including lines and lettering", () => {
  const line = box("line", 50, { shape: "line", height: 0, width: 300, group: "g" });
  const patches = resizedGroup([a, b, line], { x: 1, y: 1 }, { x: 300, y: 50 }, false);
  expect(patches.get("a")).toMatchObject({ x: 50, y: 50, width: 200, height: 100, textSize: 36 });
  expect(patches.get("b")).toMatchObject({
    x: 450,
    y: 50,
    width: 200,
    height: 100,
    strokeWidth: 4,
  });
  expect(patches.get("line")).toMatchObject({ x: 50, y: 50, width: 600, height: 0 });
  const horizontal = resizedGroup([a, b], { x: -1, y: 0 }, { x: 150, y: 0 }, false);
  expect(horizontal.get("a")).toMatchObject({ x: 200, y: 50, width: 50, height: 50 });
  expect(horizontal.get("b")).toMatchObject({ x: 300, y: 50, width: 50, height: 50 });
  const tall = resizedGroup(
    [a, { ...b, image: "https://pod.example/p.png" }],
    { x: 0, y: 1 },
    { x: 0, y: 50 },
    false,
  );
  expect(tall.get("b")).toMatchObject({ width: 200, height: 100 });
  const flat = resizedGroup(
    [line, { ...line, id: "above" }],
    { x: 1, y: 1 },
    { x: 30, y: 20 },
    true,
  );
  expect(flat.get("line")).toMatchObject({ width: 330, height: 0 });
  const straight = { ...line, width: 0, height: 80 };
  expect(
    resizedGroup([straight], { x: 0, y: 1 }, { x: 0, y: 10 }, false).get("line"),
  ).toMatchObject({ width: 0, height: 90 });
});
it("keeps the fixed edge when a group of thin lines changes size", () => {
  const line = box("line", 50, { shape: "line", width: 80, height: 0, group: "g" });
  const tail = { ...line, id: "tail", x: 150 };
  const horizontal = resizedGroup([line, tail], { x: 1, y: 0 }, { x: 180, y: 0 }, false);
  expect(horizontal.get("tail")).toMatchObject({ x: 250, y: 50, width: 160, height: 0 });
  const corner = resizedGroup([line, tail], { x: -1, y: -1 }, { x: -180, y: -30 }, true);
  expect(corner.get("line")).toMatchObject({ x: -130, y: 50, width: 160, height: 0 });
  const vertical = { ...line, width: 0, height: 80 };
  expect(
    resizedGroup(
      [vertical, { ...vertical, id: "tail", y: 150 }],
      { x: 0, y: 1 },
      { x: 0, y: 180 },
      false,
    ).get("tail"),
  ).toMatchObject({ x: 50, y: 250, width: 0, height: 160 });
  const thin = resizedGroup([line, { ...tail, y: 52 }], { x: 1, y: 0 }, { x: 90, y: 0 }, false);
  expect(thin.get("tail")).toMatchObject({ x: 200, y: 52, width: 120, height: 0 });
  expect(thin.get("line")).toMatchObject({ x: 50, y: 50, width: 120, height: 0 });
  const upright = { ...line, rotation: 90 };
  const extended = resizedGroup(
    [upright, { ...upright, id: "tail", y: 150 }],
    { x: 0, y: 1 },
    { x: 0, y: 180 },
    false,
  );
  expect(extended.get("line")).toMatchObject({ x: 10, y: 90, width: 160, height: 0 });
  expect(extended.get("tail")).toMatchObject({ x: 10, y: 290, width: 160, height: 0 });
  const dot = { ...line, width: 0 };
  const still = resizedGroup([dot, { ...dot, id: "tail" }], { x: 1, y: 1 }, { x: 180, y: 0 }, true);
  expect(still.get("tail")).toMatchObject({ x: 50, y: 50, width: 0, height: 0 });
});
it("turns members around the centre and preserves an arrow's direction", () => {
  const patches = turnedGroup([a, { ...b, rotation: 300 }], 90);
  // The turned rectangle ends at x = 346.65, so the upright frame's centre is at x = 198.325.
  expect(patches.get("a")).toEqual({ x: 148, y: -48, rotation: 90 });
  expect(turnedGroup([a, b], 90).get("a")).toEqual({ x: 150, y: -50, rotation: 90 });
  expect(patches.get("b")).toMatchObject({ rotation: 30 });
  const arrow = box("line", 0, { shape: "arrow", width: 100, height: 0, flip: "horizontal" });
  expect(turnedGroup([arrow], 90).get("line")).toMatchObject({
    x: 50,
    y: 0,
    width: 0,
    height: 100,
    flip: "vertical",
  });
});
it("offsets a pasted set together and creates independent ids for each group and object", () => {
  const copies = pastedObjects([a, b, c], [a, b, box("near", 70, { y: 70 })]);
  expect(copies.map(({ x, y }) => [x, y])).toEqual([
    [90, 90],
    [290, 90],
    [540, 90],
  ]);
  expect(copies[0]?.group).toBe(copies[1]?.group);
  expect(copies[0]?.group).toBeTypeOf("string");
  expect(copies[0]?.group).not.toBe("g");
  expect(copies[2]?.group).toBeUndefined();
  expect(new Set(ids([...copies, a, b, c])).size).toBe(6);
  expect(pastedObjects([a], [])[0]).toMatchObject({ x: 50, y: 50 });
  expect(pastedObjects([a], [])[0]?.group).toBeUndefined();
  expect(pastedObjects([c], [], true)[0]).toMatchObject({ x: 520, y: 70 });
});
it("keeps a full-width group together when no clear space remains for another copy", () => {
  const full = [
    { ...a, x: 0, y: 0 },
    { ...b, x: 860, y: 490 },
  ];
  const [left, right] = pastedObjects(full, full, true);
  expect(left?.group).toBe(right?.group);
  expect(left?.group).not.toBe(a.group);
  expect(left).toMatchObject({ x: 8, y: 8 });
  expect(right).toMatchObject({ x: 868, y: 498 });
});
it("keeps a copy near the bottom edge on the slide, including on repeated paste", () => {
  const low = [
    { ...a, x: 600, y: 485 },
    { ...b, x: 840, y: 485 },
  ];
  const [left, right] = pastedObjects(low, low, true);
  expect((left?.y ?? 0) + 50).toBeLessThanOrEqual(540);
  expect((right?.x ?? 0) + 100).toBeLessThanOrEqual(960);
  expect((right?.x ?? 0) - (left?.x ?? 0)).toBe(240);
  expect(left?.y).not.toBe(485);
  const pile = Array.from({ length: 30 }, (_, at) =>
    box(String(at), 50 + at * 20, { y: 50 + at * 20 }),
  );
  const next = pastedObjects([a, b], pile)[0] as SlideObject;
  expect(next.x).toBeLessThan(960);
  expect(next.y).toBeLessThan(540);
});
it("groups very large selections without passing them as function arguments", () => {
  const many = Array.from({ length: 160_000 }, () => a);
  expect(aligned(many, "left", 540).get("a")).toEqual({ x: 0 });
});
