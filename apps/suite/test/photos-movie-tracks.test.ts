// AUTHORED-BY Claude Opus 5.6
// Phone videos with spatial audio, AMR sound, subtitles or chapters used to be refused when their
// location was removed. The sound stays as it is; subtitles and chapters stay when every byte was
// read and none tells a position, and otherwise go, which is said.
import { describe, expect, it } from "vitest";
import { leftOutText } from "../src/apps/photos/lib/model/location-copy";
import { tellsPosition, textTrackProblem } from "../src/apps/photos/lib/model/movie-text";
import {
  readMovie,
  readVideoMetadata,
  removeVideoLocation,
  VideoLocationError,
} from "../src/apps/photos/lib/model/mp4";
import { chaptersMov } from "./fixtures/photos-chapters-mov";

const text = (value: string) => new TextEncoder().encode(value);
const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
const zeros = (length: number) => new Uint8Array(length);
const uint = (value: number, width = 4) =>
  Uint8Array.from({ length: width }, (_, at) => Math.floor(value / 256 ** (width - 1 - at)) % 256);
const box = (type: string, ...parts: Uint8Array[]) => {
  const body = join(...parts);
  return join(
    uint(8 + body.length),
    Uint8Array.from(type, (c) => c.charCodeAt(0)),
    body,
  );
};
const holds = (bytes: Uint8Array, value: string) =>
  Buffer.from(bytes).includes(Buffer.from(value, "latin1"));

interface TrackSpec {
  handler: string;
  entry: Uint8Array;
  samples: Uint8Array[];
  extra?: Uint8Array[];
  media?: Uint8Array[];
  /** All samples have this size. */
  fixed?: number;
  /** 4-, 8- or 16-bit sample sizes. */
  compact?: number;
}
function sizes({ samples, fixed, compact }: TrackSpec) {
  if (fixed) return box("stsz", zeros(4), uint(fixed), uint(samples.length));
  if (compact) {
    const lengths = samples.map(({ length }) => length);
    const packed =
      compact === 4
        ? Uint8Array.from(
            { length: Math.ceil(lengths.length / 2) },
            (_, at) => ((lengths[at * 2] ?? 0) << 4) | (lengths[at * 2 + 1] ?? 0),
          )
        : join(...lengths.map((length) => uint(length, compact / 8)));
    return box("stz2", zeros(4), uint(0, 3), uint(compact, 1), uint(lengths.length), packed);
  }
  return box(
    "stsz",
    zeros(4),
    uint(0),
    uint(samples.length),
    ...samples.map(({ length }) => uint(length)),
  );
}
/** A movie with each track's samples in one chunk. */
function movie(specs: TrackSpec[], more: Uint8Array[] = []) {
  const media = join(...specs.flatMap(({ samples }) => samples));
  const build = (base: number) => {
    let at = base;
    return box(
      "moov",
      box("mvhd", zeros(100)),
      ...specs.map((spec, index) => {
        const offset = at;
        at += spec.samples.reduce((sum, { length }) => sum + length, 0);
        const count = spec.samples.length;
        return box(
          "trak",
          box("tkhd", zeros(12), uint(index + 1), zeros(68)),
          ...(spec.extra ?? []),
          box(
            "mdia",
            box("mdhd", zeros(24)),
            box("hdlr", zeros(8), text(spec.handler), zeros(12)),
            box(
              "minf",
              ...(spec.media ?? []),
              box(
                "stbl",
                box("stsd", zeros(4), uint(1), spec.entry),
                sizes(spec),
                box("stco", zeros(4), uint(count ? 1 : 0), ...(count ? [uint(offset)] : [])),
                box(
                  "stsc",
                  zeros(4),
                  uint(count ? 1 : 0),
                  ...(count ? [uint(1), uint(count), uint(1)] : []),
                ),
              ),
            ),
          ),
        );
      }),
      ...more,
    );
  };
  const moov = build(build(0).length + 8);
  return join(moov, box("mdat", media));
}
/** An AAC stream's description. */
const esds = () =>
  box("esds", zeros(4), Uint8Array.of(3, 18, 0, 1, 0, 4, 13, 0x40, 0x15), zeros(11));
const video = (extra: Uint8Array[] = []): TrackSpec => ({
  handler: "vide",
  entry: box("avc1", zeros(78)),
  samples: [text("PICTURES")],
  extra,
});
const sound = (entry: Uint8Array): TrackSpec => ({
  handler: "soun",
  entry,
  samples: [text("SOUND")],
});
const chap = (...ids: number[]) => box("tref", box("chap", ...ids.map((id) => uint(id))));
const said = (value: string, ...styles: Uint8Array[]) => {
  const bytes = text(value);
  return join(uint(bytes.length, 2), bytes, ...styles);
};
const tx3g = (font = "Serif") =>
  box("tx3g", zeros(38), box("ftab", uint(1, 2), uint(1, 2), uint(font.length, 1), text(font)));
const subtitles = (samples: Uint8Array[], entry = tx3g()): TrackSpec => ({
  handler: "sbtl",
  entry,
  samples,
});

describe("sound that phones record", () => {
  const dapa = (...parts: Uint8Array[]) => box("dapa", zeros(4), ...parts);
  const apac = (...boxes: Uint8Array[]) => box("apac", zeros(28), ...boxes);
  it.each([
    ["spatial audio", apac(dapa(Uint8Array.of(9, 0xb0, 7, 1, 2)), box("chan", zeros(16)))],
    [
      "spatial audio as QuickTime nests it",
      apac(box("wave", box("frma", text("apac")), dapa(uint(5)), box("\0\0\0\0"))),
    ],
    ["AMR", box("samr", zeros(28), box("damr", text("VNDR"), Uint8Array.of(1, 0, 7, 0, 1)))],
    ["wide-band AMR", box("sawb", zeros(28), box("damr", zeros(9)))],
    [".mp3", box(".mp3", zeros(28))],
  ])("keeps %s byte for byte", (_name, entry) => {
    const bytes = movie([video(), sound(entry)]);
    const before = bytes.slice();
    expect(removeVideoLocation(bytes)).toEqual({ bytes: before, leftOut: [] });
  });
  it.each([
    ["a box that isn't known", apac(dapa(), box("zzzz", uint(1)))],
    ["a position", apac(dapa(text("+51.5074-000.1278/")))],
    [
      "a position in two-byte letters",
      apac(dapa(join(...[..."lat 51.5074 "].map((c) => uint(c.charCodeAt(0), 2))))),
    ],
    ["a configuration too large to be one", apac(dapa(zeros(70_000)))],
    ...["chan", "btrt"].map(
      (type) =>
        [
          `a position in ${type}`,
          apac(box("wave", dapa(), box(type, zeros(16), text("+51.5074-000.1278/")))),
        ] as [string, Uint8Array],
    ),
  ])("refuses spatial audio with %s, and changes nothing", (_name, entry) => {
    const bytes = movie([video(), sound(entry)]);
    const before = bytes.slice();
    expect(() => removeVideoLocation(bytes)).toThrow("spatial audio track with extra details");
    expect(bytes).toEqual(before);
  });
  it("leaves out what follows the fields of a box, and what the end of a list holds", () => {
    const entry = apac(
      box(
        "wave",
        dapa(),
        box("chan", zeros(16), text("Mill Lane")),
        box("\0\0\0\0", text("+51.5074-0.1/")),
      ),
      box("btrt", zeros(12), text("Mill Lane")),
    );
    for (const spec of [
      entry,
      box("mp4a", zeros(28), esds(), box("wave", box("\0\0\0\0", text("+51.5074-0.1/")))),
    ]) {
      const { bytes } = removeVideoLocation(movie([sound(spec)]));
      expect(holds(bytes, "Mill Lane")).toBe(false);
      expect(holds(bytes, "+51.5074")).toBe(false);
    }
  });
  // They were kept without being read.
  it("keeps the boxes of spatial audio in spatial audio only", () => {
    for (const type of ["dapa", "chnl"]) {
      const place = box(type, text("+51.5074-000.1278/"));
      for (const spec of [
        sound(box(".mp3", zeros(28), place)),
        { ...video(), entry: box("avc1", zeros(78), place) },
      ]) {
        const { bytes } = removeVideoLocation(movie([spec]));
        expect(holds(bytes, "+51.5074")).toBe(false);
      }
    }
  });
  it("refuses spatial audio without its configuration", () => {
    expect(() => removeVideoLocation(movie([sound(apac())]))).toThrow(VideoLocationError);
  });
  it("zeroes what follows an AMR configuration", () => {
    const entry = box("samr", zeros(28), box("damr", zeros(9), text("+51.5074-000.1278/")));
    const { bytes } = removeVideoLocation(movie([sound(entry)]));
    expect(holds(bytes, "+51.5074")).toBe(false);
  });
});

describe("subtitles and chapters", () => {
  it("keeps them in a file that FFmpeg wrote, without its location", async () => {
    const original = chaptersMov();
    expect(readVideoMetadata(original).location).toBeDefined();
    const { stripped, leftOut } = await readMovie(new Blob([original]), true);
    expect(leftOut).toEqual([]);
    const bytes = new Uint8Array(await (stripped as Blob).arrayBuffer());
    expect(bytes).toHaveLength(original.length);
    expect(readVideoMetadata(bytes).location).toBeUndefined();
    for (const kept of ["Arrival", "Lunch by the lake", "Hello there", "chap"])
      expect(holds(bytes, kept)).toBe(true);
    expect(holds(bytes, "+51.5")).toBe(false);
  });
  it("leaves out chapters that hold a position in a file that FFmpeg wrote", () => {
    const { bytes, leftOut } = removeVideoLocation(chaptersMov("51.5074, -0.12781"));
    expect(leftOut).toEqual([{ what: "chapters", why: "position" }]);
    expect(holds(bytes, "51.5074")).toBe(false);
    expect(holds(bytes, "Arrival")).toBe(false);
    expect(holds(bytes, "Hello there")).toBe(true);
  });
  it("leaves out chapters that tell a position, their samples and the reference to them", () => {
    const bytes = movie([
      video([chap(2)]),
      { ...subtitles([said("Home"), said("Beach 51.5074, -0.1278")]), handler: "text" },
      subtitles([said("Hello")]),
    ]);
    const result = removeVideoLocation(bytes);
    expect(result.leftOut).toEqual([{ what: "chapters", why: "position" }]);
    for (const gone of ["51.5074", "Home", "chap", "tref"])
      expect(holds(result.bytes, gone)).toBe(false);
    for (const kept of ["Hello", "PICTURES"]) expect(holds(result.bytes, kept)).toBe(true);
  });
  it("leaves out what can't be read: other formats, other bytes, movies in fragments", () => {
    const captions: TrackSpec = {
      handler: "clcp",
      entry: box("c608", zeros(8)),
      samples: [uint(9)],
    };
    expect(removeVideoLocation(movie([video(), captions])).leftOut).toEqual([
      { what: "captions", why: "unreadable" },
    ]);
    const hidden = subtitles([said("Hello", box("zzzz", uint(5)))]);
    expect(removeVideoLocation(movie([video(), hidden])).leftOut).toEqual([
      { what: "subtitles", why: "unreadable" },
    ]);
    const fragments = [box("mvex", box("trex", zeros(4), uint(2), zeros(16)))];
    expect(
      removeVideoLocation(movie([video(), subtitles([said("Hello")])], fragments)).leftOut,
    ).toEqual([{ what: "subtitles", why: "unreadable" }]);
  });
  it.each([
    ["one size", { fixed: 7 }],
    ["4-bit sizes", { compact: 4 }],
    ["8-bit sizes", { compact: 8 }],
    ["16-bit sizes", { compact: 16 }],
  ])("reads each text where the sample table has %s", (_name, table) => {
    const texts = [said("Alpha"), said("Bravo"), said("Delta")];
    const bytes = movie([video(), { ...subtitles(texts), ...table }]);
    // Samples of one size in one chunk are read as one, which only a single text can be.
    const kept = removeVideoLocation(bytes).leftOut;
    expect(kept).toEqual("fixed" in table ? [{ what: "subtitles", why: "unreadable" }] : []);
  });
  it("trims QuickTime's own text entry, and keeps its font", () => {
    const head = zeros(51).fill(1);
    const entry = box("text", head, uint(6, 1), text("Geneva"), text("+51.5074-000.1278/"));
    const matrix = box("gmhd", box("gmin", zeros(16)), box("text", zeros(36), text("+51.5")));
    const spec = { ...subtitles([said("Hello")], entry), handler: "text", media: [matrix] };
    const { bytes, leftOut } = removeVideoLocation(movie([video([chap(2)]), spec]));
    expect(leftOut).toEqual([]);
    expect(holds(bytes, "Geneva")).toBe(true);
    expect(holds(bytes, "+51.5")).toBe(false);
    const bare = { ...spec, entry: box("text", head) };
    expect(removeVideoLocation(movie([video(), bare])).leftOut).toEqual([]);
  });
  it("leaves out the pictures of chapters, but never the video itself", () => {
    const pictures: TrackSpec = {
      handler: "vide",
      entry: box("jpeg", zeros(78)),
      samples: [text("Exif +51.5")],
    };
    const { bytes, leftOut } = removeVideoLocation(movie([video([chap(2)]), pictures]));
    expect(leftOut).toEqual([{ what: "chapter pictures", why: "unreadable" }]);
    expect(holds(bytes, "+51.5")).toBe(false);
    expect(() => removeVideoLocation(movie([video(), pictures]))).toThrow("still pictures");
    const only = { ...sound(box("sowt", zeros(28))), extra: [chap(2)] };
    expect(() => removeVideoLocation(movie([only, pictures]))).toThrow("still pictures");
  });
  it("says that a list of chapters goes, unless the same chapters are a track", () => {
    const list = [box("udta", box("chpl", text("Home +51.5074-000.1278/")))];
    expect(removeVideoLocation(movie([video()], list)).leftOut).toEqual([
      { what: "chapters", why: "unreadable" },
    ]);
    const track = { ...subtitles([said("Home")]), handler: "text" };
    expect(removeVideoLocation(movie([video([chap(2)]), track], list)).leftOut).toEqual([]);
  });
});

describe("what a text tells", () => {
  it.each([
    "+51.5074-000.1278/",
    "51.5074, -0.1278",
    "５１．５０７４，　－０．１２７８",
    "٥١.٥٠٧٤, ٠.١٢٧٨",
    "51.5074\n0.1278",
    "51.50, -0.12",
    "51,50740 ; 0,12780",
    "51°30′26″N 0°7′39″W",
    "51 30.44 N 0 7.66 W",
    "N51 30.44 W0 7.66",
    "$GPRMC,123519,A",
    "GPS (51.5, 18)",
    "lat: 51",
    "Lon -0.1",
    '"altitude": 30',
    "9C3XGV4C+XH",
    "///filled.count.soap",
    "https://maps.app.goo.gl/x",
    "see openstreetmap",
    "Turn 40 degrees",
    "<x:xmpmeta>",
    "5\u200b1.507\u200b4, -0.1278",
  ])("finds a position in %j", (value) => {
    expect(tellsPosition(value)).toBe(true);
  });
  it.each([
    "Lunch by the lake in Geneva",
    "It is 20°C, or 68 °F",
    "20 degrees Celsius",
    "2019, 2020 and 2021",
    "1,000 metres and 2,500 people",
    "12:30 to 13:45",
    "A long time ago",
    "Chapter 3.2",
  ])("finds none in %j", (value) => {
    expect(tellsPosition(value)).toBe(false);
  });
  const plain = { format: "tx3g", payload: zeros(38) };
  const problem = (samples: Uint8Array[], entry = plain) => textTrackProblem([entry], samples);
  it("reads every encoding, style and cue that it knows", () => {
    const utf16 = (value: string, big: boolean) => {
      const bytes = Buffer.from(`\ufeff${value}`, "utf16le");
      return new Uint8Array(big ? bytes.swap16() : bytes);
    };
    const counted = (bytes: Uint8Array) => join(uint(bytes.length, 2), bytes);
    const styles = [
      box("styl", uint(1, 2), zeros(12)),
      box("styl", uint(1, 2), zeros(20)),
      box("hlit", zeros(4)),
      box("hclr", zeros(4)),
      box("hclr", zeros(6)),
      box("dlay", zeros(4)),
      box("blnk", zeros(4)),
      box("tbox", zeros(8)),
      box("twrp", zeros(1)),
      box("encd", zeros(4)),
    ];
    expect(problem([said("Hello", ...styles), zeros(0), said("")])).toBeUndefined();
    expect(
      problem([counted(utf16("Hello", true)), counted(utf16("Hello", false))]),
    ).toBeUndefined();
    expect(problem([counted(utf16("51.5074, 0.1278", true))])).toBe("position");
    // Mac Roman, where 0xA1 is the degree sign.
    expect(problem([counted(join(text("51"), Uint8Array.of(0xa1), text("N")))])).toBe("position");
    const cue = box(
      "vttc",
      box("vsid", uint(1)),
      box("iden", text("1")),
      box("sttg", text("line:0")),
      box("payl", text("Hello")),
    );
    const vtt = {
      format: "wvtt",
      payload: join(zeros(8), box("vttC", text("WEBVTT")), box("btrt", zeros(12))),
    };
    expect(problem([cue, box("vtte"), box("vtta", text("a note"))], vtt)).toBeUndefined();
    expect(problem([box("vttc", box("payl", text("gps")))], vtt)).toBe("position");
  });
  it("finds a position spread over several texts", () => {
    expect(problem([said("51.5074"), said("-0.1278")])).toBe("position");
  });
  it.each<[string, Uint8Array[], typeof plain?]>([
    ["a sample of one byte", [zeros(1)]],
    ["a text longer than its sample", [uint(9, 2)]],
    ["bytes after the text", [said("a", uint(1))]],
    ["a box larger than the sample", [said("a", uint(99), text("styl"))]],
    ["a style of another size", [said("a", box("hlit", zeros(9)))]],
    ["an empty style", [said("a", box("styl"))]],
    ["control characters", [join(uint(2, 2), Uint8Array.of(1, 2))]],
    ["broken UTF-16", [join(uint(4, 2), Uint8Array.of(0xfe, 0xff, 0xd8, 0))]],
    ["no known entry", [], { format: "stpp", payload: zeros(60) }],
    ["a short entry", [], { format: "tx3g", payload: zeros(9) }],
    ["an entry with loose bytes", [], { format: "tx3g", payload: zeros(60) }],
    ["an entry with another box", [], { format: "tx3g", payload: join(zeros(38), box("zzzz")) }],
    [
      "an entry with a bit rate of another size",
      [],
      { format: "tx3g", payload: join(zeros(38), box("btrt")) },
    ],
    [
      "a font table that ends early",
      [],
      { format: "tx3g", payload: join(zeros(38), box("ftab", uint(1, 2))) },
    ],
    ["an empty font table", [], { format: "tx3g", payload: join(zeros(38), box("ftab")) }],
    [
      "a font table with more in it",
      [],
      { format: "tx3g", payload: join(zeros(38), box("ftab", uint(0, 2), uint(5))) },
    ],
    [
      "a font whose name is no text",
      [],
      {
        format: "tx3g",
        payload: join(zeros(38), box("ftab", uint(1, 2), uint(1, 2), uint(1, 1), uint(2, 1))),
      },
    ],
    ["a short QuickTime entry", [], { format: "text", payload: zeros(45) }],
    [
      "a QuickTime font name that ends early",
      [],
      { format: "text", payload: join(zeros(51), uint(9, 1)) },
    ],
    ["a cue that is no box", [uint(1)], { format: "wvtt", payload: zeros(8) }],
    ["a cue of another kind", [box("zzzz")], { format: "wvtt", payload: zeros(8) }],
    [
      "a cue part of another kind",
      [box("vttc", box("zzzz"))],
      { format: "wvtt", payload: zeros(8) },
    ],
    [
      "a cue that is no text",
      [box("vttc", box("payl", uint(1)))],
      { format: "wvtt", payload: zeros(8) },
    ],
    ["too much text", [zeros(5_000_000)]],
  ])("can't read %s", (_name, samples, entry) => {
    expect(problem(samples, entry)).toBe("unreadable");
  });
  it("can't read entries of two formats, or none", () => {
    expect(textTrackProblem([], [])).toBe("unreadable");
    expect(textTrackProblem([plain, { format: "wvtt", payload: zeros(8) }], [])).toBe("unreadable");
  });
  it("tells the person what went, once for each kind", () => {
    expect(
      leftOutText([
        { what: "chapters", why: "position" },
        { what: "subtitles", why: "unreadable" },
        { what: "subtitles", why: "unreadable" },
      ]),
    ).toBe(
      "The chapters were left out, because they hold a location. The subtitles were left out, because they can't be checked for a location.",
    );
  });
});
