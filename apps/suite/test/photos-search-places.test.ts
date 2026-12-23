// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import type { StoredAlbum } from "../src/apps/photos/lib/data/albums";
import {
  albumPhotos,
  countItems,
  recentAlbums,
  safeFrom,
} from "../src/apps/photos/lib/data/collections";
import { changePhoto, type LibraryPhoto } from "../src/apps/photos/lib/data/library";
import { searchPhotos, searchSuggestions } from "../src/apps/photos/lib/data/search";
import cities from "../src/apps/photos/lib/geo/cities.json";
import { placeNamer } from "../src/apps/photos/lib/geo/places";

const photo = (id: string, day: string, extra: Partial<LibraryPhoto> = {}): LibraryPhoto => ({
  url: `https://me.example/photos/items/${id}.ttl`,
  ref: `https://me.example/photos/items/${id}.ttl#it`,
  etag: '"1"',
  readOnly: false,
  name: id,
  contentUrl: `https://me.example/photos/originals/${id}.jpg`,
  keywords: [],
  exif: { dateTimeOriginal: `${day}T10:00:00.000Z` },
  ...extra,
});
const album = (name: string, members: LibraryPhoto[], extra: Partial<StoredAlbum> = {}) =>
  ({
    name,
    url: `https://me.example/photos/albums/${name}.ttl`,
    etag: null,
    members: members.map(({ ref }) => ref),
    ...extra,
  }) as StoredAlbum;

const canal = photo("canal", "2026-10-03", { description: "Café by the water" });
const party = photo("party", "2026-08-15", { keywords: ["friends"] });
const clip = photo("clip", "2025-10-20", { kind: "video" });
const library = [canal, party, clip];
const trip = album("Ghent trip", [canal]);
const places = new Map([[canal.ref, { key: "BE:Gent", name: "Ghent", detail: "Belgium" }]]);
const find = (query: string) =>
  searchPhotos(library, [trip], query, { favourites: [party.ref], places }).map(({ name }) => name);

describe("search", () => {
  it.each([
    ["october", ["canal", "clip"]],
    ["october 2026", ["canal"]],
    ["ghent", ["canal"]],
    ["belgium", ["canal"]],
    ["ghent trip", ["canal"]],
    ["cafe", ["canal"]],
    ["art", []],
    ["friends", ["party"]],
    ["videos", ["clip"]],
    ["photos august", ["party"]],
    ["favourites", ["party"]],
    ["2025-10", ["clip"]],
    ["  ", []],
  ])("%j finds %j", (query, names) => expect(find(query)).toEqual(names));
  it("suggests only searches that find something", () => {
    const groups = searchSuggestions(library, { albums: [trip], favourites: [party.ref], places });
    expect(groups.map(({ title }) => title)).toEqual(["Months", "Places", "Keywords", "Types"]);
    for (const { items } of groups)
      for (const { query } of items) expect(find(query).length, query).toBeGreaterThan(0);
    expect(searchSuggestions([], { albums: [] })).toEqual([]);
  });
});

describe("albums and collections", () => {
  it("keeps an album's own order and leaves out photos that are gone", () => {
    expect(albumPhotos(album("a", [party, photo("gone", "2026-01-01"), canal]), library)).toEqual([
      party,
      canal,
    ]);
  });
  it("puts the album with the newest photo first, and a new empty one by its own date", () => {
    const old = album("Old", [clip]);
    const fresh = album("New", [], { dateCreated: "2026-12-01T10:00:00Z" });
    expect(recentAlbums([old, trip, fresh], library).map(({ name }) => name)).toEqual([
      "New",
      "Ghent trip",
      "Old",
    ]);
  });
  it("counts photos and videos", () => {
    expect(countItems(library)).toBe("2 photos, 1 video");
    expect(countItems([clip, clip])).toBe("2 videos");
    expect(countItems([])).toBe("No photos");
  });
  it.each([
    ["/photos/favourites", "/photos/favourites"],
    ["/photos/search?q=a", "/photos/search?q=a"],
    ["/photos/places?place=BE%3AGent", "/photos/places?place=BE%3AGent"],
    ["/photos/a/abc", "/photos/a/abc"],
    ["https://evil.example/", "/photos"],
    ["//evil.example/photos", "/photos"],
    ["/drive", "/photos"],
    [null, "/photos"],
  ])("returns from the viewer to %j as %j", (from, to) => expect(safeFrom(from)).toBe(to));
  it("removes a caption that was emptied and repeats no keyword", () => {
    expect(changePhoto(canal, { description: "  " })).not.toHaveProperty("description");
    expect(changePhoto(canal, { keywords: ["a", "a", "b"] }).keywords).toEqual(["a", "b"]);
    expect(changePhoto(canal, { keywords: ["a"] }).description).toBe("Café by the water");
  });
});

describe("the names of places", () => {
  const name = placeNamer(
    cities,
    [{ name: "The bothy", lat: 57.5, long: -5.9 }],
    (code) => ({ BE: "Belgium" })[code],
  );
  it("names the nearest city without asking another server", () => {
    expect(name(51.0543, 3.7174)).toEqual({ key: "BE:Gent", name: "Ghent", detail: "Belgium" });
    expect(name(38.7139, -9.1394).name).toBe("Lisbon");
  });
  it("uses the person's own places away from cities, and coordinates without either", () => {
    expect(name(57.501, -5.901).name).toBe("The bothy");
    expect(name(-45, -140)).toEqual({ key: "at:-45.00,-140.00", name: "45.00° S, 140.00° W" });
  });
  it("finds cities on the other side of the date line's square", () => {
    expect(name(-18.14, 178.44).key).not.toBe("");
    expect(() => name(89.9, 179.99)).not.toThrow();
  });
});
