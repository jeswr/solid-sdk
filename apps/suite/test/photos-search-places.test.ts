// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { describe, expect, it, vi } from "vitest";
import type { StoredAlbum } from "../src/apps/photos/lib/data/albums";
import {
  albumPhotos,
  collectionPhotos,
  countItems,
  recentAlbums,
  safeFrom,
} from "../src/apps/photos/lib/data/collections";
import { changePhoto, type LibraryPhoto } from "../src/apps/photos/lib/data/library";
import { searchOffers, searchPhotos, searchSuggestions } from "../src/apps/photos/lib/data/search";
import cities from "../src/apps/photos/lib/geo/cities.json";
import { haversineDistance } from "../src/apps/photos/lib/geo/coordinates";
import { cityFinder, placeNamer } from "../src/apps/photos/lib/geo/places";
import { encodeRef } from "../src/lib/refs";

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

describe("search suggestions", () => {
  it("puts the most used places and keywords first, and dates only photos that have one", () => {
    const undated = photo("undated", "", { exif: {}, keywords: ["dog", "sea"] });
    const more = [
      photo("a", "2026-10-01", { keywords: ["sea"] }),
      photo("b", "2026-10-02", { keywords: ["sea", "dog"] }),
      photo("c", "2026-10-03", { keywords: ["cat"] }),
      undated,
    ];
    const ghent = { key: "BE:Gent", name: "Ghent" };
    const groups = searchSuggestions(more, {
      albums: [],
      places: new Map([
        ["1", { key: "PT:Lisboa", name: "Lisbon" }],
        ["2", ghent],
        ["3", ghent],
        ["4", { key: "at:1.00,2.00", name: "1.00° N, 2.00° E" }],
      ]),
    });
    expect(groups.map(({ title, items }) => [title, items.map(({ label }) => label)])).toEqual([
      ["Months", ["October 2026"]],
      ["Places", ["Ghent", "Lisbon"]],
      ["Keywords", ["sea", "dog", "cat"]],
    ]);
    expect(searchPhotos(more, [], "undated")).toEqual([undated]);
  });
  it("offers the search box each search once, with what it is, and all of them", () => {
    const many = Array.from({ length: 12 }, (_, month) =>
      photo(`${month}`, `2026-${String(month + 1).padStart(2, "0")}-01`, {
        keywords: [`word${month}`, "ghent"],
      }),
    );
    const offers = searchOffers(many, {
      albums: [],
      places: new Map([["1", { key: "BE:Gent", name: "Ghent" }]]),
    });
    const named = (kind: string) =>
      offers.filter((offer) => offer.kind === kind).map(({ label }) => label);
    expect(named("Place")).toEqual(["Ghent"]);
    expect(named("Keyword")).toHaveLength(12);
    expect(named("Keyword")).not.toContain("ghent");
    expect(named("Month")).toHaveLength(12);
  });
});

describe("albums and collections", () => {
  it("resolves a search or a place to the photos that its page shows", () => {
    const at = (from: string, known?: typeof places) =>
      collectionPhotos(library, [trip], [party.ref], from, known).map(({ name }) => name);
    expect(at("/photos/search?q=ghent", places)).toEqual(["canal"]);
    expect(at("/photos/search?q=belgium")).toEqual([]);
    expect(at("/photos/search?q=favourites")).toEqual(["party"]);
    expect(at("/photos/search")).toEqual([]);
    expect(at("/photos/places?place=BE%3AGent", places)).toEqual(["canal"]);
    expect(at("/photos/places?place=FR%3AParis", places)).toEqual([]);
    expect(at("/photos")).toEqual(["canal", "party", "clip"]);
  });
  it("shows nothing, not the whole library, for an album that is gone or a broken address", () => {
    const gone = encodeRef("https://me.example/photos/albums/gone.ttl");
    expect(collectionPhotos(library, [trip], [], `/photos/a/${gone}`)).toEqual([]);
    expect(collectionPhotos(library, [trip], [], "/photos/a/%20")).toEqual([]);
  });
  it("orders albums that are equally recent by name, and those without any date last", () => {
    const names = recentAlbums(
      [album("Empty", []), album("B", [canal]), album("A", [canal]), trip],
      library,
    ).map(({ name }) => name);
    expect(names).toEqual(["A", "B", "Ghent trip", "Empty"]);
  });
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
  it("says when a photo was taken near a city rather than in it", () => {
    // About 22 km south of the centre.
    expect(name(50.854, 3.7174)).toMatchObject({ key: "near:BE:Gent", name: "Near Ghent" });
  });
  it("picks the closest of the person's own places, and names no country that isn't known", () => {
    const own = placeNamer({ BE: "Gent|51.05|3.71" }, [
      { name: "The gate", lat: 57.51, long: -5.9 },
      { name: "The bothy", lat: 57.5, long: -5.9 },
      { name: "The pier", lat: 57.505, long: -5.9 },
    ]);
    expect(own(57.501, -5.9)).toEqual({
      key: "own:The bothy",
      name: "The bothy",
      detail: "From Places",
    });
    expect(own(51.05, 3.71)).toEqual({ key: "BE:Gent", name: "Ghent" });
  });
  it("finds the same city as measuring the distance to every one", () => {
    const all = Object.entries(cities as Record<string, string>).flatMap(([country, list]) =>
      list.split(";").map((record) => {
        const [local, lat, long] = record.split("|");
        return { key: `${country}:${local}`, latitude: Number(lat), longitude: Number(long) };
      }),
    );
    const nearest = cityFinder(cities);
    // Around cities from the equator to the far north, and out to where none is near.
    const positions = all
      .filter((_, index) => index % 97 === 0)
      .concat(all.filter(({ latitude }) => latitude > 66).slice(0, 20))
      .flatMap(({ latitude, longitude }, index) =>
        [0.05, -0.39, 0.42].map((off) => ({
          latitude: latitude + off,
          longitude: Math.min(180, longitude + (index % 5) * off * 0.4),
        })),
      );
    for (const at of positions) {
      let best: { key: string; metres: number } | undefined;
      for (const city of all) {
        if (Math.abs(city.latitude - at.latitude) > 1) continue;
        const metres = haversineDistance(city, at);
        if (metres <= 45_000 && (!best || metres < best.metres)) best = { key: city.key, metres };
      }
      expect(nearest(at.latitude, at.longitude)?.metres).toBe(best?.metres);
    }
  });
  it("reads the cities once, and looks for the city of a position once", () => {
    const read = vi.fn(() => "Gent|51.05|3.71");
    const data = Object.defineProperty({}, "BE", { enumerable: true, get: read });
    const first = placeNamer(data, []);
    const again = placeNamer(data, [], () => "Belgium");
    expect(first(51.05, 3.71)).toEqual({ key: "BE:Gent", name: "Ghent" });
    expect(again(51.05, 3.71)).toEqual({ key: "BE:Gent", name: "Ghent", detail: "Belgium" });
    expect(read).toHaveBeenCalledOnce();
  });
  it("shares the lookup only within a session and the same city data", () => {
    const read = vi.fn(() => "Gent|51.05|3.71");
    const data = Object.defineProperty({}, "BE", { enumerable: true, get: read });
    const alice = {};
    const bob = {};
    for (const scope of [alice, alice, bob]) {
      expect(placeNamer(data, [], undefined, scope)(51.05, 3.71).name).toBe("Ghent");
    }
    expect(read).toHaveBeenCalledTimes(2);
    const changed = placeNamer({ BE: "New name|51.05|3.71" }, [], undefined, alice);
    expect(changed(51.05, 3.71).name).toBe("New name");
  });
  it("gives photos from the same spot the same place", () => {
    expect(name(51.05431, 3.71741)).toBe(name(51.05432, 3.71742));
  });
});
