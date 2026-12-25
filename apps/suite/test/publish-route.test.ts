// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  pageIdOf,
  pageUrlFor,
  placeHref,
  readPlace,
  siteKeyOf,
  siteUrlFor,
} from "../src/apps/publish/lib/address";

const read = (query: string) => readPlace(new URLSearchParams(query));
it("names the open site and page in the address and reads them back", () => {
  for (const place of [
    {},
    { view: "trash" as const },
    { site: "journal" },
    { site: "journal", page: "abc-1" },
    { site: "journal", page: "abc-1", fresh: "post" as const },
    { site: "journal", page: "abc-1", fresh: "page" as const },
  ])
    expect(read(placeHref(place).split("?")[1] ?? "")).toEqual(place);
  expect(placeHref({ page: "lost" })).toBe("/publish");
  expect(placeHref({ site: "a", fresh: "post" })).toBe("/publish?site=a");
});
it("ignores names Publish could not have given", () => {
  expect(read("site=../../private")).toEqual({});
  expect(read("site=https://evil.example/")).toEqual({});
  expect(read("site=a&page=../../x")).toEqual({ site: "a" });
  expect(read("site=a&page=b&new=site")).toEqual({ site: "a", page: "b" });
  expect(read("page=b")).toEqual({});
  expect(read("view=other")).toEqual({});
});
it("turns names into addresses and back", () => {
  const root = "https://ada.example/pod/";
  const site = siteUrlFor(root, "journal");
  expect(site).toBe("https://ada.example/pod/publish/journal/site.ttl");
  expect(siteKeyOf(site)).toBe("journal");
  const page = pageUrlFor(site, "abc-1");
  expect(page).toBe("https://ada.example/pod/publish/journal/pages/abc-1.ttl");
  expect(pageIdOf(page)).toBe("abc-1");
});
