// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_VIEW,
  fitView,
  groupMarkers,
  labelled,
  MAX_ZOOM,
  offsetOf,
  pan,
  positionAt,
  project,
  scaleBar,
  tilesFor,
  unproject,
  zoomAt,
} from "../src/apps/places/lib/map";

const ghent = { latitude: 51.0543, longitude: 3.7205 };
const size = { width: 600, height: 400 };
const marker = (id: string, latitude: number, longitude: number) => ({
  id,
  name: id,
  latitude,
  longitude,
});

describe("projection", () => {
  it("matches the published tile numbering and goes back again", () => {
    // Zoom 14 tile 8361/5481 is the one that holds the Graslei.
    const { x, y } = project(ghent, 14);
    expect([Math.floor(x / 256), Math.floor(y / 256)]).toEqual([8361, 5481]);
    const back = unproject({ x, y }, 14);
    expect(back.latitude).toBeCloseTo(ghent.latitude, 8);
    expect(back.longitude).toBeCloseTo(ghent.longitude, 8);
    expect(project({ latitude: 90, longitude: 0 }, 1).y).toBeCloseTo(0, 1);
    expect(unproject({ x: -1, y: -50 }, 1)).toMatchObject({ latitude: expect.any(Number) });
  });
  it("keeps the position under the pointer when zooming, and moves by pixels when panning", () => {
    const view = { ...ghent, zoom: 12 };
    const offset = { x: 120, y: -80 };
    const under = positionAt(offset, view);
    const closer = zoomAt(view, 14, offset);
    expect(offsetOf(under, closer).x).toBeCloseTo(120, 6);
    expect(offsetOf(under, closer).y).toBeCloseTo(-80, 6);
    expect(zoomAt(view, 40).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(view, -4).zoom).toBe(1);
    const moved = offsetOf(ghent, pan(view, { x: 10, y: 20 }));
    expect(moved.x).toBeCloseTo(-10, 6);
    expect(moved.y).toBeCloseTo(-20, 6);
  });
  it("draws a position on the nearest copy of the world", () => {
    const at = offsetOf({ latitude: 0, longitude: -179 }, { latitude: 0, longitude: 179, zoom: 5 });
    expect(at.x).toBeCloseTo((2 / 360) * 256 * 32, 6);
  });
});
describe("fitting", () => {
  it("shows every place with room to spare, and one place from nearby", () => {
    expect(fitView([], size)).toBe(DEFAULT_VIEW);
    expect(fitView([ghent], size)).toMatchObject({ zoom: 15 });
    const all = [ghent, { latitude: 52.258, longitude: 1.6 }, { latitude: 50.8, longitude: 4.35 }];
    const view = fitView(all, size);
    for (const place of all) {
      const at = offsetOf(place, view);
      expect(Math.abs(at.x)).toBeLessThanOrEqual(size.width / 2 - 64);
      expect(Math.abs(at.y)).toBeLessThanOrEqual(size.height / 2 - 48);
    }
    // One zoom closer they no longer fit.
    const closer = { ...view, zoom: view.zoom + 1 };
    expect(all.some((place) => Math.abs(offsetOf(place, closer).y) > 200 - 48)).toBe(true);
  });
  it("keeps places on both sides of the date line together, even on a tiny map", () => {
    const view = fitView([marker("a", 0, 179), marker("b", 0, -179)], size, { closest: 19 });
    expect(Math.abs(view.longitude)).toBeCloseTo(180, 6);
    expect(view.zoom).toBeGreaterThan(5);
    expect(
      fitView([marker("a", 60, -100), marker("b", -40, 100)], { width: 50, height: 50 }).zoom,
    ).toBe(1);
  });
});
describe("map images", () => {
  it("asks for the tiles in view and no others", () => {
    const tiles = tilesFor({ ...ghent, zoom: 14 }, size);
    expect(tiles.length).toBeLessThanOrEqual(12);
    expect(tiles.map(({ url }) => url)).toContain(
      "https://tile.openstreetmap.org/14/8361/5481.png",
    );
    for (const { left, top, size: edge } of tiles) {
      expect(left).toBeLessThanOrEqual(300);
      expect(left + edge).toBeGreaterThanOrEqual(-300);
      expect(top).toBeLessThanOrEqual(200);
      expect(top + edge).toBeGreaterThanOrEqual(-200);
    }
  });
  it("wraps around the world but never past the poles, and scales between zooms", () => {
    const tiles = tilesFor({ latitude: 0, longitude: 180, zoom: 1.4 }, { width: 900, height: 900 });
    expect(new Set(tiles.map(({ key }) => key)).size).toBe(tiles.length);
    expect(tiles[0]?.size).toBeCloseTo(256 * 2 ** 0.4, 6);
    for (const { url } of tiles) expect(url).toMatch(/\/1\/[01]\/[01]\.png$/);
  });
});
describe("markers", () => {
  it("groups markers that would overlap, whichever way the map is panned", () => {
    const markers = [
      marker("a", 51.05, 3.72),
      marker("b", 51.0501, 3.7201),
      marker("c", 51.0502, 3.7202),
      marker("d", 52.2, 1.6),
      // A neighbour that is far enough away to stand alone.
      marker("e", 51.05, 3.7245),
    ];
    const ids = (zoom: number) =>
      groupMarkers(markers, zoom).map((group) => group.markers.map(({ id }) => id).join(""));
    expect(ids(5)).toEqual(["abce", "d"]);
    expect(ids(14)).toEqual(["abc", "d", "e"]);
    expect(ids(19)).toHaveLength(5);
  });
  it("sets out places at one spot in a ring at the closest zoom", () => {
    const same = Array.from({ length: 8 }, (_, index) => marker(String(index), 51.05, 3.72));
    const ring = groupMarkers(same, MAX_ZOOM);
    expect(ring).toHaveLength(8);
    for (const { nudge } of ring) expect(Math.hypot(nudge.x, nudge.y)).toBeCloseTo(60, 6);
    expect(new Set(ring.map(({ nudge }) => `${nudge.x.toFixed()},${nudge.y.toFixed()}`)).size).toBe(
      8,
    );
    expect(groupMarkers([marker("a", 1, 1)], MAX_ZOOM)[0]?.nudge).toEqual({ x: 0, y: -0 });
  });
  it("shows a name only where it covers nothing", () => {
    const shown = labelled([
      { id: "clear", name: "Clear", at: { x: 0, y: 0 } },
      { id: "above", name: "Covers the one below", at: { x: 200, y: 0 } },
      { id: "below", name: "Below", at: { x: 205, y: 40 } },
      { id: "beside", name: "Would run into the first name", at: { x: 60, y: 0 } },
    ]);
    expect([...shown]).toEqual(["clear", "below"]);
  });
  it("draws a round distance", () => {
    expect(scaleBar({ latitude: 0, longitude: 0, zoom: 0 })).toMatchObject({ metres: 10_000_000 });
    const { metres, width } = scaleBar({ ...ghent, zoom: 15 });
    expect(metres).toBe(200);
    expect(width).toBeGreaterThan(40);
    expect(width).toBeLessThanOrEqual(100);
  });
});

describe("the choice of map images", () => {
  afterEach(() => vi.unstubAllGlobals());
  function browser(broken = false) {
    const values = new Map<string, string>();
    const refuse = () => {
      throw new Error("Storage is off");
    };
    vi.stubGlobal("localStorage", {
      getItem: broken ? refuse : (key: string) => values.get(key) ?? null,
      setItem: broken ? refuse : (key: string, value: string) => values.set(key, value),
      removeItem: broken ? refuse : (key: string) => values.delete(key),
    });
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    return { values, target };
  }
  it("is off until allowed, kept for one account, and can be taken back", async () => {
    const { allowMapImages, mapImagesAllowed, mapImagesKey, subscribeMapImages } = await import(
      "../src/apps/places/state/map-images"
    );
    const { values, target } = browser();
    const changed = vi.fn();
    const stop = subscribeMapImages(changed);
    expect(mapImagesAllowed("https://a.example/me")).toBe(false);
    allowMapImages("https://a.example/me", true);
    expect(mapImagesAllowed("https://a.example/me")).toBe(true);
    expect(mapImagesAllowed("https://b.example/me")).toBe(false);
    expect([...values.keys()]).toEqual([mapImagesKey("https://a.example/me")]);
    allowMapImages("https://a.example/me", false);
    expect(values.size).toBe(0);
    target.dispatchEvent(new Event("storage"));
    expect(changed).toHaveBeenCalledTimes(3);
    stop();
    allowMapImages("https://a.example/me", true);
    target.dispatchEvent(new Event("storage"));
    expect(changed).toHaveBeenCalledTimes(3);
  });
  it("lasts for the visit where the browser refuses storage", async () => {
    const { allowMapImages, mapImagesAllowed } = await import(
      "../src/apps/places/state/map-images"
    );
    browser(true);
    expect(mapImagesAllowed("https://c.example/me")).toBe(false);
    allowMapImages("https://c.example/me", true);
    expect(mapImagesAllowed("https://c.example/me")).toBe(true);
    allowMapImages("https://c.example/me", false);
    expect(mapImagesAllowed("https://c.example/me")).toBe(false);
  });
  it("remembers that the invitation was put away, apart from the images themselves", async () => {
    const { allowMapImages, declineMapImages, mapImagesAllowed, mapImagesDeclined } = await import(
      "../src/apps/places/state/map-images"
    );
    browser();
    const [me, other] = ["https://d.example/me", "https://e.example/me"];
    expect(mapImagesDeclined(me)).toBe(false);
    declineMapImages(me);
    expect([mapImagesDeclined(me), mapImagesDeclined(other)]).toEqual([true, false]);
    allowMapImages(me, true);
    expect(mapImagesAllowed(me)).toBe(true);
  });
});
