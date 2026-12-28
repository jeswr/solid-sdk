// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/** Bounded ISO BMFF metadata reader and in-place privacy rebuild. */
import { tellsPosition, textTrackProblem } from "./movie-text.js";

export interface VideoMetadata {
  created?: string;
  durationSeconds?: number;
  location?: { lat: number; long: number };
}
export class VideoLocationError extends Error {
  override name = "VideoLocationError";
}
interface Box {
  start: number;
  payload: number;
  end: number;
  type: string;
  parent: string;
  metadata: boolean;
  sampleTable: boolean;
}
const CONTAINERS = new Set([
  "moov",
  "moof",
  "traf",
  "udta",
  "trak",
  "mdia",
  "minf",
  "stbl",
  "edts",
  "dinf",
  "meta",
  "ilst",
  "stsd",
]);
const METADATA = new Set(["moov", "trak", "udta", "meta", "ilst", "keys", "xml ", "uuid", "XMP_"]);
const MAX_BOXES = 100_000;
const UNREADABLE =
  "This video's structure couldn't be fully checked, so it wasn't uploaded. Location can only be removed from videos that can be read completely.";
const WAY_FORWARD = "Export or convert the video without it, then upload it again.";
const JPEG_TRACK = `This video holds still pictures, which can carry their own location and can't be cleaned here, so it wasn't uploaded. ${WAY_FORWARD}`;
const STREAM_TRACK = `This video has a track whose real format can't be confirmed as ordinary video or audio, so it wasn't uploaded. ${WAY_FORWARD}`;
const FLAC_TRACK = `This video has an audio track with embedded tags or pictures that can't be cleaned, so it wasn't uploaded. ${WAY_FORWARD}`;
const refusal = (what: string) =>
  `This video has ${what} that can't be kept safely while removing location, so it wasn't uploaded. Uploading it without that track would lose it without telling you. ${WAY_FORWARD}`;
function typeAt(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

/** Invalid child extents invalidate the whole walk; no partial location scrub is safe. */
function* boxes(bytes: Uint8Array): Generator<Box> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pending = [
    { start: 0, end: bytes.length, parent: "", metadata: false, sampleTable: false },
  ];
  let count = 0;
  while (pending.length) {
    const range = pending.pop() as {
      start: number;
      end: number;
      parent: string;
      metadata: boolean;
      sampleTable: boolean;
    };
    let start = range.start;
    while (start < range.end) {
      const remaining = range.end - start;
      // A nested zero size is ambiguous with a QuickTime terminator. Accept only
      // zero padding after it; a to-end child could otherwise hide later metadata.
      if (range.parent && remaining >= 4 && view.getUint32(start) === 0) {
        if (bytes.subarray(start + 4, range.end).some((value) => value !== 0))
          throw new VideoLocationError(UNREADABLE);
        break;
      }
      if (++count > MAX_BOXES || remaining < 8) throw new VideoLocationError(UNREADABLE);
      const size32 = view.getUint32(start);
      const header = size32 === 1 ? 16 : 8;
      if (remaining < header) throw new VideoLocationError(UNREADABLE);
      const size =
        size32 === 1
          ? Number(view.getBigUint64(start + 8))
          : size32 === 0
            ? range.end - start
            : size32;
      if (!Number.isSafeInteger(size) || size < header || size > remaining)
        throw new VideoLocationError(UNREADABLE);
      const end = start + size;
      const type = typeAt(bytes, start + 4);
      const box = {
        start,
        end,
        payload: start + header,
        type,
        parent: range.parent,
        metadata: range.metadata || METADATA.has(type),
        sampleTable: range.sampleTable || type === "stbl" || type === "stsd",
      };
      yield box;
      if (CONTAINERS.has(type)) {
        // QuickTime meta starts directly with hdlr; ISO meta has version/flags first.
        const quickTime =
          type === "meta" && end - box.payload >= 8 && typeAt(bytes, box.payload + 4) === "hdlr";
        const prefix = type === "stsd" ? 8 : type === "meta" && !quickTime ? 4 : 0;
        const childStart = box.payload + prefix;
        if (childStart > end) throw new VideoLocationError(UNREADABLE);
        pending.push({
          start: childStart,
          end,
          parent: type,
          metadata: box.metadata,
          sampleTable: box.sampleTable,
        });
      }
      start = end;
    }
  }
}

function movieHeader(bytes: Uint8Array, box: Box): VideoMetadata {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = box.payload;
  const version = bytes[offset];
  if ((version !== 0 && version !== 1) || box.end - offset < (version === 1 ? 32 : 20)) return {};
  const created =
    version === 1 ? view.getBigUint64(offset + 4) : BigInt(view.getUint32(offset + 4));
  const timescale = view.getUint32(offset + (version === 1 ? 20 : 12));
  const duration =
    version === 1 ? view.getBigUint64(offset + 24) : BigInt(view.getUint32(offset + 16));
  const unsetDuration = version === 1 ? BigInt("0xffffffffffffffff") : BigInt("0xffffffff");
  const metadata: VideoMetadata = {};
  // Limit to ordinary ISO years supported by the photo model, before constructing a Date.
  if (created > 0 && created <= BigInt("255485145599"))
    metadata.created = new Date(Number(created) * 1000 - 2082844800000).toISOString();
  if (timescale > 0 && duration !== unsetDuration && duration <= BigInt(Number.MAX_SAFE_INTEGER))
    metadata.durationSeconds = Number(duration) / timescale;
  return metadata;
}

function location(bytes: Uint8Array, box: Box): VideoMetadata["location"] {
  if (box.end - box.payload < 4) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = view.getUint16(box.payload);
  if (length > box.end - box.payload - 4) return undefined;
  const text = new TextDecoder().decode(bytes.subarray(box.payload + 4, box.payload + 4 + length));
  const match = /^([+-]\d{2}(?:\.\d+)?)([+-]\d{3}(?:\.\d+)?)(?:[+-]\d+(?:\.\d+)?)?\/$/u.exec(text);
  if (!match) return undefined;
  const lat = Number(match[1]);
  const long = Number(match[2]);
  return Math.abs(lat) <= 90 && Math.abs(long) <= 180
    ? { lat: lat || 0, long: long || 0 }
    : undefined;
}

/**
 * The 3GPP `loci` box (3GPP TS 26.244), which FFmpeg's MP4 muxer writes for a location: a
 * FullBox with a language, a null-terminated name (UTF-8, or UTF-16 after a byte order mark),
 * a role byte, then longitude, latitude and altitude as signed 16.16 fixed-point degrees.
 */
function locationInformation(bytes: Uint8Array, box: Box): VideoMetadata["location"] {
  let offset = box.payload + 6;
  const utf16 = bytes[offset] === 0xfe && bytes[offset + 1] === 0xff;
  for (let step = utf16 ? 2 : 1; ; offset += step) {
    if (offset + step > box.end) return undefined;
    if (bytes[offset] === 0 && (!utf16 || bytes[offset + 1] === 0)) break;
  }
  offset += utf16 ? 3 : 2;
  if (offset + 8 > box.end) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const long = view.getInt32(offset) / 65536;
  const lat = view.getInt32(offset + 4) / 65536;
  return Math.abs(lat) <= 90 && Math.abs(long) <= 180
    ? { lat: lat || 0, long: long || 0 }
    : undefined;
}

export function readVideoMetadata(input: Uint8Array | ArrayBuffer): VideoMetadata {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const result: VideoMetadata = {};
  let located: VideoMetadata["location"];
  try {
    for (const box of boxes(bytes)) {
      if (box.type === "mvhd" && box.parent === "moov")
        Object.assign(result, movieHeader(bytes, box));
      if (box.type === "©xyz") {
        const point = location(bytes, box);
        if (point) result.location = point;
      }
      // A QuickTime/ISO 6709 location wins; a 3GPP one is read when there is no other.
      if (box.type === "loci") located ??= locationInformation(bytes, box);
    }
  } catch {
    return {};
  }
  if (!result.location && located) result.location = located;
  return result;
}

const AUDIO_FORMATS = new Set(
  "mp4a ac-3 ec-3 Opus fLaC alac lpcm sowt twos ipcm fpcm in24 in32 fl32 fl64 ulaw alaw apac samr sawb .mp3 ima4".split(
    " ",
  ),
);
/** Subtitle and chapter formats that can be read, and so kept when they tell no position. */
const READABLE_TEXT = new Set(["tx3g", "text", "wvtt"]);
const SAMPLE_FORMATS = new Set([
  ...AUDIO_FORMATS,
  ..."avc1 avc3 hvc1 hev1 dvh1 dvhe mp4v av01 vp08 vp09 tmcd apcn apch apcs apco ap4h ap4x jpeg mjpa mjpb".split(
    " ",
  ),
  "raw ",
]);
/** A text entry is looked at as a whole, once it is known what its track is for. */
const ENTRY_FORMATS = new Set([...SAMPLE_FORMATS, ...READABLE_TEXT]);
const JPEG_FORMATS = new Set(["jpeg", "mjpa", "mjpb"]);
const AV_HANDLERS = new Set(["vide", "soun", "tmcd"]);
// Timed-metadata tracks can carry location (phone, action-camera and drone telemetry). They are
// removed on purpose, and that never needs a refusal.
const TIMED_METADATA_HANDLERS = new Set(["meta", "mebx", "gpmd", "djmd", "rtmd", "gps ", "camm"]);
const TIMED_METADATA_FORMATS = new Set([
  "mebx",
  "gpmd",
  "djmd",
  "rtmd",
  "gps ",
  "camm",
  "mett",
  "metx",
  "urim",
]);
// An `mp4v`/`mp4a` sample entry only says "MPEG-4 elementary stream"; the esds object type says
// what the samples really are (0x6C JPEG and 0x6D PNG frames carry their own EXIF). Keep only
// these: MPEG-4 Visual (0x20), MPEG-2 Visual (0x60-0x65), MPEG-1 Visual (0x6A) for video;
// MPEG-4 AAC (0x40), MPEG-2 AAC (0x66-0x68), MPEG-2 and MPEG-1 audio (0x69, 0x6B) for audio, and
// the speech, Dolby, DTS, Opus and other audio streams registered with the MP4 authority
// (0xA0-0xAF, and 0xD1 and 0xE1 as older phones wrote them). Vorbis (0xDD) carries free-form tags.
const VIDEO_OBJECT_TYPES = new Set([0x20, 0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x6a]);
const AUDIO_OBJECT_TYPES = new Set([
  0x40, 0x66, 0x67, 0x68, 0x69, 0x6b, 0xa0, 0xa1, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xab, 0xac,
  0xad, 0xae, 0xd1, 0xe1,
]);
const VORBIS = 0xdd;
const TEXT_HANDLERS = new Set(["text", "sbtl", "subt", "clcp", "cc  ", "tx3g"]);
const TEXT_FORMATS = new Set(["tx3g", "text", "wvtt", "stpp", "sbtt", "c608", "c708"]);
const CODEC_BOXES = new Set(
  "avcC hvcC dvcC dvvC av1C vpcC esds dOps dfLa alac dac3 dec3 btrt pasp colr clap fiel gama chan wave mdcv clli CoLL SmDm dapa damr chnl".split(
    " ",
  ),
);
/** The configuration and channel layout of spatial audio, which are read only there. */
const SPATIAL_ONLY = new Set(["dapa", "chnl"]);
const DATA_REFERENCES = new Set(["alis", "url ", "urn "]);
/** Kept sample groups and the size of each `sgpd` entry; `alst` entries vary (sst-vp5y). */
const SAMPLE_GROUPS = new Map<string, number | undefined>([
  ["roll", 2],
  ["prol", 2],
  ["rap ", 1],
  ["sync", 1],
  ["tele", 1],
  ["alst", undefined],
  ["tscl", 20],
  ["stsa", 0],
  ["sap ", 1],
]);
/** Leaf boxes made only of fixed fields, by payload length (FullBox headers included). */
const FIXED_FIELDS: Record<string, number> = {
  btrt: 12,
  pasp: 8,
  clap: 32,
  fiel: 2,
  gama: 4,
  mdcv: 24,
  clli: 4,
  CoLL: 8,
  // A FullBox header, eight u16 chromaticities and two u32 luminances.
  SmDm: 28,
  dvcC: 24,
  dvvC: 24,
  dac3: 3,
  frma: 4,
  enda: 2,
  nmhd: 4,
  gmin: 16,
  trep: 8,
  // AMR: vendor, decoder version, mode set, mode change period and frames per sample.
  damr: 9,
  sthd: 4,
  // The end of a QuickTime list holds nothing.
  "\0\0\0\0": 0,
};
/** H.264 parameter sets (SPS, PPS, SPS extension) and HEVC ones (VPS, SPS, PPS, SEI). */
const HEVC_CONFIG_NALS = new Set([32, 33, 34, 39, 40]);
const AVC_HIGH_PROFILES = new Set([100, 110, 122, 144]);
/** ICC tags a colour transform reads; every other tag's data (text, vendor) is zero-filled. */
const ICC_COLOUR_TAGS = new Set(
  "wtpt bkpt rXYZ gXYZ bXYZ rTRC gTRC bTRC kTRC chad chrm lumi cicp A2B0 A2B1 A2B2 B2A0 B2A1 B2A2 gamt meas view tech".split(
    " ",
  ),
);
const ALLOWED: Record<string, ReadonlySet<string>> = Object.fromEntries(
  Object.entries({
    "": "ftyp styp moov mdat moof mfra sidx free skip wide",
    moov: "mvhd trak mvex",
    mvex: "mehd trex trep",
    trak: "tkhd edts mdia tref",
    tref: "chap fall",
    edts: "elst",
    mdia: "mdhd hdlr minf",
    minf: "vmhd smhd nmhd sthd gmhd dinf stbl",
    gmhd: "gmin tmcd text",
    dinf: "dref",
    stbl: "stsd stts ctts cslg stss stps stsh sdtp stsc stsz stz2 stco co64 sbgp sgpd saiz saio subs",
    moof: "mfhd traf",
    traf: "tfhd tfdt trun sbgp sgpd saiz saio subs",
    mfra: "tfra mfro",
  }).map(([parent, types]) => [parent, new Set(types.split(" "))]),
);
// These four-character types include spaces (and QuickTime's wave terminator).
ALLOWED.dref = DATA_REFERENCES;
ALLOWED.wave = new Set(["frma", "esds", "enda", "\0\0\0\0"]);

function readable(condition: unknown): asserts condition {
  if (!condition) throw new VideoLocationError(UNREADABLE);
}

/** Every integer read is bounded by its own box, including variable-width iloc fields. */
class Cursor {
  position: number;
  constructor(
    readonly bytes: Uint8Array,
    readonly end: number,
    start: number,
  ) {
    this.position = start;
  }
  uint(width: number): number {
    readable(width <= 8 && this.position + width <= this.end);
    let value = 0;
    for (let index = 0; index < width; index++)
      value = value * 256 + (this.bytes[this.position++] as number);
    readable(Number.isSafeInteger(value));
    return value;
  }
  done() {
    readable(this.position === this.end);
  }
}
interface Atom {
  start: number;
  payload: number;
  end: number;
  type: string;
  children: Atom[];
  keep: boolean;
  origin: number;
  meta: Atom | undefined;
  /** Retained leaf boxes keep only this many payload bytes; the rest is zero-filled. */
  defined?: number | undefined;
  /** Free-form ranges inside a retained box (ICC text tags, esds URL) that are zero-filled. */
  zero?: [number, number][] | undefined;
}
const cursor = (bytes: Uint8Array, atom: Atom) => new Cursor(bytes, atom.end, atom.payload);
function one(atom: Atom, ...types: string[]): Atom {
  const matches = atom.children.filter((child) => types.includes(child.type));
  readable(matches.length === 1);
  return matches[0] as Atom;
}

/** Unsigned LEB128 (AV1 OBU sizes): at most 8 bytes. */
function leb128(reader: Cursor): number {
  let value = 0;
  for (let index = 0; index < 8; index++) {
    const byte = reader.uint(1);
    value += (byte & 0x7f) * 2 ** (7 * index);
    if (!(byte & 0x80)) return value;
  }
  throw new VideoLocationError(UNREADABLE);
}
/** Length-prefixed NAL units whose type (from the NAL header) is one of `types`. */
function parameterSets(
  bytes: Uint8Array,
  reader: Cursor,
  count: number,
  type: (header: number) => boolean,
) {
  for (let index = 0; index < count; index++) {
    const length = reader.uint(2);
    readable(length > 0 && reader.position + length <= reader.end);
    readable(type(bytes[reader.position] as number));
    reader.position += length;
  }
}
/**
 * Codec configuration records (sst-vp5y). Parameter sets and AV1 config OBUs are codec
 * bitstream, kept as the codec needs them (like the samples themselves); only a box's trailing
 * bytes are dropped, and a record holding any other kind of unit refuses.
 */
function configLength(bytes: Uint8Array, atom: Atom, parent: string): number | undefined {
  const size = atom.end - atom.payload;
  const reader = cursor(bytes, atom);
  switch (atom.type) {
    case "avcC": {
      readable(reader.uint(1) === 1);
      const profile = reader.uint(1);
      reader.uint(3); // compatibility, level, length size
      parameterSets(bytes, reader, reader.uint(1) & 31, (header) => (header & 31) === 7);
      parameterSets(bytes, reader, reader.uint(1), (header) => (header & 31) === 8);
      if (AVC_HIGH_PROFILES.has(profile) && reader.end - reader.position >= 4) {
        reader.uint(3); // chroma format and bit depths, then the SPS extension count
        parameterSets(bytes, reader, reader.uint(1), (header) => (header & 31) === 13);
      }
      return reader.position - atom.payload;
    }
    case "hvcC": {
      reader.position += 22;
      const arrays = reader.uint(1);
      for (let index = 0; index < arrays; index++) {
        const type = reader.uint(1) & 0x3f;
        readable(HEVC_CONFIG_NALS.has(type));
        parameterSets(bytes, reader, reader.uint(2), (header) => ((header >> 1) & 0x3f) === type);
      }
      return reader.position - atom.payload;
    }
    case "av1C": {
      // configOBUs: an optional sequence header (1) and metadata (5) OBUs, to the box's end.
      readable(reader.uint(1) === 0x81);
      reader.uint(3);
      while (reader.position < reader.end) {
        const header = reader.uint(1);
        readable(!(header & 0x80) && [1, 5].includes((header >> 3) & 15));
        if (header & 4) reader.uint(1);
        if (!(header & 2)) break; // no size field: it runs to the end
        const length = leb128(reader);
        readable(reader.position + length <= reader.end);
        reader.position += length;
      }
      return size;
    }
    case "vpcC": {
      const version = reader.uint(1);
      readable(version <= 1);
      const fixed = version === 1 ? 12 : 10;
      const length = fixed + cursorAt(bytes, atom, fixed - 2).uint(2);
      readable(length <= size);
      return length;
    }
    case "dOps": {
      readable(size >= 11 && reader.uint(1) === 0);
      const channels = reader.uint(1);
      const length = 11 + (bytes[atom.payload + 10] ? 2 + channels : 0);
      readable(length <= size);
      return length;
    }
    case "dec3": {
      const substreams = (reader.uint(2) & 7) + 1;
      for (let index = 0; index < substreams; index++) {
        reader.uint(2);
        if ((reader.uint(1) >> 1) & 15) reader.uint(1); // chan_loc of dependent substreams
      }
      // An optional Dolby Atmos (JOC) flag and complexity index follow in two bytes.
      return Math.min(size, reader.position - atom.payload + 2);
    }
    case "chan": {
      readable(size >= 16);
      const length = 16 + cursorAt(bytes, atom, 12).uint(4) * 20;
      readable(length <= size);
      return length;
    }
    case "alac":
      // The ALACSpecificConfig inside an `alac` entry (the entry itself is not trimmed).
      if (parent !== "alac") return undefined;
      readable(size >= 28);
      return 28;
    default: {
      const fixed = FIXED_FIELDS[atom.type];
      if (fixed === undefined) return undefined;
      readable(size >= fixed);
      return fixed;
    }
  }
}
/**
 * The `sgpd` payload its entries account for, or null when an entry is not the size its
 * grouping type defines (the box is then neutralised like an unlisted grouping type).
 */
function sampleGroupLength(bytes: Uint8Array, atom: Atom): number | null {
  const reader = cursor(bytes, atom);
  const version = reader.uint(1);
  reader.uint(3);
  if (version > 2) return null;
  const group = typeAt(bytes, reader.position);
  reader.uint(4);
  const fixed = SAMPLE_GROUPS.get(group);
  const length = version === 1 ? reader.uint(4) : fixed;
  if (version === 2) reader.uint(4); // default_sample_description_index
  const count = reader.uint(4);
  const perEntry = version === 1 && length === 0;
  if (!perEntry && (length === undefined || (fixed !== undefined && length !== fixed))) return null;
  if (!perEntry && group !== "alst") {
    const total = reader.position - atom.payload + count * (length as number);
    readable(Number.isSafeInteger(total) && total <= atom.end - atom.payload);
    return total;
  }
  for (let index = 0; index < count; index++) {
    const entry = perEntry ? reader.uint(4) : (length as number);
    if (fixed !== undefined && entry !== fixed) return null;
    const end = reader.position + entry;
    readable(end <= reader.end);
    if (group === "alst") {
      // roll_count, first_output_sample, roll_count offsets, then (output, total) pairs.
      if (entry < 4) return null;
      const rolls = new Cursor(bytes, end, reader.position).uint(2);
      if (entry < 4 + rolls * 4 || (entry - 4 - rolls * 4) % 4 !== 0) return null;
    }
    reader.position = end;
  }
  return reader.position - atom.payload;
}
/** The ES_Descriptor of an `esds` box: its end, any URL string, and its child descriptors. */
function esDescriptor(bytes: Uint8Array, esds: Atom) {
  const outer = cursor(bytes, esds);
  readable(outer.uint(4) === 0 && outer.uint(1) === 0x03);
  const length = descriptorLength(outer); // read first: it advances the position
  const end = outer.position + length;
  readable(end <= esds.end);
  const es = new Cursor(bytes, end, outer.position);
  es.uint(2); // ES_ID
  const flags = es.uint(1);
  if (flags & 0x80) es.uint(2); // dependsOn_ES_ID
  let url: [number, number] | undefined;
  if (flags & 0x40) {
    const urlLength = es.uint(1); // read first: it advances the position
    url = [es.position, es.position + urlLength];
    es.position += urlLength;
  }
  if (flags & 0x20) es.uint(2); // OCR_ES_ID
  readable(es.position <= end);
  const children: { tag: number; start: number; end: number }[] = [];
  while (es.position < end) {
    const tag = es.uint(1);
    const size = descriptorLength(es);
    const next = es.position + size;
    readable(next <= end);
    children.push({ tag, start: es.position, end: next });
    es.position = next;
  }
  return { end, url, children };
}
/**
 * Free-form bytes of an ICC profile (sst-vp5y): the data of every tag a colour transform does
 * not read (descriptions, copyright, device and vendor tags) except its type signature,
 * unreferenced gaps, the creation date and time, the device manufacturer, model and creator
 * fields, the profile ID (an MD5 of the old bytes; zero means "not computed") and the reserved
 * header tail. Tag table entries and colour tags stay as they are.
 */
function iccFreeText(bytes: Uint8Array, start: number, length: number): [number, number][] {
  readable(length >= 132);
  const table = new Cursor(bytes, start + length, start + 128);
  const count = table.uint(4);
  readable(count <= (length - 132) / 12);
  const kept: [number, number][] = [[0, 132 + count * 12]];
  for (let index = 0; index < count; index++) {
    const signature = typeAt(bytes, table.position);
    table.uint(4);
    const offset = table.uint(4);
    const size = table.uint(4);
    readable(offset >= 132 + count * 12 && offset + size <= length);
    // Another tag keeps only its 4-byte type signature (its reserved bytes must be zero), so
    // strict ICC readers still see a typed, empty element rather than an unknown one.
    kept.push([offset, offset + (ICC_COLOUR_TAGS.has(signature) ? size : size >= 8 ? 4 : 0)]);
  }
  kept.sort((left, right) => left[0] - right[0]);
  const zero: [number, number][] = [
    // Creation date and time: a profile generated on capture can carry a capture timestamp.
    [start + 24, start + 36],
    [start + 48, start + 56],
    [start + 80, start + 100],
    // Reserved; must be zero, but can carry data.
    [start + 100, start + 128],
  ];
  let position = 0;
  for (const [from, to] of kept) {
    if (from > position) zero.push([start + position, start + from]);
    position = Math.max(position, to);
  }
  if (position < length) zero.push([start + position, start + length]);
  return zero;
}
/** Free-form ranges of a retained box that are zero-filled while the box itself stays. */
function freeText(bytes: Uint8Array, atom: Atom): [number, number][] | undefined {
  if (atom.type === "colr" && atom.end - atom.payload >= 8) {
    const kind = typeAt(bytes, atom.payload);
    if (kind === "prof" || kind === "rICC")
      return iccFreeText(bytes, atom.payload + 4, cursorAt(bytes, atom, 4).uint(4));
  }
  if (atom.type === "esds") {
    // Only the decoder and sync-layer configuration are read; other descriptors (language,
    // IPI, extensions) and a URL string can hold free text.
    const { url, children } = esDescriptor(bytes, atom);
    return [
      ...(url ? [url] : []),
      ...children
        .filter((child) => child.tag !== 0x04 && child.tag !== 0x06)
        .map((child): [number, number] => [child.start, child.end]),
    ];
  }
  return undefined;
}

/** Payload length a retained leaf box's own fields account for; trailing bytes are not kept. */
function definedLength(bytes: Uint8Array, atom: Atom, parent: string): number | undefined {
  const size = atom.end - atom.payload;
  const version = size > 0 ? (bytes[atom.payload] as number) : 0;
  const fixed = (...lengths: [number, number]) => {
    readable(version <= 1);
    const length = lengths[version] as number;
    readable(size >= length);
    return length;
  };
  const counted = (header: number, each: number) => {
    const reader = cursor(bytes, atom);
    reader.uint(4);
    const length = header + reader.uint(4) * each;
    readable(Number.isSafeInteger(length) && length <= size);
    return length;
  };
  switch (atom.type) {
    case "ftyp":
    case "styp":
      readable(size >= 8);
      return size - ((size - 8) % 4);
    case "mvhd":
      return fixed(100, 112);
    case "tkhd":
      return fixed(84, 96);
    case "mdhd":
      return fixed(24, 36);
    case "mehd":
    case "tfdt":
      return fixed(8, 12);
    case "vmhd":
      readable(size >= 12);
      return 12;
    case "smhd":
    case "mfhd":
    case "mfro":
      readable(size >= 8);
      return 8;
    case "stts":
    case "ctts":
      return counted(8, 8);
    case "stss":
    case "stps":
      return counted(8, 4);
    case "elst":
      readable(version <= 1);
      return counted(8, version === 1 ? 20 : 12);
    case "cslg":
      return fixed(24, 44);
    case "tfra": {
      // track_ID, the three length-size fields and the entry count, then each entry's time and
      // moof offset (64-bit in version 1) and its 1-4 byte traf, trun and sample numbers.
      readable(version <= 1 && size >= 16);
      const reader = cursorAt(bytes, atom, 8);
      const sizes = reader.uint(4);
      const each =
        (version === 1 ? 16 : 8) + ((sizes >> 4) & 3) + ((sizes >> 2) & 3) + (sizes & 3) + 3;
      const length = 16 + reader.uint(4) * each;
      readable(Number.isSafeInteger(length) && length <= size);
      return length;
    }
    case "colr": {
      // nclx/nclc are fixed; an ICC profile (prof/rICC) keeps only the size it declares.
      if (size < 4) return undefined;
      const kind = typeAt(bytes, atom.payload);
      const length =
        kind === "nclx"
          ? 11
          : kind === "nclc"
            ? 10
            : kind === "prof" || kind === "rICC"
              ? 4 + cursorAt(bytes, atom, 4).uint(4)
              : undefined;
      readable(length === undefined || length <= size);
      return length;
    }
    case "stsh":
      return counted(8, 8);
    case "sbgp": {
      readable(version <= 1);
      const header = version === 1 ? 12 : 8;
      const length = header + 4 + cursorAt(bytes, atom, header).uint(4) * 8;
      readable(Number.isSafeInteger(length) && length <= size);
      return length;
    }
    case "saiz": {
      const reader = cursorAt(bytes, atom, 1);
      const flags = reader.uint(3);
      if (flags & 1) reader.position += 8; // aux_info_type and its parameter
      const defaultSize = reader.uint(1);
      const count = reader.uint(4);
      const length = reader.position - atom.payload + (defaultSize ? 0 : count);
      readable(length <= size);
      return length;
    }
    case "saio": {
      readable(version <= 1);
      const reader = cursorAt(bytes, atom, 1);
      if (reader.uint(3) & 1) reader.position += 8; // aux_info_type and its parameter
      const length = reader.position - atom.payload + 4 + reader.uint(4) * (version ? 8 : 4);
      readable(Number.isSafeInteger(length) && length <= size);
      return length;
    }
    case "subs": {
      readable(version <= 1);
      const reader = cursorAt(bytes, atom, 4);
      const entries = reader.uint(4);
      for (let entry = 0; entry < entries; entry++) {
        reader.uint(4); // sample_delta
        const count = reader.uint(2);
        const length = count * ((version ? 4 : 2) + 6);
        readable(reader.position + length <= reader.end);
        reader.position += length;
      }
      return reader.position - atom.payload;
    }
    case "esds":
      return esDescriptor(bytes, atom).end - atom.payload;
    case "text":
      // The display matrix of a QuickTime text track. A sample entry is trimmed in `textTrack`.
      if (parent !== "gmhd") return undefined;
      readable(size >= 36);
      return 36;
    case "tmcd": {
      // A sample entry's tmcd is trimmed through its prefix; this is gmhd's timecode media
      // information. Its tcmi keeps the FullBox header and the fixed text style fields; the
      // display font name (a Pascal string) and anything after it are zero-filled, leaving an
      // empty name. Any other content is zero-filled whole.
      if (parent !== "gmhd") return undefined;
      const tcmi =
        size >= 33 &&
        typeAt(bytes, atom.payload + 4) === "tcmi" &&
        cursorAt(bytes, atom, 0).uint(4) >= 33 &&
        cursorAt(bytes, atom, 0).uint(4) <= size;
      return tcmi ? 32 : 0;
    }
    case "sidx": {
      readable(version <= 1);
      const header = version === 1 ? 32 : 24;
      readable(size >= header);
      const length = header + 12 * cursorAt(bytes, atom, header - 2).uint(2);
      readable(length <= size);
      return length;
    }
    default:
      return configLength(bytes, atom, parent);
  }
}
const cursorAt = (bytes: Uint8Array, atom: Atom, offset: number) =>
  new Cursor(bytes, atom.end, atom.payload + offset);

/** Iterative tree walk: codec bitstreams and mdat are always opaque. */
function layout(bytes: Uint8Array): { roots: Atom[]; atoms: Atom[] } {
  const roots: Atom[] = [];
  const atoms: Atom[] = [];
  const pending = [
    {
      start: 0,
      end: bytes.length,
      parent: "",
      children: roots,
      keep: true,
      count: -1,
      origin: 0,
      meta: undefined as Atom | undefined,
    },
  ];
  while (pending.length) {
    const range = pending.pop() as (typeof pending)[number];
    const reader = new Cursor(bytes, range.end, range.start);
    while (reader.position < range.end) {
      const start = reader.position;
      const size32 = reader.uint(4);
      if (range.parent && size32 === 0) {
        readable(bytes.subarray(reader.position, range.end).every((byte) => byte === 0));
        reader.position = range.end;
        break;
      }
      readable(atoms.length < MAX_BOXES);
      reader.uint(4);
      const type = typeAt(bytes, start + 4);
      const size = size32 === 1 ? reader.uint(8) : size32 === 0 ? range.end - start : size32;
      const payload = reader.position;
      const end = start + size;
      readable(end >= payload && end <= range.end);
      const sample = range.parent === "stsd";
      const allowed = sample
        ? ENTRY_FORMATS
        : SAMPLE_FORMATS.has(range.parent)
          ? CODEC_BOXES
          : ALLOWED[range.parent];
      const atom: Atom = {
        start,
        payload,
        end,
        type,
        children: [],
        keep:
          range.keep &&
          !!allowed?.has(type) &&
          (range.parent === "apac" || !SPATIAL_ONLY.has(type)),
        origin: range.origin,
        meta: range.meta,
      };
      range.children.push(atom);
      atoms.push(atom);
      reader.position = end;
      if (atom.keep) {
        if (range.parent === "dref") {
          const reference = cursor(bytes, atom);
          readable(reference.uint(1) === 0 && (reference.uint(3) & 1) !== 0);
        } else if (type === "hdlr") readable(end - payload >= 24);
        else if (type === "sbgp" || type === "sgpd") {
          const grouping = cursor(bytes, atom);
          grouping.uint(4); // version/flags
          const group = typeAt(bytes, grouping.position);
          grouping.uint(4);
          atom.keep = SAMPLE_GROUPS.has(group);
          if (atom.keep && type === "sgpd") {
            const length = sampleGroupLength(bytes, atom);
            if (length === null) atom.keep = false;
            else atom.defined = length;
          }
        }
      }
      if (atom.keep && type !== "sgpd") {
        atom.defined = definedLength(bytes, atom, range.parent);
        atom.zero = freeText(bytes, atom);
      }
      let prefix: number | undefined;
      let count = -1;
      if (sample && SAMPLE_FORMATS.has(type)) {
        prefix = type === "tmcd" ? 26 : AUDIO_FORMATS.has(type) ? 28 : 78;
        // FFmpeg appends either a name atom or two zero padding bytes to tmcd.
        if (type === "tmcd" && end - payload === 28) {
          readable(bytes[payload + 26] === 0 && bytes[payload + 27] === 0);
          prefix = 28;
        }
        if (AUDIO_FORMATS.has(type)) {
          const version = new Cursor(bytes, end, payload + 8).uint(2);
          readable(version <= 2);
          prefix += version === 1 ? 16 : version === 2 ? 36 : 0;
        }
      } else if (type === "stsd" || type === "dref") {
        const entries = cursor(bytes, atom);
        readable(entries.uint(4) === 0);
        count = entries.uint(4);
        prefix = 8;
      } else if (type === "meta") {
        prefix = end - payload >= 8 && typeAt(bytes, payload + 4) === "hdlr" ? 0 : 4;
      } else if (
        CONTAINERS.has(type) ||
        ["mvex", "mfra", "gmhd", "wave", "tref", "meco", "sinf", "schi"].includes(type)
      ) {
        prefix = 0;
      }
      if (prefix !== undefined) {
        readable(payload + prefix <= end);
        pending.push({
          start: payload + prefix,
          end,
          parent: type,
          children: atom.children,
          keep: atom.keep,
          count,
          origin: type === "moof" ? start : range.origin,
          meta: type === "meta" ? atom : range.meta,
        });
      }
    }
    readable(range.count < 0 || range.count === range.children.length);
  }
  return { roots, atoms };
}

interface DataRange {
  start: number;
  end: number;
  remove: boolean;
}
interface Track {
  remove: boolean;
  descriptions: number;
}
/** What a person may miss in the copy without the location, and why it isn't there. */
export interface LeftOut {
  what: "subtitles" | "captions" | "chapters" | "chapter pictures";
  why: "position" | "unreadable";
}

/** Records the track's sample extents, and each sample's own in `each`; returns their count. */
function staticSamples(
  bytes: Uint8Array,
  table: Atom,
  track: Track,
  ranges: DataRange[],
  each?: Uint8Array[],
): number {
  const sizes = one(table, "stsz", "stz2");
  const sizeReader = cursor(bytes, sizes);
  readable(sizeReader.uint(4) === 0);
  let fixed = 0;
  let field = 32;
  if (sizes.type === "stsz") fixed = sizeReader.uint(4);
  else {
    sizeReader.uint(3);
    field = sizeReader.uint(1);
    readable([4, 8, 16].includes(field));
  }
  const sampleCount = sizeReader.uint(4);
  readable(sampleCount <= bytes.length);
  readable(sizeReader.position + (fixed ? 0 : Math.ceil((sampleCount * field) / 8)) === sizes.end);
  const offsets = one(table, "stco", "co64");
  const chunks = cursor(bytes, offsets);
  readable(chunks.uint(4) === 0);
  const chunkCount = chunks.uint(4);
  readable(chunks.position + chunkCount * (offsets.type === "co64" ? 8 : 4) === offsets.end);
  const mapping = cursor(bytes, one(table, "stsc"));
  readable(mapping.uint(4) === 0);
  const entryCount = mapping.uint(4);
  readable(mapping.position + entryCount * 12 === mapping.end);
  const entries: { first: number; samples: number }[] = [];
  let previous = 0;
  for (let index = 0; index < entryCount; index++) {
    const first = mapping.uint(4);
    const samples = mapping.uint(4);
    const description = mapping.uint(4);
    readable(
      first > previous &&
        first <= chunkCount &&
        samples > 0 &&
        description > 0 &&
        description <= track.descriptions,
    );
    entries.push({ first, samples });
    previous = first;
  }
  readable(chunkCount === 0 ? entryCount === 0 && sampleCount === 0 : entries[0]?.first === 1);
  let entryIndex = 0;
  let used = 0;
  let packed = 0;
  for (let chunk = 1; chunk <= chunkCount; chunk++) {
    if (entries[entryIndex + 1]?.first === chunk) entryIndex++;
    const samples = (entries[entryIndex] as { samples: number }).samples;
    readable(used + samples <= sampleCount);
    const start = chunks.uint(offsets.type === "co64" ? 8 : 4);
    let length = fixed * samples;
    if (!fixed)
      for (let index = 0; index < samples; index++) {
        const before = length;
        if (field === 4) {
          if (used % 2 === 0) packed = sizeReader.uint(1);
          length += used % 2 === 0 ? packed >>> 4 : packed & 15;
        } else length += sizeReader.uint(field / 8);
        each?.push(bytes.subarray(start + before, start + length));
        used++;
      }
    else {
      each?.push(bytes.subarray(start, start + length));
      used += samples;
    }
    ranges.push({ start, end: start + length, remove: track.remove });
  }
  readable(used === sampleCount);
  return sampleCount;
}

function itemExtents(bytes: Uint8Array, atom: Atom, erase: DataRange[]) {
  const reader = cursor(bytes, atom);
  const version = reader.uint(1);
  readable(version <= 2);
  reader.uint(3);
  const sizes = reader.uint(1);
  const baseAndIndex = reader.uint(1);
  const offsetWidth = sizes >>> 4;
  const lengthWidth = sizes & 15;
  const baseWidth = baseAndIndex >>> 4;
  const indexWidth = version === 0 ? 0 : baseAndIndex & 15;
  readable([offsetWidth, lengthWidth, baseWidth, indexWidth].every((width) => width <= 8));
  const count = reader.uint(version < 2 ? 2 : 4);
  readable(count <= bytes.length);
  let references: Atom[] | undefined;
  for (let item = 0; item < count; item++) {
    reader.uint(version < 2 ? 2 : 4);
    const method = version === 0 ? 0 : reader.uint(2);
    readable(method <= 2);
    const reference = reader.uint(2);
    let local = reference === 0;
    if (method === 0 && !local) {
      readable(atom.meta);
      references ??= one(one(atom.meta, "dinf"), "dref").children;
      const entry = references[reference - 1];
      readable(entry && DATA_REFERENCES.has(entry.type));
      const dataReference = cursor(bytes, entry);
      readable(dataReference.uint(1) === 0);
      local = (dataReference.uint(3) & 1) !== 0;
    }
    const base = reader.uint(baseWidth);
    const extents = reader.uint(2);
    for (let extent = 0; extent < extents; extent++) {
      reader.uint(indexWidth);
      const start = atom.origin + base + reader.uint(offsetWidth);
      const length = reader.uint(lengthWidth);
      if (method === 0 && local) {
        readable(length > 0 && Number.isSafeInteger(start) && start + length <= bytes.length);
        erase.push({ start, end: start + length, remove: true });
      }
    }
  }
  reader.done();
}

function fragmentSamples(
  bytes: Uint8Array,
  moof: Atom,
  tracks: Map<number, Track>,
  defaults: Map<number, number>,
  ranges: DataRange[],
) {
  let implicitBase = moof.start;
  let retainedBase = moof.start;
  for (const traf of moof.children.filter((atom) => atom.type === "traf")) {
    const header = cursor(bytes, one(traf, "tfhd"));
    readable(header.uint(1) === 0);
    const flags = header.uint(3);
    readable((flags & ~0x03003b) === 0);
    const id = header.uint(4);
    const track = tracks.get(id);
    readable(track);
    const base = flags & 1 ? header.uint(8) : flags & 0x020000 ? moof.start : implicitBase;
    const remove = track.remove || !traf.keep;
    // Dropping a preceding traf must not silently shift a retained implicit base.
    readable(remove || (flags & 0x020001) !== 0 || base === retainedBase);
    if (flags & 2) {
      const description = header.uint(4);
      readable(description > 0 && description <= track.descriptions);
    }
    if (flags & 8) header.uint(4); // default_sample_duration
    const defaultSize = flags & 16 ? header.uint(4) : defaults.get(id);
    if (flags & 32) header.uint(4); // default_sample_flags
    header.done();
    let runEnd = base;
    for (const run of traf.children.filter((atom) => atom.type === "trun")) {
      const reader = cursor(bytes, run);
      readable(reader.uint(1) <= 1);
      const runFlags = reader.uint(3);
      readable((runFlags & ~0x000f05) === 0);
      const count = reader.uint(4);
      readable(!(flags & 0x010000) || count === 0);
      let start = runEnd;
      if (runFlags & 1) {
        const offset = reader.uint(4);
        start = base + (offset >= 0x80000000 ? offset - 0x100000000 : offset);
      }
      if (runFlags & 4) reader.uint(4); // first_sample_flags
      const stride =
        ((runFlags & 0x100 ? 1 : 0) +
          (runFlags & 0x200 ? 1 : 0) +
          (runFlags & 0x400 ? 1 : 0) +
          (runFlags & 0x800 ? 1 : 0)) *
        4;
      readable(count * stride <= reader.end - reader.position);
      let length: number;
      if (runFlags & 0x200) {
        length = 0;
        for (let sample = 0; sample < count; sample++) {
          if (runFlags & 0x100) reader.uint(4);
          length += reader.uint(4);
          if (runFlags & 0x400) reader.uint(4);
          if (runFlags & 0x800) reader.uint(4);
        }
      } else {
        readable(count === 0 || defaultSize !== undefined);
        length = count === 0 ? 0 : count * (defaultSize as number);
        reader.position += count * stride;
      }
      reader.done();
      runEnd = start + length;
      if (count > 0) ranges.push({ start, end: runEnd, remove });
    }
    implicitBase = runEnd;
    if (remove) traf.keep = false;
    else retainedBase = runEnd;
  }
}

function refuse(message: string): never {
  throw new VideoLocationError(message);
}
/** MPEG-4 systems descriptor length: 1-4 bytes of 7 bits each, high bit means "more follows". */
function descriptorLength(reader: Cursor): number {
  let length = 0;
  for (let index = 0; index < 4; index++) {
    const byte = reader.uint(1);
    length = length * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) return length;
  }
  throw new VideoLocationError(UNREADABLE);
}
/** The DecoderConfigDescriptor objectTypeIndication of an `esds` box; unparseable refuses. */
function objectType(bytes: Uint8Array, esds: Atom): number {
  // Read every descriptor: a second DecoderConfigDescriptor (which a decoder might use instead)
  // is ambiguous, so it refuses rather than letting the first one vouch for the stream.
  const configs = esDescriptor(bytes, esds).children.filter((child) => child.tag === 0x04);
  readable(configs.length === 1);
  const config = configs[0] as { start: number; end: number };
  readable(config.end - config.start >= 13);
  return bytes[config.start] as number;
}
/** Sample entries whose real content type or embedded blocks need a closer look. */
function checkEntry(bytes: Uint8Array, entry: Atom) {
  if (entry.type === "mp4v" || entry.type === "mp4a") {
    // QuickTime nests the esds of an `mp4a` entry inside `wave`.
    const streams = [
      ...entry.children,
      ...entry.children.filter((child) => child.type === "wave").flatMap((wave) => wave.children),
    ].filter((child) => child.type === "esds");
    readable(streams.length >= 1);
    const allowed = entry.type === "mp4v" ? VIDEO_OBJECT_TYPES : AUDIO_OBJECT_TYPES;
    // Every esds that stays in the file must describe an allowed stream.
    for (const stream of streams) {
      const type = objectType(bytes, stream);
      if (type === VORBIS && entry.type === "mp4a") refuse(FLAC_TRACK);
      if (!allowed.has(type)) refuse(STREAM_TRACK);
    }
  }
  if (entry.type === "apac") checkSpatial(bytes, entry);
  if (entry.type === "fLaC") {
    // Only the 34-byte STREAMINFO block may be present: tags and pictures live in other blocks.
    const boxes = entry.children.filter((child) => child.type === "dfLa");
    readable(boxes.length === 1);
    const box = boxes[0] as Atom;
    const reader = cursor(bytes, box);
    readable(reader.uint(4) === 0);
    const header = reader.uint(4);
    readable((header & 0x7fffffff) === 34 && box.end - box.payload >= 42);
    if (box.end - box.payload !== 42 || header >>> 24 !== 0x80) refuse(FLAC_TRACK);
  }
}
/** What can be read as words among other bytes, also where each letter takes two. */
function wordsIn(bytes: Uint8Array): string {
  const text = new TextDecoder("latin1").decode(bytes.filter((byte) => byte !== 0));
  return (text.match(/[ -~]{8,}/g) ?? []).join("\n");
}
/** The boxes that a spatial audio entry is known to have; the configuration can be in `wave`. */
const SPATIAL_BOXES = new Set(["dapa", "chan", "chnl", "btrt", "wave", "frma", "\0\0\0\0"]);
/**
 * Apple's spatial audio (APAC) is kept as it is. Its configuration has no public layout, so a box
 * that isn't known, one too large to be a configuration or one with a position in it refuses. The
 * boxes with fields of their own keep only those.
 */
function checkSpatial(bytes: Uint8Array, entry: Atom) {
  const boxes = [...entry.children, ...entry.children.flatMap((child) => child.children)];
  readable(boxes.filter(({ type }) => type === "dapa").length === 1);
  for (const box of boxes) {
    if (!SPATIAL_BOXES.has(box.type)) refuse(refusal("a spatial audio track with extra details"));
    const body = bytes.subarray(box.payload, box.end);
    if (
      box.type !== "wave" &&
      box.type !== "\0\0\0\0" &&
      (body.length > 65_536 || tellsPosition(wordsIn(body)))
    )
      refuse(refusal("a spatial audio track with extra details"));
    // Nothing in here was dropped, so nothing is missing for the decoder.
    box.keep = true;
    box.defined ??= definedLength(bytes, box, "wave");
  }
}
/**
 * Decide a retained track's fate. Only timed-metadata tracks and the pictures of chapters may be
 * dropped; a track whose loss would change what the video is (audio, unknown kinds) refuses
 * instead. Subtitles and chapters are decided by what they say, in `textTrack`.
 */
function trackIsRemoved(
  bytes: Uint8Array,
  handler: string,
  descriptions: Atom[],
  chapters: boolean,
): boolean {
  const formats = descriptions.map((entry) => entry.type);
  if (!formats.length) refuse(refusal("a track with no sample description"));
  // The pictures that a player shows beside the chapters: each could hold a location of its own.
  if (chapters && handler === "vide" && formats.every((format) => JPEG_FORMATS.has(format)))
    return true;
  if (TIMED_METADATA_HANDLERS.has(handler)) {
    // Removing is the private direction, so vendor telemetry formats this list does not name
    // (action cameras, drones) are dropped too. Only an entry that claims to be picture, sound
    // or text refuses, because that track may hold the user's content under the wrong handler.
    if (!formats.some((format) => SAMPLE_FORMATS.has(format) || TEXT_FORMATS.has(format)))
      return true;
    refuse(refusal("a metadata track in a format"));
  }
  if (AV_HANDLERS.has(handler)) {
    if (formats.every((format) => SAMPLE_FORMATS.has(format))) {
      if (formats.some((format) => JPEG_FORMATS.has(format))) refuse(JPEG_TRACK);
      for (const entry of descriptions) checkEntry(bytes, entry);
      return false;
    }
    if (formats.every((format) => TIMED_METADATA_FORMATS.has(format))) return true;
    const kind = handler === "soun" ? "audio" : handler === "vide" ? "video" : "timecode";
    refuse(refusal(`a ${kind} track in a format`));
  }
  return refuse(refusal("a track of a kind"));
}
/**
 * Whether a subtitle or chapter track can stay as it is: every byte of it was read, and it tells no
 * position. Otherwise why not.
 */
function textTrack(
  bytes: Uint8Array,
  descriptions: Atom[],
  samples: readonly Uint8Array[],
  fragments: boolean,
): LeftOut["why"] | undefined {
  // The texts of a movie in fragments are in many places; those are not looked through.
  if (fragments) return "unreadable";
  const problem = textTrackProblem(
    descriptions.map((entry) => ({
      format: entry.type,
      payload: bytes.subarray(entry.payload, entry.end),
    })),
    samples,
  );
  // QuickTime's entry: what is reserved, and what follows the name of the font.
  if (!problem)
    for (const entry of descriptions)
      if (entry.type === "text" && !isStyledText(bytes, entry)) {
        entry.defined = Math.min(
          entry.end - entry.payload,
          52 + (bytes.subarray(entry.payload, entry.end)[51] ?? 0),
        );
        entry.zero = [
          [entry.payload + 30, entry.payload + 38],
          [entry.payload + 42, entry.payload + 45],
        ];
      }
  return problem;
}
/** FFmpeg writes a `text` entry like `tx3g`, with a font table, rather than like QuickTime. */
const isStyledText = (bytes: Uint8Array, entry: Atom) =>
  entry.end - entry.payload >= 46 && typeAt(bytes, entry.payload + 42) === "ftab";
/** The tracks that others name as their chapters. */
function chapterTracks(bytes: Uint8Array, atoms: readonly Atom[]): Set<number> {
  const ids = new Set<number>();
  for (const atom of atoms)
    if (atom.type === "chap") for (const id of references(bytes, atom)) ids.add(id);
  return ids;
}
function references(bytes: Uint8Array, atom: Atom): number[] {
  const reader = cursor(bytes, atom);
  const ids: number[] = [];
  while (reader.position < reader.end) ids.push(reader.uint(4));
  return ids;
}
/** A reference stays only when it names nothing but tracks that stay. */
function checkReferences(bytes: Uint8Array, atoms: readonly Atom[], tracks: Map<number, Track>) {
  for (const atom of atoms) {
    if (atom.type !== "tref" || !atom.keep) continue;
    for (const child of atom.children)
      child.keep &&= references(bytes, child).every((id) => tracks.get(id)?.remove === false);
    if (!atom.children.some(({ keep }) => keep)) atom.keep = false;
  }
}

/** `removeVideoLocation` for a caller that doesn't say what was left out. */
export const stripVideoLocation = (input: Uint8Array<ArrayBuffer> | ArrayBuffer) =>
  removeVideoLocation(input).bytes;
/**
 * Validate all references first; refusal never changes the caller's single buffer. `leftOut` is
 * what the person would miss: telemetry goes without a word, as the location itself does.
 */
export function removeVideoLocation(input: Uint8Array<ArrayBuffer> | ArrayBuffer): {
  bytes: Uint8Array<ArrayBuffer>;
  leftOut: LeftOut[];
} {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const { roots, atoms } = layout(bytes);
  const mdats = roots.filter((atom) => atom.type === "mdat");
  const ranges: DataRange[] = [];
  const erase: DataRange[] = [];
  const tracks = new Map<number, Track>();
  const defaults = new Map<number, number>();
  const leftOut: LeftOut[] = [];
  const chapters = chapterTracks(bytes, atoms);
  let pictures = false;
  const fragments = atoms.some(({ type }) => type === "moof" || type === "mvex");
  for (const atom of atoms) {
    // A list of chapters beside the tracks. Players that need it read the track where there is one.
    if (atom.type === "chpl" && !chapters.size)
      leftOut.push({ what: "chapters", why: "unreadable" });
    if (atom.type === "iloc") itemExtents(bytes, atom, erase);
    if (atom.type === "trex") {
      const reader = cursor(bytes, atom);
      readable(reader.uint(4) === 0);
      const id = reader.uint(4);
      reader.uint(4); // default_sample_description_index
      reader.uint(4); // default_sample_duration
      const size = reader.uint(4);
      reader.uint(4); // default_sample_flags
      reader.done();
      readable(!defaults.has(id));
      defaults.set(id, size);
    }
    if (atom.type !== "trak") continue;
    const tkhd = cursor(bytes, one(atom, "tkhd"));
    const version = tkhd.uint(1);
    readable(version <= 1);
    tkhd.uint(3);
    tkhd.uint(version === 1 ? 8 : 4);
    tkhd.uint(version === 1 ? 8 : 4);
    const id = tkhd.uint(4);
    readable(id !== 0 && !tracks.has(id));
    const mdia = one(atom, "mdia");
    const handler = cursor(bytes, one(mdia, "hdlr"));
    handler.uint(8);
    const handlerType = typeAt(bytes, handler.position);
    handler.uint(4);
    const table = one(one(mdia, "minf"), "stbl");
    const descriptions = one(table, "stsd").children;
    const subtitles = atom.keep && TEXT_HANDLERS.has(handlerType);
    const remove =
      !atom.keep ||
      (!subtitles && trackIsRemoved(bytes, handlerType, descriptions, chapters.has(id)));
    const track = { remove, descriptions: descriptions.length };
    tracks.set(id, track);
    const first = ranges.length;
    const texts: Uint8Array[] = [];
    const samples = staticSamples(bytes, table, track, ranges, subtitles ? texts : undefined);
    if (subtitles) {
      const why = textTrack(bytes, descriptions, texts, fragments);
      if (why) {
        track.remove = true;
        for (const range of ranges.slice(first)) range.remove = true;
        const captions = handlerType === "clcp" || handlerType === "cc  ";
        leftOut.push({
          what: chapters.has(id) ? "chapters" : captions ? "captions" : "subtitles",
          why,
        });
      }
    } else if (remove && atom.keep && descriptions.some(({ type }) => JPEG_FORMATS.has(type)))
      leftOut.push({ what: "chapter pictures", why: "unreadable" });
    // sdtp holds one flags byte per sample after its FullBox header: bytes past them are not kept.
    for (const flags of table.children)
      if (flags.type === "sdtp") {
        readable(flags.end - flags.payload >= 4);
        flags.defined = Math.min(flags.end - flags.payload, 4 + samples);
      }
    if (track.remove) atom.keep = false;
    else pictures ||= handlerType === "vide";
  }
  // The video itself is never taken for the pictures of its chapters.
  if (!pictures && leftOut.some(({ what }) => what === "chapter pictures")) refuse(JPEG_TRACK);
  checkReferences(bytes, atoms, tracks);
  for (const atom of atoms)
    if (atom.type === "moof") fragmentSamples(bytes, atom, tracks, defaults, ranges);
  // Sorted extents allow linear validation against mdat and reject aliasing of samples.
  ranges.sort((left, right) => left.start - right.start);
  const retained: DataRange[] = [];
  let mdatIndex = 0;
  let previousEnd = 0;
  for (const range of ranges) {
    readable(
      Number.isSafeInteger(range.end) && range.start >= previousEnd && range.end >= range.start,
    );
    while (mdatIndex < mdats.length && range.start >= (mdats[mdatIndex] as Atom).end) mdatIndex++;
    const mdat = mdats[mdatIndex];
    readable(mdat && range.start >= mdat.payload && range.end <= mdat.end);
    previousEnd = range.end;
    if (!range.remove) {
      const last = retained.at(-1);
      if (last && range.start === last.end) last.end = range.end;
      else retained.push({ ...range });
    }
  }
  // Item extents must belong to media or erased payloads, never retained box headers.
  const erasable = atoms
    .filter((atom) => !atom.keep || ["mdat", "free", "skip", "wide"].includes(atom.type))
    .sort((left, right) => left.payload - right.payload);
  erase.sort((left, right) => left.start - right.start);
  let regionIndex = 0;
  let regionEnd = 0;
  let sampleIndex = 0;
  for (const extent of erase) {
    while (regionIndex < erasable.length && (erasable[regionIndex] as Atom).payload <= extent.start)
      regionEnd = Math.max(regionEnd, (erasable[regionIndex++] as Atom).end);
    readable(extent.end <= regionEnd);
    while (
      sampleIndex < retained.length &&
      (retained[sampleIndex] as DataRange).end <= extent.start
    )
      sampleIndex++;
    readable(
      sampleIndex === retained.length || extent.end <= (retained[sampleIndex] as DataRange).start,
    );
  }
  // Only now touch bytes. Parent erasure also removes every nested header and payload.
  for (const range of erase) bytes.fill(0, range.start, range.end);
  // Preserve only retained samples, erasing removed samples and every unreferenced byte.
  // Ranges were sorted/merged once above; the complement walk is linear in their count.
  let retainedIndex = 0;
  for (const mdat of mdats) {
    let position = mdat.payload;
    while (
      retainedIndex < retained.length &&
      (retained[retainedIndex] as DataRange).start < mdat.end
    ) {
      const range = retained[retainedIndex++] as DataRange;
      bytes.fill(0, position, range.start);
      position = range.end;
    }
    bytes.fill(0, position, mdat.end);
  }
  // Erase outermost boxes once, so deeply nested rejected metadata takes linear writes.
  let erasedUntil = 0;
  for (const atom of atoms.sort((left, right) => left.start - right.start)) {
    if (atom.start < erasedUntil) continue;
    if (!atom.keep) {
      bytes.set([102, 114, 101, 101], atom.start + 4);
      bytes.fill(0, atom.payload, atom.end);
      erasedUntil = atom.end;
    } else if (["free", "skip", "wide"].includes(atom.type)) bytes.fill(0, atom.payload, atom.end);
    else if (atom.type === "hdlr") bytes.fill(0, atom.payload + 24, atom.end);
    else if (DATA_REFERENCES.has(atom.type)) bytes.fill(0, atom.payload + 4, atom.end);
    else if (atom.defined !== undefined) bytes.fill(0, atom.payload + atom.defined, atom.end);
    else if (SAMPLE_FORMATS.has(atom.type) && atom.type !== "tmcd" && !AUDIO_FORMATS.has(atom.type))
      bytes.fill(0, atom.payload + 42, atom.payload + 74);
    if (atom.keep) for (const [from, to] of atom.zero ?? []) bytes.fill(0, from, to);
  }
  return { bytes, leftOut };
}

/** An MP4/MOV's metadata and, when location was to be removed, the stripped copy. */
export interface MovieReading {
  metadata: VideoMetadata;
  stripped?: Blob;
  /** What went with the location. */
  leftOut?: LeftOut[];
}

/**
 * Read an MP4/MOV once: its metadata, then (with `strip`) a copy with location removed, in the
 * original's media type. Throws `VideoLocationError` when location cannot be removed safely.
 */
export async function readMovie(original: Blob, strip: boolean): Promise<MovieReading> {
  const bytes = new Uint8Array(await original.arrayBuffer());
  const metadata = readVideoMetadata(bytes);
  if (!strip) return { metadata };
  const { bytes: stripped, leftOut } = removeVideoLocation(bytes);
  return { metadata, stripped: new Blob([stripped], { type: original.type }), leftOut };
}
