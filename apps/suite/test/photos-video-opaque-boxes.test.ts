// AUTHORED-BY Claude Opus 5.5
// sst-vp5y: the boxes the location stripper used to keep whole are now trimmed to their own
// fields (codec configuration records, sample groups and auxiliaries), or have their free text
// zero-filled (ICC profile text tags, esds descriptors), or refuse when malformed.
import { describe, expect, it } from "vitest";
import { stripVideoLocation, VideoLocationError } from "../src/apps/photos/lib/model";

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
  for (let index = width - 1, rest = value; index >= 0; index--, rest = Math.floor(rest / 256))
    bytes[index] = rest % 256;
  return bytes;
}
const box = (type: string, ...parts: Uint8Array[]) => {
  const payload = join(...parts);
  return join(uint(8 + payload.length), text(type), payload);
};
const full = (flags = 0, version = 0) => join(uint(version, 1), uint(flags, 3));
const filled = (length: number, value = 0xab) => new Uint8Array(length).fill(value);
const SECRET = text("+51.5074-000.1278/");

/** One track with no samples whose sample entry has `children`, plus `table` boxes in stbl. */
function movie(children: Uint8Array[], { format = "avc1", table = [] as Uint8Array[] } = {}) {
  const entry = box(format, new Uint8Array(format === "alac" ? 28 : 78), ...children);
  return box(
    "moov",
    box("mvhd", new Uint8Array(100)),
    box(
      "trak",
      box("tkhd", full(), new Uint8Array(8), uint(1), new Uint8Array(68)),
      box(
        "mdia",
        box("mdhd", new Uint8Array(24)),
        box("hdlr", new Uint8Array(8), text(format === "alac" ? "soun" : "vide"), filled(12, 0)),
        box(
          "minf",
          box(
            "stbl",
            box("stsd", full(), uint(1), entry),
            box("stsz", full(), uint(0), uint(0)),
            box("stco", full(), uint(0)),
            box("stsc", full(), uint(0)),
            ...table,
          ),
        ),
      ),
    ),
  );
}
const fragment = (...children: Uint8Array[]) =>
  join(
    movie([]),
    box(
      "moof",
      box("traf", box("tfhd", full(0x020000), uint(1)), box("tfdt", full(), uint(0)), ...children),
    ),
  );
function refusesUnchanged(bytes: Uint8Array<ArrayBuffer>) {
  const before = bytes.slice();
  expect(() => stripVideoLocation(bytes)).toThrow(VideoLocationError);
  expect(bytes).toEqual(before);
}
const at = (bytes: Uint8Array, needle: Uint8Array) =>
  Buffer.from(bytes).indexOf(Buffer.from(needle));
/**
 * The box `type`'s first `defined` payload bytes survive, the `tail` after them is zeroed, and
 * nothing else in the file changes.
 */
function trims(bytes: Uint8Array<ArrayBuffer>, type: string, defined: number, last = false) {
  const tail = 5;
  const before = bytes.slice();
  const start =
    (last ? Buffer.from(bytes).lastIndexOf(Buffer.from(text(type))) : at(bytes, text(type))) + 4;
  stripVideoLocation(bytes);
  const expected = before.slice();
  expected.fill(0, start + defined, start + defined + tail);
  expect(bytes).toEqual(expected);
}
const TAIL = filled(5, 0xcd);
/** Length-prefixed NAL units: 2-byte length, then a header byte and one payload byte. */
const nal = (header: number) => join(uint(2, 2), Uint8Array.of(header, 0x42));

describe("codec configuration records keep only their own fields", () => {
  const avc = (profile: number, ...more: Uint8Array[]) =>
    join(
      Uint8Array.of(1, profile, 0, 30, 0xff, 0xe1),
      nal(0x67),
      Uint8Array.of(1),
      nal(0x68),
      ...more,
    );
  const hevcArray = (type: number, header = type << 1) =>
    join(Uint8Array.of(0x80 | type), uint(1, 2), nal(header));
  const hevc = (...arrays: Uint8Array[]) =>
    join(Uint8Array.of(1), filled(21), uint(arrays.length, 1), ...arrays);
  const cases: [string, string, Uint8Array, number][] = [
    ["avcC (baseline)", "avcC", avc(66), 15],
    // High profiles add chroma/bit depth bytes and SPS extensions (NAL type 13).
    ["avcC (high)", "avcC", avc(100, filled(3, 0xfc), Uint8Array.of(1), nal(0x6d)), 23],
    // VPS, SPS, PPS and prefix/suffix SEI arrays are parameter data, kept as the codec needs it.
    ["hvcC", "hvcC", hevc(hevcArray(32), hevcArray(33), hevcArray(34), hevcArray(39)), 23 + 4 * 7],
    ["vpcC v1", "vpcC", join(full(0, 1), filled(6), uint(2, 2), filled(2)), 14],
    ["vpcC v0", "vpcC", join(full(), filled(4), uint(0, 2)), 10],
    ["dOps (family 0)", "dOps", join(Uint8Array.of(0, 2), filled(8), Uint8Array.of(0)), 11],
    [
      "dOps (family 1)",
      "dOps",
      join(Uint8Array.of(0, 2), filled(8), Uint8Array.of(1), filled(4)),
      15,
    ],
    // One independent substream with one dependent substream (chan_loc), then the JOC bytes.
    ["dec3", "dec3", join(uint(0, 2), Uint8Array.of(0, 0, 2, 0), filled(2)), 8],
    ["dac3", "dac3", filled(3), 3],
    ["chan", "chan", join(full(), filled(4), filled(4), uint(1), filled(20)), 36],
    ...(
      [
        ["btrt", 12],
        ["pasp", 8],
        ["clap", 32],
        ["fiel", 2],
        ["gama", 4],
        ["mdcv", 24],
        ["clli", 4],
        ["CoLL", 8],
        // r4 L3: a FullBox header, eight u16 and two u32 fields.
        ["SmDm", 28],
        ["dvcC", 24],
        ["dvvC", 24],
      ] as const
    ).map(([type, length]): [string, string, Uint8Array, number] => [
      type,
      type,
      filled(length),
      length,
    ]),
  ];
  it.each(cases)("%s: trailing bytes are zeroed", (_name, type, fields, defined) => {
    trims(movie([box(type, fields, TAIL)]), type, defined);
  });
  it("keeps a high-profile avcC without extensions, and refuses one with a short extension", () => {
    const plain = movie([box("avcC", avc(100))]);
    const before = plain.slice();
    expect(stripVideoLocation(plain)).toEqual(before);
    // Four or more bytes after the PPS are read as the extension; junk there refuses.
    refusesUnchanged(movie([box("avcC", avc(100), TAIL)]));
  });
  it("trims the ALAC config inside an alac entry, never the entry", () => {
    trims(movie([box("alac", full(), filled(24), TAIL)], { format: "alac" }), "alac", 28, true);
  });
  it("keeps AV1 config OBUs whole: sequence header and metadata, sized or to the end", () => {
    for (const obus of [
      new Uint8Array(),
      join(Uint8Array.of(0x0a, 2), filled(2)), // sized sequence header
      Uint8Array.of(0x2e, 0, 0x81, 0x00, 7), // metadata, extension byte, two-byte size 1
      join(Uint8Array.of(0x08), filled(3)), // no size field: runs to the end
    ]) {
      const bytes = movie([box("av1C", Uint8Array.of(0x81, 0, 0, 0), obus)]);
      const before = bytes.slice();
      expect(stripVideoLocation(bytes)).toEqual(before);
    }
  });
  it.each([
    [
      "an avcC SPS slot holding an SEI",
      box("avcC", Uint8Array.of(1, 66, 0, 30, 0xff, 0xe1), nal(0x06), Uint8Array.of(0)),
    ],
    ["an avcC version other than 1", box("avcC", Uint8Array.of(0, 66, 0, 30, 0xff, 0xe0, 0))],
    [
      "an avcC parameter set past its end",
      box("avcC", Uint8Array.of(1, 66, 0, 30, 0xff, 0xe1), uint(9, 2), Uint8Array.of(0x67)),
    ],
    [
      "an empty avcC parameter set",
      box("avcC", Uint8Array.of(1, 66, 0, 30, 0xff, 0xe1), uint(0, 2), Uint8Array.of(0)),
    ],
    [
      "an hvcC array of access unit delimiters",
      box(
        "hvcC",
        Uint8Array.of(1),
        filled(21),
        Uint8Array.of(1),
        Uint8Array.of(35),
        uint(1, 2),
        nal(35 << 1),
      ),
    ],
    [
      "an hvcC NAL unlike its array",
      box(
        "hvcC",
        Uint8Array.of(1),
        filled(21),
        Uint8Array.of(1),
        Uint8Array.of(33),
        uint(1, 2),
        nal(39 << 1),
      ),
    ],
    ["a short hvcC", box("hvcC", filled(10))],
    ["an av1C without its marker", box("av1C", Uint8Array.of(0x01, 0, 0, 0))],
    ["an av1C tile group OBU", box("av1C", Uint8Array.of(0x81, 0, 0, 0, 0x22, 0))],
    ["an av1C OBU past its end", box("av1C", Uint8Array.of(0x81, 0, 0, 0, 0x0a, 9))],
    [
      "an av1C OBU size over 8 bytes",
      box("av1C", Uint8Array.of(0x81, 0, 0, 0, 0x0a), filled(9, 0xff)),
    ],
    ["a vpcC version 2", box("vpcC", full(0, 2), filled(8))],
    ["a vpcC with more init data than bytes", box("vpcC", full(0, 1), filled(6), uint(9, 2))],
    ["a dOps version 1", box("dOps", Uint8Array.of(1, 2), filled(9))],
    [
      "a dOps mapping table past its end",
      box("dOps", Uint8Array.of(0, 6), filled(8), Uint8Array.of(1), filled(2)),
    ],
    ["a dec3 substream past its end", box("dec3", uint(1, 2), filled(3))],
    ["a short chan", box("chan", filled(8))],
    [
      "a chan with more descriptions than bytes",
      box("chan", full(), filled(8), uint(2), filled(20)),
    ],
    ["a short pasp", box("pasp", filled(4))],
  ])("refuses %s", (_name, config) => {
    refusesUnchanged(movie([config]));
  });
  it("refuses a short alac config", () => {
    refusesUnchanged(movie([box("alac", full(), filled(8))], { format: "alac" }));
  });
});

describe("ICC profiles keep their colour data and lose their free text", () => {
  /** A profile with the given tags; data follows the table in tag order. */
  function profile(tags: [string, Uint8Array][], gap = new Uint8Array()) {
    const table = 132 + tags.length * 12;
    let offset = table + gap.length;
    const entries = tags.map(([signature, data]) => {
      const entry = join(text(signature), uint(offset), uint(data.length));
      offset += data.length;
      return entry;
    });
    const header = filled(124, 0x11);
    const body = join(
      uint(offset),
      header,
      uint(tags.length),
      ...entries,
      gap,
      ...tags.map(([, data]) => data),
    );
    return body;
  }
  it("zeroes text tags, gaps and identifying header fields; keeps the table and colour tags", () => {
    const description = join(text("desc"), new Uint8Array(4), uint(SECRET.length), SECRET);
    const colour = join(text("XYZ "), new Uint8Array(4), filled(12, 0x22));
    const vendor = join(text("mmod"), filled(36, 0x33));
    const icc = profile(
      [
        ["desc", description],
        ["rXYZ", colour],
        ["mmod", vendor],
      ],
      text("GAP!"),
    );
    const bytes = movie([box("colr", text("prof"), icc, TAIL)]);
    const start = at(bytes, text("prof")) + 4;
    const before = bytes.slice();
    stripVideoLocation(bytes);
    const after = bytes.subarray(start, start + icc.length);
    // Size, version, class and the like stay; the creation date and time (r4 L4),
    // manufacturer, model, creator, ID and the reserved tail go.
    expect(after.subarray(0, 24)).toEqual(before.subarray(start, start + 24));
    expect(after.subarray(24, 36)).toEqual(new Uint8Array(12));
    expect(after.subarray(36, 48)).toEqual(before.subarray(start + 36, start + 48));
    expect(after.subarray(48, 56)).toEqual(new Uint8Array(8));
    expect(after.subarray(56, 80)).toEqual(before.subarray(start + 56, start + 80));
    expect(after.subarray(80, 128)).toEqual(new Uint8Array(48));
    // The tag table stays, so the profile still parses.
    expect(after.subarray(128, 132 + 36)).toEqual(before.subarray(start + 128, start + 132 + 36));
    expect(at(bytes, colour)).toBeGreaterThan(0);
    for (const gone of [SECRET, text("GAP!"), vendor, TAIL]) expect(at(bytes, gone)).toBe(-1);
    // Each zeroed tag keeps its type signature, then zeros (r4 L4).
    const table = 132 + 3 * 12 + 4; // after the table and the 4-byte gap
    expect(after.subarray(table, table + description.length)).toEqual(
      join(text("desc"), new Uint8Array(description.length - 4)),
    );
    const mmod = table + description.length + colour.length;
    expect(after.subarray(mmod, mmod + vendor.length)).toEqual(
      join(text("mmod"), new Uint8Array(vendor.length - 4)),
    );
  });
  it("zeroes a text tag shorter than its type header whole", () => {
    const icc = profile([["desc", Uint8Array.of(9, 9)]]);
    const bytes = movie([box("colr", text("prof"), icc)]);
    const start = at(bytes, text("prof")) + 4;
    stripVideoLocation(bytes);
    expect(bytes.subarray(start + 144, start + 146)).toEqual(new Uint8Array(2));
  });
  it("keeps data that a colour tag shares with a text tag, and an rICC profile too", () => {
    const shared = filled(20, 0x44);
    const icc = profile([["rTRC", shared]]);
    // gTRC points at the rTRC data, as profiles often do.
    const withAlias = join(
      uint(icc.length + 12),
      icc.subarray(4, 128),
      uint(2),
      icc.subarray(132, 144),
      join(text("gTRC"), icc.subarray(136, 144)),
      shared,
    );
    // Offsets moved by one table entry; rebuild them.
    new DataView(withAlias.buffer).setUint32(136, 156);
    new DataView(withAlias.buffer).setUint32(148, 156);
    const bytes = movie([box("colr", text("rICC"), withAlias)]);
    const before = bytes.slice();
    stripVideoLocation(bytes);
    const start = at(before, text("rICC")) + 4;
    expect(bytes.subarray(start + 128, start + withAlias.length)).toEqual(
      before.subarray(start + 128, start + withAlias.length),
    );
  });
  it("keeps a colour box too short to name its kind as it is", () => {
    const bytes = movie([box("colr", Uint8Array.of(1, 2))]);
    const before = bytes.slice();
    expect(stripVideoLocation(bytes)).toEqual(before);
  });
  it.each([
    ["shorter than a header", join(uint(100), filled(96))],
    ["with more tags than its table can hold", join(uint(132), filled(124), uint(1))],
    [
      "with a tag before the end of its table",
      join(uint(144), filled(124), uint(1), text("desc"), uint(4), uint(4)),
    ],
    [
      "with a tag past its end",
      join(uint(144), filled(124), uint(1), text("desc"), uint(144), uint(4)),
    ],
  ])("refuses a profile %s", (_name, icc) => {
    refusesUnchanged(movie([box("colr", text("prof"), icc)]));
  });
});

describe("esds keeps its decoder and sync-layer configuration only", () => {
  const descriptor = (tag: number, ...parts: Uint8Array[]) => {
    const body = join(...parts);
    return join(Uint8Array.of(tag, body.length), body);
  };
  it("zeroes the bodies of other ES descriptors and trims the box after the ES descriptor", () => {
    const decoder = descriptor(0x04, Uint8Array.of(0x20, 0x11), filled(11, 0));
    const sync = descriptor(0x06, Uint8Array.of(2));
    const language = descriptor(0x0a, SECRET);
    const es = descriptor(0x03, uint(1, 2), Uint8Array.of(0), decoder, language, sync);
    const bytes = movie([box("esds", full(), es, TAIL)], { format: "mp4v" });
    const before = bytes.slice();
    stripVideoLocation(bytes);
    expect(at(bytes, SECRET)).toBe(-1);
    expect(at(bytes, TAIL)).toBe(-1);
    expect(at(bytes, decoder)).toBeGreaterThan(0);
    expect(at(bytes, sync)).toBeGreaterThan(0);
    // The language descriptor keeps its tag and length, so the ES descriptor still parses.
    expect(
      at(bytes, join(Uint8Array.of(0x0a, SECRET.length), new Uint8Array(SECRET.length))),
    ).toBeGreaterThan(0);
    expect(bytes.length).toBe(before.length);
  });
});

describe("sample groups and auxiliaries keep only their entries", () => {
  it.each([
    ["sbgp v0", box("sbgp", full(), text("roll"), uint(2), filled(16), TAIL), 28],
    ["sbgp v1", box("sbgp", full(0, 1), text("roll"), filled(4), uint(1), filled(8), TAIL), 24],
    ["sgpd v0 roll", box("sgpd", full(), text("roll"), uint(2), filled(4), TAIL), 16],
    ["sgpd v2 sync", box("sgpd", full(0, 2), text("sync"), uint(1), uint(1), filled(1), TAIL), 17],
    [
      "sgpd v1 alst",
      box(
        "sgpd",
        full(0, 1),
        text("alst"),
        uint(12),
        uint(1),
        uint(1, 2),
        uint(0, 2),
        filled(4, 0),
        filled(4, 0),
        TAIL,
      ),
      28,
    ],
    [
      "sgpd v1 per-entry tscl",
      box("sgpd", full(0, 1), text("tscl"), uint(0), uint(1), uint(20), filled(20), TAIL),
      40,
    ],
    ["stsh", box("stsh", full(), uint(1), filled(8), TAIL), 16],
    ["saiz sized", box("saiz", full(1), filled(8), Uint8Array.of(0), uint(2), filled(2), TAIL), 19],
    ["saiz default size", box("saiz", full(), Uint8Array.of(8), uint(2), TAIL), 9],
    ["saio v0", box("saio", full(), uint(1), filled(4), TAIL), 12],
    ["saio v1 with type", box("saio", full(1, 1), filled(8), uint(1), filled(8), TAIL), 24],
    ["subs v0", box("subs", full(), uint(1), filled(4), uint(1, 2), filled(8), TAIL), 22],
    ["subs v1", box("subs", full(0, 1), uint(1), filled(4), uint(1, 2), filled(10), TAIL), 24],
  ])("%s", (_name, group, defined) => {
    const type = String.fromCharCode(...group.subarray(4, 8));
    trims(movie([], { table: [group] }), type, defined);
    // stsh is a static-table box only; the rest are allowed in fragments too.
    if (type !== "stsh") trims(fragment(group), type, defined);
  });
  it.each([
    [
      "an entry of the wrong size",
      box("sgpd", full(0, 1), text("roll"), uint(4), uint(1), filled(4)),
    ],
    [
      "a per-entry length of the wrong size",
      box("sgpd", full(0, 1), text("rap "), uint(0), uint(1), uint(2), filled(2)),
    ],
    ["version 3", box("sgpd", full(0, 3), text("roll"), uint(1), filled(2))],
    ["a version 0 alst", box("sgpd", full(), text("alst"), uint(1), filled(4))],
    [
      "an alst entry shorter than its header",
      box("sgpd", full(0, 1), text("alst"), uint(2), uint(1), filled(2)),
    ],
    [
      "an alst entry shorter than its roll offsets",
      box("sgpd", full(0, 1), text("alst"), uint(4), uint(1), uint(2, 2), uint(0, 2)),
    ],
  ])("neutralises an sgpd with %s", (_name, group) => {
    const bytes = movie([], { table: [group] });
    stripVideoLocation(bytes);
    expect(at(bytes, box("free", new Uint8Array(group.length - 8)))).toBeGreaterThan(0);
  });
  it.each([
    ["an sgpd with more entries than bytes", box("sgpd", full(), text("roll"), uint(9), filled(2))],
    [
      "an sgpd per-entry length past its end",
      box("sgpd", full(0, 1), text("roll"), uint(0), uint(1), uint(2)),
    ],
    ["an sbgp v2", box("sbgp", full(0, 2), text("roll"), uint(0))],
    ["an sbgp with more entries than bytes", box("sbgp", full(), text("roll"), uint(2), filled(8))],
    [
      "a saiz with more sizes than bytes",
      box("saiz", full(), Uint8Array.of(0), uint(4), filled(2)),
    ],
    ["a saio v2", box("saio", full(0, 2), uint(0))],
    ["a saio with more offsets than bytes", box("saio", full(), uint(2), filled(4))],
    ["a subs v2", box("subs", full(0, 2), uint(0))],
    [
      "a subs with more subsamples than bytes",
      box("subs", full(), uint(1), filled(4), uint(2, 2), filled(6)),
    ],
  ])("refuses %s", (_name, group) => {
    refusesUnchanged(movie([], { table: [group] }));
  });
});
