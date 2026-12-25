// AUTHORED-BY Claude Opus 5.6
import {
  entities,
  type JourneyData,
  type PlacesSnapshot,
  type VisitData,
} from "@jeswr/solid-places";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  filterOf,
  NO_FILTER,
  placeKey,
  readRoute,
  routeFilter,
  routeHref,
} from "../src/apps/places/lib/address";
import {
  addDays,
  brief,
  capital,
  clock,
  dayTitle,
  distance,
  doubt,
  duration,
  fullDate,
  instantAt,
  journeyTitle,
  monthName,
  plural,
  shortDate,
  time,
} from "../src/apps/places/lib/format";
import { currentPosition } from "../src/apps/places/lib/locate";
import { addressLookup, lookup, matchTitle } from "../src/apps/places/lib/lookup";
import {
  formatPosition,
  isPositionText,
  nearestPlaces,
  parsePosition,
} from "../src/apps/places/lib/position";
import { shiftPeriod, summarise } from "../src/apps/places/lib/stats";

afterEach(() => vi.unstubAllGlobals());

describe("pasted positions", () => {
  const ghent = { latitude: 51.0543, longitude: 3.7205 };
  it.each([
    ["51.0543, 3.7205", ghent],
    ["  51.0543 3.7205 ", ghent],
    ["51.0543°;3.7205°", ghent],
    ["geo:51.0543,3.7205;u=35", ghent],
    ["-33.8568, +151.2153", { latitude: -33.8568, longitude: 151.2153 }],
    [`51°3'15.48"N 3°43'13.8"E`, ghent],
    ["33°30′S, 151°W", { latitude: -33.5, longitude: -151 }],
    ["https://www.openstreetmap.org/?mlat=51.0543&mlon=3.7205#map=16/1/2", ghent],
    ["https://www.openstreetmap.org/#map=17/51.0543/3.7205&layers=N", ghent],
    ["https://www.google.com/maps/@51.0543,3.7205,17z", ghent],
    // The chosen place wins over the middle of the screen.
    ["https://www.google.co.uk/maps/place/Graslei/@1,2,17z/data=!4m6!3d51.0543!4d3.7205", ghent],
    ["https://maps.google.com/?q=51.0543,3.7205", ghent],
    ["https://www.google.com/maps/search/?api=1&query=51.0543%2C3.7205", ghent],
    ["https://www.google.com/maps/dir/?api=1&destination=51.0543,3.7205", ghent],
    ["https://maps.apple.com/?ll=51.0543,3.7205", ghent],
    ["geo:0,0?q=51.0543,3.7205(Graslei)", ghent],
    ["geo:0,0?z=9&q=51.0543%2C3.7205", ghent],
    ["Graslei\nhttps://www.google.com/maps/@51.0543,3.7205,17z", ghent],
  ])("reads %s", (text, expected) => {
    const parsed = parsePosition(text);
    if (!("position" in parsed)) throw new Error(parsed.problem);
    expect(parsed.position.latitude).toBeCloseTo(expected.latitude, 6);
    expect(parsed.position.longitude).toBeCloseTo(expected.longitude, 6);
  });
  it.each([
    ["", "Paste coordinates"],
    ["x".repeat(5000), "too long"],
    ["91, 3", "not a position"],
    ["https://maps.google.com/?q=51,200", "not a position"],
    ["https://maps.app.goo.gl/abc", "Short links"],
    ["https://www.google.com/maps/search/coffee", "doesn’t contain a position"],
    ["https://evil.example/?q=51,3", "couldn’t read that"],
    ["ftp://www.google.com/?q=51,3", "couldn’t read that"],
    ["Ghent", "couldn’t read that"],
  ])("explains %s", (text, problem) => {
    expect(parsePosition(text)).toEqual({ problem: expect.stringContaining(problem) });
  });
  it.each([
    [
      "https://www.google.com/maps/place/Fern+%26+Finch+caf%C3%A9/@51.0543,3.7205,17z",
      "Fern & Finch café",
    ],
    // The app on a phone shares the name and the link as one text.
    ["Graslei https://www.google.com/maps/place/Graslei/@51.0543,3.7205,17z", "Graslei"],
    ["https://maps.apple.com/?ll=51.0543,3.7205&q=Graslei", "Graslei"],
    ["https://maps.google.com/?q=51.0543,3.7205", undefined],
    [
      "https://www.google.com/maps/place/51%C2%B003'15.5%22N+3%C2%B043'13.8%22E/@51.0543,3.7205,17z",
      undefined,
    ],
    ["https://www.google.com/maps/place/%E0%A4%A/@51.0543,3.7205,17z", undefined],
    ["https://www.google.com/maps/place/Fern&Finch/@51.0543,3.7205,17z", "Fern&Finch"],
    [`https://www.google.com/maps/place/${"x".repeat(300)}/@51.0543,3.7205,17z`, "x".repeat(256)],
  ])("reads the name in %s", (text, name) => {
    const parsed = parsePosition(text);
    if (!("position" in parsed)) throw new Error(parsed.problem);
    expect(parsed.name).toBe(name);
  });
  it("tells a link or a position from words to search for", () => {
    for (const text of [
      "https://maps.app.goo.gl/abc",
      "Graslei https://maps.app.goo.gl/abc",
      "https://evil.example/",
      "geo:51,3",
      "51.0543, 3.7205",
    ])
      expect(isPositionText(text), text).toBe(true);
    for (const text of ["Graslei, Ghent", "12 High Street", "httpster café", ""])
      expect(isPositionText(text), text).toBe(false);
  });
  it("writes a position and finds the nearest places", () => {
    expect(formatPosition({ latitude: 51.05430004, longitude: -3.7 })).toBe("51.0543, -3.7");
    const place = (name: string, latitude: number) => ({
      url: name,
      etag: null,
      data: { name, latitude, longitude: 3.7205, category: "other" as const, saved: true },
    });
    const near = nearestPlaces(
      [place("far", 51.2), place("second", 51.0553), place("first", 51.0544)],
      ghent,
      250,
    );
    expect(near.map(({ place: { data } }) => data.name)).toEqual(["first", "second"]);
    expect(near[0]?.metres).toBeCloseTo(11, 0);
  });
});

describe("the device's location", () => {
  const device = (answer: (ok: PositionCallback, no: PositionErrorCallback) => void) =>
    ({ getCurrentPosition: vi.fn(answer) }) as unknown as Geolocation;
  it("asks once and passes on the position with its accuracy", async () => {
    const geolocation = device((ok) =>
      ok({ coords: { latitude: 51, longitude: 3, accuracy: 20 } } as GeolocationPosition),
    );
    await expect(currentPosition(geolocation)).resolves.toEqual({
      latitude: 51,
      longitude: 3,
      accuracy: 20,
    });
    expect(geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);
  });
  it.each([
    [1, "Allow location"],
    [2, "couldn’t find"],
    [3, "too long"],
    [9, "couldn’t find"],
  ])("explains failure %i", async (code, problem) => {
    await expect(
      currentPosition(device((_ok, no) => no({ code } as GeolocationPositionError))),
    ).rejects.toThrow(problem);
  });
  it("explains a browser without the feature", async () => {
    vi.stubGlobal("navigator", undefined);
    await expect(currentPosition()).rejects.toThrow("can’t share");
  });
});

describe("address lookup", () => {
  const graslei = {
    lat: "51.0543",
    lon: "3.7205",
    name: "Graslei",
    display_name: "Graslei, Ghent, Belgium",
    category: "historic",
    type: "quay",
  };
  function setup(answer: () => Response | Promise<Response>) {
    let now = 10_000;
    const request = vi.fn<typeof fetch>(async () => answer());
    const wait = vi.fn(async (milliseconds: number) => {
      now += milliseconds;
    });
    return {
      request,
      wait,
      service: addressLookup(request, wait, () => now),
      pass: (ms: number) => (now += ms),
    };
  }
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  it("sends only the text, without credentials, and reads the matches", async () => {
    const { request, service } = setup(() =>
      reply([
        graslei,
        { ...graslei, name: null, type: "cafe" },
        { ...graslei, category: "constructor", type: 4 },
        null,
        "text",
        { ...graslei, lat: 51 },
        { ...graslei, lon: 3 },
        { ...graslei, display_name: undefined },
        { ...graslei, lat: "95" },
        { ...graslei, lon: "x" },
      ]),
    );
    const found = await service.search("  Graslei Ghent ");
    expect(found).toEqual([
      {
        latitude: 51.0543,
        longitude: 3.7205,
        name: "Graslei",
        // The name is said already.
        address: "Ghent, Belgium",
        category: "culture",
      },
      expect.objectContaining({
        name: "",
        address: "Graslei, Ghent, Belgium",
        category: "food",
      }),
      expect.objectContaining({ category: "other" }),
    ]);
    const [url, init] = request.mock.calls[0]!;
    expect(url).toBe(
      "https://nominatim.openstreetmap.org/search?format=jsonv2&q=Graslei+Ghent&limit=5",
    );
    expect(init).toEqual({ credentials: "omit", referrerPolicy: "origin" });
  });
  it("writes an address as people do, and names a result that has no name", async () => {
    const address = async (name: string, line: string) => {
      const { service } = setup(() => reply([{ ...graslei, name, display_name: line }]));
      const [found] = await service.search("x");
      return [matchTitle(found!), found!.address];
    };
    expect(await address("Tearoom", "Tearoom, 1a, High Street, Town")).toEqual([
      "Tearoom",
      "1a High Street, Town",
    ]);
    expect(await address("", "12, High Street, Town")).toEqual([
      "12 High Street",
      "12 High Street, Town",
    ]);
    // Nothing would be left without the name.
    expect(await address("Belgium", "Belgium")).toEqual(["Belgium", "Belgium"]);
  });
  it("waits between requests and never asks the same thing twice", async () => {
    const { request, wait, service, pass } = setup(() => reply([]));
    await service.search("one");
    await service.search("one");
    expect(request).toHaveBeenCalledTimes(1);
    await Promise.all([service.search("two"), service.search("three")]);
    expect(wait.mock.calls).toEqual([[1100], [1100]]);
    pass(5000);
    for (let index = 0; index < 101; index++) await service.search(String(index));
    request.mockClear();
    await service.search("one");
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("finds the address of a position", async () => {
    const { request, service } = setup(() => reply(graslei));
    expect((await service.at({ latitude: 51.0543, longitude: 3.7205 }))?.address).toContain(
      "Ghent",
    );
    expect(request.mock.calls[0]?.[0]).toContain("reverse?format=jsonv2&lat=51.05430&lon=3.72050");
    const nowhere = setup(() => reply({ error: "Unable to geocode" }));
    await expect(nowhere.service.at({ latitude: 0, longitude: 0 })).resolves.toBeUndefined();
  });
  it.each([
    [() => reply({}, 429), "busy"],
    [() => reply({}, 403), "busy"],
    [() => reply({}, 503), "busy"],
    [() => reply({}, 500), "didn’t work"],
    [() => new Response("<html>"), "didn’t work"],
    [() => Promise.reject(new TypeError("Failed to fetch")), "couldn’t reach"],
  ])("explains a failure %#", async (answer, problem) => {
    await expect(setup(answer).service.search("Ghent")).rejects.toThrow(problem);
  });
  it("uses the page's own fetch and clock by default", async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn(async () => reply([]));
      vi.stubGlobal("fetch", request);
      await lookup.search("first");
      const second = lookup.search("second");
      await vi.advanceTimersByTimeAsync(1000);
      expect(request).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(200);
      await second;
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("words for dates, times and amounts", () => {
  const now = new Date("2026-12-23T15:00:00");
  const gb = "en-GB";
  it("names days as people do", () => {
    expect(dayTitle("2026-12-23", now)).toBe("Today");
    expect(dayTitle("2026-12-22", now)).toBe("Yesterday");
    expect(dayTitle("2026-12-18", now, gb)).toBe("Friday 18 December");
    expect(dayTitle("2025-12-18", now, gb)).toBe("Thursday 18 December 2025");
    expect(shortDate(new Date("2026-11-28T10:00:00"), now, gb)).toBe("28 Nov");
    expect(shortDate(new Date("2025-11-28T10:00:00"), now, gb)).toBe("28 Nov 2025");
    // Everyone else gets their own order.
    expect(dayTitle("2026-12-18", now, "en-US")).toBe("Friday, December 18");
    const day = new Date("2026-12-18T10:00:00");
    expect(fullDate(day, gb).replace(",", "")).toBe("Friday 18 December 2026");
    expect(monthName(day, true, gb)).toBe("December 2026");
    expect(monthName(day, false, gb)).toBe("December");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(typeof dayTitle("2026-12-18")).toBe("string");
    expect(typeof shortDate(now)).toBe("string");
  });
  it("writes amounts without false precision", () => {
    expect(plural(1, "visit")).toBe("1 visit");
    expect(plural(1200, "visit", "visits", gb)).toBe("1,200 visits");
    expect(plural(2, "day", "nights")).toBe("2 nights");
    expect(capital("food")).toBe("Food");
    const minute = 60_000;
    expect(
      [45, 60, 510, 47 * 60, 48 * 60, 51 * 60].map((minutes) => duration(minutes * minute)),
    ).toEqual(["45 min", "1 h", "8 h 30 min", "47 h", "2 days", "2 days 3 h"]);
    expect([4, 853, 994, 996, 1500, 101_234].map((metres) => distance(metres, gb))).toEqual([
      "0 m",
      "850 m",
      "990 m",
      "1 km",
      "1.5 km",
      "101 km",
    ]);
    expect(journeyTitle({ activityType: "cycling", distance: 1500 }, gb)).toBe("Cycled 1.5 km");
  });
  it("shortens only a very long name", () => {
    expect(brief("Heron bridge")).toBe("Heron bridge");
    expect(brief("word ".repeat(40))).toBe(`${"word ".repeat(12).trimEnd()}…`);
  });
  it("mentions confidence only when there is reason to doubt", () => {
    expect(doubt({ confidence: 0.32 } as VisitData)).toBe("Uncertain: 32% likely to be this place");
    expect(doubt({ confidence: 0.9 } as VisitData)).toBeUndefined();
    expect(doubt({} as VisitData)).toBeUndefined();
  });
  it("reads a day and a time field", () => {
    expect(instantAt("2026-12-22", "09:05")).toEqual(new Date("2026-12-22T09:05:00"));
    expect(instantAt("2026-12-22", "")).toBeUndefined();
    expect(instantAt("2026-13-45", "09:05")).toBeUndefined();
    expect(clock(new Date("2026-12-22T09:05:00"))).toBe("09:05");
    expect(time(new Date("2026-12-22T17:30:00"), "en-GB")).toBe("17:30");
  });
});

describe("addresses of views", () => {
  const read = (query: string) => readRoute(new URLSearchParams(query));
  it("reads what it knows and ignores the rest", () => {
    expect(read("")).toEqual({ view: "timeline" });
    expect(read("view=map&place=abc")).toMatchObject({ view: "map", place: "abc" });
    expect(read("view=other&day=2026-99-01&period=20")).toEqual({ view: "timeline" });
    expect(read("day=2026-12-22").day).toBe("2026-12-22");
    expect(read("day=yesterday").day).toBeUndefined();
    expect(read("view=stats&period=2026").period).toBe("2026");
    expect(read("view=map&q=+tea+room+").query).toBe("tea room");
  });
  it("writes only what the view uses", () => {
    const route = { view: "timeline", day: "2026-12-22", period: "2026", place: "p" } as const;
    expect(routeHref("/places", route)).toBe("/places?day=2026-12-22&place=p");
    expect(routeHref("/places", { ...route, view: "stats", place: undefined })).toBe(
      "/places?view=stats&period=2026",
    );
    expect(routeHref("/places", { view: "timeline", query: "tea" })).toBe("/places");
    for (const view of ["map", "places"] as const)
      expect(routeHref("/places", { view, query: "tea room" })).toBe(
        `/places?view=${view}&q=tea+room`,
      );
    expect(placeKey("https://pod.example/places/places/abc.ttl")).toBe("abc");
  });
  it("keeps the filters of the list and the map, and ignores ones it doesn't know", () => {
    const filter = {
      category: "food",
      saved: true,
      list: "Want to go",
      visited: "never",
      sort: "added",
    } as const;
    const href = routeHref("/places", { view: "map", ...routeFilter(filter) });
    expect(href).toBe(
      "/places?view=map&list=Want+to+go&saved=1&category=food&visited=never&sort=added",
    );
    expect(filterOf(read(href.split("?")[1] as string))).toEqual(filter);
    expect(filterOf(read("sort=visits")).sort).toBe("visits");
    expect(filterOf(read("visited=been&sort=recent"))).toMatchObject({
      visited: "been",
      sort: "recent",
    });
    expect(filterOf(read("list=+&saved=yes&category=pubs&visited=1&sort=size"))).toEqual(NO_FILTER);
    expect(routeHref("/places", { view: "places", ...routeFilter(NO_FILTER) })).toBe(
      "/places?view=places",
    );
    expect(routeHref("/places", { view: "stats", ...routeFilter(filter) })).toBe(
      "/places?view=stats",
    );
  });
});

describe("statistics", () => {
  const url = (id: string) => `https://pod.example/places/places/${id}.ttl`;
  const place = (id: string, category: "food" | "home") => ({
    url: url(id),
    etag: null,
    data: { name: id, category, latitude: 0, longitude: 0, saved: false },
  });
  const visit = (id: string, start: string, hours: number) => ({
    url: `${id}-${start}`,
    etag: null,
    data: {
      place: entities.Place.subject(url(id)),
      source: "manual" as const,
      startTime: new Date(start),
      endTime: new Date(+new Date(start) + hours * 3_600_000),
    },
  });
  const journey = (activityType: JourneyData["activityType"], start: string, metres: number) => ({
    url: `${activityType}-${start}`,
    etag: null,
    data: {
      activityType,
      distance: metres,
      source: "manual" as const,
      startTime: new Date(start),
      endTime: new Date(+new Date(start) + 60_000),
      startLatitude: 0,
      startLongitude: 0,
      endLatitude: 0,
      endLongitude: 0,
    },
  });
  const hour = 3_600_000;
  const snapshot: PlacesSnapshot = {
    places: [place("home", "home"), place("cafe", "food"), place("bar", "food")],
    visits: [
      visit("home", "2026-12-01T10:00:00", 9),
      visit("cafe", "2026-12-02T10:00:00", 1),
      visit("cafe", "2026-12-03T10:00:00", 1),
      visit("bar", "2026-12-04T10:00:00", 3),
      visit("gone", "2026-12-05T10:00:00", 1),
      visit("cafe", "2026-11-02T10:00:00", 2),
      visit("home", "2026-11-28T10:00:00", 4),
    ],
    journeys: [
      journey("walking", "2026-12-02T09:00:00", 800),
      journey("cycling", "2026-12-02T09:00:00", 800),
      journey("train", "2026-11-02T09:00:00", 5000),
    ],
  };
  it("compares a finished month with the whole one before", () => {
    const stats = summarise(snapshot, "2026-12", new Date("2027-03-01T00:00:00"));
    expect(stats).toMatchObject({
      partial: false,
      comparable: true,
      visits: { now: 5, before: 2 },
      placesVisited: { now: 4, before: 2 },
      distance: { now: 1600, before: 5000 },
      timeByCategory: [
        { key: "home", now: 9 * hour, before: 4 * hour },
        { key: "food", now: 5 * hour, before: 2 * hour },
      ],
    });
    expect(stats.distanceByMode.map(({ key }) => key)).toEqual(["cycling", "walking", "train"]);
    expect(
      stats.mostVisited.map(({ place: item, now, before }) => [item?.data.name, now, before]),
    ).toEqual([
      ["cafe", 2, 1],
      ["home", 1, 1],
      ["bar", 1, 0],
      [undefined, 1, 0],
    ]);
  });
  it("compares a month that is still going only as far as it has come", () => {
    const stats = summarise(snapshot, "2026-12", new Date("2026-12-05T18:00:00"));
    expect(stats.partial).toBe(true);
    expect(stats.previous.end).toEqual(new Date("2026-11-05T18:00:00"));
    expect(stats.visits.before).toBe(1);
    // 31 March reaches past the end of February.
    expect(summarise(snapshot, "2026-03", new Date("2026-03-31T12:00:00")).previous.end).toEqual(
      new Date("2026-03-01T00:00:00"),
    );
  });
  it("says when there is nothing to compare with", () => {
    expect(summarise(snapshot, "2026").comparable).toBe(false);
    expect(summarise({ ...snapshot, visits: [] }, "2026-12").comparable).toBe(true);
  });
  it("steps over year ends", () => {
    expect(shiftPeriod("2026-01", -1)).toBe("2025-12");
    expect(shiftPeriod("2026-12", 1)).toBe("2027-01");
    expect(shiftPeriod("2026", -1)).toBe("2025");
  });
});
