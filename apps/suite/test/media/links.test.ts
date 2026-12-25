// AUTHORED-BY Claude Opus 5.6
import type { MediaRecord } from "@jeswr/solid-media-log";
import { expect, it } from "vitest";
import { itemFor, itemHref, originLink } from "../../src/apps/media/lib/links";
import { sharedHref } from "../../src/apps/media/lib/shared/address";
import { sharedItemPage } from "../../src/lib/app-item";
import { sharedItemHref } from "../../src/lib/shared/items";

const data = { title: "Paper Moons", kind: "film", status: "want" } as const;
const saved: MediaRecord = {
  id: "new:1",
  url: "https://pod.example/media/a?b#c",
  etag: null,
  data,
};
const saving: MediaRecord = { id: "new:2", url: null, etag: null, data };
const refOf = (href: string) => new URL(href, "https://suite.example").searchParams.get("ref");

it("finds an item by the address its page was given", () => {
  expect(itemFor([saving, saved], refOf(itemHref(saved)))).toBe(saved);
  expect(itemFor([saving, saved], refOf(itemHref(saving)))).toBe(saving);
  // The page opened while it was being saved goes on working once it has an address.
  expect(itemFor([saved], "new:1")).toBe(saved);
  expect(itemFor([saved], null)).toBeUndefined();
  expect(itemFor([saved], "https://elsewhere.example/")).toBeUndefined();
});
it("links to the web page an item came from, by the service's name", () => {
  const link = (origin?: string) => originLink(origin, "https://pod.example/");
  expect(link("https://boxd.it/abc")).toEqual({ href: "https://boxd.it/abc", name: "Letterboxd" });
  expect(link("https://www.goodreads.com/book/1")?.name).toBe("Goodreads");
  expect(link("https://notletterboxd.com/x")?.name).toBe("notletterboxd.com");
  expect(link("https://pod.example/history#1")).toBeUndefined();
  expect(link("http://boxd.it/abc")).toBeUndefined();
  expect(link("row 12")).toBeUndefined();
  expect(link()).toBeUndefined();
});

it("opens a list that someone shared in Media, from wherever the suite lists it", () => {
  const url = `https://friend.example/media/shared/${"a".repeat(32)}-${"b".repeat(20)}/`;
  expect(sharedItemHref({ url, name: "For you" } as never, "https://me.example/")).toBe(
    sharedHref(url),
  );
  expect(sharedItemPage(url, "https://me.example/")).toBe(sharedHref(url));
});
