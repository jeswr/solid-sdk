// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, test } from "vitest";
import { defaultSniff } from "../src/sniff.js";
import {
  aac,
  adtsFrame,
  aiff,
  avif,
  concat,
  flac,
  ftyp,
  gif,
  glb,
  heic,
  html,
  id3,
  jpeg,
  m4a,
  matroska,
  mov,
  mp3Frames,
  mp4,
  oggOpus,
  oggTheora,
  oggVorbis,
  png,
  svg,
  u32,
  u32le,
  utf16,
  wav,
  webm,
  webpExtended,
  webpLossless,
  webpLossy,
} from "./helpers.js";

const type = (bytes: Uint8Array) => defaultSniff(bytes)?.contentType;

describe("magic-byte sniffer: accepted formats", () => {
  test.each([
    ["png", png(), "image/png", ".png"],
    ["jpeg", jpeg(), "image/jpeg", ".jpg"],
    ["gif89a", gif(), "image/gif", ".gif"],
    ["gif87a", concat("GIF87a", [1, 0, 1, 0, 0, 0, 0]), "image/gif", ".gif"],
    ["webp lossy", webpLossy(), "image/webp", ".webp"],
    ["webp lossless", webpLossless(), "image/webp", ".webp"],
    ["webp extended", webpExtended(), "image/webp", ".webp"],
    ["avif", avif(), "image/avif", ".avif"],
    ["avif by compatible brand", concat(ftyp("mif1", "mif1", "avif")), "image/avif", ".avif"],
    ["avif sequence", concat(ftyp("avis", "avis")), "image/avif", ".avif"],
    ["heic", heic(), "image/heic", ".heic"],
    ["heix", concat(ftyp("heix", "heix")), "image/heic", ".heic"],
    ["heif with heic brand", concat(ftyp("mif1", "mif1", "heic")), "image/heic", ".heic"],
    ["mp4 isom", mp4(), "video/mp4", ".mp4"],
    ["m4v", concat(ftyp("M4V ", "M4V ")), "video/mp4", ".mp4"],
    ["m4a", m4a(), "audio/mp4", ".m4a"],
    ["quicktime", mov(), "video/quicktime", ".mov"],
    ["webm", webm(), "video/webm", ".webm"],
    ["wav", wav(), "audio/wav", ".wav"],
    ["flac", flac(), "audio/flac", ".flac"],
    ["glb", glb(), "model/gltf-binary", ".glb"],
    ["ogg vorbis", oggVorbis(), "audio/ogg", ".ogg"],
    ["ogg opus", oggOpus(), "audio/ogg", ".ogg"],
    ["mp3 with ID3", id3(), "audio/mpeg", ".mp3"],
    ["mp3 frames", mp3Frames(2), "audio/mpeg", ".mp3"],
    ["raw aac", aac(), "audio/aac", ".aac"],
    [
      "raw aac behind an ID3 tag",
      concat("ID3", [4, 0, 0, 0, 0, 0, 10], new Uint8Array(10), aac()),
      "audio/aac",
      ".aac",
    ],
    [
      "raw aac behind an ID3 tag with a footer",
      concat("ID3", [4, 0, 0x10, 0, 0, 0, 10], new Uint8Array(20), aac()),
      "audio/aac",
      ".aac",
    ],
    ["aiff", aiff(), "audio/aiff", ".aiff"],
    ["aifc", aiff("AIFC"), "audio/aiff", ".aiff"],
  ])("%s", (_name, bytes, contentType, extension) => {
    expect(defaultSniff(bytes)).toEqual({ contentType, extension });
  });

  test("a JPEG may carry an XMP packet after its prolog", () => {
    const xmp = concat(jpeg(), new Uint8Array(100), '<?xml version="1.0"?><x:xmpmeta/>');
    expect(type(xmp)).toBe("image/jpeg");
  });

  test("markup after the first 512 bytes is not a polyglot signal (the type stays an image)", () => {
    expect(type(concat(gif(), new Uint8Array(600), "<script>alert(1)</script>"))).toBe("image/gif");
  });
});

describe("magic-byte sniffer: refusals", () => {
  test.each([
    ["empty", new Uint8Array(0)],
    ["one byte", new Uint8Array([0x89])],
    ["svg", svg()],
    ["svg with a BOM and a prolog", concat([0xef, 0xbb, 0xbf], '<?xml version="1.0"?><svg/>')],
    ["html", html()],
    ["plain text", concat("hello world")],
    ["json", concat('{"a":1}')],
    ["javascript", concat("alert(document.cookie)")],
    ["PNG signature cut short", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a])],
    ["JPEG signature with no fourth byte", new Uint8Array([0xff, 0xd8, 0xff])],
    ["JPEG with a non-marker fourth byte", new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0, 0])],
    ["GIF with a wrong version", concat("GIF90a", new Uint8Array(10))],
    ["RIFF of an unknown form", concat("RIFF", [0, 0, 0, 0], "AVI ", new Uint8Array(8))],
    ["RIFF too short for a form", concat("RIFF", [0, 0, 0, 0])],
    ["ftyp with an unknown brand", concat(ftyp("zzzz", "zzzz"))],
    ["ftyp shorter than twelve bytes", concat([0, 0, 0, 8], "ftyp")],
    ["generic Matroska (not WebM)", matroska()],
    ["EBML with no DocType", new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0])],
    ["GLB version 1", concat("glTF", [1, 0, 0, 0], [12, 0, 0, 0])],
    ["GLB too short", concat("glTF", [2, 0, 0, 0])],
    ["GLB with a non-zero version high byte", concat("glTF", [2, 1, 0, 0], [12, 0, 0, 0])],
    ["Ogg Theora video", oggTheora()],
    ["Ogg with no codec", concat("OggS", new Uint8Array(40))],
    ["lone MPEG sync", new Uint8Array([0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4, 5])],
    ["ID3 with a bad flag nibble", concat("ID3", [4, 0, 0x01, 0, 0, 0, 10])],
    ["ID3 with a 0xff version byte", concat("ID3", [0xff, 0, 0, 0, 0, 0, 10])],
    ["ID3 with a 0xff revision byte", concat("ID3", [4, 0xff, 0, 0, 0, 0, 10])],
    ["ID3 with a high size byte", concat("ID3", [4, 0, 0, 0, 0, 0, 0x80])],
    ["ID3 truncated", concat("ID3", [4, 0, 0])],
  ])("%s", (_name, bytes) => {
    expect(defaultSniff(bytes)).toBeUndefined();
  });

  test.each([
    ["reserved version", [0xff, 0xe1, 0x90, 0x00]],
    ["layer bits 00", [0xff, 0xf9, 0x90, 0x00]],
    ["free-format bitrate", [0xff, 0xfb, 0x00, 0x00]],
    ["bad bitrate 15", [0xff, 0xfb, 0xf0, 0x00]],
    ["reserved sample rate", [0xff, 0xfb, 0x9c, 0x00]],
    ["no frame sync bits", [0xff, 0x1b, 0x90, 0x00]],
  ])("an MPEG header with a %s is not audio", (_name, header) => {
    expect(type(concat(header, new Uint8Array(900)))).toBeUndefined();
  });

  test("two valid MPEG frames are required; a second invalid one fails", () => {
    const first = new Uint8Array(417);
    first.set([0xff, 0xfb, 0x90, 0x00]);
    expect(type(first)).toBeUndefined();
    expect(type(concat(first, new Uint8Array(417)))).toBeUndefined();
    expect(type(concat(first, [0xff, 0xfb, 0x90, 0x00]))).toBe("audio/mpeg");
  });

  // Independent of the sniffer: frame lengths straight from the MPEG audio frame formulas.
  const SampleRate = { 3: 44100, 2: 22050, 0: 11025 } as const;
  const Kbps = {
    "3-1": 32,
    "3-2": 32,
    "3-3": 32,
    "2-1": 32,
    "2-2": 8,
    "2-3": 8,
    "0-1": 32,
    "0-2": 8,
    "0-3": 8,
  } as const;
  const frameOf = (version: 3 | 2 | 0, layer: 1 | 2 | 3, padding: 0 | 1): Uint8Array => {
    const kbps = Kbps[`${version}-${layer}` as keyof typeof Kbps];
    const rate = SampleRate[version];
    const length =
      layer === 1
        ? (Math.floor((12 * kbps * 1000) / rate) + padding) * 4
        : Math.floor(((layer === 3 && version !== 3 ? 72 : 144) * kbps * 1000) / rate) + padding;
    const out = new Uint8Array(length);
    out.set([0xff, 0xe0 | (version << 3) | ((4 - layer) << 1) | 1, (1 << 4) | (padding << 1), 0]);
    return out;
  };

  test.each([
    [3, 1],
    [3, 2],
    [3, 3],
    [2, 1],
    [2, 2],
    [2, 3],
    [0, 3],
  ] as const)("MPEG version bits %i layer %i: two chained frames are audio/mpeg", (version, layer) => {
    for (const padding of [0, 1] as const) {
      const frame = frameOf(version, layer, padding);
      expect(type(concat(frame, frame))).toBe("audio/mpeg");
    }
  });
});

describe("type comes from magic bytes alone", () => {
  test.each([
    [
      "markup after a PNG signature",
      concat(png().slice(0, 33), "<svg onload=alert(1)>"),
      "image/png",
    ],
    [
      "html after a PNG signature",
      concat(png().slice(0, 8), "<html><script>x</script>"),
      "image/png",
    ],
    [
      "script after a GIF header",
      concat("GIF89a", [1, 0, 1, 0, 0, 0, 0], "<script>x</script>"),
      "image/gif",
    ],
    ["doctype in a JPEG", concat(jpeg().slice(0, 6), "<!DOCTYPE html>"), "image/jpeg"],
    [
      "an xml prolog after a PNG signature",
      concat(png().slice(0, 8), '<?xml version="1.0"?>'),
      "image/png",
    ],
    [
      "UTF-16 markup after a PNG signature",
      concat(png().slice(0, 8), utf16("<svg onload=alert(1)>")),
      "image/png",
    ],
    [
      "a GIF with an archive appended (GIFAR)",
      concat(gif(), "PK", [3, 4], new Uint8Array(40)),
      "image/gif",
    ],
    [
      "markup after 512 bytes",
      concat(gif(), new Uint8Array(600), "<script>alert(1)</script>"),
      "image/gif",
    ],
  ])("%s is typed by its magic, which is a passive image", (_name, bytes, expected) => {
    expect(type(bytes)).toBe(expected);
  });

  test.each([
    ["html first", concat(html(), png())],
    ["svg first", concat(svg(), png())],
    ["UTF-16LE markup first", utf16("<svg onload=alert(1)>")],
    ["UTF-16BE markup first", utf16("<html><body>", true)],
    ["BOM then markup", concat([0xef, 0xbb, 0xbf], "<svg/>")],
    ["text that only starts like ID3", concat("ID3  0abcdefghij", new Uint8Array(30))],
    [
      "ID3 followed by text instead of a frame",
      concat("ID3", [4, 0, 0, 0, 0, 0, 10], new Uint8Array(10), "<html>"),
    ],
  ])("%s has no media type", (_name, bytes) => {
    expect(defaultSniff(bytes)).toBeUndefined();
  });

  test("an ID3 tag ending beyond the prefix cannot be checked and is accepted", () => {
    // 4 MiB of tag (syncsafe 0x00200000), only the first bytes supplied.
    const header = concat("ID3", [4, 0, 0, 0x01, 0x00, 0x00, 0x00], new Uint8Array(50));
    expect(defaultSniff(header, 5_000_000)?.contentType).toBe("audio/mpeg");
    // A tag that claims to end after the whole resource is not an MP3.
    expect(defaultSniff(header)).toBeUndefined();
  });

  test.each([1, 5])("ID3 version %i is refused", (version) => {
    expect(
      defaultSniff(
        concat("ID3", [version, 0, 0, 0, 0, 0, 10], new Uint8Array(10), [0xff, 0xfb, 0x90, 0x00]),
      ),
    ).toBeUndefined();
  });

  test("an ID3 footer flag moves the first frame ten bytes later", () => {
    const withFooter = concat(
      "ID3",
      [4, 0, 0x10, 0, 0, 0, 4],
      new Uint8Array(4),
      new Uint8Array(10),
      [0xff, 0xfb, 0x90, 0x00],
    );
    expect(type(withFooter)).toBe("audio/mpeg");
    const missing = concat(
      "ID3",
      [4, 0, 0x10, 0, 0, 0, 4],
      new Uint8Array(4),
      [0xff, 0xfb, 0x90, 0x00],
      new Uint8Array(10),
    );
    expect(defaultSniff(missing)).toBeUndefined();
  });

  test("a big-endian ftyp size field is read from the first four bytes", () => {
    expect(type(concat(u32(24), "ftypisom", u32(0), "isom", "mp42"))).toBe("video/mp4");
  });
});

// Byte-level cases of both checks are in pod-media-store's sniff-formats.test.ts; the file is shared.
describe("raw AAC and AIFF", () => {
  test.each([
    ["two ADTS frames", aac(2)],
    ["an ADTS chain that breaks", concat(aac(3), new Uint8Array(100))],
    [
      "an ADTS chain with other parameters",
      concat(aac(2), [0xff, 0xf1, 0x4c, 0x80, 0x0c, 0x9f, 0]),
    ],
    ["an ADTS chain of fewer channels", concat(aac(2), [0xff, 0xf1, 0x50, 0x40, 0x0c, 0x9f, 0])],
    ["ADTS frames that do not start at once", concat([0], aac(4))],
    ["AIFF cut inside COMM", aiff().slice(0, 37)],
    ["an IFF picture", concat("FORM", u32(30), "ILBM", aiff().slice(12))],
    ["AIFF with no sampling rate", concat(aiff().slice(0, 28), new Uint8Array(10))],
    ["AIFF with no COMM chunk", concat("FORM", u32(14), "AIFF", "NAME", u32(2), "ab")],
    ["AIFF with an unprintable chunk name", concat(aiff().slice(0, 12), [7], aiff().slice(13))],
    ["AIFF of 33 bits", concat(aiff().slice(0, 26), [0, 33], aiff().slice(28))],
    ["AIFC of 65 bits", concat(aiff("AIFC").slice(0, 26), [0, 65], aiff("AIFC").slice(28))],
    ["the reserved MPEG-2 profile", concat(aac(3)).map((b, i) => [b, 0xf9, 0xd0][i % 100] ?? b)],
    ["a reserved sampling rate", concat(aac(3)).map((b, i) => (i % 100 === 2 ? 0x74 : b))],
    ["AIFF of no channels", concat(aiff().slice(0, 20), [0, 0], aiff().slice(22))],
    ["AIFC with no compression type", concat("FORM", u32(30), "AIFC", aiff().slice(12))],
    ["a 3D model in text", concat("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")],
    ["a binary FBX", concat("Kaydara FBX Binary  \0\x1a\0", u32le(7400), new Uint8Array(40))],
  ])("%s is refused", (_name, bytes) => {
    expect(defaultSniff(bytes)).toBeUndefined();
  });

  test("ADTS with a CRC and AIFF with a chunk before COMM are recognised", () => {
    expect(type(aac(3).map((b, i) => (i % 100 === 1 ? 0xf0 : b)))).toBe("audio/aac");
    const named = concat("FORM", u32(42), "AIFF", "NAME", u32(3), "abc\0", aiff().slice(12));
    expect(type(named)).toBe("audio/aiff");
  });

  test("the answer does not depend on how much of the file is handed in", () => {
    const damagedLater = concat(aac(41), new Uint8Array(70_000));
    const { length } = damagedLater;
    for (const size of [4096, 5000, 65_536]) {
      expect(defaultSniff(damagedLater.slice(0, size), length)?.contentType).toBe("audio/aac");
    }
    expect(adtsFrame()).toHaveLength(100);
  });
});

describe("GLB header", () => {
  const json = concat("{}  ");
  const glbOf = (version: number, length: number, chunkLength: number, kind = "JSON") =>
    concat("glTF", u32le(version), u32le(length), u32le(chunkLength), kind, json);

  test("a valid GLB 2 is model/gltf-binary", () => {
    expect(type(glb())).toBe("model/gltf-binary");
  });

  test.each([
    ["version 1", glbOf(1, 28, 4)],
    ["version 3", glbOf(3, 28, 4)],
    ["a version whose high bytes are set", glbOf(0x0001_0002, 28, 4)],
    ["a declared length shorter than the file", glbOf(2, 27, 4)],
    ["a declared length longer than the file", glbOf(2, 29, 4)],
    ["a first chunk that is not JSON", glbOf(2, 28, 4, "BIN\0")],
    ["a first chunk that overruns the file", glbOf(2, 28, 5)],
    ["a header that is too short", concat("glTF", u32le(2), u32le(12))],
  ])("%s is refused", (_name, bytes) => {
    expect(defaultSniff(bytes)).toBeUndefined();
  });

  test("the declared length is compared with the full size, not the prefix handed in", () => {
    const whole = glb();
    expect(defaultSniff(whole.slice(0, 20), whole.length)?.contentType).toBe("model/gltf-binary");
    expect(defaultSniff(whole.slice(0, 20), whole.length + 1)).toBeUndefined();
  });
});
