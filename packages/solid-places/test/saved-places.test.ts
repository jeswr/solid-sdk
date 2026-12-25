// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { IMPORT_LIMITS, parsePlacesFile } from "../src/timeline.js";

const names = (source: string) => parsePlacesFile(source).places.map(({ data }) => data.name);

it("reads Google Takeout saved places in both spellings, and plain GeoJSON points", () => {
  const point = (longitude: unknown, latitude: unknown) => ({
    type: "Point",
    coordinates: [longitude, latitude],
  });
  const result = parsePlacesFile(
    JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          geometry: point(3.7208, 51.0573),
          properties: { location: { name: "Gravensteen", address: "Ghent, Belgium" } },
        },
        {
          geometry: point(3.72, 51.05),
          properties: {
            Location: { "Business Name": "Waffles", Address: "Ghent" },
            Comment: "Go back",
          },
        },
        { geometry: point(1, 2), properties: { Title: "Old title" } },
        { geometry: point(1, 3), properties: { title: "Title" } },
        { geometry: point(1, 4), properties: { name: "Named", address: "A", description: "D" } },
        { geometry: point(1, 5), properties: { notes: "N" } },
        // Counted twice, kept once.
        { geometry: point(1, 4), properties: { name: "named" } },
        // No known position, no geometry, not a point, off the globe, not a number.
        { geometry: point(0, 0), properties: { name: "Unknown" } },
        { geometry: null, properties: null },
        { geometry: { type: "LineString", coordinates: [[1, 2]] } },
        { geometry: point(181, 2) },
        { geometry: point(1, 91) },
        { geometry: point("x", 2) },
        { geometry: point(1, undefined) },
        { geometry: { type: "Point" } },
      ],
    }),
  );
  expect(result.places.map(({ data }) => data)).toEqual([
    {
      name: "Gravensteen",
      address: "Ghent, Belgium",
      latitude: 51.0573,
      longitude: 3.7208,
      category: "other",
      saved: true,
    },
    expect.objectContaining({ name: "Waffles", address: "Ghent", notes: "Go back" }),
    expect.objectContaining({ name: "Old title" }),
    expect.objectContaining({ name: "Title" }),
    expect.objectContaining({ name: "Named", address: "A", notes: "D" }),
    expect.objectContaining({ name: "Place near 5.00000, 1.00000", notes: "N" }),
  ]);
  expect(result).toMatchObject({ visits: [], journeys: [], skipped: 8, traces: 0 });
  expect(() => parsePlacesFile('{"type":"FeatureCollection"}')).toThrow("no features");
  expect(() =>
    parsePlacesFile(
      JSON.stringify({
        type: "FeatureCollection",
        features: Array(IMPORT_LIMITS.records + 1).fill(0),
      }),
    ),
  ).toThrow("too many records");
});

it("reads GPX waypoints, and timed tracks as journeys", () => {
  const result = parsePlacesFile(`<?xml version="1.0"?>
<!-- <wpt> in a comment -->
<gpx version="1.1"><metadata><name>Not a place</name><time>2026-01-01T00:00:00Z</time></metadata>
<wpt lat="51.05" lon='3.72'><time>2026-01-01T00:00:00Z</time><name>Caf&#233; &amp; bar &#x26; &#0; &bogus;</name><desc><![CDATA[Quiet <b>corner</b>]]></desc><extensions><name>Inner</name></extensions></wpt>
<wpt lat="51.06" lon="3.73"/>
<wpt lat="far" lon="3.73"><name>Broken</name></wpt>
<trk><name>Ride</name><type>cycling</type><trkseg>
<trkpt lat="51" lon="3"/>
<trkpt lat="51" lon="3.01"><time>2026-05-01T10:00:00Z</time></trkpt>
<trkpt lat="x" lon="3.01"></trkpt>
<trkpt lat="51" lon="3.02"><time>2026-05-01T10:20:00Z</time><time>2026-05-01T23:00:00Z</time></trkpt>
</trkseg></trk>
<trk><name>Untimed</name><trkseg><time>2026-05-01T10:00:00Z</time><trkpt lat="51" lon="3"><time>soon</time></trkpt></trkseg></trk>
<trk><trkseg><trkpt lat="51" lon="3"><time>2026-05-02T10:00:00Z</time></trkpt><trkpt lat="51" lon="3"><time>2026-05-01T10:00:00Z</time></trkpt></trkseg></trk>
</gpx>`);
  expect(result.places.map(({ data }) => [data.name, data.notes])).toEqual([
    ["Café & bar & &#0; &bogus;", "Quiet corner"],
    ["Place near 51.06000, 3.73000", undefined],
  ]);
  expect(result.skipped).toBe(3);
  expect(result.journeys).toHaveLength(1);
  expect(result.journeys[0]?.data).toMatchObject({
    activityType: "cycling",
    startTime: new Date("2026-05-01T10:00:00Z"),
    endTime: new Date("2026-05-01T10:20:00Z"),
    startLongitude: 3.01,
    endLongitude: 3.02,
    source: "manual",
  });
  // The whole track counts, including the stretch before its first time.
  expect(result.journeys[0]?.data.distance).toBeGreaterThan(1300);
  expect(result.journeys[0]?.data.distance).toBeLessThan(1500);
});

it("reads the point placemarks of a KML file", () => {
  const result = parsePlacesFile(`<kml:kml xmlns:kml="k"><Document><name>My map</name><Folder>
<Placemark><name>Park</name><address>Ghent</address><description>Green &lt;br&gt; space</description><Point><coordinates>
 3.72,51.05,0 </coordinates></Point></Placemark>
<Placemark><name>Route</name><LineString><coordinates>1,2 3,4</coordinates></LineString></Placemark>
<Placemark><name>Nowhere</name></Placemark>
<Placemark><name>Area</name><Polygon/></Placemark>
</Folder></Document></kml:kml>`);
  expect(result.places.map(({ data }) => data)).toEqual([
    {
      name: "Park",
      address: "Ghent",
      notes: "Green space",
      latitude: 51.05,
      longitude: 3.72,
      category: "other",
      saved: true,
    },
  ]);
  expect(result.skipped).toBe(3);
});

it.each([
  ["a document type", "<!DOCTYPE gpx [<!ENTITY a 'b'>]><gpx/>"],
  ["an unclosed element", "<gpx><wpt lat='1' lon='1'>"],
  ["crossed elements", "<gpx><a><b></a></b></gpx>"],
  ["a stray closing tag", "</gpx>"],
  ["an unclosed comment", "<gpx><!-- "],
  ["a declaration alone", "<?xml version='1.0'?> text"],
])("refuses XML with %s", (_name, source) => {
  expect(() => parsePlacesFile(source)).toThrow("not valid XML");
});
it("refuses other XML and too many track points", () => {
  expect(() => parsePlacesFile("<html></html>")).toThrow("GPX or KML");
  const points = "<trkpt/>".repeat(IMPORT_LIMITS.points + 1);
  expect(() => parsePlacesFile(`<gpx><trk>${points}</trk></gpx>`)).toThrow("too many track points");
});

it("recognises a Timeline by its content, including the bare array an iPhone exports", () => {
  const segment = {
    startTime: "2026-05-01T10:00:00.000+01:00",
    endTime: "2026-05-01T11:00:00.000+01:00",
    visit: {
      topCandidate: {
        placeID: "one",
        semanticType: "Inferred_Home",
        placeLocation: "geo:51.05,3.72",
      },
    },
  };
  const result = parsePlacesFile(JSON.stringify([segment]));
  expect(result.places[0]?.data).toMatchObject({
    name: "Home",
    category: "home",
    externalId: "one",
  });
  expect(result.visits).toHaveLength(1);
  expect(names(JSON.stringify({ semanticSegments: [segment] }))).toEqual(["Home"]);
  expect(() => parsePlacesFile("{")).toThrow("valid JSON");
  expect(() => parsePlacesFile("{}")).toThrow("Google Timeline");
});

describe("a list from Google Takeout as CSV", () => {
  const list = (body: string, name = "Want to go.csv") => parsePlacesFile(body, name);
  it("keeps positions, notes and lists, and hands back places without a position", () => {
    const { places, unplaced, skipped } = list(
      [
        "\uFEFFTitle,Note,URL,Tags,Comment",
        ",,,,",
        '"Harbour ""old"" tearoom","Scones, and jam",https://www.google.com/maps/place/x/data=!3d52.26!4d1.59,"Sea side,#1,Tea",By the quay',
        "Dropped pin,,https://www.google.com/maps/search/-33.5%2C+151.25,,",
        'Dropped pin,,"https://www.google.com/maps/search/-33.5,151.25",,',
        "Heron bridge,At dusk,https://www.google.com/maps/place/Heron/data=!4m2!3m1!1s0x1:0x2,,",
        ',,"https://www.google.com/maps/place/",,',
      ].join("\r\n"),
    );
    expect(places.map(({ data }) => data)).toEqual([
      {
        name: 'Harbour "old" tearoom',
        latitude: 52.26,
        longitude: 1.59,
        category: "other",
        saved: true,
        notes: "Scones, and jam\nBy the quay",
        lists: ["Want to go", "Sea side", "#1", "Tea"],
      },
      expect.objectContaining({ name: "Dropped pin", latitude: -33.5, longitude: 151.25 }),
    ]);
    expect(unplaced).toEqual([
      {
        name: "Heron bridge",
        notes: "At dusk",
        lists: ["Want to go"],
        url: "https://www.google.com/maps/place/Heron/data=!4m2!3m1!1s0x1:0x2",
      },
    ]);
    expect(skipped).toBe(1);
  });
  it("keeps every list of a place that is in the file twice", () => {
    const { places, unplaced } = list(
      [
        "Title,Note,URL,Tags",
        "Pier,,https://www.google.com/maps/search/52.1%2C1.5,x",
        'Pier,,https://www.google.com/maps/search/52.1%2C1.5,"y,X"',
        "Heron bridge,At dusk,,x",
        "Heron bridge,,,y",
      ].join("\n"),
    );
    expect(places.map(({ data }) => data.lists)).toEqual([["Want to go", "x", "y"]]);
    expect(unplaced).toEqual([
      { name: "Heron bridge", notes: "At dusk", lists: ["Want to go", "x", "y"] },
    ]);
  });
  it("names no list after a second download of the file, or after the star", () => {
    const lists = (name: string) => list("Title,URL\nPier,\n", name).unplaced?.[0]?.lists;
    expect(lists("Want to go (1).csv")).toEqual(["Want to go"]);
    expect(lists("Route (66).csv")).toEqual(["Route (66)"]);
    expect(lists("Porto (2027).csv")).toEqual(["Porto (2027)"]);
    expect(lists("Saved.csv")).toEqual([]);
    const pier = "Pier,https://www.google.com/maps/search/52.1%2C1.5";
    const { places } = list(`Title,URL,Tags\n${pier},\n${pier},Tea\n${pier},\n`, "Saved.csv");
    expect(places.map(({ data }) => data.lists)).toEqual([["Tea"]]);
  });
  it("reads a described list in another language, and columns of coordinates", () => {
    expect(list("Zomer 2026\n\nTitel,Notitie,URL\nDuinpad,,x\n", "2026.csv").unplaced).toEqual([
      { name: "Duinpad", lists: ["2026"], url: "x" },
    ]);
    const { places } = list("name,latitude,longitude,address\nPier,52.1,1.5,1 Quay\n", "x.csv");
    expect(places[0]?.data).toMatchObject({ name: "Pier", latitude: 52.1, address: "1 Quay" });
  });
  it("keeps the content's own format whatever the file is called", () => {
    expect(list('{"type":"FeatureCollection","features":[]}').places).toEqual([]);
  });
  it.each([
    ["a file without a list", "one,two\n".repeat(20), "URL column"],
    ["an empty file", "", "URL column"],
    ["a quote that never ends", 'Title,URL\n"Pier,x', "not valid CSV"],
  ])("refuses %s", (_name, body, problem) => {
    expect(() => list(body)).toThrow(problem);
  });
  it("keeps every place of one name apart by its link", () => {
    const { unplaced } = list(
      "Title,URL,Tags\nPier,x,\npier,y,\nPIER,x,Tea\nPier,,\n",
      "Saved.csv",
    );
    expect(unplaced).toEqual([
      { name: "PIER", url: "x", lists: ["Tea"] },
      { name: "pier", url: "y", lists: [] },
      { name: "Pier", lists: [] },
    ]);
  });
  it("takes the position of the place before that of the middle of the screen", () => {
    const at = (url: string) => {
      const { latitude, longitude } = list(`Title,URL\nPier,"${url}"\n`).places[0]?.data ?? {};
      return [latitude, longitude];
    };
    const screen = "https://www.google.com/maps/place/Pier/@51.0,3.0,15z";
    expect(at(`${screen}/data=!3m1!4b1!4m6!3m5!8m2!3d52.26!4d1.59`)).toEqual([52.26, 1.59]);
    expect(at(screen)).toEqual([51, 3]);
  });
  it("reads or refuses a cell of any length in one pass", () => {
    const long = "x".repeat(5_000_000);
    const started = performance.now();
    for (const cell of [
      `"${long}"x`,
      `"${long}`,
      `"${'""'.repeat(500_000)}`,
      `x${" ".repeat(500_000)}"`,
    ])
      expect(() => list(`Title,URL\n${cell},y\n`)).toThrow("not valid CSV");
    expect(list(`Title,URL\n"${long}""" \t,y\n`).unplaced).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(5000);
  });
  it("reads no more columns than a list can have", () => {
    const { unplaced } = list(`Title,URL\nPier${",x".repeat(5000)}\n`);
    expect(unplaced).toHaveLength(1);
  });
});
