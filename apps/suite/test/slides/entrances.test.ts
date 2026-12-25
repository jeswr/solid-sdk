// AUTHORED-BY Claude Opus 5.6
import type { SlideObject } from "@jeswr/solid-slides";
import { describe, expect, it } from "vitest";
import {
  arrivals,
  atClick,
  clickChoices,
  type EntrancePatches,
  saidOf,
  shifted,
  whenName,
  withEffect,
} from "../../src/apps/slides/lib/entrances";

const box = (id: string, entranceClick?: number, more: Partial<SlideObject> = {}): SlideObject => ({
  id,
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  text: id,
  ...(entranceClick === undefined ? {} : { entranceClick, entrance: "fade" }),
  ...more,
});
/** When each comes in once the changes are made. */
const clicksAfter = (objects: SlideObject[], patches: EntrancePatches | undefined) =>
  patches &&
  Object.fromEntries(
    objects.map((object) => [object.id, { ...object, ...patches.get(object.id) }.entranceClick]),
  );

describe("what comes in", () => {
  it("lists it in order, with a group as one", () => {
    const list = arrivals([
      box("late", 2),
      box("still"),
      box("one", 1, { group: "g" }),
      box("two", 1, { group: "g" }),
      box("first", 0),
    ]);
    expect(list.map(({ ids, name, click }) => [ids, name, click])).toEqual([
      [["first"], "Text box: first", 0],
      [["one", "two"], "Text box: one and 1 more", 1],
      [["late"], "Text box: late", 2],
    ]);
  });
  it("shows separate effects and times within a group, even when an object has the group's name", () => {
    const list = arrivals([
      box("g", 1),
      box("one", 1, { group: "g" }),
      box("two", 3, { group: "g" }),
      box("three", 3, { group: "g", entrance: "rise" }),
      box("four", 3, { group: "g" }),
    ]);
    expect(list.map(({ ids }) => ids)).toEqual([["g"], ["one"], ["two", "four"], ["three"]]);
    expect(new Set(list.map(({ key }) => key)).size).toBe(4);
  });
  it("says when and how", () => {
    expect([whenName(0), whenName(3)]).toEqual(["As the slide opens", "On click 3"]);
    expect([saidOf("rise"), saidOf(undefined)]).toEqual(["Rise", "There from the start"]);
  });
});

describe("choosing an effect", () => {
  const objects = [box("a", 1), box("b"), box("c")];
  it("brings something new in on a click after the last, all chosen together", () => {
    const patches = withEffect(objects, ["b", "c"], "grow", 0);
    expect(clicksAfter(objects, patches)).toEqual({ a: 1, b: 2, c: 2 });
    expect(patches.get("b")).toEqual({ entrance: "grow", entranceClick: 2 });
  });
  it("comes after the last point of the slide's text too", () => {
    expect(clicksAfter(objects, withEffect(objects, ["b"], "grow", 3))).toEqual({ a: 1, b: 4 });
  });
  it("keeps the click of what comes in already", () => {
    expect(withEffect(objects, ["a"], "rise", 0)).toEqual(new Map([["a", { entrance: "rise" }]]));
  });
  it("takes it away again, and closes the gap it leaves", () => {
    const some = [box("a", 1), box("b", 2)];
    const patches = withEffect(some, ["a"], undefined, 0);
    expect(patches.get("a")).toEqual({ entrance: undefined, entranceClick: undefined });
    expect(clicksAfter(some, patches)).toEqual({ a: undefined, b: 1 });
  });
  it("leaves the other clicks alone when the slide's text uses them too", () => {
    const some = [box("a", 1), box("b", 2)];
    expect(clicksAfter(some, withEffect(some, ["a"], undefined, 1))).toEqual({
      a: undefined,
      b: 2,
    });
  });
});

describe("choosing a click", () => {
  it("moves what is chosen there", () => {
    const objects = [box("a", 1), box("b", 2), box("c", 3)];
    expect(clicksAfter(objects, atClick(objects, ["b"], 1, 0))).toEqual({ a: 1, b: 1, c: 2 });
    expect(clicksAfter(objects, atClick(objects, ["a"], 0, 1))).toEqual({ a: 0, b: 2, c: 3 });
  });
  it("only offers steps that show something even for a very large click number", () => {
    const objects = [box("a", 8), box("b", Number.MAX_SAFE_INTEGER)];
    expect(clickChoices(objects, ["b"], 0)).toEqual([0, 8, Number.MAX_SAFE_INTEGER]);
  });
  it("offers the clicks there are and one more, unless that would change nothing", () => {
    const objects = [box("a", 1), box("b", 2)];
    expect(clickChoices(objects, ["a"], 0)).toEqual([0, 1, 2, 3]);
    expect(clickChoices(objects, ["b"], 0)).toEqual([0, 1, 2]);
    expect(clickChoices(objects, ["b"], 1)).toEqual([0, 1, 2, 3]);
    expect(clickChoices(objects, ["b"], 4)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(clickChoices([box("a", 0)], ["a"], 0)).toEqual([0, 1]);
  });
});

describe("moving one step", () => {
  const shift = (objects: SlideObject[], id: string, by: -1 | 1, points = 0) => {
    const arrival = arrivals(objects).find(({ ids }) => ids.includes(id));
    return clicksAfter(objects, arrival && shifted(objects, arrival, by, points));
  };
  const three = [box("a", 1), box("b", 2), box("c", 3)];
  it("changes places with the step beside it", () => {
    expect(shift(three, "b", -1)).toEqual({ a: 2, b: 1, c: 3 });
    expect(shift(three, "b", 1)).toEqual({ a: 1, b: 3, c: 2 });
  });
  it("gives what shares a click one of its own", () => {
    const shared = [box("a", 1), box("b", 1), box("c", 2)];
    expect(shift(shared, "b", -1)).toEqual({ a: 2, b: 1, c: 3 });
    expect(shift(shared, "b", 1)).toEqual({ a: 1, b: 2, c: 3 });
  });
  it("goes to and from the opening of the slide", () => {
    expect(shift(three, "a", -1)).toEqual({ a: 0, b: 1, c: 2 });
    const opening = [box("a", 0), box("b", 1)];
    expect(shift(opening, "a", 1)).toEqual({ a: 1, b: 2 });
    expect(shift([box("a", 0)], "a", 1)).toEqual({ a: 1 });
  });
  it("stops at both ends", () => {
    expect(shift([box("a", 0)], "a", -1)).toBeUndefined();
    expect(shift(three, "c", 1)).toBeUndefined();
    // The text's points may come later still.
    expect(shift(three, "c", 1, 1)).toEqual({ a: 1, b: 2, c: 4 });
  });
});
