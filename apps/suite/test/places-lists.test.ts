// AUTHORED-BY Claude Opus 5.6
import type { PlaceData } from "@jeswr/solid-places";
import { describe, expect, it } from "vitest";
import {
  allLists,
  changedLists,
  cleanName,
  inList,
  listNames,
  MAX_LISTS,
  MAX_NAME,
  nameProblem,
} from "../src/apps/places/lib/lists";
import { shareText } from "../src/apps/places/lib/share";

const place = (lists?: string[]) => ({
  data: {
    name: "Park",
    category: "outdoors",
    saved: false,
    latitude: 1,
    longitude: 2,
    lists,
  } as PlaceData,
});
describe("lists of places", () => {
  it("tidies a name and keeps it short, without cutting a character in half", () => {
    expect(cleanName("  Want \n\t to  go ")).toBe("Want to go");
    expect(cleanName("x".repeat(80))).toHaveLength(MAX_NAME);
    expect(cleanName("🏖".repeat(80))).toBe("🏖".repeat(MAX_NAME));
  });
  it("counts each list once, whatever its capitals", () => {
    const places = [
      place(["want to go", "Want to go", "Cafés"]),
      place(["WANT TO GO", " "]),
      place(),
    ];
    expect(listNames(places[0]!.data)).toEqual(["Cafés", "Want to go"]);
    expect(allLists(places)).toEqual([
      { name: "Cafés", count: 1 },
      { name: "Want to go", count: 2 },
    ]);
    expect(places.map(({ data }) => inList(data, "Want To Go"))).toEqual([true, true, false]);
  });
  it("adds, removes and renames, and says when there is nothing to change", () => {
    expect(changedLists({}, { add: "Ghent" })).toEqual(["Ghent"]);
    expect(changedLists({ lists: ["Ghent"] }, { add: "ghent" })).toBeUndefined();
    expect(changedLists({ lists: ["Ghent", "Food"] }, { remove: "GHENT" })).toEqual(["Food"]);
    expect(changedLists({ lists: ["Food"] }, { remove: "Ghent" })).toBeUndefined();
    expect(changedLists({ lists: ["Ghent"] }, { remove: "Ghent", add: "Belgium" })).toEqual([
      "Belgium",
    ]);
    // Only the capitals change.
    expect(changedLists({ lists: ["ghent"] }, { remove: "ghent", add: "Ghent" })).toEqual([
      "Ghent",
    ]);
  });
  it("explains a name that a list can't have", () => {
    const lists = allLists([place(["Ghent", "Food"])]);
    expect(nameProblem("  ", lists)).toContain("Type a name");
    expect(nameProblem("saved", lists)).toContain("what the star does");
    // For a new list, a name that is there already means that list.
    expect(nameProblem("ghent", lists)).toBeUndefined();
    expect(nameProblem("ghent", lists, "Food")).toBe("You already have a list called “Ghent”.");
    expect(nameProblem("FOOD", lists, "Food")).toBeUndefined();
    expect(nameProblem("Belgium", lists, "Food")).toBeUndefined();
    const full = Array.from({ length: MAX_LISTS }, (_, index) => ({ name: `L${index}`, count: 1 }));
    expect(nameProblem("One more", full)).toContain("Delete one first");
    expect(nameProblem("l1", full)).toBeUndefined();
  });
});
describe("sharing a place", () => {
  it("holds the name, the address and a map link, and nothing private", () => {
    const { data } = place(["Secret list"]);
    const link = "https://www.openstreetmap.org/?mlat=1&mlon=2#map=16/1/2";
    expect(
      shareText({ ...data, address: "1 High Street", notes: "Key under the mat" } as PlaceData),
    ).toBe(`Park\n1 High Street\n${link}`);
    expect(shareText(data)).toBe(`Park\n${link}`);
  });
});
