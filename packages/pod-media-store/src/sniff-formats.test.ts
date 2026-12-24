// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { defaultSniff, SNIFF_BYTES } from "./sniff.js";

const AAC = { contentType: "audio/aac", extension: ".aac" };
const AIFF = { contentType: "audio/aiff", extension: ".aiff" };
const OBJ = { contentType: "model/obj", extension: ".obj" };
const opaque = (extension: string) => ({ contentType: "application/octet-stream", extension });
const FBX = opaque(".fbx");

type Part = string | readonly number[] | Uint8Array;
const cat = (...parts: Part[]): Uint8Array =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === "string" ? Array.from(part, (c) => c.charCodeAt(0)) : Array.from(part),
    ),
  );
const utf8 = (text: string) => new TextEncoder().encode(text);
const u16 = (n: number) => [n >> 8, n & 0xff];
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const u32le = (n: number) => u32(n).reverse();
const u64le = (n: number) => [...u32le(n), 0, 0, 0, 0];
const f32le = (n: number) => new Uint8Array(new Float32Array([n]).buffer);
const patched = (bytes: Uint8Array, changes: Record<number, number>) => {
  const copy = Uint8Array.from(bytes);
  for (const [at, value] of Object.entries(changes)) copy[Number(at)] = value;
  return copy;
};
/** The same bytes seen through a view that does not start at its buffer's origin. */
const shifted = (bytes: Uint8Array) => cat([9, 9, 9], bytes).subarray(3);

const EXTENSIONS = [".aac", ".aiff", ".obj", ".fbx", ".pmx", ".pmd", ".spz", ".html", ".svg", ""];
const never = (bytes: Uint8Array) => {
  expect(defaultSniff(bytes)).toBeUndefined();
  for (const extension of EXTENSIONS) expect(defaultSniff(bytes, { extension })).toBeUndefined();
};

interface Adts {
  id?: number;
  layer?: number;
  crc?: boolean;
  profile?: number;
  rate?: number;
  channels?: number;
  original?: number;
  length?: number;
  blocks?: number;
  copyright?: number;
}
/** One ADTS frame, written from the bit layout of ISO/IEC 13818-7. */
function frame(o: Adts = {}, size = o.length ?? 100): Uint8Array {
  const { id = 0, layer = 0, crc = false, profile = 1, rate = 4, channels = 2 } = o;
  const { original = 0, length = 100, blocks = 0, copyright = 0 } = o;
  const out = new Uint8Array(size);
  out.set([
    0xff,
    0xf0 | (id << 3) | (layer << 1) | (crc ? 0 : 1),
    (profile << 6) | (rate << 2) | (channels >> 2),
    ((channels & 3) << 6) | (original << 5) | (copyright << 3) | (length >> 11),
    (length >> 3) & 0xff,
    ((length & 7) << 5) | 0x1f,
    0xfc | blocks,
  ]);
  return out;
}
const adts = (count: number, o: Adts = {}) => cat(...Array.from({ length: count }, () => frame(o)));

describe("defaultSniff: raw AAC (ADTS)", () => {
  it.each([
    ["three frames", adts(3)],
    ["MPEG-2 frames", adts(3, { id: 1 })],
    ["frames with a CRC", adts(3, { crc: true })],
    ["frames with a CRC and four data blocks", adts(3, { crc: true, blocks: 3, length: 16 })],
    ["the shortest frames", adts(3, { length: 8 })],
    ["the last usable sampling rate", adts(3, { rate: 12 })],
    ["MPEG-4 profile 3", adts(3, { profile: 3 })],
    ["channels described in the stream", adts(3, { channels: 0 })],
    ["eight channels", adts(3, { channels: 7 })],
    ["frame lengths that vary", cat(frame({ length: 90 }), frame({ length: 300 }), frame())],
    ["frames above 2047 bytes", cat(frame({ length: 10 }), frame({ length: 2100 }), frame())],
    ["copyright bits that vary", cat(frame(), frame({ copyright: 1 }), frame())],
    ["a last frame that is cut short", adts(3).subarray(0, 207)],
    ["a tail too short for a header", cat(adts(3), [0, 0, 0, 0, 0, 0])],
    ["a view into a larger buffer", shifted(adts(3))],
  ])("recognises %s", (_name, bytes) => {
    expect(defaultSniff(bytes)).toEqual(AAC);
    for (const extension of EXTENSIONS) expect(defaultSniff(bytes, { extension })).toEqual(AAC);
  });

  it.each([
    ["nothing", new Uint8Array()],
    ["one frame", adts(1)],
    ["two frames", adts(2)],
    ["a third header that is cut off", adts(3).subarray(0, 206)],
    ["a first sync byte that is not ff", patched(adts(3), { 0: 0xfe })],
    ["a later sync byte that is not ff", patched(adts(3), { 200: 0xfe })],
    ["an incomplete sync word", adts(3).map((b, i) => (i % 100 === 1 ? 0xe1 : b))],
    ["non-zero layer bits", adts(3, { layer: 1 })],
    ["non-zero high layer bit", adts(3, { layer: 2 })],
    ["the reserved MPEG-2 profile", adts(3, { id: 1, profile: 3 })],
    ["a reserved sampling rate", adts(3, { rate: 13 })],
    ["the explicit sampling rate, which ADTS forbids", adts(3, { rate: 15 })],
    ["a frame of nothing but its header", adts(3, { length: 7 })],
    ["a frame of length 0", frame({ length: 0 }, 300)],
    ["CRC frames of nothing but their header", adts(3, { crc: true, length: 9 })],
    [
      "CRC frames of nothing but their header and positions",
      adts(3, { crc: true, blocks: 3, length: 15 }),
    ],
    ["a second frame of another MPEG version", cat(frame(), frame({ id: 1 }), frame())],
    ["a second frame with a CRC", cat(frame(), frame({ crc: true }), frame())],
    ["a second frame of another profile", cat(frame(), frame({ profile: 0 }), frame())],
    ["a third frame of another rate", cat(frame(), frame(), frame({ rate: 5 }))],
    ["a second frame with more channels", cat(frame(), frame({ channels: 6 }), frame())],
    ["a second frame with fewer channels", cat(frame(), frame({ channels: 1 }), frame())],
    ["a second frame with the original bit", cat(frame(), frame({ original: 1 }), frame())],
    ["a later frame with another home bit", patched(adts(3), { 103: 0x90 })],
    ["a fourth frame that is not one", cat(adts(3), new Uint8Array(100))],
    ["a gap between frames", cat(frame(), [0], frame(), frame())],
    ["frames that start one byte late", cat([0], adts(4))],
  ])("refuses %s, whatever is declared", (_name, bytes) => {
    never(Uint8Array.from(bytes));
  });

  it("checks every header in the window and none after it", () => {
    const bytes = adts(50);
    expect(defaultSniff(bytes)).toEqual(AAC);
    expect(defaultSniff(patched(bytes, { 4000: 0 }))).toBeUndefined();
    // The header at 4000 is the last one inside; the one at 4100 lies outside.
    expect(defaultSniff(patched(bytes, { 4100: 0 }))).toEqual(AAC);
    expect(SNIFF_BYTES).toBe(4096);
    // A header that is only partly inside is not judged; one that just fits is.
    const upTo = (at: number) => cat(adts(40), frame({ length: at - 4000 }), new Uint8Array(500));
    expect(defaultSniff(upTo(4090))).toEqual(AAC);
    expect(defaultSniff(upTo(4089))).toBeUndefined();
  });

  it("refuses markup inside the first frames", () => {
    for (const text of ["<svg onload=alert(1)>", "<script>", "<!DOCTYPE html>", "<html>"]) {
      const bytes = adts(6);
      bytes.set(utf8(text), 20);
      never(bytes);
    }
    const prolog = adts(6);
    prolog.set(utf8("<?xml version"), 20);
    never(prolog);
  });

  const id3 = (size: number[], flags = 0, major = 4, revision = 0) =>
    cat("ID3", [major, revision, flags, ...size]);

  it.each([
    ["an empty tag", cat(id3([0, 0, 0, 0]), adts(3))],
    ["a tag of 130 bytes", cat(id3([0, 0, 1, 2]), new Uint8Array(130), adts(3))],
    ["a tag with a footer", cat(id3([0, 0, 0, 5], 0x10), new Uint8Array(15), adts(3))],
    ["the oldest tag version", cat(id3([0, 0, 0, 0], 0, 2), adts(3))],
  ])("sees raw AAC behind %s", (_name, bytes) => {
    expect(defaultSniff(bytes)).toEqual({ contentType: "audio/aac", extension: ".aac" });
  });

  it.each([
    ["only two frames", cat(id3([0, 0, 0, 0]), adts(2))],
    ["frames one byte late", cat(id3([0, 0, 0, 0]), [0], adts(3))],
    ["frames before the tag ends", cat(id3([0, 0, 0, 9]), adts(4))],
    ["a tag that ends beyond the window", cat(id3([0, 0, 32, 0]), new Uint8Array(4096), adts(3))],
    ["an unknown tag version", cat(id3([0, 0, 0, 0], 0, 5), adts(3))],
    ["a tag version before 2", cat(id3([0, 0, 0, 0], 0, 1), adts(3))],
  ])("leaves a tag with %s to MP3, as before", (_name, bytes) => {
    expect(defaultSniff(bytes)?.contentType).toBe("audio/mpeg");
  });

  it("refuses AAC behind a tag header that is not valid", () => {
    never(cat(id3([0, 0, 0, 0x80]), new Uint8Array(128), adts(3)));
    never(cat(id3([0, 0, 0, 0], 1), adts(3)));
    never(cat(id3([0, 0, 0, 0], 0, 4, 0xff), adts(3)));
  });

  it("leaves MP3 as it was, also when .aac is declared", () => {
    const mp3 = cat([0xff, 0xfb, 0x90, 0], new Uint8Array(413), [0xff, 0xfb, 0x90, 0]);
    const tagged = cat("ID3", [4, 0, 0, 0, 0, 0, 0], mp3);
    for (const bytes of [mp3, tagged]) {
      expect(defaultSniff(bytes, { extension: ".aac" })?.contentType).toBe("audio/mpeg");
    }
  });
});

const RATE = [0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0]; // 44100 Hz
const chunk = (id: string, body: Part, length = body.length) => cat(id, u32(length), body);
const common = (o: { channels?: number; bits?: number; rate?: number[]; tail?: Part } = {}) =>
  cat(u16(o.channels ?? 2), u32(1000), u16(o.bits ?? 16), o.rate ?? RATE, o.tail ?? "");
const form = (kind: string, ...chunks: Uint8Array[]) => {
  const body = cat(kind, ...chunks);
  return cat("FORM", u32(body.length), body);
};
const SOWT = cat("sowt", [0, 0]);
const sound = chunk("SSND", new Uint8Array(16));
const aiff = (o: Parameters<typeof common>[0] = {}) =>
  form("AIFF", chunk("COMM", common(o)), sound);
const aifc = (o: Parameters<typeof common>[0] = {}) =>
  form("AIFC", chunk("FVER", u32(0xa2805140)), chunk("COMM", common({ tail: SOWT, ...o })), sound);

describe("defaultSniff: AIFF and AIFC", () => {
  it.each([
    ["AIFF", aiff()],
    ["AIFC", aifc()],
    ["AIFC in 64-bit floating point", aifc({ bits: 64 })],
    ["AIFC that records no sample size", aifc({ bits: 0 })],
    ["32-bit AIFF", aiff({ bits: 32 })],
    ["1-bit AIFF", aiff({ bits: 1 })],
    ["the lowest rate", aiff({ rate: [0x3f, 0xff, 0x80, 0, 0, 0, 0, 0, 0, 0] })],
    ["the highest rate", aiff({ rate: [0x40, 0x14, 0x80, 0, 0, 0, 0, 0, 0, 0] })],
    [
      "an odd-length chunk, padded, before COMM",
      form("AIFF", chunk("NAME", "abc"), cat([0]), chunk("COMM", common())),
    ],
    ["a COMM chunk that ends the form", form("AIFF", chunk("COMM", common()))],
    ["a view into a larger buffer", shifted(aiff())],
    ["AIFC with an unnamed compression type", aifc({ tail: "sowt" })],
    ["256 channels", aiff({ channels: 256 })],
    [
      "a chunk name of the outermost printable characters",
      form("AIFF", chunk("~  ~", "ab"), chunk("COMM", common())),
    ],
    ["samples far beyond the window", cat(aiff(), new Uint8Array(9000))],
  ])("recognises %s", (_name, bytes) => {
    expect(defaultSniff(bytes)).toEqual(AIFF);
    for (const extension of EXTENSIONS) expect(defaultSniff(bytes, { extension })).toEqual(AIFF);
  });

  it.each([
    ["the FORM tag alone", cat("FORM")],
    ["a form with no chunks", form("AIFF")],
    ["another tag with an AIFF kind", patched(aiff(), { 3: 0x4e })],
    ["another IFF kind", patched(aiff(), { 11: 0x20 })],
    ["ILBM", form("ILBM", chunk("COMM", common()))],
    ["no COMM chunk", form("AIFF", sound)],
    ["a COMM chunk after the form ends", patched(aiff(), { 7: 29 })],
    ["a cut-off COMM chunk", aiff().subarray(0, 37)],
    ["a chunk header that is cut off", form("AIFF", cat("COMM", [0, 0, 0]))],
    ["a chunk name below printable", form("AIFF", chunk("AB\x1fD", "ab"), chunk("COMM", common()))],
    ["a chunk name above printable", form("AIFF", chunk("\x7fBCD", "ab"), chunk("COMM", common()))],
    ["an unpadded odd chunk", form("AIFF", chunk("NAME", "abc"), chunk("COMM", common()))],
    ["a chunk that claims 4 GiB", form("AIFF", chunk("NAME", "ab", 0xffffffff), sound)],
    ["no channels", aiff({ channels: 0 })],
    ["AIFF of 0 bits", aiff({ bits: 0 })],
    ["AIFF of 33 bits", aiff({ bits: 33 })],
    ["AIFC of 65 bits", aifc({ bits: 65 })],
    ["a rate of zero", aiff({ rate: new Array(10).fill(0) })],
    ["a rate below 1 Hz", aiff({ rate: [0x3f, 0xfe, 0x80, 0, 0, 0, 0, 0, 0, 0] })],
    ["a rate above the highest", aiff({ rate: [0x40, 0x15, 0x80, 0, 0, 0, 0, 0, 0, 0] })],
    ["a negative rate", aiff({ rate: [0xc0, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0] })],
    ["a rate that is not normalised", aiff({ rate: [0x40, 0x0e, 0x7f, 0x44, 0, 0, 0, 0, 0, 0] })],
    ["an AIFF COMM chunk of the wrong length", aiff({ tail: [0, 0] })],
    ["a COMM chunk that is too short", form("AIFF", chunk("COMM", common().subarray(0, 16)))],
    ["AIFC with no compression type", aifc({ tail: "" })],
    ["AIFC with a cut-off compression type", aifc({ tail: "sow" })],
    ["AIFC with an unprintable compression type", aifc({ tail: [1, 2, 3, 4, 0, 0] })],
  ])("refuses %s, whatever is declared", (_name, bytes) => {
    never(bytes);
  });

  it("needs the whole COMM chunk within the window", () => {
    const withComment = (size: number) =>
      form("AIFF", chunk("ANNO", new Uint8Array(size)), chunk("COMM", common()));
    const fits = 4096 - 12 - 8 - 26;
    expect(defaultSniff(withComment(fits))).toEqual(AIFF);
    expect(defaultSniff(withComment(fits + 2))).toBeUndefined();
  });

  it("refuses markup in an early chunk", () => {
    never(form("AIFF", chunk("COMM", common()), chunk("NAME", '<svg onload="x">')));
    never(form("AIFF", chunk("NAME", '<?xml version="1.0"?>x'), chunk("COMM", common())));
  });
});

const CUBE = `# Blender 4.2
mtllib cube.mtl
o Cube
v 1.0 1.0 -1.0
v 1.0 -1.0 -1.0
v 1 .5 -1.5e-3
vt 0.625 0.5
vn 0.0 1.0 0.0
g
g side one
s off
s 1
usemtl Material.001

f 1/1/1 2/1/1 3/1/1
`;
const obj = { extension: ".obj" };
const TRIANGLE = "v 0 0 0\nv 1 0 0\nv 0 1 0\n";
const FACE = `${TRIANGLE}f 1 2 3\n`;
const full = (text: string) => utf8(text + "v 1 2 3\n".repeat(600)).subarray(0, SNIFF_BYTES);

describe("defaultSniff: OBJ", () => {
  it.each([
    ["a typical export", CUBE],
    ["Windows line ends", CUBE.replaceAll("\n", "\r\n")],
    ["no final line end", FACE.trimEnd()],
    ["a final lone carriage return", `${FACE.trimEnd()}\r`],
    ["tabs and spaces around operands", "\tv  0\t0 0 \nv 1 0 0\t\nv 0 1 0\n f 1 2 3 \n"],
    ["weights", FACE.replace("v 0 0 0", "v 0 0 0 1")],
    ["vertex colours", FACE.replace("v 0 0 0", "v 0 0 0 1 .5 0")],
    ["vertex colours with alpha", FACE.replace("v 0 0 0", "v 0 0 0 1 .5 0 1")],
    ["relative references", `${TRIANGLE}f -3 -2 -1\n`],
    ["normals without texture coordinates", `${TRIANGLE}vn 0 0 1\nf 1//1 2//1 3//1\n`],
    ["texture coordinates without normals", `${TRIANGLE}vt 0\nf 1/1 2/1 3/1\n`],
    ["a polygon", `${TRIANGLE}f 1 2 3 2\n`],
    ["lines only", `${TRIANGLE}l 1 2\n`],
    ["points only", `${TRIANGLE}p 1\n`],
    ["references with every digit", `${TRIANGLE}f 19 28 9\n`],
    ["texture coordinates of three numbers", `${FACE}vt 0 0.5 1\n`],
    ["parameter-space vertices", `${FACE}vp 0.1 0.2\n`],
    ["one leading byte order mark", `\ufeff${FACE}`],
    ["display statements", `${FACE}lod 1\nbevel off\nusemap wood\nc_interp on\nshadow_obj a.obj\n`],
    ["non-ASCII names", `# caf\u00e9 \u7acb\u65b9\u4f53 \u{1f9ca}\n${FACE}`],
    ["explicit signs and a trailing point", FACE.replace("v 0 0 0", "v +1. -0 +1.5E+2")],
  ])("recognises %s when .obj is declared", (_name, text) => {
    expect(defaultSniff(utf8(text), obj)).toEqual(OBJ);
  });

  it.each([".obj", "obj", ".OBJ", "  .Obj "])("accepts the declaration %j", (extension) => {
    expect(defaultSniff(utf8(CUBE), { extension })).toEqual(OBJ);
  });

  it.each([
    undefined,
    {},
    { extension: "" },
    { extension: ".txt" },
    { extension: ".fbx" },
    { extension: ".spz" },
    { extension: ".mtl" },
    { extension: ".obj.html" },
    { extension: "o.bj" },
    { extension: ".html" },
    { extension: ".svg" },
    { extension: ".js" },
  ])("never takes a good OBJ for one without its declaration: %j", (hints) => {
    expect(defaultSniff(utf8(CUBE), hints)).toBeUndefined();
  });

  it.each([
    ["empty", ""],
    ["prose", "hello world, this is a text\n"],
    ["prose that starts with a statement letter", "v is for vertex\n"],
    ["JSON", '{"v":[0,0,0]}'],
    ["JavaScript", "alert(document.cookie)\n"],
    ["JavaScript after a good start", `${FACE}alert(1)\n`],
    ["JavaScript on the last, unended line", `${FACE}alert(1)`],
    ["CSS", "g { color: red }\nbody { color: red }\n"],
    ["an MTL file", "newmtl Material\nKd 1 1 1\n"],
    ["comments only", "# a\n# b\n"],
    ["names only", "o a\ng b\nusemtl c\n"],
    ["two vertices", "v 0 0 0\nv 1 0 0\nf 1 2 1\n"],
    ["a whole file with no element", TRIANGLE],
    ["a vertex of two numbers", FACE.replace("v 0 0 0", "v 0 0")],
    ["a vertex of five numbers", FACE.replace("v 0 0 0", "v 0 0 0 1 1")],
    ["a vertex of eight numbers", FACE.replace("v 0 0 0", "v 0 0 0 1 1 1 1 1")],
    ["a vertex that is not numeric", FACE.replace("v 0 0 0", "v 0 0 x")],
    ["a vertex that is not a number", FACE.replace("v 0 0 0", "v 0 0 nan")],
    ["a bare point", FACE.replace("v 0 0 0", "v 0 0 .")],
    ["an exponent with no digits", FACE.replace("v 0 0 0", "v 0 0 1e")],
    ["a comma-separated vertex", FACE.replace("v 0 0 0", "v 0,0,0")],
    ["a normal of two numbers", `${FACE}vn 0 0\n`],
    ["a normal of four numbers", `${FACE}vn 0 0 0 0\n`],
    ["a texture coordinate of four numbers", `${FACE}vt 0 0 0 0\n`],
    ["a texture coordinate of none", `${FACE}vt\n`],
    ["a face of two corners", `${TRIANGLE}f 1 2\n`],
    ["a face with reference zero", `${TRIANGLE}f 0 1 2\n`],
    ["a face with a fourth index", `${TRIANGLE}f 1/1/1/1 2 3\n`],
    ["a face with a fractional index", `${TRIANGLE}f 1.5 2 3\n`],
    ["text after a face", `${TRIANGLE}f 1 2 3 x\n`],
    ["text before a face", `${TRIANGLE}xf 1 2 3\n`],
    ["a line of one point", `${TRIANGLE}l 1\n`],
    ["a point element of none", `${TRIANGLE}p\n`],
    ["an unknown smoothing group", `${FACE}s maybe\n`],
    ["an unknown statement", `${FACE}call other.obj\n`],
    ["a shell statement", `${FACE}csh rm\n`],
    ["a statement in upper case", FACE.replace("v 0", "V 0")],
    ["a name joined to its statement", `${FACE}usemtlx\n`],
    ["a NUL", `# a\0b\n${FACE}`],
    ["a control character", `# a\u001bb\n${FACE}`],
    ["a delete character", `# a\u007fb\n${FACE}`],
    ["a C1 control character", `# a\u0085b\n${FACE}`],
    ["a lone carriage return inside a line", `# a\rb\n${FACE}`],
    ["two byte order marks", `\ufeff\ufeff${FACE}`],
    ["a byte order mark on a later line", FACE.replace("\n", "\n\ufeff")],
  ])("refuses %s even when .obj is declared", (_name, text) => {
    never(utf8(text));
  });

  it.each([
    "<svg onload=alert(1)>",
    "<html>",
    "<!doctype html>",
    "<script>alert(1)</script>",
    "<?xml version='1.0'?>",
    "<img src=x onerror=alert(1)>",
    "<iframe src=//x>",
    "a < b",
  ])("refuses markup anywhere in the window: %s", (markup) => {
    for (const text of [
      `# ${markup}\n${FACE}`,
      `${markup}\n${FACE}`,
      `${FACE}o ${markup}\n`,
      `${FACE}#${"x".repeat(2000)}${markup}`,
    ]) {
      never(utf8(text));
    }
    never(full(`${FACE}# ${"x".repeat(3000)}\nusemtl ${markup}\n`));
  });

  it("refuses text that is not UTF-8", () => {
    never(cat("# caf\xe9\n", FACE));
    never(cat("# \xc0\xbcsvg\xc0\xbe\n", FACE)); // An overlong `<`.
    never(cat([0xff, 0xfe], ...Array.from(FACE, (c) => [c.charCodeAt(0), 0]))); // UTF-16.
    never(cat(...Array.from(FACE, (c) => [0, c.charCodeAt(0)])));
    never(cat(FACE, "# \xe7\xab")); // A character cut off at the end of the whole file.
  });

  it("does not judge a last line the window cuts off, but does judge its characters", () => {
    expect(defaultSniff(full(TRIANGLE), obj)).toEqual(OBJ);
    // `whole` is what separates these: the same tail ends a complete file one byte shorter.
    const tail = (ending: Uint8Array, size: number) => {
      const start = `${FACE}#`;
      return cat(start, "x".repeat(size - start.length - ending.length), ending);
    };
    const cutCharacter = cat("\xe7\xab");
    expect(defaultSniff(tail(cutCharacter, SNIFF_BYTES), obj)).toEqual(OBJ);
    expect(defaultSniff(tail(cutCharacter, SNIFF_BYTES - 1), obj)).toBeUndefined();
    const badCharacter = cat("\xe7\x20");
    expect(defaultSniff(tail(badCharacter, SNIFF_BYTES), obj)).toBeUndefined();
    const cutLine = utf8("\nf 1 2");
    expect(defaultSniff(tail(cutLine, SNIFF_BYTES), obj)).toEqual(OBJ);
    expect(defaultSniff(tail(cutLine, SNIFF_BYTES - 1), obj)).toBeUndefined();
    expect(defaultSniff(tail(cat("\r"), SNIFF_BYTES), obj)).toEqual(OBJ);
    // The line before the cut-off one is complete, so it is judged.
    expect(defaultSniff(tail(utf8("\nalert(1)\n# x"), SNIFF_BYTES), obj)).toBeUndefined();
    expect(defaultSniff(tail(cat("<"), SNIFF_BYTES), obj)).toBeUndefined();
  });

  it("needs three vertices within the window, and no element there", () => {
    const comment = `# ${"x".repeat(4090)}\n`;
    expect(defaultSniff(utf8(comment + FACE), obj)).toBeUndefined();
    expect(defaultSniff(full(TRIANGLE), obj)).toEqual(OBJ);
  });

  it("gives the same answer when handed more than the store's window", () => {
    const long = utf8(`${FACE + "v 1 2 3\n".repeat(600)}not an obj\n`);
    expect(defaultSniff(long, obj)).toEqual(OBJ);
  });

  it("stays fast on lines built to make a pattern backtrack", () => {
    const started = performance.now();
    for (const line of [
      `v ${"1".repeat(4000)}x`,
      `v ${"1 ".repeat(2000)}x`,
      `f ${"1/1/1 ".repeat(650)}x`,
      `f ${"1/".repeat(2000)}`,
      `${" ".repeat(4000)}x`,
      `v 1${" ".repeat(4000)}x`,
    ]) {
      expect(defaultSniff(utf8(line), obj)).toBeUndefined();
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

const MAGIC = "Kaydara FBX Binary  \0\x1a\0";
/** A binary FBX header and its first node record, in the field width its version uses. */
const fbx = (
  version: number,
  o: { name?: string; end?: number; properties?: number; magic?: string; wide?: boolean } = {},
) => {
  const wide = o.wide ?? version >= 7500;
  const { name = "FBXHeaderExtension", properties = 5 } = o;
  const nameEnd = 27 + (wide ? 25 : 13) + name.length;
  const n = wide ? u64le : u32le;
  return cat(
    o.magic ?? MAGIC,
    u32le(version),
    n(o.end ?? nameEnd + properties),
    n(1),
    n(properties),
    [name.length],
    name,
  );
};

describe("defaultSniff: binary FBX", () => {
  it.each([
    ["version 6100", fbx(6100)],
    ["version 7400", fbx(7400)],
    ["the last 32-bit version", fbx(7499)],
    ["the first 64-bit version", fbx(7500)],
    ["version 7700", fbx(7700)],
    ["the lowest version", fbx(6000)],
    ["the highest version", fbx(7999)],
    ["a node with children", fbx(7400, { end: 4_000_000 })],
    ["a longer file", cat(fbx(7500), new Uint8Array(9000))],
    ["a view into a larger buffer", shifted(fbx(7400))],
  ])("recognises %s as an opaque model", (_name, bytes) => {
    expect(defaultSniff(bytes)).toEqual(FBX);
    for (const extension of EXTENSIONS) expect(defaultSniff(bytes, { extension })).toEqual(FBX);
  });

  it.each([
    ["the magic alone", cat(MAGIC)],
    ["the magic and a version", fbx(7400).subarray(0, 27)],
    ["a cut-off version", fbx(7400).subarray(0, 26)],
    ["a cut-off 32-bit node header", fbx(7400).subarray(0, 39)],
    ["a cut-off 64-bit node header", fbx(7500).subarray(0, 51)],
    ["a cut-off node name", fbx(7400).subarray(0, 57)],
    ["magic with one space fewer", fbx(7400, { magic: "Kaydara FBX Binary \0\x1a\0 " })],
    ["magic without its control bytes", fbx(7400, { magic: "Kaydara FBX Binary  \0\0\0" })],
    ["a version that is too old", fbx(5999)],
    ["a version that is too new", fbx(8000)],
    ["32-bit fields in a 64-bit version", fbx(7500, { wide: false })],
    ["64-bit fields in a 32-bit version", fbx(7400, { wide: true })],
    ["an unnamed node", fbx(7400, { name: "" })],
    ["a node name that is not an identifier", fbx(7400, { name: "FBX Header" })],
    ["a node name that starts with a digit", fbx(7400, { name: "1FBX" })],
    ["a node that ends before its properties do", fbx(7400, { end: 27 + 13 + 18 + 4 })],
    ["a 64-bit node that ends too early", fbx(7500, { end: 27 + 25 + 18 + 4 })],
    ["the empty node that ends a file", cat(MAGIC, u32le(7400), new Uint8Array(13))],
  ])("refuses %s, whatever is declared", (_name, bytes) => {
    never(bytes);
  });

  it("refuses a binary FBX that carries markup near its start", () => {
    never(cat(fbx(7400), "<script>alert(1)</script>"));
  });
});

const ASCII_FBX = `; FBX 7.4.0 project file
; Copyright (C) 1997-2015 Autodesk Inc. and/or its licensors.
; ----------------------------------------------------

FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
\tCreator: "Example"
}
`;
const declaredFbx = { extension: ".fbx" };

describe("defaultSniff: ASCII FBX", () => {
  it.each([
    ["version 7", ASCII_FBX],
    ["version 6", ASCII_FBX.replace("7.4.0", "6.1.0").replace("7400", "6100")],
    ["Windows line ends", ASCII_FBX.replaceAll("\n", "\r\n")],
    ["a file longer than the window", ASCII_FBX + "; x\n".repeat(2000)],
  ])("recognises %s when .fbx is declared, as an opaque type", (_name, text) => {
    expect(defaultSniff(utf8(text), declaredFbx)).toEqual(FBX);
    for (const extension of ["", ".txt", ".obj", ".html", ".svg"]) {
      expect(defaultSniff(utf8(text), { extension })).toBeUndefined();
    }
    expect(defaultSniff(utf8(text))).toBeUndefined();
  });

  it.each([
    ["empty", ""],
    ["the first comment alone", "; FBX 7.4.0 project file\n"],
    ["another first line", `\n${ASCII_FBX}`],
    ["text before the first comment", `x${ASCII_FBX}`],
    ["text before the header", ASCII_FBX.replace("FBXHeaderExtension", "xFBXHeaderExtension")],
    ["text after the header opens", ASCII_FBX.replace("{", "{ alert(1)")],
    ["text before the version", ASCII_FBX.replace("FBXVersion", "xFBXVersion")],
    ["text after the first comment", ASCII_FBX.replace("project file", "project file; x")],
    ["an unknown major version", ASCII_FBX.replace("7.4.0", "5.0.0")],
    ["a first line with no version", ASCII_FBX.replace("7.4.0 ", "")],
    ["another first statement", ASCII_FBX.replace("FBXHeaderExtension", "alert")],
    ["a statement before the header", ASCII_FBX.replace("\n\n", "\nalert(1)\n")],
    ["a header that does not open", ASCII_FBX.replace("{", "")],
    ["no version statement", ASCII_FBX.replace("FBXVersion", "Version")],
    ["a version out of range", ASCII_FBX.replace("7400", "8400")],
    ["a version with trailing text", ASCII_FBX.replace("7400", "7400 x")],
    ["a control character", ASCII_FBX.replace("Example", "Ex\u0000ample")],
    ["markup late in the window", `${ASCII_FBX}; ${"x".repeat(2000)}<img src=x>\n`],
    ["markup in a string", ASCII_FBX.replace("Example", "<svg>")],
    ["two byte order marks", `\ufeff\ufeff${ASCII_FBX}`],
  ])("refuses %s even when .fbx is declared", (_name, text) => {
    never(utf8(text));
  });

  it("accepts one leading byte order mark", () => {
    const bytes = utf8(`\ufeff${ASCII_FBX}`);
    expect(defaultSniff(bytes, { extension: ".fbx" })?.extension).toBe(".fbx");
  });

  it("refuses text that is not UTF-8, and a version beyond the window", () => {
    never(cat(ASCII_FBX, "; \xe9\n"));
    never(utf8(ASCII_FBX.replace("{\n", `{\n${"; x\n".repeat(1100)}`)));
  });
});

const pmx = cat("PMX ", f32le(2), [8, 0, 0, 1, 1, 1, 1, 1, 1], u32le(4), "n\0a\0");
const pmdOf = (vertices: number, version = 1) =>
  cat("Pmd", f32le(version), new Uint8Array(276), u32le(vertices));

describe("defaultSniff: PMX and PMD", () => {
  it.each([
    ["PMX 2.0", pmx, ".pmx"],
    ["PMX 2.1", cat("PMX ", f32le(2.1), pmx.subarray(8)), ".pmx"],
    ["PMX in UTF-8 with four extra UV sets", patched(pmx, { 9: 1, 10: 4 }), ".pmx"],
    ["PMX with every index size", patched(pmx, { 11: 2, 12: 4, 16: 4 }), ".pmx"],
    ["PMX with an unnamed model", patched(pmx, { 17: 0 }).subarray(0, 21), ".pmx"],
    ["PMX through a view", shifted(pmx), ".pmx"],
    ["PMD", pmdOf(8000), ".pmd"],
    ["PMD with one vertex", pmdOf(1), ".pmd"],
    ["PMD with the most vertices", pmdOf(65536), ".pmd"],
    ["PMD through a view", shifted(pmdOf(3)), ".pmd"],
  ])("recognises %s as an opaque model", (_name, bytes, extension) => {
    for (const declared of [undefined, ...EXTENSIONS]) {
      expect(defaultSniff(bytes, { extension: declared })).toEqual(opaque(extension));
    }
  });

  it.each([
    ["the PMX magic alone", cat("PMX ")],
    ["PMX cut before the name", pmx.subarray(0, 20)],
    ["PMX in another case", patched(pmx, { 0: 0x70 })],
    ["PMX without its space", patched(pmx, { 3: 0 })],
    ["PMX 1.0", cat("PMX ", f32le(1), pmx.subarray(8))],
    ["PMX 2.2", cat("PMX ", f32le(2.2), pmx.subarray(8))],
    ["PMX with seven settings", patched(pmx, { 8: 7 })],
    ["PMX with an unknown encoding", patched(pmx, { 9: 2 })],
    ["PMX with five extra UV sets", patched(pmx, { 10: 5 })],
    ["PMX with a first index size of 3", patched(pmx, { 11: 3 })],
    ["PMX with a last index size of 0", patched(pmx, { 16: 0 })],
    ["PMX with a negative name length", patched(pmx, { 20: 0x80 })],
    ["the PMD magic alone", cat("Pmd", f32le(1))],
    ["PMD cut inside its vertex count", pmdOf(3).subarray(0, 286)],
    ["PMD in another case", patched(pmdOf(3), { 0: 0x70 })],
    ["PMD 2.0", pmdOf(3, 2)],
    ["PMD with no vertices", pmdOf(0)],
    ["PMD with more vertices than its indices reach", pmdOf(65537)],
  ])("refuses %s, whatever is declared", (_name, bytes) => {
    never(bytes);
  });

  it("refuses either with markup near its start", () => {
    never(cat(pmx, "<html>"));
    const marked = pmdOf(3);
    marked.set(utf8("<svg/onload=x>"), 30);
    never(marked);
  });
});

describe("defaultSniff: what stays refused", () => {
  it.each([
    ["glTF JSON", '{"asset":{"version":"2.0"}}', ".gltf"],
    ["VMD motion", `Vocaloid Motion Data 0002${"\0".repeat(40)}`, ".vmd"],
    ["BVH motion", "HIERARCHY\nROOT Hips\n{\n  OFFSET 0 0 0\n", ".bvh"],
    ["CSV", "a,b\n1,2\n", ".csv"],
    ["BMP", `BM${"\0".repeat(60)}`, ".bmp"],
    ["AVI", "RIFF\0\0\0\0AVI LIST", ".avi"],
    ["SVG", '<svg xmlns="http://www.w3.org/2000/svg"/>', ".svg"],
    ["HTML", "<!doctype html><p>x", ".html"],
  ])("%s", (_name, text, extension) => {
    never(utf8(text));
    expect(defaultSniff(utf8(text), { extension })).toBeUndefined();
  });
});
