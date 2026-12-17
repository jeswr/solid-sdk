// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import {
  type ImageEncoder,
  preparePhoto,
  readVideoMetadata,
  stripVideoLocation,
  VideoLocationError,
} from "../src/apps/photos/lib/model";

const text = (value: string) => new TextEncoder().encode(value);
function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}
function uint(value: number, width = 4) {
  const bytes = new Uint8Array(width);
  let rest = BigInt(value);
  for (let index = width - 1; index >= 0; index--) {
    bytes[index] = Number(rest & BigInt(255));
    rest >>= BigInt(8);
  }
  return bytes;
}
function box(type: string, ...parts: Uint8Array[]) {
  const payload = join(...parts);
  return join(
    uint(8 + payload.length),
    Uint8Array.from([...type].map((char) => char.charCodeAt(0))),
    payload,
  );
}
const full = (flags = 0, version = 0) => join(uint(version, 1), uint(flags, 3));
function xyz() {
  const value = text("+51.5074-000.1278/");
  return box("©xyz", uint(value.length, 2), uint(0, 2), value);
}
function header() {
  const bytes = new Uint8Array(100);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, 3877243200);
  view.setUint32(12, 1000);
  view.setUint32(16, 2500);
  return box("mvhd", bytes);
}
const movie = (...parts: Uint8Array[]) => box("moov", header(), ...parts);
const metadata = { created: "2026-11-11T12:00:00.000Z", durationSeconds: 2.5 };
const KEY = "com.apple.quicktime.location.ISO6709";
const GPS = text("+51.5074-000.1278/");
const XMP_UUID = Uint8Array.of(
  0xbe,
  0x7a,
  0xcf,
  0xcb,
  0x97,
  0xa9,
  0x42,
  0xe8,
  0x9c,
  0x71,
  0x99,
  0x94,
  0x91,
  0xe3,
  0xaf,
  0xac,
);
function wideText(value: string, bigEndian: boolean, width = 2) {
  const bytes = new Uint8Array(value.length * width);
  for (let index = 0; index < value.length; index++)
    bytes[index * width + (bigEndian ? width - 1 : 0)] = value.charCodeAt(index);
  return bytes;
}
function exifGps(bigEndian: boolean, tag = 0x8825) {
  const tiff = new Uint8Array(32);
  const view = new DataView(tiff.buffer);
  tiff.set(text(bigEndian ? "MM" : "II"));
  view.setUint16(2, 42, !bigEndian);
  view.setUint32(4, 8, !bigEndian);
  view.setUint16(8, 1, !bigEndian);
  view.setUint16(10, tag, !bigEndian);
  view.setUint16(12, 4, !bigEndian);
  view.setUint32(14, 1, !bigEndian);
  view.setUint32(18, 26, !bigEndian);
  return join(text("Exif\0\0"), tiff);
}
function canonGpsIfd(bigEndian: boolean) {
  // CMT4 is a TIFF stream whose first directory is GPS itself (no GPS pointer tag).
  const bytes = new Uint8Array(110);
  const view = new DataView(bytes.buffer);
  const little = !bigEndian;
  bytes.set(text(bigEndian ? "MM" : "II"));
  view.setUint16(2, 42, little);
  view.setUint32(4, 8, little);
  view.setUint16(8, 4, little);
  for (const [index, tag, type, count, offset] of [
    [0, 1, 2, 2, 0],
    [1, 2, 5, 3, 62],
    [2, 3, 2, 2, 0],
    [3, 4, 5, 3, 86],
  ]) {
    const start = 10 + (index as number) * 12;
    view.setUint16(start, tag as number, little);
    view.setUint16(start + 2, type as number, little);
    view.setUint32(start + 4, count as number, little);
    view.setUint32(start + 8, offset as number, little);
  }
  bytes[18] = 78;
  bytes[42] = 87; // N and W
  for (const [index, numerator, denominator] of [
    [0, 51, 1],
    [1, 30, 1],
    [2, 2664, 100],
    [3, 0, 1],
    [4, 7, 1],
    [5, 4008, 100],
  ]) {
    view.setUint32(62 + (index as number) * 8, numerator as number, little);
    view.setUint32(66 + (index as number) * 8, denominator as number, little);
  }
  return bytes;
}
function refusesUnchanged(bytes: Uint8Array<ArrayBuffer>) {
  const before = bytes.slice();
  expect(() => stripVideoLocation(bytes)).toThrow(VideoLocationError);
  expect(() => stripVideoLocation(bytes)).toThrow("couldn't be fully checked");
  expect(bytes).toEqual(before);
}
function contains(bytes: Uint8Array, needle: Uint8Array) {
  return Buffer.from(bytes).includes(Buffer.from(needle));
}
function scrub(bytes: Uint8Array<ArrayBuffer>, ...secrets: Uint8Array[]) {
  for (const secret of secrets) expect(contains(bytes, secret)).toBe(true);
  const size = bytes.length;
  expect(stripVideoLocation(bytes)).toBe(bytes);
  expect(bytes.length).toBe(size);
  for (const secret of secrets) expect(contains(bytes, secret)).toBe(false);
  return bytes;
}
const AUDIO =
  "mp4a ac-3 ec-3 Opus fLaC alac lpcm sowt twos ipcm fpcm in24 in32 fl32 fl64 ulaw alaw".split(" ");
const JPEG = ["jpeg", "mjpa", "mjpb"];
const VIDEO = [
  ..."avc1 avc3 hvc1 hev1 dvh1 dvhe mp4v av01 vp08 vp09 apcn apch apcs apco ap4h ap4x".split(" "),
  "raw ",
];
function sample(format = "avc1", children: Uint8Array[] = [], version = 0) {
  const prefix = new Uint8Array(
    format === "tmcd"
      ? children.length
        ? 26
        : 28
      : AUDIO.includes(format)
        ? 28 + (version === 1 ? 16 : version === 2 ? 36 : 0)
        : [...VIDEO, ...JPEG].includes(format)
          ? 78
          : 8,
  );
  if (AUDIO.includes(format)) new DataView(prefix.buffer).setUint16(8, version);
  // Real entries always carry the box that says what the stream is; add a valid one by default.
  const has = (type: string) =>
    children.some((child) => String.fromCharCode(...child.slice(4, 8)) === type);
  const defaults: Uint8Array[] = [];
  if (format === "mp4v" && !has("esds")) defaults.push(esdsBox(0x20));
  if (format === "mp4a" && !has("esds") && !has("wave")) defaults.push(esdsBox(0x40));
  if (format === "fLaC" && !has("dfLa")) defaults.push(dfLaBox());
  return box(format, prefix, ...children, ...defaults);
}
/** An MPEG-4 systems descriptor, with the 4-byte length encoding FFmpeg writes. */
function descriptor(tag: number, ...parts: Uint8Array[]) {
  const body = join(...parts);
  return join(Uint8Array.of(tag, 0x80, 0x80, 0x80, body.length), body);
}
function esdsBox(objectType: number) {
  const config = descriptor(0x04, Uint8Array.of(objectType, 0x15), new Uint8Array(11));
  return box("esds", full(), descriptor(0x03, uint(1, 2), Uint8Array.of(0), config));
}
/** A FLAC dfLa: STREAMINFO, then any further metadata blocks (the last one flags the end). */
function dfLaBox(...more: { type: number; data: Uint8Array }[]) {
  const blocks = [{ type: 0, data: new Uint8Array(34) }, ...more].map((block, index, all) =>
    join(
      Uint8Array.of((index === all.length - 1 ? 0x80 : 0) | block.type),
      uint(block.data.length, 3),
      block.data,
    ),
  );
  return box("dfLa", full(), ...blocks);
}
/** A minimal H.264 record: one SPS (NAL type 7) and one PPS (type 8). */
function avcCBox(...tail: Uint8Array[]) {
  return box(
    "avcC",
    Uint8Array.of(1, 66, 0, 30, 0xff, 0xe1),
    uint(2, 2),
    Uint8Array.of(0x67, 0x42),
    Uint8Array.of(1),
    uint(2, 2),
    Uint8Array.of(0x68, 0xce),
    ...tail,
  );
}
/** The smallest well-formed payload of each codec configuration box (sst-vp5y). */
const CONFIG_PAYLOADS: Record<string, Uint8Array> = {
  hvcC: join(Uint8Array.of(1), new Uint8Array(21), Uint8Array.of(0)),
  dvcC: new Uint8Array(24),
  dvvC: new Uint8Array(24),
  av1C: Uint8Array.of(0x81, 0, 0, 0),
  vpcC: join(full(0, 1), new Uint8Array(6), uint(0, 2)),
  dOps: Uint8Array.of(0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0),
  alac: join(full(), new Uint8Array(24)),
  dac3: new Uint8Array(3),
  dec3: new Uint8Array(5),
  btrt: new Uint8Array(12),
  pasp: new Uint8Array(8),
  colr: join(text("nclx"), new Uint8Array(7)),
  clap: new Uint8Array(32),
  fiel: new Uint8Array(2),
  gama: new Uint8Array(4),
  chan: new Uint8Array(16),
  mdcv: new Uint8Array(24),
  clli: new Uint8Array(4),
  CoLL: new Uint8Array(8),
  SmDm: new Uint8Array(28),
};
interface TrackOptions {
  handler?: string;
  handlerName?: Uint8Array;
  formats?: Uint8Array[];
  sizes?: number[];
  offsets?: number[];
  fixed?: number;
  compact?: number;
  co64?: boolean;
  mapping?: number[][];
  minfExtra?: Uint8Array[];
  tableExtra?: Uint8Array[];
  extra?: Uint8Array[];
  version?: number;
  tkhdTail?: Uint8Array;
  mdhdTail?: Uint8Array;
  mdhdVersion?: number;
}
function track(id: number, options: TrackOptions = {}) {
  const {
    handler = "vide",
    handlerName = new Uint8Array(),
    formats = [sample()],
    sizes = [],
    offsets = [],
    fixed = 0,
    compact,
    co64 = false,
    mapping = offsets.map((_, index) => [index + 1, 1, 1]),
    minfExtra = [],
    tableExtra = [],
    extra = [],
    version = 0,
    tkhdTail = new Uint8Array(),
    mdhdTail = new Uint8Array(),
    mdhdVersion = 0,
  } = options;
  const sizeData =
    compact === 4
      ? Uint8Array.from(
          sizes
            .filter((_, index) => index % 2 === 0)
            .map((size, index) => size * 16 + (sizes[index * 2 + 1] ?? 0)),
        )
      : join(...sizes.map((size) => uint(size, compact === 16 ? 2 : compact === 8 ? 1 : 4)));
  return box(
    "trak",
    box(
      "tkhd",
      full(0, version),
      // Non-zero, but small enough to be a safe integer in the 64-bit version 1 fields.
      version === 1 ? join(uint(0xabababab, 8), uint(0xabababab, 8)) : new Uint8Array(8).fill(0xab),
      uint(id),
      new Uint8Array(version === 1 ? 72 : 68).fill(0xab),
      tkhdTail,
    ),
    box(
      "mdia",
      box(
        "mdhd",
        Uint8Array.of(mdhdVersion),
        new Uint8Array(mdhdVersion === 1 ? 35 : 23).fill(0xab),
        mdhdTail,
      ),
      box("hdlr", new Uint8Array(8), text(handler), new Uint8Array(12), handlerName),
      box(
        "minf",
        ...minfExtra,
        box(
          "stbl",
          box("stsd", full(), uint(formats.length), ...formats),
          compact === undefined
            ? box("stsz", full(), uint(fixed), uint(sizes.length), ...(fixed ? [] : [sizeData]))
            : box("stz2", full(), uint(0, 3), uint(compact, 1), uint(sizes.length), sizeData),
          box(
            co64 ? "co64" : "stco",
            full(),
            uint(offsets.length),
            ...offsets.map((offset) => uint(offset, co64 ? 8 : 4)),
          ),
          box(
            "stsc",
            full(),
            uint(mapping.length),
            ...mapping.map((entry) => join(...entry.map((value) => uint(value)))),
          ),
          ...tableExtra,
        ),
      ),
    ),
    ...extra,
  );
}
function staticFile(format = "mebx", options: TrackOptions = {}, after = false) {
  const media = join(text("VIDEO"), GPS, text("AUDIO"));
  const build = (base: number) =>
    movie(
      track(1, { sizes: [5], offsets: [base] }),
      track(2, {
        handler: "meta",
        formats: [sample(format)],
        sizes: [GPS.length],
        offsets: [base + 5],
        ...options,
      }),
      track(3, {
        handler: "soun",
        formats: [sample("mp4a")],
        sizes: [5],
        offsets: [base + 5 + GPS.length],
      }),
    );
  const moov = build(0);
  const base = after ? 8 : moov.length + 8;
  return {
    bytes: after ? join(box("mdat", media), build(base)) : join(build(base), box("mdat", media)),
    base,
    video: track(1, { sizes: [5], offsets: [base] }),
    audio: track(3, {
      handler: "soun",
      formats: [sample("mp4a")],
      sizes: [5],
      offsets: [base + 5 + GPS.length],
    }),
  };
}
function iloc(
  offset: number,
  length: number,
  version = 0,
  method = 0,
  reference = 0,
  width = 4,
  indexWidth = 0,
) {
  return box(
    "iloc",
    full(0, version),
    uint(width * 16 + width, 1),
    uint(width * 16 + indexWidth, 1),
    uint(1, version < 2 ? 2 : 4),
    uint(1, version < 2 ? 2 : 4),
    ...(version === 0 ? [] : [uint(method, 2)]),
    uint(reference, 2),
    uint(0, width),
    uint(1, 2),
    uint(0, version === 0 ? 0 : indexWidth),
    uint(offset, width),
    uint(length, width),
  );
}
function tfhd(id: number, flags: number, ...values: Uint8Array[]) {
  return box("tfhd", full(flags), uint(id), ...values);
}
function trun(count: number, flags: number, ...values: Uint8Array[]) {
  return box("trun", full(flags), uint(count), ...values);
}
function fragmented(mode: "moof" | "explicit" | "implicit" | "negative" | "trex" = "moof") {
  const init = movie(
    track(1),
    track(2, { handler: "meta", formats: [sample("mebx")] }),
    box("mvex", box("trex", full(), uint(2), uint(1), uint(1), uint(GPS.length), uint(0))),
  );
  const build = (base: number) =>
    box(
      "moof",
      box("mfhd", full(), uint(1)),
      box(
        "traf",
        tfhd(1, mode === "implicit" ? 0 : 0x020000),
        trun(1, 0x201, uint(base - init.length), uint(5)),
      ),
      box(
        "traf",
        tfhd(
          2,
          mode === "explicit" || mode === "negative"
            ? 1 | 16
            : mode === "implicit"
              ? 16
              : mode === "trex"
                ? 0x020000
                : 0x020000 | 16,
          ...(mode === "explicit"
            ? [uint(base + 5, 8)]
            : mode === "negative"
              ? [uint(base + 5 + GPS.length, 8)]
              : []),
          ...(mode === "trex" ? [] : [uint(GPS.length)]),
        ),
        trun(
          1,
          mode === "implicit" || mode === "explicit" ? 0 : 1,
          ...(mode === "implicit" || mode === "explicit"
            ? []
            : [uint(mode === "negative" ? 0x100000000 - GPS.length : base + 5 - init.length)]),
        ),
        box("Exif", exifGps(false)),
      ),
    );
  const base = init.length + build(0).length + 8;
  return { bytes: join(init, build(base), box("mdat", text("VIDEO"), GPS)), base };
}

describe("video allow-list privacy rebuild", () => {
  it("zeros every unreferenced static mdat byte across gaps and multiple payloads", () => {
    const first = box("mdat", GPS, text("VIDEO"), GPS, text("AUDIO"), GPS);
    const second = box("mdat", GPS, text("MORE"), GPS);
    const firstVideo = 8 + GPS.length;
    const secondVideo = first.length + 8 + GPS.length;
    const bytes = join(
      first,
      second,
      box("mdat", GPS),
      movie(
        track(1, {
          sizes: [4, 2, 3],
          offsets: [secondVideo, firstVideo, firstVideo + 2],
          co64: true,
        }),
        track(2, {
          handler: "soun",
          formats: [sample("mp4a")],
          sizes: [5],
          offsets: [firstVideo + 5 + GPS.length],
        }),
        track(3, { handler: "meta", formats: [sample("mebx")], sizes: [GPS.length], offsets: [8] }),
      ),
    );
    const zero = new Uint8Array(GPS.length);
    const expected = join(
      box("mdat", zero, text("VIDEO"), zero, text("AUDIO"), zero),
      box("mdat", zero, text("MORE"), zero),
      box("mdat", zero),
    );
    scrub(bytes, GPS);
    expect(bytes.subarray(0, expected.length)).toEqual(expected);
    const before = bytes.slice();
    expect(stripVideoLocation(bytes)).toEqual(before);
  });
  it("zeros fragment gaps alongside static samples and entirely unreferenced mdats", () => {
    const still = box("mdat", text("STILL"), GPS);
    const init = movie(
      track(1, { sizes: [5], offsets: [8] }),
      track(2, { handler: "soun", formats: [sample("mp4a")] }),
      track(3, { handler: "meta", formats: [sample("mebx")] }),
    );
    const build = (offset: number) =>
      box(
        "moof",
        box("traf", tfhd(1, 0x020010, uint(2)), trun(2, 1, uint(offset + GPS.length))),
        box("traf", tfhd(2, 0x020010, uint(5)), trun(1, 1, uint(offset + GPS.length * 2 + 4))),
        box("traf", tfhd(3, 0x020010, uint(GPS.length)), trun(1, 1, uint(offset + GPS.length + 4))),
      );
    const fragment = build(build(0).length + 8);
    const bytes = join(
      still,
      init,
      fragment,
      box("mdat", GPS, text("VID1"), GPS, text("AUDIO"), GPS),
      box("mdat", GPS),
    );
    scrub(bytes, GPS);
    const zero = new Uint8Array(GPS.length);
    expect(bytes.subarray(0, still.length)).toEqual(box("mdat", text("STILL"), zero));
    expect(bytes.subarray(still.length + init.length + fragment.length)).toEqual(
      join(box("mdat", zero, text("VID1"), zero, text("AUDIO"), zero), box("mdat", zero)),
    );
  });
  it.each([
    "alis",
    "url ",
    "urn ",
  ])("preserves self-contained %s references and clears trailing payload bytes", (type) => {
    for (const flags of [1, 3]) {
      const reference = box(type, full(flags), GPS, Uint8Array.of(0));
      const bytes = movie(
        track(1, { minfExtra: [box("dinf", box("dref", full(), uint(1), reference))] }),
      );
      scrub(bytes, GPS);
      expect(contains(bytes, box(type, full(flags), new Uint8Array(GPS.length + 1)))).toBe(true);
      const before = bytes.slice();
      expect(stripVideoLocation(bytes)).toEqual(before);
    }
  });
  it.each(["alis", "url ", "urn "])("refuses non-self-contained %s references", (type) => {
    for (const entry of [
      box(type, full(), text("file:///"), GPS),
      box(type, full(2), GPS),
      box(type, full(1, 1)),
      box(type, new Uint8Array(3)),
    ])
      refusesUnchanged(
        movie(track(1, { minfExtra: [box("dinf", box("dref", full(), uint(1), entry))] })),
      );
  });
  it("resolves huge defaulted fragment sample counts without iterating through samples", () => {
    const init = movie(
      track(1),
      box("mvex", box("trex", full(), uint(1), uint(1), uint(0), uint(0), uint(0))),
    );
    const runs = Array.from({ length: 64 }, () => trun(0xffffffff, 0));
    const bytes = join(
      box("mdat", GPS),
      init,
      box("moof", box("traf", tfhd(1, 1, uint(8, 8)), ...runs)),
    );
    scrub(bytes, GPS);
    expect(bytes.subarray(8, 8 + GPS.length)).toEqual(new Uint8Array(GPS.length));
  });
  it("bounds fragment per-sample tables even when sample sizes are defaulted", () => {
    const init = movie(track(1));
    for (const flags of [0x100, 0x200, 0x400, 0x800, 0xf00]) {
      const stride = flags === 0xf00 ? 16 : 4;
      const build = (run: Uint8Array) =>
        join(
          box("mdat", new Uint8Array(1)),
          init,
          box("moof", box("traf", tfhd(1, 1 | 16, uint(8, 8), uint(0)), run)),
        );
      refusesUnchanged(build(trun(2, flags, new Uint8Array(stride * 2 - 1))));
      refusesUnchanged(build(trun(0xffffffff, flags)));
      const valid = build(trun(2, flags, new Uint8Array(stride * 2)));
      const before = valid.slice();
      expect(stripVideoLocation(valid)).toEqual(before);
    }
  });
  it("accepts FFmpeg timecode entries and neutralises their optional reel name atom", () => {
    const prefix = join(
      uint(0),
      uint(1),
      uint(0),
      uint(0),
      uint(2500),
      uint(100),
      uint(25, 1),
      uint(0, 1),
    );
    const reelName = box("name", uint(GPS.length, 2), uint(0, 2), GPS);
    const entry = box("tmcd", prefix, reelName);
    const bytes = movie(track(1), track(2, { handler: "tmcd", formats: [entry] }));
    scrub(bytes, GPS);
    expect(
      contains(bytes, box("tmcd", prefix, box("free", new Uint8Array(reelName.length - 8)))),
    ).toBe(true);
    for (const tail of [new Uint8Array(), new Uint8Array(2)]) {
      const plain = movie(track(2, { handler: "tmcd", formats: [box("tmcd", prefix, tail)] }));
      const before = plain.slice();
      expect(stripVideoLocation(plain)).toEqual(before);
    }
    refusesUnchanged(movie(track(2, { formats: [box("tmcd", prefix, Uint8Array.of(0, 1))] })));
  });
  it("zeros handler names and visual compressor names while keeping their fixed fields", () => {
    for (const format of VIDEO) {
      const visual = new Uint8Array(78).fill(7);
      visual.fill(0, 42, 74);
      visual[42] = GPS.length;
      visual.set(GPS, 43);
      const bytes = movie(
        track(1, {
          handlerName: join(GPS, Uint8Array.of(0)),
          formats: [box(format, visual, avcCBox(), ...(format === "mp4v" ? [esdsBox(0x20)] : []))],
        }),
      );
      const before = bytes.slice();
      const handlerStart = Buffer.from(bytes).indexOf("hdlr") + 4;
      const visualStart = Buffer.from(bytes).indexOf(format) + 4;
      const expected = before.slice();
      expected.fill(0, handlerStart + 24, handlerStart + 24 + GPS.length + 1);
      expected.fill(0, visualStart + 42, visualStart + 74);
      scrub(bytes, GPS);
      expect(bytes).toEqual(expected);
      expect(stripVideoLocation(bytes)).toEqual(expected);
    }
    const truncatedHandler = movie(track(1));
    const handlerType = Buffer.from(truncatedHandler).indexOf("hdlr");
    // Preserve the atom extent but turn its reserved bytes into a sibling atom.
    new DataView(truncatedHandler.buffer).setUint32(handlerType - 4, 24);
    truncatedHandler.set(box("free"), handlerType + 20);
    refusesUnchanged(truncatedHandler);
  });
  it.each(["stbl", "traf"])("neutralises unknown sample grouping hints in %s", (parent) => {
    const groups = [
      box("sgpd", full(0, 1), text("gps "), uint(GPS.length), uint(1), GPS),
      box("sbgp", full(), text("gps "), uint(1), uint(1), uint(1)),
    ];
    const bytes =
      parent === "stbl"
        ? movie(track(1, { tableExtra: groups }))
        : join(movie(track(1)), box("moof", box("traf", tfhd(1, 0x010000), ...groups)));
    scrub(bytes, GPS, text("gps "));
    for (const group of groups)
      expect(contains(bytes, box("free", new Uint8Array(group.length - 8)))).toBe(true);
  });
  it("preserves all well-known sample grouping types", () => {
    // Each sgpd entry is exactly the size its grouping type defines (alst: no roll offsets).
    const entry: Record<string, number> = {
      roll: 2,
      prol: 2,
      "rap ": 1,
      sync: 1,
      tele: 1,
      alst: 4,
      tscl: 20,
      stsa: 0,
      "sap ": 1,
    };
    for (const group of Object.keys(entry)) {
      const size = entry[group] as number;
      const groups = [
        box(
          "sgpd",
          full(0, 1),
          text(group),
          uint(size),
          uint(1),
          // A zero default_length means each entry carries its own (here 0) length.
          size ? new Uint8Array(size).fill(group === "alst" ? 0 : 1) : uint(0),
        ),
        box("sbgp", full(), text(group), uint(1), uint(1), uint(1)),
      ];
      const bytes = join(
        movie(track(1, { tableExtra: groups })),
        box("moof", box("traf", tfhd(1, 0x010000), ...groups)),
      );
      const before = bytes.slice();
      expect(stripVideoLocation(bytes)).toEqual(before);
    }
  });
  it("removes every previous XMP namespace/prefix/encoding fixture", () => {
    for (const uri of [
      "http://ns.adobe.com/exif/1.0/",
      "http://ns.adobe.com/tiff/1.0/",
      "http://cipa.jp/exif/1.0/",
    ]) {
      for (const xml of [
        `<r xmlns:e="${uri}"><e:GPSIFDPointer>26</e:GPSIFDPointer></r>`,
        `<r xmlns:alias='${uri}' alias:GPSAltitude='120'/>`,
        `<GPSLatitude xmlns="${uri}">51,30N</GPSLatitude>`,
        `<gpsinfo xmlns="${uri.toUpperCase()}">26</gpsinfo>`,
      ]) {
        for (const packet of [text(xml), wideText(xml, false), wideText(xml, true)])
          scrub(movie(box("udta", xyz(), box("XMP_", packet))), packet, GPS);
      }
    }
    for (const name of ["GPSLatitude", "GPSLongitude", "GPSPosition", "GPSCoordinates"])
      for (const xml of [`<${name}>here</${name}>`, `<r custom:${name.toLowerCase()}='here'/>`])
        for (const packet of [text(xml), wideText(xml, false), wideText(xml, true)])
          scrub(movie(box("udta", box("XMP_", packet))), packet);
    for (const xml of [
      "<exif:GPSLatitude>51,30N</exif:GPSLatitude>",
      '<rdf:Description exif:GPSLongitude="0,7W"/>',
      "<tiff:GPSInfo>123</tiff:GPSInfo>",
      "<exif:GPSIFDPointer>123</exif:GPSIFDPointer>",
      "<tiff:GPSIFD>123</tiff:GPSIFD>",
      '<rdf:Description exif:GPSLatitude="51,30N"/>',
    ]) {
      for (const packet of [
        text(xml),
        ...[2, 4].flatMap((width) => [wideText(xml, false, width), wideText(xml, true, width)]),
      ]) {
        for (const bytes of [
          movie(box("udta", xyz(), box("XMP_", packet))),
          join(movie(box("udta", xyz())), box("uuid", XMP_UUID, packet)),
          join(movie(), box("XMP_", packet)),
        ])
          scrub(bytes, packet);
      }
    }
  });
  it("removes unknown leaves, binary GPS IFDs, DD/DDMM/DDMMSS text, and padded comments", () => {
    const payloads = [
      text('<r xmlns:e="http://cipa.jp/exif/1.0/" e:GPSAltitude="120"/>'),
      exifGps(false),
      exifGps(true),
      text("Recorded at +51.5074-000.1278/"),
      wideText("Recorded at -12+034+100/", false),
      wideText("Recorded at +12-034/", true),
      text("+5130.44-00007.67/"),
      text("+513026.4-0000740.2/"),
    ];
    for (const payload of payloads)
      for (const leaf of [
        movie(box("udta", box("abcd", payload))),
        movie(track(1, { extra: [box("abcd", payload)] })),
        box("trak", track(1, { extra: [box("abcd", payload)] }).subarray(8)),
        box("udta", box("abcd", payload)),
        box("meta", full(), box("abcd", payload)),
        box("ilst", box("abcd", payload)),
        box("xml ", full(), payload),
        box("uuid", new Uint8Array(16), payload),
      ])
        scrub(join(movie(box("udta", xyz())), leaf), payload, GPS);
    for (const type of ["desc", "name", "©cmt"])
      scrub(movie(box("udta", box(type, new Uint8Array(10), GPS, new Uint8Array(40)))), GPS);
    for (const bigEndian of [false, true]) {
      const gps = canonGpsIfd(bigEndian);
      scrub(
        movie(
          box("uuid", Buffer.from("85c0b687820f11e08111f4ce462b6a48", "hex"), box("CMT4", gps)),
        ),
        gps,
      );
    }
  });
  it("zero-fills all padding and vendor boxes, including free XMP GPS", () => {
    for (const type of ["free", "skip", "wide", "uuid"])
      for (const marker of ["GPS", "freeGPS", "<exif:GPSLatitude>+12-034/</exif:GPSLatitude>"]) {
        const bytes = box(type, text(marker));
        const beforeSize = bytes.slice(0, 4);
        scrub(bytes, text(marker));
        expect(bytes.slice(0, 4)).toEqual(beforeSize);
        expect(bytes.subarray(8).every((byte) => byte === 0)).toBe(true);
        expect(new TextDecoder().decode(bytes.subarray(4, 8))).toBe(
          type === "uuid" ? "free" : type,
        );
      }
  });
  it("removes ordinary titles, all Apple location keys, and both meta header forms", () => {
    for (const key of [
      KEY,
      ...["name", "accuracy.horizontal", "body", "role", "custom"].map(
        (suffix) => `com.apple.quicktime.location.${suffix}`,
      ),
    ])
      for (const payload of [text(key), wideText(key, false), wideText(key, true)])
        for (const flags of [new Uint8Array(), full()]) {
          const bytes = movie(
            box(
              "meta",
              flags,
              box("hdlr", new Uint8Array(24)),
              box("keys", payload),
              box("ilst", xyz()),
            ),
          );
          expect(readVideoMetadata(bytes).location).toBeDefined();
          scrub(bytes, payload, GPS);
          expect(readVideoMetadata(bytes)).toEqual(metadata);
        }
    scrub(movie(box("udta", box("name", text("+12-034 Remix")))), text("+12-034 Remix"));
    for (const bytes of [box("keys", text(KEY)), box("uuid", new Uint8Array(16), text(KEY))])
      scrub(bytes, text(KEY));
  });
  it("removes ordinary metadata too and keeps codec bitstreams opaque", () => {
    const opaque = join(text("<GPSLatitude>+51-000/</GPSLatitude>"), exifGps(false), text(KEY));
    const mdat = box("mdat", opaque, box("udta", xyz()), box("XMP_", text("exif:GPSLatitude")));
    const bytes = join(
      mdat,
      movie(
        track(1, { sizes: [mdat.length - 8], offsets: [8] }),
        box(
          "udta",
          box("abcd", exifGps(false, 0x010f), exifGps(true, 0x010f)),
          box(
            "XMP_",
            text('<r xmlns:e="http://ns.adobe.com/exif/1.0/"><e:Make>Camera</e:Make></r>'),
          ),
          box(
            "xml ",
            text('<custom:GPSOther xmlns:custom="https://example.org/">x</custom:GPSOther>'),
          ),
          box("abcd", Uint8Array.of(73)),
          box("abcd"),
          box("abcd", text("x".repeat(16_385))),
          new Uint8Array(12),
        ),
      ),
      box("uuid", XMP_UUID, text("<tiff:Make>Camera</tiff:Make>")),
      box("uuid", new Uint8Array(16), text("exif:GPSLatitude")),
      box("uuid", new Uint8Array(3)),
    );
    stripVideoLocation(bytes);
    expect(bytes.slice(0, mdat.length)).toEqual(mdat);
    expect(contains(bytes.subarray(mdat.length), text("Camera"))).toBe(false);
  });
  it.each([
    "mebx",
    "gpmd",
    "djmd",
    "rtmd",
    "gps ",
    "mett",
    "camm",
  ])("removes %s samples from mdat and preserves video/audio, including moov after mdat", (format) => {
    for (const after of [false, true]) {
      const { bytes, base, video, audio } = staticFile(format, {}, after);
      scrub(bytes, GPS);
      expect(contains(bytes, video)).toBe(true);
      expect(contains(bytes, audio)).toBe(true);
      expect(bytes.slice(base, base + 5)).toEqual(text("VIDEO"));
      expect(bytes.slice(base + 5, base + 5 + GPS.length)).toEqual(new Uint8Array(GPS.length));
      expect(bytes.slice(base + 5 + GPS.length, base + 10 + GPS.length)).toEqual(text("AUDIO"));
      expect(contains(bytes, text(format))).toBe(false);
      expect(stripVideoLocation(bytes)).toBe(bytes);
    }
  });
  it.each([
    "meta",
    "djmd",
    "rtmd",
    "gps ",
  ])("removes %s handlers carrying metadata formats", (handler) => {
    const { bytes } = staticFile("mebx", { handler });
    scrub(bytes, GPS);
  });
  it("removes a metadata-only track from a vide handler, and drops tref", () => {
    scrub(staticFile("mebx", { handler: "vide", formats: [sample("mebx")] }).bytes, GPS);
    const bytes = movie(track(1, { extra: [box("tref", box("cdsc", uint(2)))] }));
    scrub(bytes, text("cdsc"));
    expect(contains(bytes, text("tref"))).toBe(false);
  });
  it("preserves every allowed AV sample entry/config and scrubs arbitrary children and sinf", () => {
    // esds and dfLa are parsed, so they must describe an allowed stream for the entry's format.
    const makeConfigs = (format: string) => {
      const oti = format === "mp4v" ? 0x20 : 0x40;
      return [
        ..."avcC hvcC dvcC dvvC av1C vpcC esds dOps dfLa alac dac3 dec3 btrt pasp colr clap fiel gama chan mdcv clli CoLL SmDm"
          .split(" ")
          .map((type) =>
            type === "esds"
              ? esdsBox(oti)
              : type === "dfLa"
                ? dfLaBox()
                : type === "avcC"
                  ? avcCBox()
                  : box(type, CONFIG_PAYLOADS[type] as Uint8Array),
          ),
        box(
          "wave",
          box("frma", text("mp4a")),
          esdsBox(oti),
          box("enda", uint(1, 2)),
          box("\0\0\0\0"),
        ),
      ];
    };
    for (const format of [...VIDEO, ...AUDIO, "tmcd"]) {
      const configs = makeConfigs(format);
      const entry = sample(format, configs);
      const bytes = movie(track(1, { formats: [entry] }));
      const before = bytes.slice();
      expect(stripVideoLocation(bytes)).toEqual(before);
      const infected = movie(
        track(1, {
          formats: [
            sample(format, [
              ...configs,
              box("sinf", box("schi", box("uuid", GPS))),
              box("uuid", exifGps(false)),
            ]),
          ],
        }),
      );
      scrub(infected, GPS, exifGps(false));
      for (const config of configs) expect(contains(infected, config)).toBe(true);
    }
    for (const version of [1, 2]) {
      const bytes = movie(
        track(1, {
          handler: "soun",
          formats: [sample("mp4a", makeConfigs("mp4a"), version)],
          version: 1,
        }),
      );
      const before = bytes.slice();
      expect(stripVideoLocation(bytes)).toEqual(before);
    }
  });
  it("preserves the allowed structural boxes and drops misplaced ones", () => {
    // Retained leaf boxes need the exact payload their own fields define.
    const sizes: Record<string, number> = {
      ftyp: 8,
      styp: 8,
      mehd: 8,
      elst: 8,
      stts: 8,
      ctts: 8,
      stss: 8,
      stps: 8,
      sidx: 24,
      cslg: 24,
      tfra: 16,
      vmhd: 12,
      smhd: 8,
      mfro: 8,
      stsh: 8,
      saiz: 9,
      saio: 8,
      subs: 8,
      trep: 8,
      gmin: 16,
    };
    const leaf = (type: string) =>
      box(
        type,
        type in sizes ? new Uint8Array(sizes[type] as number) : uint(0),
        ...(["sbgp", "sgpd"].includes(type) ? [text("roll"), uint(0)] : []),
      );
    const bytes = join(
      leaf("ftyp"),
      leaf("styp"),
      movie(
        track(1, {
          extra: [box("edts", leaf("elst"))],
          tableExtra: "stts ctts cslg stss stps stsh sdtp sbgp sgpd saiz saio subs"
            .split(" ")
            .map(leaf),
        }),
        box("mvex", leaf("mehd"), leaf("trep")),
      ),
      box("mfra", leaf("tfra"), leaf("mfro")),
      leaf("sidx"),
    );
    const before = bytes.slice();
    expect(stripVideoLocation(bytes)).toEqual(before);
    scrub(movie(box("mdat", GPS), box("hdlr", GPS)), GPS);
    // All the minf alternatives, data references and gmhd children are retained.
    const structure = movie(
      track(1, {
        minfExtra: [
          ...["vmhd", "smhd", "nmhd"].map(leaf),
          box("gmhd", leaf("gmin"), leaf("tmcd")),
          box("dinf", box("dref", full(), uint(2), box("url ", full(1)), box("urn ", full(1)))),
        ],
      }),
    );
    const structureBefore = structure.slice();
    expect(stripVideoLocation(structure)).toEqual(structureBefore);
  });
  it.each([
    "moof",
    "explicit",
    "implicit",
    "negative",
    "trex",
  ] as const)("zeros removed fragment samples using %s offsets/defaults", (mode) => {
    const { bytes, base } = fragmented(mode);
    const trafStart = Buffer.from(bytes).indexOf("traf") - 4;
    const trafSize = new DataView(bytes.buffer).getUint32(trafStart);
    const videoFragment = bytes.slice(trafStart, trafStart + trafSize);
    scrub(bytes, GPS, exifGps(false));
    expect(contains(bytes, videoFragment)).toBe(true);
    expect(contains(bytes, track(1))).toBe(true);
    expect(bytes.slice(base, base + 5)).toEqual(text("VIDEO"));
    expect(bytes.slice(base + 5)).toEqual(new Uint8Array(GPS.length));
    expect(contains(bytes, text("Exif"))).toBe(false);
  });
  it("resolves multiple fragment runs, per-sample fields and defaults", () => {
    const init = movie(track(1), track(2, { handler: "meta", formats: [sample("mebx")] }));
    const build = (base: number) =>
      box(
        "moof",
        box(
          "traf",
          tfhd(2, 0x020000 | 2 | 8 | 32, uint(1), uint(1), uint(0)),
          trun(1, 0xf05, uint(base - init.length), uint(0), uint(1), uint(3), uint(0), uint(0)),
          trun(1, 0x200, uint(GPS.length - 3)),
        ),
      );
    const base = init.length + build(0).length + 8;
    scrub(join(init, build(base), box("mdat", GPS)), GPS);
  });
  it.each([0, 1, 2])("erases file-backed iloc v%s extents before dropping meta", (version) => {
    for (const width of [4, 8]) {
      const build = (offset: number) =>
        box(
          "meta",
          full(),
          iloc(offset, exifGps(false).length, version, 0, 0, width, version ? 2 : 0),
        );
      const base = build(0).length + 8;
      const bytes = join(build(base), box("mdat", exifGps(false)));
      scrub(bytes, exifGps(false));
      expect(bytes.slice(base)).toEqual(new Uint8Array(exifGps(false).length));
    }
  });
  it("finds meta inside removed containers and handles idat/item/external references", () => {
    const build = (base: number) => movie(box("udta", box("meta", full(), iloc(base, GPS.length))));
    const base = build(0).length + 8;
    scrub(join(build(base), box("mdat", GPS)), GPS);
    for (const [method, reference] of [
      [1, 0],
      [2, 0],
    ])
      scrub(box("meta", full(), iloc(999999, 10, 1, method, reference), box("idat", GPS)), GPS);
    // Zero-width base/offset/index and empty item tables are legal when not file-backed.
    stripVideoLocation(box("meta", full(), iloc(0, 0, 1, 1, 0, 0)));
    stripVideoLocation(box("meta", full(), box("iloc", full(), uint(0, 2), uint(0, 2))));
  });
  it("bounds iloc versions, widths, extents, integer precision and overlap with AV", () => {
    for (const bad of [
      iloc(0, 1, 3),
      iloc(0, 1, 1, 3),
      iloc(0, 1, 1, 0, 0, 9),
      iloc(999999, 10),
      iloc(0, 0),
      iloc(Number.MAX_SAFE_INTEGER, 1, 0, 0, 0, 8),
      iloc(0, 1).slice(0, -1),
      box("iloc", full(), uint(0, 2), uint(65535, 2)),
      join(iloc(0, 1), Uint8Array.of(1)),
    ]) {
      // Repair the leaf size for truncated/overlong cases so the field parser is exercised.
      new DataView(bad.buffer).setUint32(0, bad.length);
      refusesUnchanged(box("meta", full(), bad));
    }
    const { bytes, base } = staticFile();
    const meta = box("meta", full(), iloc(base, 1));
    refusesUnchanged(join(bytes, meta));
  });
  it("reads stsz fixed/variable sizes, stz2 4/8/16-bit sizes and co64 chunks", () => {
    for (const compact of [undefined, 4, 8, 16])
      for (const co64 of [false, true]) {
        const sizes = [2, 3, 4];
        const options: TrackOptions = {
          handler: "meta",
          formats: [sample("gpmd")],
          sizes,
          offsets: [8, 10, 13],
          mapping: [[1, 1, 1]],
          co64,
          ...(compact === undefined ? {} : { compact }),
        };
        const bytes = join(box("mdat", text("GPS123456")), movie(track(1, options)));
        scrub(bytes, text("GPS123456"));
        expect(bytes.slice(8, 17)).toEqual(new Uint8Array(9));
      }
    const bytes = join(
      box("mdat", GPS),
      movie(
        track(1, {
          handler: "meta",
          formats: [sample("gpmd")],
          sizes: [GPS.length],
          fixed: GPS.length,
          offsets: [8],
        }),
      ),
    );
    scrub(bytes, GPS);
  });
  it("resolves changing stsc mappings and accepts iPhone MOV orientation tracks", () => {
    const bytes = join(
      box("mdat", text("GPS123456")),
      movie(
        track(1, {
          handler: "meta",
          formats: [sample("gpmd")],
          sizes: [2, 3, 4],
          offsets: [8, 10],
          mapping: [
            [1, 1, 1],
            [2, 2, 1],
          ],
        }),
      ),
    );
    scrub(bytes, text("GPS123456"));
    const { bytes: mov, base, video, audio } = staticFile("mebx");
    // An orientation-only mebx sample is removed just like a GPS-bearing mebx sample.
    mov.fill(7, base + 5, base + 5 + GPS.length);
    stripVideoLocation(mov);
    expect(contains(mov, text("mebx"))).toBe(false);
    expect(mov.slice(base + 5, base + 5 + GPS.length)).toEqual(new Uint8Array(GPS.length));
    expect(contains(mov, video)).toBe(true);
    expect(contains(mov, audio)).toBe(true);
  });
  it("handles empty runs, discarded fragments, and item extents without damaging retained structure", () => {
    const init = movie(track(1));
    stripVideoLocation(join(init, box("moof", box("traf", tfhd(1, 0x010000), trun(0, 0)))));
    const build = (base: number) =>
      movie(
        track(1),
        box(
          "udta",
          box("moof", box("traf", tfhd(1, 1 | 16, uint(base, 8), uint(GPS.length)), trun(1, 0))),
        ),
      );
    const base = build(0).length + 8;
    scrub(join(build(base), box("mdat", GPS)), GPS);
    refusesUnchanged(join(box("ftyp", text("isom0000")), box("meta", full(), iloc(0, 1))));
    const removed = staticFile();
    scrub(join(removed.bytes, box("meta", full(), iloc(removed.base + 5, GPS.length))), GPS);
    const file = join(
      box("mdat", text("VIDEO"), GPS),
      movie(track(1, { sizes: [5], offsets: [8] })),
      box("meta", full(), iloc(13, GPS.length)),
    );
    scrub(file, GPS);
    expect(file.slice(8, 13)).toEqual(text("VIDEO"));
    const front = join(
      box("mdat", GPS, text("VIDEO")),
      movie(track(1, { sizes: [5], offsets: [8 + GPS.length] })),
      box("meta", full(), iloc(8, GPS.length)),
    );
    scrub(front, GPS);
    expect(front.slice(8 + GPS.length, 13 + GPS.length)).toEqual(text("VIDEO"));
  });
  it("finds item extents inside discarded metadata and protection containers", () => {
    for (const wrapper of ["meco", "sinf", "schi"]) {
      const build = (offset: number) => box(wrapper, box("meta", full(), iloc(offset, GPS.length)));
      const base = build(0).length + 8;
      scrub(join(build(base), box("mdat", GPS)), GPS);
    }
  });
  it("erases multiple item extents and scrubs unknown wave children", () => {
    const bytes = join(box("mdat", GPS), box("meta", full(), iloc(11, GPS.length - 3), iloc(8, 3)));
    scrub(bytes, GPS);
    expect(bytes.slice(8, 8 + GPS.length)).toEqual(new Uint8Array(GPS.length));
    const wave = movie(
      track(1, {
        formats: [
          sample("mp4a", [
            box(
              "wave",
              box("frma", text("mp4a")),
              esdsBox(0x40),
              box("sinf", box("schi", box("uuid", GPS))),
            ),
          ]),
        ],
      }),
    );
    scrub(wave, GPS);
    expect(contains(wave, box("frma", text("mp4a")))).toBe(true);
  });
  it("resolves moof-relative iloc offsets and explicit local/external item references", () => {
    const preface = movie();
    const build = (offset: number) => box("moof", box("meta", full(), iloc(offset, GPS.length)));
    const relative = build(0).length + 8;
    scrub(join(preface, build(relative), box("mdat", GPS)), GPS);
    for (const type of ["url ", "urn "]) {
      const refs = box("dinf", box("dref", full(), uint(1), box(type, full(1))));
      scrub(
        join(
          box("mdat", GPS),
          box("meta", full(), refs, iloc(8, GPS.length, 1, 0, 1), iloc(8, GPS.length, 1, 0, 1)),
        ),
        GPS,
      );
      scrub(
        box(
          "meta",
          full(),
          box("dinf", box("dref", full(), uint(1), box(type, full(), text("remote.mp4")))),
          iloc(999999, 10, 1, 0, 1),
          box("idat", GPS),
        ),
        GPS,
      );
    }
    refusesUnchanged(box("meta", full(), iloc(8, 1, 0, 0, 1)));
    refusesUnchanged(iloc(8, 1, 0, 0, 1));
    for (const [entry, reference] of [
      [box("url ", full(1)), 2],
      [box("abcd", full()), 1],
      [box("url ", full(0, 1)), 1],
    ] as const) {
      refusesUnchanged(
        box(
          "meta",
          full(),
          box("dinf", box("dref", full(), uint(1), entry)),
          iloc(8, 1, 0, 0, reference),
        ),
      );
    }
  });
  it("refuses retained fragment data whose implicit base would change after removal", () => {
    const init = movie(track(1), track(2, { handler: "meta", formats: [sample("mebx")] }));
    const build = (base: number, explicit: boolean) =>
      box(
        "moof",
        box("traf", tfhd(2, 1 | 16, uint(base, 8), uint(GPS.length)), trun(1, 0)),
        box(
          "traf",
          tfhd(
            1,
            explicit ? 1 | 16 : 16,
            ...(explicit ? [uint(base + GPS.length, 8)] : []),
            uint(5),
          ),
          trun(1, 0),
        ),
      );
    const base = init.length + build(0, false).length + 8;
    refusesUnchanged(join(init, build(base, false), box("mdat", GPS, text("VIDEO"))));
    const explicitBase = init.length + build(0, true).length + 8;
    const file = join(init, build(explicitBase, true), box("mdat", GPS, text("VIDEO")));
    scrub(file, GPS);
    expect(file.slice(-5)).toEqual(text("VIDEO"));
  });
  it("refuses corrupt chunk offsets, sizes and mappings without partial mutation", () => {
    for (const options of [
      { offsets: [0] },
      { offsets: [999999] },
      { offsets: [1], co64: true },
      { sizes: [1, 2] },
      { mapping: [[2, 1, 1]] },
      { mapping: [[1, 0, 1]] },
      { mapping: [[1, 1, 0]] },
      { mapping: [[1, 1, 2]] },
      { mapping: [] },
      { mapping: [[1, 2, 1]] },
      {
        mapping: [
          [1, 1, 1],
          [1, 1, 1],
        ],
      },
      { offsets: [] },
      { compact: 12 },
      { fixed: 999999 },
    ])
      refusesUnchanged(staticFile("mebx", options).bytes);
    const overlap = staticFile("mebx", { offsets: [8] }, true);
    refusesUnchanged(overlap.bytes);
    refusesUnchanged(movie(track(1), track(1)));
    refusesUnchanged(movie(track(0)));
    refusesUnchanged(movie(track(1, { version: 2 })));
    refusesUnchanged(movie(track(1, { formats: [sample("mp4a", [], 3)] })));
    refusesUnchanged(movie(box("trak", box("mdia"))));
  });
  it("refuses fragments whose references, defaults or bounds cannot be resolved", () => {
    const init = movie(track(1));
    for (const traf of [
      box("traf"),
      box("traf", tfhd(2, 0)),
      box("traf", tfhd(1, 0x4)),
      box("traf", tfhd(1, 2, uint(2))),
      box("traf", tfhd(1, 1, uint(Number.MAX_SAFE_INTEGER + 1, 8))),
      box("traf", tfhd(1, 0), trun(1, 0)),
      box("traf", tfhd(1, 0), trun(1, 0x200, uint(10))),
      box("traf", tfhd(1, 0x010000), trun(1, 0x200, uint(1))),
      box("traf", tfhd(1, 0), trun(0, 0x2)),
      box("traf", tfhd(1, 0), box("trun", full(0, 2), uint(0))),
      box("traf", box("tfhd", full(0, 1), uint(1))),
      box("traf", tfhd(1, 0), trun(999999, 0)),
    ])
      refusesUnchanged(join(init, box("moof", traf), box("mdat", GPS)));
    const badTrex = box("trex", full(), uint(1), uint(1), uint(1), uint(1), uint(0));
    refusesUnchanged(movie(track(1), box("mvex", badTrex, badTrex)));
    // A legal duration-is-empty fragment carries no sample ranges.
    stripVideoLocation(join(init, box("moof", box("traf", tfhd(1, 0x010000)))));
  });
  it("retains allowed fragment auxiliaries but neutralises Exif, senc and arbitrary children", () => {
    const init = movie(track(1));
    const kept = "tfdt sbgp sgpd saiz saio subs"
      .split(" ")
      .map((type) =>
        box(
          type,
          type === "tfdt" || type === "saio" || type === "subs"
            ? new Uint8Array(8)
            : type === "saiz"
              ? new Uint8Array(9)
              : uint(0),
          ...(["sbgp", "sgpd"].includes(type) ? [text("roll"), uint(0)] : []),
        ),
      );
    const bytes = join(
      init,
      box(
        "moof",
        box("traf", tfhd(1, 0x010000), ...kept, box("Exif", exifGps(true)), box("senc", GPS)),
      ),
    );
    scrub(bytes, GPS, exifGps(true));
    for (const value of kept) expect(contains(bytes, value)).toBe(true);
  });
  it("supports ArrayBuffer, byte subviews, extended/to-end sizes and zero padding", () => {
    const source = movie(box("udta", xyz(), new Uint8Array(4)));
    expect(readVideoMetadata(source)).toMatchObject(metadata);
    expect(readVideoMetadata(movie(track(1)))).toEqual(metadata);
    const buffer = source.buffer;
    expect(stripVideoLocation(buffer).buffer).toBe(buffer);
    const padded = join(Uint8Array.of(9), movie(box("udta", xyz())), Uint8Array.of(8));
    const subview = padded.subarray(1, -1);
    expect(stripVideoLocation(subview)).toBe(subview);
    expect(padded[0]).toBe(9);
    expect(padded.at(-1)).toBe(8);
    expect(readVideoMetadata(subview)).toEqual(metadata);
    const large = join(uint(1), text("uuid"), uint(16 + GPS.length, 8), GPS);
    scrub(large, GPS);
    const toEnd = join(uint(0), text("mdat"), GPS);
    expect(readVideoMetadata(toEnd)).toEqual({});
    expect(stripVideoLocation(toEnd)).toEqual(
      join(uint(0), text("mdat"), new Uint8Array(GPS.length)),
    );
    expect(stripVideoLocation(new Uint8Array())).toEqual(new Uint8Array());
  });
  it("rejects malformed structures, ambiguous zero terminators and unreadable WebM", () => {
    for (const tail of [xyz(), box("free"), Uint8Array.of(0, 0, 0, 1)])
      refusesUnchanged(movie(box("udta", new Uint8Array(4), tail)));
    for (const bad of [
      join(movie(), new Uint8Array(4)),
      movie(box("udta", xyz(), Uint8Array.of(0, 0, 0, 1))),
      movie(box("stsd", new Uint8Array(7))),
      box("stsd", full(), uint(1)),
      box("stsd", full(1), uint(0)),
      box("stsd", full(), uint(1), box("avc1", new Uint8Array(2))),
      Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0),
    ])
      refusesUnchanged(bad);
    const frees = new Uint8Array(100_001 * 8);
    for (let offset = 0; offset < frees.length; offset += 8) frees.set(box("free"), offset);
    for (const bytes of [frees, movie(frees)]) {
      expect(readVideoMetadata(bytes)).toEqual({});
      refusesUnchanged(bytes);
    }
    const bytes = join(movie(), box("mdat", frees, text("invalid boxes")));
    expect(stripVideoLocation(bytes)).toBe(bytes);
  });
  it("reads a file once and scrubs the same buffer during MP4/MOV upload preparation", async () => {
    for (const type of ["video/mp4", "video/quicktime"]) {
      const bytes = movie(box("udta", xyz()));
      const original = new Blob([bytes], { type });
      const read = vi.spyOn(original, "arrayBuffer").mockResolvedValue(bytes.buffer);
      const encoder: ImageEncoder = {
        dimensions: async () => ({ width: 1920, height: 1080 }),
        thumbnail: async () => new Blob(["thumbnail"], { type: "image/webp" }),
        stripLocation: async (blob) =>
          new Blob([stripVideoLocation(await blob.arrayBuffer())], { type }),
      };
      const prepared = await preparePhoto(
        "https://video.example/",
        { id: "clip", name: "Clip", original, stripLocation: true },
        encoder,
        metadata.created,
      );
      expect(read).toHaveBeenCalledOnce();
      expect(prepared.original.type).toBe(type);
      expect(readVideoMetadata(bytes)).toEqual(metadata);
      expect(readVideoMetadata(await prepared.original.arrayBuffer())).toEqual(metadata);
      expect(prepared.photo.exif.location).toBeUndefined();
      expect(prepared.photo.exif.dateTimeOriginal).toBe(metadata.created);
      expect(prepared.photo.durationSeconds).toBe(2.5);
    }
  });
});

describe("fail-closed video refusals", () => {
  const exif = text("Exif\0\0+51.5074-000.1278/");
  function jpegFile(format: string) {
    const frame = join(Uint8Array.of(0xff, 0xd8, 0xff, 0xe1), exif);
    const mdat = box("mdat", frame);
    return join(
      mdat,
      movie(track(1, { formats: [sample(format)], sizes: [frame.length], offsets: [8] })),
    );
  }
  it.each(JPEG)("refuses %s tracks, whose JPEG frames can carry EXIF GPS", (format) => {
    const bytes = jpegFile(format);
    const before = bytes.slice();
    expect(() => stripVideoLocation(bytes)).toThrow(VideoLocationError);
    expect(() => stripVideoLocation(bytes)).toThrow("still pictures");
    expect(bytes).toEqual(before);
  });
  it("refuses a JPEG video track through upload preparation instead of uploading its bytes", async () => {
    const original = new Blob([jpegFile("mjpa")], { type: "video/quicktime" });
    const encoder: ImageEncoder = {
      dimensions: async () => ({ width: 16, height: 16 }),
      thumbnail: async () => new Blob(["t"], { type: "image/webp" }),
      stripLocation: async (blob) => blob,
    };
    await expect(
      preparePhoto(
        "https://video.example/",
        { id: "clip", name: "Clip", original, stripLocation: true },
        encoder,
        metadata.created,
      ),
    ).rejects.toThrow(VideoLocationError);
  });
  it.each([
    ["samr", "soun", "audio"],
    [".mp3", "soun", "audio"],
    ["ac-4", "soun", "audio"],
    ["apac", "soun", "audio"],
    ["zzzz", "tmcd", "timecode"],
    ["tx3g", "text", "subtitle"],
    ["tx3g", "sbtl", "subtitle"],
    ["c608", "clcp", "subtitle"],
    ["zzzz", "hint", "kind"],
  ])("refuses a %s track with handler %s instead of silently deleting it", (format, handler, word) => {
    const { bytes } = staticFile("avc1", { handler, formats: [sample(format)] });
    const before = bytes.slice();
    expect(() => stripVideoLocation(bytes)).toThrow(VideoLocationError);
    expect(() => stripVideoLocation(bytes)).toThrow(word);
    expect(bytes).toEqual(before);
  });
  it("names the kind of track but never file contents", () => {
    const { bytes } = staticFile("avc1", { handler: "soun", formats: [sample("samr")] });
    try {
      stripVideoLocation(bytes);
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toContain("audio");
      expect((error as Error).message).not.toContain("samr");
      expect((error as Error).message).not.toContain("+51");
    }
  });
  it("refuses a video track that mixes a kept format with a metadata format", () => {
    const { bytes } = staticFile("mebx", { handler: "vide", formats: [sample(), sample("mebx")] });
    expect(() => stripVideoLocation(bytes)).toThrow(VideoLocationError);
  });
  it("never recommends turning the privacy option off", () => {
    const messages: string[] = [];
    for (const bytes of [
      box("moov", text("bad")),
      jpegFile("jpeg"),
      staticFile("avc1", { handler: "soun", formats: [sample("samr")] }).bytes,
    ]) {
      try {
        stripVideoLocation(bytes);
      } catch (error) {
        messages.push((error as Error).message);
      }
    }
    expect(messages).toHaveLength(3);
    for (const message of messages) expect(message).not.toMatch(/turn off|disable/iu);
  });
  it("zero-fills bytes after the fields that retained leaf boxes define", () => {
    const tail = text("+51.5074-000.1278/");
    const bytes = join(
      box("ftyp", text("isom0000"), tail.slice(0, 3)),
      box(
        "moov",
        box("mvhd", new Uint8Array(100), tail),
        track(1, { tableExtra: [box("stts", full(), uint(0), tail)] }),
      ),
    );
    const size = bytes.length;
    expect(contains(bytes, tail)).toBe(true);
    stripVideoLocation(bytes);
    expect(bytes.length).toBe(size);
    expect(contains(bytes, tail)).toBe(false);
    expect(contains(bytes, tail.slice(0, 3))).toBe(false);
    expect(contains(bytes, text("isom0000"))).toBe(true);
  });
  it("refuses retained leaf boxes shorter than their own fields", () => {
    refusesUnchanged(box("ftyp", text("isom")));
    refusesUnchanged(box("moov", box("mvhd", new Uint8Array(50))));
    refusesUnchanged(movie(track(1, { tableExtra: [box("cslg", new Uint8Array(20))] })));
    refusesUnchanged(box("mfra", box("tfra", Uint8Array.of(2, 0, 0, 0), new Uint8Array(12))));
    refusesUnchanged(box("mfra", box("tfra", full(), uint(1), uint(0), uint(1))));
    const colr = (...parts: Uint8Array[]) =>
      movie(track(1, { formats: [sample("avc1", [box("colr", ...parts)])] }));
    refusesUnchanged(colr(text("nclx"), new Uint8Array(3)));
    refusesUnchanged(colr(text("rICC"), uint(500), new Uint8Array(8)));
    // A colour box of another kind stays whole.
    const other = colr(text("abcd"), Uint8Array.of(1, 2));
    const before = other.slice();
    expect(stripVideoLocation(other)).toEqual(before);
  });
});

describe("sdtp and the timecode media information keep only their fields (sst-8edd)", () => {
  const tail = new Uint8Array(5).fill(0xcd);
  const filled = (length: number, value = 0xab) => new Uint8Array(length).fill(value);
  const Font = text("Helvetica Secret");
  const sdtpFile = (sdtp: Uint8Array) => {
    const build = (base: number) =>
      movie(track(1, { sizes: [2, 3], offsets: [base, base + 2], tableExtra: [sdtp] }));
    const base = build(0).length + 8;
    return join(build(base), box("mdat", text("VIDEO")));
  };
  it("keeps one flags byte per sample and zeroes what follows", () => {
    const bytes = sdtpFile(box("sdtp", full(), Uint8Array.of(0x10, 0x20), GPS));
    const flags = Buffer.from(bytes).indexOf("sdtp") + 4;
    scrub(bytes, GPS);
    expect([...bytes.slice(flags, flags + 6)]).toEqual([0, 0, 0, 0, 0x10, 0x20]);
    expect(bytes.slice(flags + 6, flags + 6 + GPS.length).every((byte) => byte === 0)).toBe(true);
  });
  it("keeps an exact sdtp, and one shorter than its samples, unchanged; refuses a truncated one", () => {
    for (const flags of [Uint8Array.of(0x10, 0x20), Uint8Array.of(0x10)]) {
      const bytes = sdtpFile(box("sdtp", full(), flags));
      const before = bytes.slice();
      expect(stripVideoLocation(bytes)).toEqual(before);
    }
    refusesUnchanged(sdtpFile(box("sdtp", Uint8Array.of(0, 0))));
  });
  const timecode = (...children: Uint8Array[]) =>
    movie(track(1, { minfExtra: [box("gmhd", box("gmin", new Uint8Array(16)), ...children)] }));
  // FullBox header, font, face, size, reserved, text and background colours; then the name.
  const style = join(full(), uint(0, 2), uint(1, 2), uint(12, 2), uint(0, 2), filled(12, 0x7f));
  it("zeroes the tcmi font name and anything after it, keeping the text style", () => {
    const tcmi = box("tcmi", style, uint(Font.length, 1), Font);
    const bytes = timecode(box("tmcd", tcmi, tail));
    const start = Buffer.from(bytes).indexOf("tcmi") - 4;
    const before = bytes.slice();
    scrub(bytes, Font);
    const expected = before.slice();
    expected.fill(0, start + 32, start + tcmi.length + tail.length);
    expect(bytes).toEqual(expected);
  });
  it.each([
    ["a short tcmi", box("tcmi", style)],
    ["another box", box("abcd", Font)],
    ["loose bytes", Font],
  ])("zeroes a timecode media information holding %s whole", (_name, payload) => {
    const bytes = timecode(box("tmcd", payload));
    const start = Buffer.from(bytes).lastIndexOf("tmcd") + 4;
    scrub(bytes, payload.subarray(payload.length - 4));
    expect(bytes.slice(start, start + payload.length).every((byte) => byte === 0)).toBe(true);
  });
});

describe("retained leaf boxes keep exactly their defined fields", () => {
  const tail = new Uint8Array(5).fill(0xcd);
  const filled = (length: number) => new Uint8Array(length).fill(0xab);
  /** A tagless ICC header with its date, device, creator, ID and reserved fields already zero. */
  const iccProfile = () => {
    const profile = join(uint(132), filled(124), uint(0));
    profile.fill(0, 24, 36);
    profile.fill(0, 48, 56);
    profile.fill(0, 80, 128);
    return profile;
  };
  const versioned = (version: number, length: number) =>
    join(Uint8Array.of(version), filled(length - 1));
  const counted = (version: number, count: number, each: number, base = 8) =>
    join(Uint8Array.of(version, 0, 0, 0), uint(count), filled(base - 8 + count * each));
  // [name, file builder, type, defined payload length]; every payload is non-zero so that
  // zeroing too much would be seen as well as zeroing too little.
  const cases: [string, (tail: Uint8Array) => Uint8Array<ArrayBuffer>, string, number][] = [
    ["ftyp", (t) => box("ftyp", text("isom0000"), filled(8), t.slice(0, 3)), "ftyp", 16],
    ["styp", (t) => box("styp", text("msdh0000"), filled(4), t.slice(0, 1)), "styp", 12],
    ...[0, 1].flatMap((v): typeof cases => [
      [
        `mvhd v${v}`,
        (t) => box("moov", box("mvhd", versioned(v, v ? 112 : 100), t)),
        "mvhd",
        v ? 112 : 100,
      ],
      [
        `mehd v${v}`,
        (t) => box("moov", box("mvex", box("mehd", versioned(v, v ? 12 : 8), t))),
        "mehd",
        v ? 12 : 8,
      ],
      [`tkhd v${v}`, (t) => movie(track(1, { version: v, tkhdTail: t })), "tkhd", v ? 96 : 84],
      [`mdhd v${v}`, (t) => movie(track(1, { mdhdVersion: v, mdhdTail: t })), "mdhd", v ? 36 : 24],
      [
        `elst v${v}`,
        (t) =>
          movie(track(1, { extra: [box("edts", box("elst", counted(v, 2, v ? 20 : 12), t))] })),
        "elst",
        8 + 2 * (v ? 20 : 12),
      ],
      [
        `sidx v${v}`,
        (t) => box("sidx", versioned(v, (v ? 32 : 24) - 2), uint(2, 2), filled(24), t),
        "sidx",
        (v ? 32 : 24) + 24,
      ],
    ]),
    ["mfhd", (t) => box("moof", box("mfhd", filled(8), t)), "mfhd", 8],
    ["mfro", (t) => box("mfra", box("mfro", filled(8), t)), "mfro", 8],
    ["vmhd", (t) => movie(track(1, { minfExtra: [box("vmhd", filled(12), t)] })), "vmhd", 12],
    ["smhd", (t) => movie(track(1, { minfExtra: [box("smhd", filled(8), t)] })), "smhd", 8],
    ...(["stts", "ctts"] as const).map((type): (typeof cases)[number] => [
      type,
      (t) => movie(track(1, { tableExtra: [box(type, counted(0, 3, 8), t)] })),
      type,
      8 + 3 * 8,
    ]),
    ...(["stss", "stps"] as const).map((type): (typeof cases)[number] => [
      type,
      (t) => movie(track(1, { tableExtra: [box(type, counted(0, 3, 4), t)] })),
      type,
      8 + 3 * 4,
    ]),
    // sst-vp5y: composition shift, fragment random access and colour boxes are trimmed too.
    ...[0, 1].flatMap((v): typeof cases => [
      [
        `cslg v${v}`,
        (t) => movie(track(1, { tableExtra: [box("cslg", versioned(v, v ? 44 : 24), t)] })),
        "cslg",
        v ? 44 : 24,
      ],
      [
        // Two entries with 2-, 3- and 4-byte traf, trun and sample numbers (sizes 1, 2, 3).
        `tfra v${v}`,
        (t) =>
          box(
            "mfra",
            box(
              "tfra",
              Uint8Array.of(v, 0, 0, 0),
              filled(4),
              uint(0b01_10_11),
              uint(2),
              filled(2 * ((v ? 16 : 8) + 2 + 3 + 4)),
              t,
            ),
          ),
        "tfra",
        16 + 2 * ((v ? 16 : 8) + 2 + 3 + 4),
      ],
    ]),
    ...(
      [
        ["nclx", 7],
        ["nclc", 6],
      ] as const
    ).map(([kind, fields]): (typeof cases)[number] => [
      `colr ${kind}`,
      (t) =>
        movie(
          track(1, { formats: [sample("avc1", [box("colr", text(kind), filled(fields), t)])] }),
        ),
      "colr",
      4 + fields,
    ]),
    [
      "colr ICC profile",
      (t) =>
        movie(
          track(1, {
            formats: [sample("avc1", [box("colr", text("prof"), iccProfile(), t)])],
          }),
        ),
      "colr",
      4 + 132,
    ],
  ];
  it.each(
    cases,
  )("%s: real fields survive, only the tail is zeroed", (_name, build, type, defined) => {
    const bytes = build(tail);
    const before = bytes.slice();
    const start = Buffer.from(bytes).indexOf(type) + 4;
    // The box tail really is in the file and is exactly what follows the defined fields.
    expect(
      bytes.slice(
        start + defined,
        start + defined + (type === "ftyp" ? 3 : type === "styp" ? 1 : 5),
      ),
    ).toEqual(tail.slice(0, type === "ftyp" ? 3 : type === "styp" ? 1 : 5));
    stripVideoLocation(bytes);
    expect(bytes.length).toBe(before.length);
    const tailLength = type === "ftyp" ? 3 : type === "styp" ? 1 : 5;
    expect(bytes.slice(start, start + defined)).toEqual(before.slice(start, start + defined));
    expect(bytes.slice(start + defined, start + defined + tailLength)).toEqual(
      new Uint8Array(tailLength),
    );
    // Nothing outside the tail changed.
    for (let index = 0; index < bytes.length; index++)
      if (index < start + defined || index >= start + defined + tailLength)
        expect(bytes[index]).toBe(before[index]);
  });
});

describe("elementary stream and FLAC checks", () => {
  const mp4vTrack = (...children: Uint8Array[]) =>
    movie(track(1, { formats: [box("mp4v", new Uint8Array(78), ...children)] }));
  it.each([
    0x20, 0x60, 0x65, 0x6a,
  ])("keeps an mp4v track with MPEG video object type %s (decimal)", (oti) => {
    const bytes = mp4vTrack(esdsBox(oti));
    const before = bytes.slice();
    expect(stripVideoLocation(bytes)).toEqual(before);
  });
  it.each([
    [0x6c, "JPEG"],
    [0x6d, "PNG"],
    [0x6e, "JPEG 2000"],
    [0x21, "AVC"],
    [0x40, "AAC"],
    [0x00, "forbidden"],
    [0xff, "no type"],
  ])("refuses an mp4v track whose esds says object type %s (decimal) (%s), even with EXIF GPS in its frame", (oti) => {
    const frame = join(Uint8Array.of(0xff, 0xd8, 0xff, 0xe1), text("Exif\0\0+51.5074-000.1278/"));
    const bytes = join(
      box("mdat", frame),
      movie(
        track(1, {
          formats: [box("mp4v", new Uint8Array(78), esdsBox(oti))],
          sizes: [frame.length],
          offsets: [8],
        }),
      ),
    );
    const before = bytes.slice();
    expect(() => stripVideoLocation(bytes)).toThrow(VideoLocationError);
    expect(() => stripVideoLocation(bytes)).toThrow("real format");
    expect(bytes).toEqual(before);
  });
  it("fails closed on a missing, truncated or malformed esds", () => {
    const entry = (...children: Uint8Array[]) => mp4vTrack(...children);
    refusesUnchanged(entry());
    refusesUnchanged(entry(box("esds", uint(0), Uint8Array.of(9, 9, 9))));
    refusesUnchanged(entry(box("esds", uint(1), Uint8Array.of(3, 0, 0, 0, 0))));
    // A descriptor longer than its box, a five-byte length, a short DecoderConfigDescriptor,
    // and an ES descriptor with no DecoderConfigDescriptor at all.
    refusesUnchanged(entry(box("esds", full(), Uint8Array.of(3, 40, 0, 1, 0))));
    refusesUnchanged(entry(box("esds", full(), Uint8Array.of(3, 0x80, 0x80, 0x80, 0x80, 1))));
    refusesUnchanged(
      entry(box("esds", full(), Uint8Array.of(3, 10, 0, 1, 0, 4, 5, 0x20, 0x11, 0, 0, 0))),
    );
    refusesUnchanged(entry(box("esds", full(), Uint8Array.of(3, 3, 0, 1, 0))));
    refusesUnchanged(entry(box("esds", full(), Uint8Array.of(5, 3, 0, 1, 0))));
    expect(() => stripVideoLocation(entry(esdsBox(0x20), box("wave", esdsBox(0x6c))))).toThrow(
      "real format",
    );
  });
  it("reads single-byte descriptor lengths and the optional ES descriptor fields", () => {
    const config = Uint8Array.of(4, 13, 0x20, 0x11, ...new Uint8Array(11));
    const plain = box("esds", full(), Uint8Array.of(3, 3 + config.length, 0, 1, 0), config);
    const withFields = box(
      "esds",
      full(),
      Uint8Array.of(3, 3 + 2 + 3 + 2 + config.length, 0, 1, 0xe0, 0, 7, 2, 65, 66, 0, 9),
      config,
    );
    for (const esds of [plain, withFields]) {
      const bytes = mp4vTrack(esds);
      const expected = bytes.slice();
      // sst-vp5y: the ES descriptor's URL string ("AB") is free text, so it is zero-filled.
      if (esds === withFields) {
        const url = Buffer.from(expected).indexOf(Buffer.from([2, 65, 66])) + 1;
        expected.fill(0, url, url + 2);
      }
      expect(stripVideoLocation(bytes)).toEqual(expected);
    }
  });
  it("refuses an esds with a second DecoderConfigDescriptor, whatever its object type (sst-vp5y)", () => {
    const decoder = (oti: number) => descriptor(0x04, Uint8Array.of(oti, 0x11), new Uint8Array(11));
    for (const second of [0x20, 0x6c]) {
      const es = descriptor(0x03, uint(1, 2), uint(0, 1), decoder(0x20), decoder(second));
      refusesUnchanged(mp4vTrack(box("esds", full(), es)));
    }
  });
  it("finds the decoder configuration after another ES descriptor", () => {
    const slConfig = descriptor(0x06, Uint8Array.of(2));
    const decoder = descriptor(0x04, Uint8Array.of(0x20, 0x11), new Uint8Array(11));
    const es = descriptor(0x03, uint(1, 2), uint(0, 1), slConfig, decoder);
    const bytes = mp4vTrack(box("esds", full(), es));
    const before = bytes.slice();
    expect(stripVideoLocation(bytes)).toEqual(before);
  });
  it.each([
    [0x40, true],
    [0x69, true],
    [0x6b, true],
    [0x20, false],
    [0x6c, false],
    [0xa5, false],
    [0xdd, false],
  ])("mp4a with esds object type %s (decimal) is kept: %s", (oti, kept) => {
    const bytes = movie(
      track(1, { handler: "soun", formats: [box("mp4a", new Uint8Array(28), esdsBox(oti))] }),
    );
    if (kept) expect(stripVideoLocation(bytes)).toBeDefined();
    else expect(() => stripVideoLocation(bytes)).toThrow("real format");
    refusesUnchanged(
      movie(track(1, { handler: "soun", formats: [box("mp4a", new Uint8Array(28))] })),
    );
  });
  it("keeps a FLAC track whose dfLa holds only STREAMINFO", () => {
    const bytes = movie(track(1, { handler: "soun", formats: [sample("fLaC")] }));
    const before = bytes.slice();
    expect(stripVideoLocation(bytes)).toEqual(before);
  });
  it.each([
    ["Vorbis comment", { type: 4, data: text("LOCATION=+51.5074-000.1278/") }],
    ["picture", { type: 6, data: join(text("image/jpeg"), text("Exif\0\0+51.5074-000.1278/")) }],
    ["padding", { type: 1, data: new Uint8Array(8) }],
  ])("refuses a FLAC track whose dfLa also holds a %s block", (_name, block) => {
    const bytes = movie(track(1, { handler: "soun", formats: [sample("fLaC", [dfLaBox(block)])] }));
    const before = bytes.slice();
    expect(() => stripVideoLocation(bytes)).toThrow("tags or pictures");
    expect(bytes).toEqual(before);
  });
  it("fails closed on a FLAC entry with no usable dfLa", () => {
    const entry = (...children: Uint8Array[]) =>
      movie(track(1, { handler: "soun", formats: [box("fLaC", new Uint8Array(28), ...children)] }));
    refusesUnchanged(entry());
    refusesUnchanged(entry(box("dfLa", full(), Uint8Array.of(0x80, 0, 0, 5, 1, 2, 3, 4, 5))));
    // STREAMINFO not flagged as last, with nothing after it.
    expect(() =>
      stripVideoLocation(
        entry(box("dfLa", full(), Uint8Array.of(0, 0, 0, 34), new Uint8Array(34))),
      ),
    ).toThrow("tags or pictures");
  });
});

describe("track decisions for empty and mislabelled tracks", () => {
  it("refuses a track whose stsd has no entries instead of keeping it", () => {
    const bytes = movie(track(1, { formats: [] }));
    const before = bytes.slice();
    expect(() => stripVideoLocation(bytes)).toThrow("no sample description");
    expect(bytes).toEqual(before);
  });
  it.each([
    "avc1",
    "mp4a",
    "tx3g",
  ])("refuses a metadata-handler track with a %s sample entry rather than deleting it", (format) => {
    const { bytes } = staticFile("mebx", { handler: "meta", formats: [sample(format)] });
    const before = bytes.slice();
    expect(() => stripVideoLocation(bytes)).toThrow(VideoLocationError);
    expect(bytes).toEqual(before);
  });
  it.each([
    "zzzz",
    "fdsc",
    "dbgi",
  ])("removes a metadata-handler track in the unlisted telemetry format %s", (format) => {
    scrub(staticFile("mebx", { handler: "meta", formats: [sample(format)] }).bytes, GPS);
  });
  it("still removes a metadata-handler track whose entries are all metadata formats", () => {
    scrub(
      staticFile("mebx", { handler: "meta", formats: [sample("mett"), sample("mebx")] }).bytes,
      GPS,
    );
  });
  it("gives a way forward that does not recommend the less private choice", () => {
    const { bytes } = staticFile("avc1", { handler: "soun", formats: [sample("apac")] });
    try {
      stripVideoLocation(bytes);
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toMatch(/export or convert/iu);
      expect(message).not.toMatch(/turn off|disable|remove location/iu);
    }
  });
});
