// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { ownWrites } from "../src/shell/lib/own-writes";

it("leaves out what is saved already or was replaced by a newer change of this app", () => {
  const own = ownWrites();
  const first = own.begin();
  const second = own.begin();
  const base = { name: "Park", notes: undefined, days: ["Mon"] };
  const patch = { name: "Old", notes: "Shade", days: ["Tue"] };
  expect(own.left("a", patch, base, base, first)).toEqual(patch);
  expect(own.left("a", patch, base, { ...base, days: ["Tue"] }, first)).toEqual({
    name: "Old",
    notes: "Shade",
  });
  own.saved("a", { name: "New" }, second);
  const now = { ...base, name: "New" };
  expect(own.left("a", patch, base, now, first)).toEqual({ notes: "Shade", days: ["Tue"] });
  // The older one saved first is what the newer one builds on.
  own.saved("b", { name: "Old" }, first);
  expect(own.left("b", { name: "New" }, base, { ...base, name: "Old" }, second)).toEqual({
    name: "New",
  });
});

it("stops where someone else has changed the same field", () => {
  const own = ownWrites();
  const at = own.begin();
  const base = { name: "Park", notes: "" };
  expect(own.left("a", { name: "New" }, base, { name: "Theirs" }, at)).toBeUndefined();
  expect(own.left("a", { name: "New" }, base, { name: "Park", notes: "Theirs" }, at)).toEqual({
    name: "New",
  });
});
