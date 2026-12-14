// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { Container, Resource } from "@solid/object";
import { strToU8, Zip, ZipPassThrough, zipSync } from "fflate";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  dwell,
  legacyRecord,
  place,
  record,
  recordsJson,
  SYNTHETIC_DAY,
  SYNTHETIC_RECORDS,
  type SyntheticPoint,
} from "../../test/takeout-records-fixture.js";
import type { FileImportAdapter, FileImportContext, ImportFile } from "../core/file-import.js";
import { requiresPrivateDestination } from "../core/pod-writer-policy.js";
import { PROV } from "../core/provenance.js";
import { fileImport, parseTurtle } from "../core/testing.js";
import type { NormalisedDoc } from "../core/types.js";
import { SCHEMA } from "../core/vocab.js";
import { importFile as nodeImportFile } from "../node/cli.js";
import { type ArchiveOptions, importArchive } from "./dispatch.js";
import { googleTakeoutFileAdapter } from "./file-adapter.js";
import {
  adoptStoredEdges,
  MAX_ACCURACY_METRES,
  MAX_RAW_LOCATION_DEVICES,
  metresBetween,
  type RecordsResult,
  recordPoint,
  recordsSink,
  STAY_DESCRIPTION,
  type Stay,
  StayDeriver,
  stayDocuments,
  staysToKeep,
  storedStays,
} from "./records.js";
import {
  JsonArrayScanner,
  type JsonMember,
  MAX_CAPTURE_BYTES,
  MAX_JSON_DEPTH,
  RecordsJsonError,
} from "./records-scanner.js";
import { InflationBudget, ZIP_PIECE_BYTES } from "./zip-reader.js";

const RECORDS = "Takeout/Location History/Records.json";
const SEMANTIC = "Takeout/Semantic Location History/2026/2026_JUNE.json";
const KEYS = new Set(["latitudeE7", "longitudeE7", "timestamp", "timestampMs", "accuracy"]);

function scan(text: string | Uint8Array, step = Number.POSITIVE_INFINITY) {
  const members: (JsonMember | undefined)[] = [];
  const scanner = new JsonArrayScanner("locations", KEYS, (member) => members.push(member));
  const bytes = typeof text === "string" ? strToU8(text) : text;
  for (let i = 0; i < bytes.length; i += step) scanner.push(bytes.subarray(i, i + step));
  scanner.end();
  return members;
}

describe("Records.json scanner", () => {
  const document = `{
    "meta": {"locations": [{"latitudeE7": 1}], "deep": [[{"a": null}], true, false, -1.5e+3]},
    "note": "ignored \\"text\\" \\u00e9 \\\\",
    "locations": [
      {"latitudeE7": 10000000, "longitudeE7": -20000000, "timestamp": "2026-06-12T09:00:00Z",
       "accuracy": 12, "source": "WIFI", "activity": [{"latitudeE7": 5, "x": {"timestamp": "no"}}]},
      {"l\\u0061titudeE7": 1.5, "longitudeE7": 0, "timestampMs": "1781254800000", "accuracy": null},
      7, "text", [1, {"latitudeE7": 2}], true, {},
      {"latitudeE7": {"nested": 1}, "longitudeE7": [2], "timestamp": "${"9".repeat(MAX_CAPTURE_BYTES + 1)}"},
      {"timestamp": "café", "${"k".repeat(MAX_CAPTURE_BYTES + 1)}": 1, "kéy": 2, "accuracy": false},
      {"latitudeE7": 1, "latitudeE7": 2, "accuracy": "a\\nb", "longitudeE7": 0.0}
    ],
    "after": [1, 2, {"locations": 3}]
  }`;
  const expected = [
    {
      latitudeE7: 10000000,
      longitudeE7: -20000000,
      timestamp: "2026-06-12T09:00:00Z",
      accuracy: 12,
    },
    { latitudeE7: 1.5, longitudeE7: 0, timestampMs: "1781254800000", accuracy: null },
    undefined,
    undefined,
    undefined,
    undefined,
    {},
    { latitudeE7: null, longitudeE7: null, timestamp: "" },
    { timestamp: "", accuracy: false },
    { latitudeE7: 2, accuracy: "a\nb", longitudeE7: 0 },
  ];

  it("reports allowlisted top-level scalar fields of each member and ignores everything else", () => {
    expect(scan(document)).toEqual(expected);
  });

  it.each([1, 2, 3, 7, 64])("gives the same result for %i-byte pieces", (step) => {
    expect(scan(document, step)).toEqual(expected);
  });

  it("accepts an empty array, repeated arrays and whitespace of every kind", () => {
    expect(scan('{"locations":[]}')).toEqual([]);
    expect(scan(' \t\r\n{ "locations" : [ ] , "locations" : [ { } ] } \n')).toEqual([{}]);
  });

  it.each([
    ["", /Truncated/],
    ['{"locations":[{"latitudeE7":1}', /Truncated/],
    ['{"locations":[{"latitudeE7":1}]', /Truncated/],
    ['{"locations":[1', /Truncated/],
    ['{"locations":["abc', /Truncated/],
    ['{"locations":[]} x', /Trailing/],
    ['{"locations":[]}{}', /Trailing/],
    ["[]", /not an object/],
    ["1", /structure/],
    ['"text"', /structure/],
    ["}", /structure/],
    ['{"other":[]}', /no record array/],
    ['{"locations":5}', /no record array/],
    ['{"locations":{"a":[]}}', /no record array/],
    ['{"a":{"locations":[]}}', /no record array/],
    ['{"locations":[}', /structure/],
    ['{"locations":[1 2]}', /structure/],
    ['{"locations":[1,]}', /structure/],
    ['{"locations":[,1]}', /structure/],
    ['{"locations":[{]}', /structure/],
    ['{"locations":[{"a"}]}', /structure/],
    ['{"locations":[{"a" 1}]}', /structure/],
    ['{"locations":[{"a":1 "b":2}]}', /structure/],
    ['{"locations":[{"a":1,}]}', /structure/],
    ['{"locations":[{,}]}', /structure/],
    ['{"locations":[{1:2}]}', /structure/],
    ['{"locations":[{"a":1:2}]}', /Invalid JSON value/],
    ['{"locations":[:]}', /structure/],
    ['{"locations":[{"a"::1}]}', /structure/],
    ['{"locations":[{"a":{}{}}]}', /structure/],
    ['{"locations":[1]]}', /structure/],
    ['{"locations":[x]}', /structure/],
    ['{"locations":[+1]}', /structure/],
    ['{"locations":[01]}', /Invalid JSON value/],
    ['{"locations":[1.]}', /Invalid JSON value/],
    ['{"locations":[tru]}', /Invalid JSON value/],
    ['{"locations":[nul"l"]}', /Invalid JSON value/],
    ['{"locations":[NaN]}', /structure/],
    ['{"locations":[-Infinity]}', /Invalid JSON value/],
    ['{"locations":["\\x"]}', /escape/],
    ['{"locations":["\\u12g4"]}', /Unicode/],
    ['{"locations":["a\nb"]}', /string character/],
    [`{"locations":[${"1".repeat(MAX_CAPTURE_BYTES + 1)}]}`, /64-byte/],
    [`{"locations":${"[".repeat(MAX_JSON_DEPTH)}`, /nested too deeply/],
  ])("rejects %j", (text, message) => {
    expect(() => scan(text)).toThrow(message);
    expect(() => scan(text, 1)).toThrow(RecordsJsonError);
  });

  it("accepts the deepest allowed nesting and the longest allowed number", () => {
    const depth = MAX_JSON_DEPTH - 1;
    expect(scan(`{"locations":${"[".repeat(depth)}${"]".repeat(depth)}}`)).toEqual([undefined]);
    const number = `1${"0".repeat(MAX_CAPTURE_BYTES - 1)}`;
    expect(scan(`{"locations":[{"latitudeE7":${number}}]}`)).toEqual([{ latitudeE7: 1e63 }]);
  });

  it("never places export content in an error", () => {
    try {
      scan('{"locations":[{"secret-key":"secret-value" 1}]}');
      expect.unreachable();
    } catch (error) {
      expect(String(error)).not.toMatch(/secret/);
    }
  });
});

describe("Records.json points", () => {
  const good = { latitudeE7: 10000000, longitudeE7: 20000000, timestamp: "2026-06-12T09:00:00Z" };
  const time = Date.parse("2026-06-12T09:00:00Z");

  it("reads both timestamp forms", () => {
    expect(recordPoint(good)).toEqual({ latitude: 1, longitude: 2, time, poor: false });
    expect(recordPoint({ ...good, timestamp: "2026-06-12T11:00:00.123456+02:00" })?.time).toBe(
      time + 123,
    );
    const { timestamp: _, ...bare } = good;
    expect(recordPoint({ ...bare, timestampMs: String(time) })?.time).toBe(time);
    expect(recordPoint({ ...bare, timestampMs: time })?.time).toBe(time);
    // The ISO field wins when both are present, as in the semantic mapping.
    expect(recordPoint({ ...good, timestampMs: String(time + 5) })?.time).toBe(time);
    // Real calendar edges stay usable: a leap day and the last second of a day.
    expect(recordPoint({ ...good, timestamp: "2028-02-29T23:59:59Z" })?.time).toBe(
      Date.UTC(2028, 1, 29, 23, 59, 59),
    );
  });

  it("uses accuracy only to mark very poor fixes", () => {
    expect(recordPoint({ ...good, accuracy: MAX_ACCURACY_METRES })?.poor).toBe(false);
    expect(recordPoint({ ...good, accuracy: MAX_ACCURACY_METRES + 1 })?.poor).toBe(true);
    expect(recordPoint({ ...good, accuracy: "900" })?.poor).toBe(false);
    expect(recordPoint({ ...good, accuracy: null })?.poor).toBe(false);
  });

  it.each([
    ["a non-object member", undefined],
    ["no coordinates", { timestamp: good.timestamp }],
    ["a missing longitude", { latitudeE7: 1, timestamp: good.timestamp }],
    ["a string latitude", { ...good, latitudeE7: "10000000" }],
    ["a null longitude", { ...good, longitudeE7: null }],
    ["latitude out of range", { ...good, latitudeE7: 900000001 }],
    ["longitude out of range", { ...good, longitudeE7: -1800000001 }],
    ["a huge latitude", { ...good, latitudeE7: 1e308 }],
    ["an infinite longitude", { ...good, longitudeE7: Number.POSITIVE_INFINITY }],
    ["no time", { latitudeE7: 1, longitudeE7: 1 }],
    ["a boolean time", { ...good, timestamp: true }],
    ["a date without a time", { ...good, timestamp: "2026-06-12" }],
    ["a time without an offset", { ...good, timestamp: "2026-06-12T09:00:00" }],
    ["an impossible date", { ...good, timestamp: "2026-13-45T09:00:00Z" }],
    ["30 February", { ...good, timestamp: "2026-02-30T00:00:00Z" }],
    ["29 February of a common year", { ...good, timestamp: "2026-02-29T09:00:00Z" }],
    ["31 April", { ...good, timestamp: "2026-04-31T09:00:00+02:00" }],
    ["hour 24", { ...good, timestamp: "2026-06-12T24:00:00Z" }],
    ["an empty time", { ...good, timestamp: "" }],
    ["a time before 2000", { ...good, timestamp: "1999-12-31T23:59:59Z" }],
    ["a time after 2099", { ...good, timestamp: "2100-01-01T00:00:00Z" }],
    ["non-digit milliseconds", { latitudeE7: 1, longitudeE7: 1, timestampMs: "12a" }],
    ["huge milliseconds", { latitudeE7: 1, longitudeE7: 1, timestampMs: "9".repeat(16) }],
    ["overlong milliseconds", { latitudeE7: 1, longitudeE7: 1, timestampMs: "1".repeat(17) }],
    ["fractional milliseconds", { latitudeE7: 1, longitudeE7: 1, timestampMs: time + 0.5 }],
    ["huge numeric milliseconds", { latitudeE7: 1, longitudeE7: 1, timestampMs: 1e300 }],
  ])("rejects %s", (_name, member) => {
    expect(recordPoint(member as JsonMember | undefined)).toBeUndefined();
  });
});

const T0 = Date.parse("2026-06-12T09:00:00Z");
const MINUTE = 60_000;

function derive(points: readonly (readonly [lat: number, lng: number, minute: number])[]): Stay[] {
  const deriver = new StayDeriver();
  const stays: Stay[] = [];
  for (const [lat, lng, minute] of points) {
    const stay = deriver.add(lat, lng, T0 + minute * MINUTE);
    if (stay) stays.push(stay);
  }
  const last = deriver.end();
  if (last) stays.push(last);
  expect(deriver.end()).toBeUndefined();
  return stays;
}

describe("stay rule", () => {
  it("measures distance on the sphere", () => {
    expect(metresBetween(0, 0, 0, 1)).toBeCloseTo(111_195, -1);
    expect(metresBetween(1, 2, 1, 2)).toBe(0);
    expect(metresBetween(0, 0, 0, 180)).toBeCloseTo(Math.PI * 6_371_008.8, 0);
  });

  it("forms a stay from points within 150 m of the running centroid for at least 15 minutes", () => {
    // 0.001° of latitude is about 111 m.
    expect(
      derive([
        [1, 2, 0],
        [1.001, 2, 10],
        [1.0005, 2, 15],
      ]),
    ).toEqual([{ start: T0, end: T0 + 15 * MINUTE, latitude: 1.0005, longitude: 2 }]);
  });

  it("drops a run shorter than 15 minutes and one of a single point", () => {
    expect(
      derive([
        [1, 2, 0],
        [1, 2, 14],
      ]),
    ).toEqual([]);
    expect(derive([[1, 2, 0]])).toEqual([]);
    expect(derive([])).toEqual([]);
  });

  it("ends a stay at the first point beyond the radius and starts the next there", () => {
    const stays = derive([
      [1, 2, 0],
      [1, 2, 20],
      [1.002, 2, 25],
      [1.002, 2, 45],
      [1.1, 2, 50],
    ]);
    expect(stays).toEqual([
      { start: T0, end: T0 + 20 * MINUTE, latitude: 1, longitude: 2 },
      { start: T0 + 25 * MINUTE, end: T0 + 45 * MINUTE, latitude: 1.002, longitude: 2 },
    ]);
  });

  it("does not bridge a gap of more than 60 minutes at the same place", () => {
    const stays = derive([
      [1, 2, 0],
      [1, 2, 60],
      [1, 2, 121],
      [1, 2, 140],
    ]);
    expect(stays.map((stay) => [stay.start, stay.end])).toEqual([
      [T0, T0 + 60 * MINUTE],
      [T0 + 121 * MINUTE, T0 + 140 * MINUTE],
    ]);
  });

  it("keeps one stay across the antimeridian and never writes -0", () => {
    expect(
      derive([
        [-0.00001, 179.9999, 0],
        [0, -179.9999, 10],
        [-0.00001, 179.9999, 20],
        [0, -179.9999, 30],
      ]),
    ).toEqual([{ start: T0, end: T0 + 30 * MINUTE, latitude: 0, longitude: -180 }]);
    const [stay] = derive([
      [-0.00001, -0.00001, 0],
      [-0.00001, -0.00001, 15],
    ]);
    expect(Object.is(stay?.latitude, 0)).toBe(true);
    expect(Object.is(stay?.longitude, 0)).toBe(true);
  });
});

const resolve = (slug: string) => `https://pod.test/takeout/${slug}`;
const subjects = (doc: NormalisedDoc) => [
  ...new Set([...doc.dataset].map((quad) => quad.subject.value.replace(/^.*#/, "#"))),
];

describe("stay documents", () => {
  const stay = (start: string, minutes: number): Stay => ({
    start: Date.parse(start),
    end: Date.parse(start) + minutes * MINUTE,
    latitude: 1,
    longitude: 2,
  });
  const stays = [
    stay("2026-01-31T23:50:00Z", 30),
    stay("2026-02-01T09:00:00Z", 30),
    stay("2026-02-01T10:00:00Z", 30),
    stay("2026-12-31T10:00:00.250Z", 30),
  ];

  it("writes one document per UTC month of the stay start, with time-derived ids", () => {
    const docs = [...stayDocuments(stays, [], { resolve })];
    expect(docs.map((doc) => doc.slug)).toEqual([
      "location/takeout/Records/2026-01.ttl",
      "location/takeout/Records/2026-02.ttl",
      "location/takeout/Records/2026-12.ttl",
    ]);
    expect(docs.map(subjects)).toEqual([
      ["#stay-20260131T235000000Z"],
      ["#stay-20260201T090000000Z", "#stay-20260201T100000000Z"],
      ["#stay-20261231T100000250Z"],
    ]);
    expect(docs.every((doc) => doc.category === "mobility")).toBe(true);
    expect(docs.every((doc) => doc.forClass === `${SCHEMA}Place`)).toBe(true);
    expect([...stayDocuments([], [], { resolve })]).toEqual([]);
  });

  it("leaves out a stay that overlaps a semantic visit, keeping the month's document", () => {
    const at = (time: string) => Date.parse(time);
    const visits = [
      // Unsorted and overlapping one another on purpose.
      at("2026-02-01T09:10:00Z"),
      at("2026-02-01T09:20:00Z"),
      at("2026-01-31T23:00:00Z"),
      at("2026-01-31T23:55:00Z"),
      at("2026-01-31T23:10:00Z"),
      at("2026-02-01T00:05:00Z"),
      // Touching endpoints do not overlap: this visit ends as the 10:00 stay starts.
      at("2026-02-01T09:45:00Z"),
      at("2026-02-01T10:00:00Z"),
      // Entirely before every stay.
      at("2025-01-01T00:00:00Z"),
      at("2025-01-01T01:00:00Z"),
    ];
    const docs = [...stayDocuments(stays, visits, { resolve })];
    expect(docs.map((doc) => doc.slug)).toHaveLength(3);
    expect(docs.map(subjects)).toEqual([
      [],
      ["#stay-20260201T100000000Z"],
      ["#stay-20261231T100000250Z"],
    ]);
    // A visit that begins exactly when a stay ends does not overlap it either.
    const after = [at("2026-02-01T10:30:00Z"), at("2026-02-01T11:00:00Z")];
    expect(subjects([...stayDocuments(stays, after, { resolve })][1] as NormalisedDoc)).toEqual([
      "#stay-20260201T090000000Z",
      "#stay-20260201T100000000Z",
    ]);
  });
});

async function sink(
  text: string,
  limits = { maxStays: 100, maxRecords: 1000 },
  step = 97,
): Promise<RecordsResult | undefined> {
  let result: RecordsResult | undefined;
  let calls = 0;
  const entry = recordsSink(limits, async (value) => {
    calls++;
    result = value && { ...value, stays: [...value.stays] };
  });
  const bytes = strToU8(text);
  for (let i = 0; i < bytes.length; i += step) await entry.push(bytes.subarray(i, i + step), false);
  expect(calls).toBe(0);
  await entry.push(new Uint8Array(), true);
  expect(calls).toBe(1);
  return result;
}

describe("Records.json sink", () => {
  it("derives the fixture's two stays from both record shapes and stores no other point", async () => {
    for (const shape of [record, legacyRecord]) {
      const result = await sink(recordsJson(SYNTHETIC_DAY.map(shape)));
      const stays = [
        {
          start: Date.parse("2026-06-12T09:00:00Z"),
          end: Date.parse("2026-06-12T10:00:00Z"),
          latitude: 1,
          longitude: 2,
        },
        {
          start: Date.parse("2026-06-12T10:40:00Z"),
          end: Date.parse("2026-06-12T11:30:00Z"),
          latitude: 1.05,
          longitude: 2,
        },
      ];
      expect(result).toEqual({
        skipped: 0,
        stays,
        window: [
          (stays[0]?.start as number) + 10 * MINUTE,
          (stays[1]?.end as number) - 10 * MINUTE,
        ],
        coveredUntil: new Map([
          ["location/takeout/Records/2026-06.ttl", Date.parse("2026-06-12T11:20:00Z")],
        ]),
        heads: [stays[0]],
        tails: [stays[1]],
      });
    }
  });

  it("uses no coverage for empty or entirely low-accuracy tracks", async () => {
    for (const points of [
      [],
      dwell(place(1), "2026-02-10T08:00:00Z", 30).map((p) => record({ ...p, accuracy: 101 })),
    ]) {
      expect(await sink(recordsJson(points))).toMatchObject({
        skipped: 0,
        stays: [],
        coveredUntil: new Map(),
        window: [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
      });
    }
  });

  it("retains the two leading fixes when the third jumps into the past", async () => {
    const points = dwell(place(1), "2026-02-10T08:00:00Z", 15).map(record);
    const low = record({ ...place(7), at: "2001-01-01T00:00:05Z" });
    for (const offset of [2, 4]) {
      expect(
        await sink(recordsJson([...points.slice(0, offset), low, ...points.slice(offset)])),
      ).toEqual({ ...(await sink(recordsJson(points))), skipped: 1 });
    }
    expect(
      await sink(
        recordsJson([...points, ...dwell(place(7), "2026-02-10T08:06:00Z", 0).map(record)]),
      ),
    ).toEqual({ ...(await sink(recordsJson(points))), skipped: 1 });
  });

  it("drops very poor fixes without counting them, and counts unusable and out-of-order records", async () => {
    const points = dwell(place(0), "2026-06-12T09:00:00Z", 30);
    const result = await sink(
      recordsJson([
        record(points[0]!),
        // A cell-tower fix 5 km away would otherwise end the stay.
        record({ lat: 1.05, lng: 2, at: "2026-06-12T09:02:00Z", accuracy: 1500 }),
        ...points.slice(1, 4).map(record),
        { timestamp: "2026-06-12T09:16:00Z" },
        "junk",
        record({ ...place(0), at: "2026-06-12T08:00:00Z" }),
        ...points.slice(4).map(record),
      ]),
    );
    expect(result?.skipped).toBe(3);
    expect(result?.stays).toEqual([
      {
        start: Date.parse("2026-06-12T09:00:00Z"),
        end: Date.parse("2026-06-12T09:30:00Z"),
        latitude: 1,
        longitude: 2,
      },
    ]);
  });

  it("does not let a device's first or last record alone set the window", async () => {
    const points = dwell(place(0), "2026-06-12T09:00:00Z", 30).map(record);
    const clean = await sink(recordsJson(points));
    const nine = Date.parse("2026-06-12T09:00:00Z");
    expect(clean?.window).toEqual([nine + 10 * MINUTE, nine + 20 * MINUTE]);
    const stay = { start: nine, end: nine + 30 * MINUTE, latitude: 1, longitude: 2 };
    expect(clean).toMatchObject({ stays: [stay], heads: [stay], tails: [stay], skipped: 0 });
    // One wrong clock reading at either end of a time-ordered file: nothing is counted (an
    // edge record has one neighbour, so it cannot be judged), and the window does not move
    // past the real records. The stay next to the wrong record is still the head or tail.
    const wrong = (at: string) => record({ ...place(7), at });
    const early = await sink(recordsJson([wrong("2000-01-01T00:00:05Z"), ...points]));
    expect(early).toMatchObject({ stays: [stay], heads: [stay], tails: [stay], skipped: 0 });
    expect(early?.window).toEqual([nine + 5 * MINUTE, nine + 20 * MINUTE]);
    const late = await sink(recordsJson([...points, wrong("2098-01-01T00:00:00Z")]));
    expect(late).toMatchObject({ stays: [stay], heads: [stay], tails: [stay], skipped: 0 });
    expect(late?.window).toEqual([nine + 10 * MINUTE, nine + 25 * MINUTE]);
    const both = await sink(
      recordsJson([wrong("2000-01-01T00:00:05Z"), ...points, wrong("2098-01-01T00:00:00Z")]),
    );
    expect(both?.window).toEqual([nine + 5 * MINUTE, nine + 25 * MINUTE]);
    // A stay that starts at a later point than the third is not a head.
    const moved = await sink(
      recordsJson([
        record({ ...place(8), at: "2026-06-12T07:30:00Z" }),
        record({ ...place(7), at: "2026-06-12T08:00:00Z" }),
        record({ ...place(6), at: "2026-06-12T08:30:00Z" }),
        ...points,
      ]),
    );
    expect(moved).toMatchObject({ stays: [stay], heads: [], tails: [stay] });
    // Two records, or a device with one record, give no usable window: nothing can be pruned.
    const two = await sink(recordsJson(points.slice(0, 2)));
    expect(two?.window).toEqual([Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]);
    const lone = await sink(recordsJson(points.slice(0, 1)));
    expect(lone?.window).toEqual([Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]);
    const other = await sink(
      recordsJson([...points, { ...wrong("2098-01-01T00:00:00Z"), deviceTag: 9 }]),
    );
    expect(other).toMatchObject({ stays: [stay], heads: [stay], tails: [stay], skipped: 0 });
    expect(other?.window).toEqual(lone?.window);
  });

  it("tracks each device’s edges and intersects coverage in every device order", async () => {
    const tagged = (tag: number, index: number, from: string, minutes: number) =>
      dwell(place(index), from, minutes).map((point) => ({ ...record(point), deviceTag: tag }));
    const first = tagged(1, 0, "2026-06-12T08:00:00Z", 240);
    const second = tagged(2, 0, "2026-06-12T09:02:00Z", 120);
    const eight = Date.parse("2026-06-12T08:00:00Z");
    const whole = { start: eight, end: eight + 240 * MINUTE, latitude: 1, longitude: 2 };
    const inner = { ...whole, start: eight + 62 * MINUTE, end: eight + 182 * MINUTE };
    const ordered = [...first, ...second].sort((a, b) =>
      (a.timestamp as string).localeCompare(b.timestamp as string),
    );
    for (const records of [ordered, [...first, ...second], [...second, ...first]]) {
      const result = await sink(recordsJson(records));
      expect(result).toMatchObject({ stays: [whole, inner], heads: [whole, inner], skipped: 0 });
      expect(result?.tails).toHaveLength(2);
      expect(result?.window).toEqual([eight + 72 * MINUTE, eight + 172 * MINUTE]);
    }
    // Ties have a single, deterministic winner even with the device blocks reversed.
    const twin = tagged(3, 4, "2026-06-12T08:00:00Z", 240);
    for (const records of [
      [...twin, ...first],
      [...first, ...twin],
    ]) {
      const tie = await sink(recordsJson(records));
      expect(tie).toMatchObject({ stays: [whole], heads: [whole], tails: [whole], skipped: 1 });
    }
  });

  it("counts records and stays beyond their caps", async () => {
    const day = SYNTHETIC_DAY.map(record);
    const firstStay = dwell(place(0), "2026-06-12T09:00:00Z", 60).length;
    const records = await sink(recordsJson(day), { maxStays: 100, maxRecords: firstStay + 1 });
    expect(records?.stays).toHaveLength(1);
    expect(records?.skipped).toBe(day.length - firstStay - 1);
    const stays = await sink(recordsJson(day), { maxStays: 1, maxRecords: 1000 });
    expect(stays?.stays).toHaveLength(1);
    expect(stays?.skipped).toBe(1);
    const none = await sink(recordsJson(day), { maxStays: 0, maxRecords: 1000 });
    expect(none).toEqual({
      stays: [],
      skipped: 2,
      window: [Date.parse("2026-06-12T09:10:00Z"), Date.parse("2026-06-12T11:20:00Z")],
      coveredUntil: new Map([
        ["location/takeout/Records/2026-06.ttl", Date.parse("2026-06-12T11:20:00Z")],
      ]),
      heads: [],
      tails: [],
    });
  });

  it("derives stays per device, so two devices reporting in turn keep their stays", async () => {
    // Two stationary devices 4.4 km apart for two hours, interleaved by time.
    const tagged = (index: number, tag: unknown, key = "deviceTag") =>
      dwell(place(index), "2026-06-12T09:00:00Z", 120).map((point) => ({
        ...record(point),
        deviceTag: undefined,
        [key]: tag,
      }));
    const interleave = (a: unknown[], b: unknown[]) => a.flatMap((item, i) => [item, b[i]]);
    const nine = Date.parse("2026-06-12T09:00:00Z");
    const expected = [0, 4].map((index) => ({
      start: nine,
      end: nine + 120 * 60_000,
      latitude: place(index).lat,
      longitude: 2,
    }));
    const shifted = (records: Record<string, unknown>[]) =>
      records.map((item) => ({
        ...item,
        timestamp: new Date(Date.parse(item.timestamp as string) + 60_000).toISOString(),
      }));
    for (const [a, b] of [
      [tagged(0, 111), shifted(tagged(4, -222))],
      // `deviceId` is used where there is no usable `deviceTag`; no device is its own track.
      [tagged(0, "phone", "deviceId"), shifted(tagged(4, null))],
      [tagged(0, 7), shifted(tagged(4, "7"))],
    ] as const) {
      const result = await sink(recordsJson(interleave(a, b)));
      expect(result?.skipped).toBe(0);
      expect(result?.stays).toEqual([
        expected[0],
        { ...expected[1], start: nine + 60_000, end: nine + 121 * 60_000 },
      ]);
      expect(result?.heads).toEqual(result?.stays);
      expect(result?.tails).toHaveLength(2);
      expect(result?.window).toEqual([nine + 11 * MINUTE, nine + 110 * MINUTE]);
    }
    // One track (the same tag throughout) still alternates between the places: no stay.
    const one = await sink(recordsJson(interleave(tagged(0, 5), shifted(tagged(4, 5)))));
    expect(one).toMatchObject({ stays: [], skipped: 0 });
    // Ids are start times, so of two stays starting in the same millisecond the longer is
    // kept and the other is counted.
    const same = await sink(
      recordsJson([...tagged(0, 1).slice(0, 7), ...tagged(4, 2), ...tagged(8, 3).slice(0, 5)]),
    );
    expect(same?.skipped).toBe(2);
    expect(same?.stays).toEqual([expected[1]]);
  });

  it("skips the records of devices beyond the device cap", async () => {
    const points = dwell(place(0), "2026-06-12T09:00:00Z", 30);
    const records = Array.from({ length: MAX_RAW_LOCATION_DEVICES + 1 }, (_, device) =>
      points.map((point) => ({ ...record(point), deviceTag: device })),
    ).flat();
    const result = await sink(recordsJson(records), { maxStays: 100, maxRecords: 10_000 });
    // Every device has the same stay: one is kept, the others share its id, and the device
    // beyond the cap loses its records.
    expect(result?.stays).toHaveLength(1);
    expect(result?.skipped).toBe(points.length + MAX_RAW_LOCATION_DEVICES - 1);
  });

  it("loses only the one record that is out of order, early or late", async () => {
    const day = SYNTHETIC_DAY.map(record);
    const clean = await sink(recordsJson(day));
    const wrong = (at: string) => record({ ...place(0), at });
    for (const [index, at] of [
      // A clock reading decades ahead in the middle of the file (the review's case).
      [6, "2098-01-01T00:00:00Z"],
      // The same as the very first record, and as the very last.
      [0, "2098-01-01T00:00:00Z"],
      [day.length, "2098-01-01T00:00:00Z"],
      // A reading from the past, in the middle and as the last record.
      [6, "2001-01-01T00:00:00Z"],
      [day.length, "2001-01-01T00:00:00Z"],
    ] as const) {
      const result = await sink(
        recordsJson([...day.slice(0, index), wrong(at), ...day.slice(index)]),
      );
      const last = index === day.length && at.startsWith("2098");
      // A wrong last record cannot be told from a real later point: it is accepted, alone.
      expect(result?.skipped).toBe(last ? 0 : 1);
      expect(result?.stays).toEqual(clean?.stays);
    }
    const doubled = await sink(
      recordsJson([
        ...day.slice(0, 6),
        wrong("2098-01-01T00:00:00Z"),
        wrong("2098-01-01T00:00:05Z"),
        ...day.slice(6),
      ]),
    );
    expect(doubled).toEqual({ ...clean, skipped: 2 });
    // Any piece size gives the same result.
    const text = recordsJson([...day.slice(0, 6), wrong("2098-01-01T00:00:00Z"), ...day.slice(6)]);
    for (const step of [1, 7, 4096])
      expect(await sink(text, undefined, step)).toEqual(await sink(text));
  });
});

const turtleStay = (id: string, start: string, end: string, lat = "1.0", lng = "2.0") =>
  `<#stay-${id}> a <${SCHEMA}Place> ; <${SCHEMA}latitude> ${lat}e0 ; <${SCHEMA}longitude> ${lng}e0 ;
     <${SCHEMA}startTime> "${start}"^^<http://www.w3.org/2001/XMLSchema#dateTime> ;
     <${SCHEMA}endTime> "${end}"^^<http://www.w3.org/2001/XMLSchema#dateTime> .`;

describe("stored stays", () => {
  const document = "https://pod.test/takeout/location/takeout/Records/2026-06.ttl";
  const stored = parseTurtle(
    `${turtleStay("a", "2026-06-12T09:00:00Z", "2026-06-12T10:00:00Z")}
     ${turtleStay("b", "2026-06-12T12:00:00Z", "2026-06-12T13:00:00Z")}
     <#stay-no-times> a <${SCHEMA}Place> .
     <#stay-bad-time> <${SCHEMA}startTime> "soon" ; <${SCHEMA}endTime> "later" ;
       <${SCHEMA}latitude> 1.0e0 ; <${SCHEMA}longitude> 2.0e0 .
     <#stay-bad-place> <${SCHEMA}startTime> "2026-06-12T09:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> ;
       <${SCHEMA}endTime> "2026-06-12T10:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> ;
       <${SCHEMA}latitude> "north" ; <${SCHEMA}longitude> "east" .
     <#other> a <${SCHEMA}Place> .
     <https://pod.test/elsewhere#stay-x> a <${SCHEMA}Place> .
     _:blank a <${SCHEMA}Place> .`,
    document,
  );
  const at = (time: string) => Date.parse(`2026-06-12T${time}:00Z`);

  it("reads the stays a month document holds and marks unreadable ones", () => {
    const found = storedStays(stored, document);
    expect([...found.keys()].map((subject) => subject.split("#")[1]).sort()).toEqual([
      "stay-a",
      "stay-b",
      "stay-bad-place",
      "stay-bad-time",
      "stay-no-times",
    ]);
    expect(found.get(`${document}#stay-a`)).toEqual({
      start: at("09:00"),
      end: at("10:00"),
      latitude: 1,
      longitude: 2,
    });
    for (const id of ["no-times", "bad-time", "bad-place"])
      expect(found.get(`${document}#stay-${id}`)).toBeUndefined();
  });

  it("removes only a readable stay wholly inside the window", () => {
    const kept = (first: string, last: string) =>
      staysToKeep(stored, document, [at(first), at(last)])
        .map((subject) => subject.split("#stay-")[1])
        .filter((id) => id === "a" || id === "b");
    expect(kept("09:00", "13:00")).toEqual([]);
    // One millisecond outside either edge keeps the stay.
    expect(staysToKeep(stored, document, [at("09:00") + 1, at("13:00") - 1])).toHaveLength(5);
    expect(kept("09:30", "13:00")).toEqual(["a"]);
    expect(kept("09:00", "12:30")).toEqual(["b"]);
    expect(kept("10:30", "11:30")).toEqual(["a", "b"]);
    // Unreadable stay subjects are never removed.
    expect(staysToKeep(stored, document, [0, Number.MAX_SAFE_INTEGER])).toHaveLength(3);
    // A stay the file derived (by start time) is the file's to remove outside the window too.
    const derived = (first: string, last: string, ...starts: string[]) =>
      staysToKeep(stored, document, [at(first), at(last)], new Set(starts.map(at)))
        .map((subject) => subject.split("#stay-")[1])
        .filter((id) => id === "a" || id === "b");
    expect(derived("10:30", "11:30", "09:00")).toEqual(["b"]);
    expect(derived("10:30", "11:30", "09:00", "12:00")).toEqual([]);
    expect(derived("10:30", "11:30", "09:01")).toEqual(["a", "b"]);
  });

  it("reads only direct canonical month children and releases unused reads", async () => {
    const root = "location/takeout/Records/";
    const base = resolve(root);
    const listing = new Store();
    const container = new Container(base, listing, DataFactory);
    for (const child of [
      "2025-09.ttl",
      "2026-07.ttl",
      "2026-13.ttl",
      "2026-01.ttl#x",
      "other/2026-02.ttl",
      "https://other.test/2026-04.ttl",
    ]) {
      container.contains.add(new Resource(new URL(child, base).href, listing, DataFactory));
    }
    const head = { start: at("09:00"), end: at("09:50"), latitude: 1, longitude: 2 };
    const reads: string[] = [];
    const released: string[] = [];
    await adoptStoredEdges(
      { stays: [head], heads: [head], tails: [head], window: [head.start, head.end] },
      {
        resolve,
        releaseRead: (slug) => {
          released.push(slug);
        },
      },
      async (slug) => {
        reads.push(slug);
        return slug === root ? listing : undefined;
      },
    );
    expect(reads).toEqual([
      root,
      ...["2026-06", "2026-05", "2025-09"].map((month) => `${root + month}.ttl`),
    ]);
    expect(released).toEqual(reads);
  });

  it("keeps a concurrently changed suffix when retiring the old cut", () => {
    const previous = { start: at("09:00"), end: at("09:45"), latitude: 1, longitude: 2 };
    const keep = staysToKeep(
      stored,
      document,
      [at("08:00"), at("14:00")],
      new Set(),
      new Map([[previous.start, previous]]),
    );
    expect(keep).toContain(`${document}#stay-a`);
    expect(keep).not.toContain(`${document}#stay-b`);
  });

  it("continues a stored stay at either edge of the file, and only there", async () => {
    const reads: string[] = [];
    const read = async (slug: string) => {
      reads.push(slug);
      return slug.endsWith("2026-06.ttl") ? stored : undefined;
    };
    const stay = (start: string, end: string, latitude = 1): Stay => ({
      start: at(start),
      end: at(end),
      latitude,
      longitude: 2,
    });
    const window = [at("09:25"), at("16:00")] as const;
    const adopt = (stays: Stay[], heads: Stay[], tails: Stay[], opens = window[0]) =>
      adoptStoredEdges({ stays, heads, tails, window: [opens, window[1]] }, { resolve }, read);
    // Head inside stored stay `a`: takes its start; the later end wins.
    const head = stay("09:30", "10:30");
    expect(await adopt([head], [head], [])).toEqual([stay("09:00", "10:30")]);
    const short = stay("09:30", "09:50");
    expect(await adopt([short], [short], [short])).toEqual([stay("09:00", "10:00")]);
    // The stored end is later than the head's own: it is kept without the tail rule too.
    expect(await adopt([short], [short], [])).toEqual([stay("09:00", "10:00")]);
    // Each document is read once per file, and the previous month is consulted.
    expect(reads).toEqual(
      [1, 2, 3].flatMap(() => [
        "location/takeout/Records/",
        "location/takeout/Records/2026-06.ttl",
        "location/takeout/Records/2026-05.ttl",
      ]),
    );
    // A stored stay that began inside the file's window (at its first millisecond or later)
    // is never continued: the file derives or prunes that stay itself.
    expect(await adopt([head], [head], [], at("09:00"))).toEqual([head]);
    expect(await adopt([head], [head], [], at("09:00") + 1)).toEqual([stay("09:00", "10:30")]);
    // Not a head, starting exactly at the stored start, after the stored end, or elsewhere.
    expect(await adopt([head], [], [])).toEqual([head]);
    const exact = stay("09:00", "09:20");
    expect(await adopt([exact], [exact], [])).toEqual([exact]);
    const after = stay("10:01", "10:30");
    expect(await adopt([after], [after], [])).toEqual([after]);
    const elsewhere = stay("09:30", "10:30", 1.05);
    expect(await adopt([elsewhere], [elsewhere], [])).toEqual([elsewhere]);
    // Tail with the stored id: the stored, later end is kept; a later end of its own wins.
    expect(await adopt([exact], [], [exact])).toEqual([stay("09:00", "10:00")]);
    const longer = stay("12:00", "14:00");
    expect(await adopt([longer], [], [longer])).toEqual([longer]);
    const fresh = stay("15:00", "16:00");
    expect(await adopt([fresh], [], [fresh])).toEqual([fresh]);
    // Two covers or two possible continuations are ambiguous. Keep their separate ids.
    const two = parseTurtle(
      `${turtleStay("a", "2026-06-12T09:00:00Z", "2026-06-12T10:00:00Z")}
       ${turtleStay("c", "2026-06-12T09:20:00Z", "2026-06-12T09:40:00Z")}`,
      document,
    );
    expect(
      await adoptStoredEdges(
        { stays: [head], heads: [head], tails: [], window },
        { resolve },
        async (slug) => (slug.endsWith("2026-06.ttl") ? two : undefined),
      ),
    ).toEqual([head]);
    const rival = stay("09:35", "10:40");
    expect(await adopt([head, rival], [head, rival], [])).toEqual([head, rival]);
    // The result is in start order even when an adopted start moves a stay.
    const early = stay("09:10", "09:40");
    const late = stay("09:45", "10:20");
    expect(await adopt([early, late], [late], [])).toEqual([stay("09:00", "10:20"), early]);
  });
});

describe("Records.json sink failures", () => {
  it("reports failure, and nothing else, for invalid or truncated input", async () => {
    expect(await sink(SYNTHETIC_RECORDS.slice(0, -1))).toBeUndefined();
    expect(await sink(SYNTHETIC_RECORDS.slice(0, 200))).toBeUndefined();
    expect(await sink(`${SYNTHETIC_RECORDS}]`)).toBeUndefined();
    expect(await sink("[]")).toBeUndefined();
    expect(await sink("")).toBeUndefined();
  });
});

function zipFile(entries: Record<string, string>, step = 101): ImportFile {
  return bytesFile(
    zipSync(
      Object.fromEntries(Object.entries(entries).map(([name, text]) => [name, strToU8(text)])),
    ),
    step,
  );
}
function bytesFile(bytes: Uint8Array, step: number): ImportFile {
  return {
    name: "takeout.zip",
    type: "application/zip",
    size: bytes.length,
    text: vi.fn(async () => {
      throw new Error("Archive text() forbidden");
    }),
    slice: (start, end) => ({
      stream: () => bytesFile(bytes.subarray(start, end), step).stream!(),
    }),
    stream() {
      let offset = 0;
      return new ReadableStream({
        pull(controller) {
          if (offset >= bytes.length) controller.close();
          else {
            controller.enqueue(bytes.subarray(offset, offset + step));
            offset += step;
          }
        },
      });
    },
  };
}
function limited(options: ArchiveOptions): FileImportAdapter {
  return {
    ...googleTakeoutFileAdapter,
    importFile: (file, ctx) => importArchive(file, ctx, undefined, undefined, options),
  };
}
const semanticJson = (visits: readonly { name: string; start: string; end: string }[]) =>
  JSON.stringify({
    timelineObjects: visits.map((visit) => ({
      placeVisit: {
        location: { name: visit.name, latitudeE7: 10000000, longitudeE7: 20000000 },
        duration: { startTimestamp: visit.start, endTimestamp: visit.end },
      },
    })),
  });

const ROOT_MATCH = /integrations\/google-takeout\/location\/takeout\/Records\//;
type Pod = Awaited<ReturnType<typeof fileImport>>["pod"];
const stayUrls = (pod: Pod) => pod.urls().filter((url) => ROOT_MATCH.test(url));
const stayIds = (pod: Pod) =>
  stayUrls(pod).flatMap((url) => [
    ...new Set(
      [...pod.dataset(url)]
        .map((quad) => quad.subject.value)
        .filter((subject) => subject.includes("#stay-"))
        .map((subject) => subject.replace(/^.*\/Records\//, "")),
    ),
  ]);
const objects = (pod: Pod, url: string, subject: string, predicate: string) =>
  [
    ...pod
      .dataset(url)
      .match(DataFactory.namedNode(subject), DataFactory.namedNode(predicate), null),
  ].map((quad) => quad.object.value);

describe("Takeout Records.json import", () => {
  it("writes derived stays as private schema:Place visits with provenance, and no raw track", async () => {
    // Private: the connector is classified private, so the runner requires a private
    // destination, and the stays are written inside that connector's own container.
    expect(requiresPrivateDestination(googleTakeoutFileAdapter.metadata.id)).toBe(true);
    const { pod, report } = await fileImport(
      googleTakeoutFileAdapter,
      zipFile({ [RECORDS]: SYNTHETIC_RECORDS }),
    );
    expect(report.unsupported).toBeUndefined();
    expect(report.skipped).toBeUndefined();
    expect(report.categories).toEqual(["mobility"]);
    const [url] = stayUrls(pod) as [string];
    expect(stayUrls(pod)).toHaveLength(1);
    expect(url.endsWith("/integrations/google-takeout/location/takeout/Records/2026-06.ttl")).toBe(
      true,
    );
    expect(stayIds(pod)).toEqual([
      "2026-06.ttl#stay-20260612T090000000Z",
      "2026-06.ttl#stay-20260612T104000000Z",
    ]);
    const first = `${url}#stay-20260612T090000000Z`;
    const value = (predicate: string) => objects(pod, url, first, predicate);
    expect(value("http://www.w3.org/1999/02/22-rdf-syntax-ns#type")).toEqual([`${SCHEMA}Place`]);
    expect(value(`${SCHEMA}latitude`).map(Number)).toEqual([1]);
    expect(value(`${SCHEMA}longitude`).map(Number)).toEqual([2]);
    expect(value(`${SCHEMA}startTime`).map(Date.parse)).toEqual([
      Date.parse("2026-06-12T09:00:00Z"),
    ]);
    expect(value(`${SCHEMA}endTime`).map(Date.parse)).toEqual([Date.parse("2026-06-12T10:00:00Z")]);
    expect(value(`${SCHEMA}description`)).toEqual([STAY_DESCRIPTION]);
    expect(value(`${SCHEMA}name`)).toEqual([]);
    expect(value(`${PROV}wasGeneratedBy`)).toHaveLength(1);
    expect(value(`${PROV}wasDerivedFrom`)).toHaveLength(1);
    // Two stays and nothing else: the journey points and the per-point jitter are not stored.
    const coordinates = [...pod.dataset(url)].filter((quad) =>
      /latitude|longitude/.test(quad.predicate.value),
    );
    expect(coordinates).toHaveLength(4);
    expect(pod.get(url)).not.toMatch(/1\.012|1\.024|1\.036|1\.00002|WIFI|deviceTag/);
    // No vocabulary beyond what the semantic visit mapping and provenance already write.
    const predicates = new Set([...pod.dataset(url)].map((quad) => quad.predicate.value));
    for (const predicate of predicates) expect(predicate).toMatch(/schema\.org|prov#|rdf-syntax/);
  });

  it("keeps identifiers across a re-import and a later, longer export", async () => {
    const zip = (points: typeof SYNTHETIC_DAY) =>
      zipFile({ [RECORDS]: recordsJson(points.map(record)) });
    const { pod } = await fileImport(googleTakeoutFileAdapter, zip(SYNTHETIC_DAY));
    const ids = stayIds(pod);
    const [url] = stayUrls(pod) as [string];
    const before = pod.get(url);
    await fileImport(googleTakeoutFileAdapter, zip(SYNTHETIC_DAY), { pod });
    expect(stayIds(pod)).toEqual(ids);
    expect(
      [...pod.dataset(url)].filter((quad) => !quad.predicate.value.startsWith(PROV)),
    ).toHaveLength(12);
    expect(before).toContain("stay-20260612T104000000Z");
    // The later export continues the last stay and adds a new month.
    const later = [
      ...SYNTHETIC_DAY,
      ...dwell(place(5), "2026-06-12T11:35:00Z", 25),
      { lat: 1.2, lng: 2, at: "2026-06-12T12:30:00Z" },
      ...dwell(place(9), "2026-07-01T08:00:00Z", 30),
    ];
    const { report } = await fileImport(googleTakeoutFileAdapter, zip(later), { pod });
    expect(report.skipped).toBeUndefined();
    expect(stayIds(pod)).toEqual([...ids, "2026-07.ttl#stay-20260701T080000000Z"]);
    const second = `${url}#stay-20260612T104000000Z`;
    expect(objects(pod, url, second, `${SCHEMA}endTime`).map(Date.parse)).toEqual([
      Date.parse("2026-06-12T12:00:00Z"),
    ]);
  });

  it("prefers a semantic visit over a derived stay for the same time, in either archive order", async () => {
    const semantic = semanticJson([
      { name: "Synthetic cafe", start: "2026-06-12T08:55:00Z", end: "2026-06-12T10:05:00Z" },
    ]);
    for (const entries of [
      { [RECORDS]: SYNTHETIC_RECORDS, [SEMANTIC]: semantic },
      { [SEMANTIC]: semantic, [RECORDS]: SYNTHETIC_RECORDS },
    ]) {
      const { pod, report } = await fileImport(googleTakeoutFileAdapter, zipFile(entries));
      expect(report.skipped).toBeUndefined();
      expect(report.unsupported).toBeUndefined();
      expect(stayIds(pod)).toEqual(["2026-06.ttl#stay-20260612T104000000Z"]);
      const visits = pod.urls().filter((url) => url.includes("Semantic~20Location~20History"));
      expect(visits).toHaveLength(1);
      expect(pod.get(visits[0] as string)).toContain("Synthetic cafe");
    }
  });

  it("removes earlier derived stays once a later export supplies semantic visits for them", async () => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      zipFile({ [RECORDS]: SYNTHETIC_RECORDS }),
    );
    expect(stayIds(pod)).toHaveLength(2);
    await fileImport(
      googleTakeoutFileAdapter,
      zipFile({
        [RECORDS]: SYNTHETIC_RECORDS,
        [SEMANTIC]: semanticJson([
          { name: "Synthetic cafe", start: "2026-06-12T09:00:00Z", end: "2026-06-12T10:00:00Z" },
        ]),
      }),
      { pod },
    );
    expect(stayIds(pod)).toEqual(["2026-06.ttl#stay-20260612T104000000Z"]);
    await fileImport(
      googleTakeoutFileAdapter,
      zipFile({
        [RECORDS]: SYNTHETIC_RECORDS,
        [SEMANTIC]: semanticJson([
          { name: "Synthetic cafe", start: "2026-06-12T09:00:00Z", end: "2026-06-12T10:00:00Z" },
          { name: "Synthetic library", start: "2026-06-12T10:35:00Z", end: "2026-06-12T11:30:00Z" },
        ]),
      }),
      { pod },
    );
    expect(stayUrls(pod)).toEqual([]);
  });

  const exportOf = (
    ...stays: readonly (readonly [place: number, from: string, minutes?: number])[]
  ) =>
    zipFile({
      [RECORDS]: recordsJson(
        stays
          .flatMap(([index, from, minutes]) => dwell(place(index), from, minutes ?? 30))
          .map(record),
      ),
    });

  it("keeps earlier stays of the month a later export starts in the middle of", async () => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf(
        [0, "2026-01-05T09:00:00Z"],
        [1, "2026-01-25T09:00:00Z"],
        [2, "2026-02-10T09:00:00Z"],
        [3, "2026-03-10T09:00:00Z"],
      ),
    );
    const before = stayIds(pod);
    expect(before).toHaveLength(4);
    // Google's auto-delete moved the start of the history to 25 January.
    const { report } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf(
        [1, "2026-01-25T09:00:00Z"],
        [2, "2026-02-10T09:00:00Z"],
        [3, "2026-03-10T09:00:00Z"],
        [4, "2026-04-10T09:00:00Z"],
      ),
      { pod },
    );
    expect(report.skipped).toBeUndefined();
    expect(report.unsupported).toBeUndefined();
    expect(stayIds(pod)).toEqual([...before, "2026-04.ttl#stay-20260410T090000000Z"]);
    const january = stayUrls(pod)[0] as string;
    const kept = `${january}#stay-20260105T090000000Z`;
    expect(objects(pod, january, kept, `${SCHEMA}endTime`).map(Date.parse)).toEqual([
      Date.parse("2026-01-05T09:30:00Z"),
    ]);
    expect(objects(pod, january, kept, `${SCHEMA}latitude`).map(Number)).toEqual([1]);
    expect(objects(pod, january, kept, `${SCHEMA}description`)).toEqual([STAY_DESCRIPTION]);
    // The same later export again changes nothing.
    await fileImport(
      googleTakeoutFileAdapter,
      exportOf(
        [1, "2026-01-25T09:00:00Z"],
        [2, "2026-02-10T09:00:00Z"],
        [3, "2026-03-10T09:00:00Z"],
        [4, "2026-04-10T09:00:00Z"],
      ),
      { pod },
    );
    expect(stayIds(pod)).toEqual([...before, "2026-04.ttl#stay-20260410T090000000Z"]);
  });

  it("keeps later stays when an older, shorter export is imported after a newer one", async () => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf(
        [0, "2026-03-05T09:00:00Z"],
        [1, "2026-03-10T09:00:00Z", 60],
        [2, "2026-03-20T09:00:00Z"],
        [3, "2026-04-02T09:00:00Z"],
      ),
    );
    const before = stayIds(pod);
    const march = stayUrls(pod)[0] as string;
    const text = pod.get(march);
    expect(before).toHaveLength(4);
    // The older export ends at 09:20 on 10 March, part-way through that day's stay.
    const { report } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf([0, "2026-03-05T09:00:00Z"], [1, "2026-03-10T09:00:00Z", 20]),
      { pod },
    );
    expect(report.skipped).toBeUndefined();
    expect(report.unsupported).toBeUndefined();
    expect(stayIds(pod)).toEqual(before);
    // The stay the older file cuts short keeps the later end the pod already has.
    const cut = `${march}#stay-20260310T090000000Z`;
    expect(objects(pod, march, cut, `${SCHEMA}endTime`).map(Date.parse)).toEqual([
      Date.parse("2026-03-10T10:00:00Z"),
    ]);
    expect(
      [...pod.dataset(march)].filter((quad) => !quad.predicate.value.startsWith(PROV)),
    ).toEqual(
      [...parseTurtle(text as string, march)].filter(
        (quad) => !quad.predicate.value.startsWith(PROV),
      ),
    );
  });

  it("still removes a stay inside the file's window that the file no longer has", async () => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf(
        [0, "2026-01-05T09:00:00Z"],
        [1, "2026-01-15T09:00:00Z"],
        [2, "2026-01-25T09:00:00Z"],
      ),
    );
    expect(stayIds(pod)).toHaveLength(3);
    // The points of 15 January were deleted at the source; a movement point remains.
    await fileImport(
      googleTakeoutFileAdapter,
      zipFile({
        [RECORDS]: recordsJson(
          [
            ...dwell(place(0), "2026-01-05T09:00:00Z", 30),
            { ...place(1), at: "2026-01-15T09:00:00Z" },
            ...dwell(place(2), "2026-01-25T09:00:00Z", 30),
          ].map(record),
        ),
      }),
      { pod },
    );
    expect(stayIds(pod)).toEqual([
      "2026-01.ttl#stay-20260105T090000000Z",
      "2026-01.ttl#stay-20260125T090000000Z",
    ]);
  });

  it("continues a stored stay that a later export starts inside, across a month boundary", async () => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf([0, "2026-01-05T09:00:00Z"], [1, "2026-01-31T22:00:00Z", 180]),
    );
    const before = stayIds(pod);
    expect(before).toEqual([
      "2026-01.ttl#stay-20260105T090000000Z",
      "2026-01.ttl#stay-20260131T220000000Z",
    ]);
    // The later export starts at 00:30 on 1 February, inside the stay, and runs on to 03:00.
    const { report } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf([1, "2026-02-01T00:30:00Z", 150], [2, "2026-02-10T09:00:00Z"]),
      { pod },
    );
    expect(report.skipped).toBeUndefined();
    expect(stayIds(pod)).toEqual([...before, "2026-02.ttl#stay-20260210T090000000Z"]);
    const january = stayUrls(pod)[0] as string;
    const joined = `${january}#stay-20260131T220000000Z`;
    expect(objects(pod, january, joined, `${SCHEMA}startTime`).map(Date.parse)).toEqual([
      Date.parse("2026-01-31T22:00:00Z"),
    ]);
    expect(objects(pod, january, joined, `${SCHEMA}endTime`).map(Date.parse)).toEqual([
      Date.parse("2026-02-01T03:00:00Z"),
    ]);
  });

  const deviceRecords = (
    tag: number,
    ...stays: readonly (readonly [
      spot: number | { lat: number; lng: number },
      from: string,
      minutes: number,
    ])[]
  ) =>
    stays.flatMap(([spot, from, minutes]) =>
      dwell(typeof spot === "number" ? place(spot) : spot, from, minutes).map((point) => ({
        ...record(point),
        deviceTag: tag,
      })),
    );
  const inTimeOrder = (records: Record<string, unknown>[]) =>
    zipFile({
      [RECORDS]: recordsJson(
        [...records].sort(
          (a, b) => Date.parse(a.timestamp as string) - Date.parse(b.timestamp as string),
        ),
      ),
    });
  const stored = (pod: Pod) =>
    stayUrls(pod).flatMap((url) =>
      [...pod.dataset(url)]
        .filter((quad) => !quad.predicate.value.startsWith(PROV))
        .map((quad) => `${quad.subject.value} ${quad.predicate.value} ${quad.object.value}`)
        .sort(),
    );

  it.each([
    false,
    true,
  ])("continues both cut device stays in either order (later first %s)", async (laterFirst) => {
    const early = zipFile({
      [RECORDS]: recordsJson([
        ...deviceRecords(187654321, [1, "2026-02-10T08:00:00Z", 120]),
        ...deviceRecords(287654321, [3, "2026-02-10T08:15:00Z", 120]),
      ]),
    });
    const late = zipFile({
      [RECORDS]: recordsJson([
        ...deviceRecords(287654321, [3, "2026-02-10T09:25:00Z", 120]),
        ...deviceRecords(187654321, [1, "2026-02-10T09:00:00Z", 120]),
      ]),
    });
    const { pod } = await fileImport(googleTakeoutFileAdapter, laterFirst ? late : early);
    for (const file of [laterFirst ? early : late, late, early]) {
      await fileImport(googleTakeoutFileAdapter, file, { pod });
      expect(stayIds(pod).sort()).toEqual([
        "2026-02.ttl#stay-20260210T080000000Z",
        "2026-02.ttl#stay-20260210T081500000Z",
      ]);
      const [url] = stayUrls(pod) as [string];
      for (const [start, end] of [
        ["0800", "11:00"],
        ["0815", "11:25"],
      ])
        expect(
          objects(pod, url, `${url}#stay-20260210T${start}00000Z`, `${SCHEMA}endTime`).map(
            Date.parse,
          ),
        ).toEqual([Date.parse(`2026-02-10T${end}:00Z`)]);
      expect(
        pod
          .urls()
          .map((u) => pod.get(u))
          .join(" "),
      ).not.toMatch(/deviceTag|deviceId|187654321|287654321|latitudeE7|longitudeE7|WIFI/);
    }
  });

  it("prefers exact starts when only one overlapping device replays", async () => {
    const first = deviceRecords(1, [0, "2026-02-10T08:00:00Z", 120]);
    const second = deviceRecords(2, [0, "2026-02-10T09:00:00Z", 120]);
    const { pod } = await fileImport(googleTakeoutFileAdapter, inTimeOrder([...first, ...second]));
    const before = stored(pod);
    expect(stayIds(pod)).toHaveLength(2);
    for (const track of [first, second]) {
      await fileImport(googleTakeoutFileAdapter, inTimeOrder(track), { pod });
      expect(stored(pod)).toEqual(before);
    }
    const { report } = await fileImport(
      googleTakeoutFileAdapter,
      zipFile({ [RECORDS]: recordsJson([...first].reverse()) }),
      { pod },
    );
    expect(report.skipped).toBe(first.length - 1);
    expect(stored(pod)).toEqual(before);
  });

  it("preserves unrelated document and subject data in a movement-only month", async () => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf([1, "2026-02-12T09:00:00Z"]),
    );
    const [url] = stayUrls(pod) as [string];
    const body =
      pod.get(url) +
      `
<> <${SCHEMA}name> "Owner note" . <#other> <${SCHEMA}name> "Manual record" .`;
    expect(
      (await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body }))
        .ok,
    ).toBe(true);
    const left = deviceRecords(1, [2, "2026-01-10T09:00:00Z", 30]);
    const right = deviceRecords(1, [3, "2026-03-10T09:00:00Z", 30]);
    const file = inTimeOrder([
      ...left,
      ...deviceRecords(1, [4, "2026-02-09T09:00:00Z", 0], [5, "2026-02-21T09:00:00Z", 0]),
      ...right,
    ]);
    await fileImport(googleTakeoutFileAdapter, file, { pod });
    expect(objects(pod, url, url, `${SCHEMA}name`)).toEqual(["Owner note"]);
    expect(objects(pod, url, `${url}#other`, `${SCHEMA}name`)).toEqual(["Manual record"]);
    expect(stayIds(pod)).not.toContain("2026-02.ttl#stay-20260212T090000000Z");
    const after = pod.get(url);
    await fileImport(googleTakeoutFileAdapter, file, { pod });
    expect(pod.get(url)).toBe(after);
  });

  it("keeps earlier stays between disjoint device windows", async () => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf([1, "2026-02-12T09:00:00Z"]),
    );
    await fileImport(
      googleTakeoutFileAdapter,
      inTimeOrder([
        ...deviceRecords(1, [2, "2026-02-01T09:00:00Z", 30]),
        ...deviceRecords(2, [3, "2026-02-24T09:00:00Z", 30]),
      ]),
      { pod },
    );
    expect(stayIds(pod).sort()).toEqual([
      "2026-02.ttl#stay-20260201T090000000Z",
      "2026-02.ttl#stay-20260212T090000000Z",
      "2026-02.ttl#stay-20260224T090000000Z",
    ]);
  });

  it("reconciles a movement-only month and leaves a month without fixes alone", async () => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf([1, "2026-02-12T09:00:00Z"]),
    );
    const left = deviceRecords(1, [2, "2026-01-10T09:00:00Z", 30]);
    const right = deviceRecords(1, [3, "2026-03-10T09:00:00Z", 30]);
    await fileImport(googleTakeoutFileAdapter, inTimeOrder([...left, ...right]), { pod });
    expect(stayIds(pod)).toContain("2026-02.ttl#stay-20260212T090000000Z");
    const moving = [1, 2, 3, 4, 5, 6, 7].map((spot) => ({
      ...record({ ...place(spot), at: `2026-02-${10 + spot}T08:00:00Z` }),
      deviceTag: 1,
    }));
    await fileImport(googleTakeoutFileAdapter, inTimeOrder([...left, ...moving, ...right]), {
      pod,
    });
    expect(stayIds(pod)).toEqual([
      "2026-01.ttl#stay-20260110T090000000Z",
      "2026-03.ttl#stay-20260310T090000000Z",
    ]);
  });

  it.each([
    false,
    true,
  ])("joins a January stay still open in March, including replays (later first %s)", async (laterFirst) => {
    const early = zipFile({
      [RECORDS]: recordsJson(
        dwell(place(1), "2026-01-31T22:00:00Z", (28 * 24 + 3) * 60, 60).map(record),
      ),
    });
    const late = exportOf([1, "2026-03-01T00:30:00Z", 150], [2, "2026-03-10T09:00:00Z"]);
    const { pod } = await fileImport(googleTakeoutFileAdapter, laterFirst ? late : early);
    for (const file of [laterFirst ? early : late, early, late]) {
      await fileImport(googleTakeoutFileAdapter, file, { pod });
      expect(stayIds(pod)).toEqual([
        "2026-01.ttl#stay-20260131T220000000Z",
        "2026-03.ttl#stay-20260310T090000000Z",
      ]);
      const [jan] = stayUrls(pod) as [string];
      expect(
        objects(pod, jan, `${jan}#stay-20260131T220000000Z`, `${SCHEMA}endTime`).map(Date.parse),
      ).toEqual([Date.parse("2026-03-01T03:00:00Z")]);
    }
  });

  it("re-imports an identical two-device file without removing or changing a stay", async () => {
    // Two devices at one place: the second first reports at 09:02, inside the first's stay.
    const file = () =>
      inTimeOrder([
        ...deviceRecords(1, [0, "2026-02-10T08:00:00Z", 240], [3, "2026-02-12T09:00:00Z", 60]),
        ...deviceRecords(2, [0, "2026-02-10T09:02:00Z", 120]),
      ]);
    const ids = [
      "2026-02.ttl#stay-20260210T080000000Z",
      "2026-02.ttl#stay-20260210T090200000Z",
      "2026-02.ttl#stay-20260212T090000000Z",
    ];
    const { pod, report } = await fileImport(googleTakeoutFileAdapter, file());
    expect(report.skipped).toBeUndefined();
    expect(stayIds(pod)).toEqual(ids);
    const before = stored(pod);
    for (let round = 0; round < 2; round++) {
      const again = await fileImport(googleTakeoutFileAdapter, file(), { pod });
      expect(again.report.skipped).toBeUndefined();
      expect(again.report.unsupported).toBeUndefined();
      expect(stayIds(pod)).toEqual(ids);
      expect(stored(pod)).toEqual(before);
    }
  });

  it("re-imports a two-device file whose stays at one place start a minute apart", async () => {
    // Device 2 reports once at 07:59 and then from 08:10; device 1's first record is a poor fix at
    // 08:00, then it dwells from 08:01. Device 1's points open the window, and device 2's stay,
    // stored by the first import, began before it: it is this file's own and is not continued.
    const tagged = (tag: number, points: SyntheticPoint[]) =>
      points.map((point) => ({ ...record(point), deviceTag: tag }));
    const file = () =>
      inTimeOrder([
        ...tagged(2, [
          { ...place(0), at: "2026-02-10T07:59:00Z" },
          ...dwell(place(0), "2026-02-10T08:10:00Z", 120),
          ...dwell(place(7), "2026-02-10T13:00:30Z", 60),
        ]),
        ...tagged(1, [
          { ...place(0), at: "2026-02-10T08:00:00Z", accuracy: 500 },
          ...dwell(place(0), "2026-02-10T08:01:00Z", 240, 1),
          ...dwell(place(6), "2026-02-10T13:00:00Z", 60),
        ]),
      ]);
    const { pod, report } = await fileImport(googleTakeoutFileAdapter, file());
    expect(report.skipped).toBeUndefined();
    const ids = stayIds(pod);
    expect(ids).toContain("2026-02.ttl#stay-20260210T075900000Z");
    expect(ids).toContain("2026-02.ttl#stay-20260210T080100000Z");
    const before = stored(pod);
    for (let round = 0; round < 2; round++) {
      const again = await fileImport(googleTakeoutFileAdapter, file(), { pod });
      expect(again.report.skipped).toBeUndefined();
      expect(stayIds(pod)).toEqual(ids);
      expect(stored(pod)).toEqual(before);
    }
  });

  it("does not merge a second device's stay into a stored stay of the first", async () => {
    const one = deviceRecords(1, [0, "2026-02-10T08:00:00Z", 240]);
    const { pod } = await fileImport(googleTakeoutFileAdapter, inTimeOrder(one));
    expect(stayIds(pod)).toEqual(["2026-02.ttl#stay-20260210T080000000Z"]);
    const before = stored(pod);
    // The second device dwells 133 m away from 09:02 to 19:02; the first left at 12:00.
    const near = { lat: 1.0012, lng: 2 };
    const { report } = await fileImport(
      googleTakeoutFileAdapter,
      inTimeOrder([...one, ...deviceRecords(2, [near, "2026-02-10T09:02:00Z", 600])]),
      { pod },
    );
    expect(report.skipped).toBeUndefined();
    expect(stayIds(pod)).toEqual([
      "2026-02.ttl#stay-20260210T080000000Z",
      "2026-02.ttl#stay-20260210T090200000Z",
    ]);
    const [url] = stayUrls(pod) as [string];
    const end = (id: string) =>
      objects(pod, url, `${url}#stay-${id}`, `${SCHEMA}endTime`).map(Date.parse);
    // Each device keeps its own stay: 08:00–12:00 is unchanged, 09:02–19:02 is separate.
    expect(end("20260210T080000000Z")).toEqual([Date.parse("2026-02-10T12:00:00Z")]);
    expect(end("20260210T090200000Z")).toEqual([Date.parse("2026-02-10T19:02:00Z")]);
    expect(stored(pod).filter((line) => line.includes("T080000000Z"))).toEqual(before);
  });

  it.each([1, 2])("keeps stored stays across %i wrong early timestamps", async (count) => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf(
        [0, "2026-01-05T09:00:00Z"],
        [1, "2026-01-25T08:00:00Z", 240],
        [2, "2026-02-10T09:00:00Z"],
      ),
    );
    const before = stayIds(pod);
    const january = stored(pod).filter((line) => line.includes("2026-01.ttl"));
    expect(before).toHaveLength(3);
    // Auto-delete cut the start to 10:00 on 25 January; the first record is stamped 2000.
    const later = () =>
      zipFile({
        [RECORDS]: recordsJson(
          [
            ...[5, 6].slice(0, count).map((i) => ({ ...place(7), at: `2000-01-01T00:00:0${i}Z` })),
            ...dwell(place(1), "2026-01-25T10:00:00Z", 120),
            ...dwell(place(2), "2026-02-10T09:00:00Z", 30),
            ...dwell(place(3), "2026-03-10T09:00:00Z", 30),
          ].map(record),
        ),
      });
    for (let round = 0; round < 2; round++) {
      const { report } = await fileImport(googleTakeoutFileAdapter, later(), { pod });
      expect(report.skipped).toBeUndefined();
      expect(report.unsupported).toBeUndefined();
      // Nothing deleted, the cut stay keeps its id and extent, and no 10:00 stay is added.
      expect(stayIds(pod)).toEqual([...before, "2026-03.ttl#stay-20260310T090000000Z"]);
      expect(stored(pod).filter((line) => line.includes("2026-01.ttl"))).toEqual(january);
    }
  });

  it.each([1, 2])("keeps stored stays across %i wrong late timestamps", async (count) => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf(
        [0, "2026-03-05T09:00:00Z"],
        [1, "2026-03-10T09:00:00Z", 60],
        [2, "2026-03-20T09:00:00Z"],
        [3, "2026-03-28T09:00:00Z"],
      ),
    );
    const before = stored(pod);
    expect(stayIds(pod)).toHaveLength(4);
    // The older export ends at 09:20 on 10 March; its last record is stamped 2098.
    const { report } = await fileImport(
      googleTakeoutFileAdapter,
      zipFile({
        [RECORDS]: recordsJson(
          [
            ...dwell(place(0), "2026-03-05T09:00:00Z", 30),
            ...dwell(place(1), "2026-03-10T09:00:00Z", 20),
            ...[0, 1].slice(0, count).map((i) => ({ ...place(7), at: `2098-01-01T00:00:0${i}Z` })),
          ].map(record),
        ),
      }),
      { pod },
    );
    expect(report.skipped).toBeUndefined();
    expect(report.unsupported).toBeUndefined();
    // The stays of 20 and 28 March remain, and the stay the file cuts short keeps its end.
    expect(stored(pod)).toEqual(before);
  });

  it("imports the stays of two devices of one account", async () => {
    const device = (tag: number, index: number, offset: number) =>
      dwell(place(index), "2026-06-12T09:00:00Z", 120).map((point) => ({
        ...record({ ...point, at: new Date(Date.parse(point.at) + offset).toISOString() }),
        deviceTag: tag,
      }));
    const a = device(1, 0, 0);
    const b = device(2, 4, 60_000);
    const { pod, report } = await fileImport(
      googleTakeoutFileAdapter,
      zipFile({ [RECORDS]: recordsJson(a.flatMap((item, i) => [item, b[i]])) }),
    );
    expect(report.skipped).toBeUndefined();
    expect(stayIds(pod)).toEqual([
      "2026-06.ttl#stay-20260612T090000000Z",
      "2026-06.ttl#stay-20260612T090100000Z",
    ]);
    // The device is not stored.
    expect(pod.get(stayUrls(pod)[0] as string)).not.toMatch(/deviceTag|device/i);
  });

  it.each([
    ["truncated JSON", SYNTHETIC_RECORDS.slice(0, -2)],
    ["a root array", JSON.stringify(SYNTHETIC_DAY.map(record))],
    ["deeply nested junk", `{"locations":[${"[".repeat(100)}`],
    ["an oversized number", `{"locations":[{"latitudeE7":${"9".repeat(5000)}}]}`],
    ["no locations array", '{"timelineObjects":[]}'],
    ["text that is not JSON", "not JSON"],
  ])("imports nothing from %s and keeps earlier stays", async (_name, content) => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      zipFile({ [RECORDS]: SYNTHETIC_RECORDS }),
    );
    const [url] = stayUrls(pod) as [string];
    const before = pod.get(url);
    const { report } = await fileImport(googleTakeoutFileAdapter, zipFile({ [RECORDS]: content }), {
      pod,
    });
    expect(report.skipped).toBe(1);
    expect(report.unsupported).toBeUndefined();
    expect(pod.get(url)).toBe(before);
  });

  it("counts unusable records, imports the rest and does not prune", async () => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      zipFile({ [RECORDS]: SYNTHETIC_RECORDS }),
    );
    const hostile = [
      '{"latitudeE7":1e400,"longitudeE7":2,"timestamp":"2026-06-12T09:00:00Z"}',
      '{"latitudeE7":"10000000","longitudeE7":[],"timestamp":{}}',
      '{"latitudeE7":99999999999999999999,"longitudeE7":-99999999999999999999,"timestampMs":"1"}',
      "null",
      "[[[[]]]]",
      ...dwell(place(0), "2026-06-12T09:00:00Z", 60).map((point) => JSON.stringify(record(point))),
    ];
    const { report } = await fileImport(
      googleTakeoutFileAdapter,
      zipFile({ [RECORDS]: `{"locations":[${hostile.join(",")}]}` }),
      { pod },
    );
    expect(report.skipped).toBe(5);
    // The 10:40 stay is absent from this incomplete file and is kept.
    expect(stayIds(pod)).toHaveLength(2);
  });

  it("applies the record cap and the shared row cap to stays", async () => {
    const records = await fileImport(
      limited({ maxRawLocationRecords: 13 }),
      zipFile({ [RECORDS]: SYNTHETIC_RECORDS }),
    );
    expect(records.report.skipped).toBe(SYNTHETIC_DAY.length - 13);
    expect(stayIds(records.pod)).toEqual(["2026-06.ttl#stay-20260612T090000000Z"]);
    const raised = await fileImport(
      limited({ maxRawLocationRecords: Number.MAX_SAFE_INTEGER, maxSemanticVisits: 1e12 }),
      zipFile({ [RECORDS]: SYNTHETIC_RECORDS }),
    );
    expect(raised.report.skipped).toBeUndefined();
    const docs = new Map<string, NormalisedDoc>();
    const ctx = {
      maxRows: 1,
      resolve,
      progress: vi.fn(),
      skip: vi.fn(),
      read: vi.fn(async (slug: string) => docs.get(slug)?.dataset),
      remove: vi.fn(),
      writeBinary: vi.fn(),
      write: vi.fn(async (doc: NormalisedDoc) => {
        docs.set(doc.slug, doc);
        return { url: resolve(doc.slug), category: doc.category, forClass: doc.forClass };
      }),
    } as unknown as FileImportContext;
    const report = await importArchive(zipFile({ [RECORDS]: SYNTHETIC_RECORDS }), ctx);
    expect(report.skipped).toBe(1);
    expect(subjects(docs.get("location/takeout/Records/2026-06.ttl") as NormalisedDoc)).toEqual([
      "#stay-20260612T090000000Z",
    ]);
  });

  it("skips Records.json, with a reason, when the semantic visits are too many to compare", async () => {
    const visits = (month: string) =>
      semanticJson([
        { name: "A", start: `2026-${month}-01T09:00:00Z`, end: `2026-${month}-01T10:00:00Z` },
        { name: "B", start: `2026-${month}-02T09:00:00Z`, end: `2026-${month}-02T10:00:00Z` },
      ]);
    const entries = {
      [RECORDS]: SYNTHETIC_RECORDS,
      "Takeout/Semantic Location History/2026/2026_MAY.json": visits("05"),
      [SEMANTIC]: visits("06"),
      "Takeout/Semantic Location History/2026/2026_JULY.json": visits("07"),
    };
    const { pod, report } = await fileImport(limited({ maxSemanticVisits: 3 }), zipFile(entries));
    expect(report.unsupported).toEqual([
      "Location History: Records.json (too many semantic visits to compare)",
    ]);
    expect(report.skipped).toBe(1);
    expect(stayUrls(pod)).toEqual([]);
    expect(pod.urls().filter((url) => url.includes("Semantic~20Location"))).toHaveLength(3);
    const exact = await fileImport(limited({ maxSemanticVisits: 6 }), zipFile(entries));
    expect(exact.report.unsupported).toBeUndefined();
    expect(stayIds(exact.pod)).toHaveLength(2);
  });

  it.each([
    "extra file",
    "inflation limit",
  ])("retains covered history on an incomplete archive (%s)", async (reason) => {
    const { pod } = await fileImport(
      googleTakeoutFileAdapter,
      exportOf([3, "2026-06-12T10:10:00Z", 20]),
    );
    const extra = reason === "extra file";
    const limit = new TextEncoder().encode(SYNTHETIC_RECORDS).length;
    const { report } = await fileImport(
      extra ? googleTakeoutFileAdapter : limited({ inflationBudget: new InflationBudget(limit) }),
      zipFile({
        [RECORDS]: SYNTHETIC_RECORDS,
        [extra ? "Takeout/Timeline/Records.json" : "Takeout/Unknown/oversized"]: extra
          ? SYNTHETIC_RECORDS
          : "x".repeat(limit + 1),
      }),
      { pod },
    );
    expect(report.unsupported?.join()).toContain(
      extra ? "additional raw location file ignored" : "total-inflated-cap-exceeded",
    );
    expect(stayIds(pod).sort()).toEqual([
      "2026-06.ttl#stay-20260612T090000000Z",
      "2026-06.ttl#stay-20260612T101000000Z",
      "2026-06.ttl#stay-20260612T104000000Z",
    ]);
  });

  it("reads one Records.json and reports any other", async () => {
    const other = recordsJson(dwell(place(3), "2026-08-01T09:00:00Z", 30).map(record));
    const { pod, report } = await fileImport(
      googleTakeoutFileAdapter,
      zipFile({ [RECORDS]: SYNTHETIC_RECORDS, "Takeout/Timeline/Records.json": other }),
    );
    expect(report.unsupported).toEqual([
      "Timeline: Records.json (additional raw location file ignored)",
    ]);
    expect(stayUrls(pod)).toHaveLength(1);
    expect(stayIds(pod)).toHaveLength(2);
  });

  it("writes nothing to the console or progress beyond what other products do", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    try {
      await fileImport(googleTakeoutFileAdapter, zipFile({ [RECORDS]: SYNTHETIC_RECORDS }));
      await fileImport(googleTakeoutFileAdapter, zipFile({ [RECORDS]: "not JSON" }));
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("Records.json streaming bounds", () => {
  it("imports a 160 MiB Records.json in linear time with bounded live memory", async () => {
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    const live = () => {
      collect();
      const usage = process.memoryUsage();
      return usage.heapUsed + usage.arrayBuffers;
    };
    const size = 160 * 1024 * 1024;
    // One record a minute. Each hour: 40 minutes at one of seven places, then 20 moving.
    const start = Date.parse("2020-01-01T00:00:00Z");
    let minute = 0;
    const block = () => {
      const rows: string[] = [];
      for (let i = 0; i < 400; i++, minute++) {
        const inHour = minute % 60;
        const hour = Math.floor(minute / 60);
        const lat = inHour < 40 ? 1 + (hour % 7) * 0.01 : 3 + inHour * 0.01;
        rows.push(
          JSON.stringify({
            latitudeE7: Math.round(lat * 1e7),
            longitudeE7: 20000000,
            accuracy: 15,
            source: "WIFI",
            deviceTag: 1234567890,
            activity: [{ activity: [{ type: "STILL", confidence: 100 }], timestamp: "x" }],
            timestamp: new Date(start + minute * 60_000).toISOString(),
          }),
        );
      }
      return rows.join(",");
    };
    let queued: Uint8Array[] = [];
    const zip = new Zip((error, chunk) => {
      if (error) throw error;
      queued.push(chunk);
    });
    const entry = new ZipPassThrough(RECORDS);
    zip.add(entry);
    const directory = await mkdtemp(join(tmpdir(), "takeout-records-"));
    const path = join(directory, "records.zip");
    const handle = await open(path, "w");
    let generated = 0;
    try {
      const write = async (text: string, final = false) => {
        const bytes = strToU8(text);
        generated += bytes.length;
        entry.push(bytes, final);
        for (const chunk of queued) await handle.write(chunk);
        queued = [];
      };
      await write('{"locations":[');
      while (generated < size) await write(`${minute ? "," : ""}${block()}`);
      await write("]}", true);
      zip.end();
      for (const chunk of queued) await handle.write(chunk);
      queued = [];
    } finally {
      await handle.close();
    }
    const hours = Math.floor(minute / 60);
    let stays = 0;
    let documents = 0;
    let peak = 0;
    let ranges = 0;
    try {
      const file = await nodeImportFile(path, googleTakeoutFileAdapter);
      expect(file.size).toBeGreaterThan(size);
      const slice = file.slice!;
      const baseline = live();
      const sampled: ImportFile = {
        ...file,
        slice(from, to) {
          // Every 16 MiB of archive read, measure what is still reachable after a full GC.
          if (++ranges % 256 === 0) peak = Math.max(peak, live() - baseline);
          return slice(from, to);
        },
      };
      const report = await importArchive(sampled, {
        maxRows: 100_000,
        resolve,
        progress: () => {},
        skip: () => {},
        // The pod is outside the import's own memory: count what is written and keep nothing.
        read: async () => new Store(),
        remove: async () => {},
        writeBinary: async () => {
          throw new Error("unexpected binary write");
        },
        write: async (doc) => {
          if (doc.writeMode === "merge") {
            documents++;
            stays += new Set([...doc.dataset].map((quad) => quad.subject.value)).size;
          }
          return { url: resolve(doc.slug), category: doc.category, forClass: doc.forClass };
        },
      });
      expect(report).toEqual({});
      peak = Math.max(peak, live() - baseline);
    } finally {
      await rm(directory, { recursive: true });
    }
    expect(ranges).toBeGreaterThan(size / ZIP_PIECE_BYTES);
    // Each complete hour holds exactly one 39-minute stay; so does a last hour cut after
    // its sixteenth minute.
    expect(hours).toBeGreaterThan(10_000);
    expect(stays).toBe(hours + (Math.min(minute % 60, 40) > 15 ? 1 : 0));
    expect(documents).toBe(new Date(start + (minute - 1) * 60_000).getUTCMonth() + 1 + 12);
    // 160 MiB in, at most 16 MiB reachable at any sample (about 15,000 stays are held).
    expect(peak).toBeLessThan(16 * 1024 * 1024);
  }, 120_000);
});
