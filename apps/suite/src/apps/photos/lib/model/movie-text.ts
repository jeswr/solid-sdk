// AUTHORED-BY Claude Opus 5.6
/**
 * What the subtitles and chapters of a movie say, and whether that tells a place. A track is kept
 * only when every byte of it could be read as text or as styling, and nothing in it looks like a
 * position. When in doubt it does: a track that is left out is said to be, a position that stays
 * would not be.
 */
const NUMBER = String.raw`[-+]?\d{1,3}(?:\.\d{3,}|,\d{4,})`;
const POSITIONS = [
  // ISO 6709, as phones write it: +51.5074-000.1278/
  /[-+]\d{2,6}(?:\.\d+)?\s*[-+]\d{3,7}(?:\.\d+)?/,
  // Two decimal numbers, as finely as positions are given, near each other.
  new RegExp(`${NUMBER}\\D{1,40}${NUMBER}`),
  // Two decimal numbers with only a separator between them, however coarse.
  /\d{1,3}\.\d{2,}\s*[,;/|]\s*[-+]?\d{1,3}\.\d/,
  // Degrees, but not of temperature.
  /\d\s*[°º˚](?!\s*[CF]\b)/i,
  /\d\s*(?:deg|degrees)\b(?!\s*(?:C|F|Celsius|Fahrenheit)\b)/i,
  // A number with a compass point on both axes: 51 30.4 N 0 7.6 W, N51.50 W0.12
  /\d[\s,]*[NS]\b[\s\S]{0,30}\d[\s,]*[EW]\b/i,
  /\b[NS]\s*\d[\s\S]{0,30}\b[EW]\s*\d/i,
  // Receivers' own sentences, and the words that telemetry puts beside the numbers.
  /\$G[A-Z]{4},/,
  /\b(?:gps|latitude|longitude|geo:|what3words|plus ?code|geohash)/i,
  /\b(?:lat|lon|lng|long)\b["']?\s*(?:[:=]|[-+]?\d)|\b(?:coords?|coordinates|altitude)\b["']?\s*[:=]/i,
  // Open Location Codes and three-word addresses.
  /\b[2-9CFGHJMPQRVWX]{4,8}\+[2-9CFGHJMPQRVWX]{2,}/i,
  /\/\/\/\p{L}+\.\p{L}+\.\p{L}+/u,
  // Links to a place on a map.
  /\bmaps?\.|\/maps\b|openstreetmap|osm\.org|waze\.com/i,
  // Metadata of a photo, whatever it says.
  /\bexif\b|xmpmeta|ns\.adobe\.com|<gpx|<kml/i,
];
/** Whether text could tell where something is. Place names in words are not looked for. */
export function tellsPosition(text: string): boolean {
  // Full-width digits, unusual minus signs and invisible characters read like the plain ones.
  const plain = text
    .normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\p{Cf}]/gu, "")
    .replace(/\p{Nd}/gu, digit);
  return POSITIONS.some((position) => position.test(plain));
}
/** A decimal digit of any script as an ASCII one: each script has its ten in a row, from 0. */
function digit(value: string): string {
  const code = value.codePointAt(0) as number;
  if (code < 0x80) return value;
  let zero = code;
  while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return String(code - zero);
}

const typeAt = (bytes: Uint8Array, offset: number) =>
  String.fromCharCode(...bytes.subarray(offset, offset + 4));
/** The boxes that fill `bytes` exactly, or nothing when something else is there. */
function boxesIn(bytes: Uint8Array): { type: string; body: Uint8Array }[] | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: { type: string; body: Uint8Array }[] = [];
  let at = 0;
  while (at < bytes.length) {
    if (bytes.length - at < 8) return undefined;
    const size = view.getUint32(at);
    if (size < 8 || size > bytes.length - at) return undefined;
    found.push({ type: typeAt(bytes, at + 4), body: bytes.subarray(at + 8, at + size) });
    at += size;
  }
  return found;
}
/** Text in the encodings that movies use; nothing when it isn't text. */
function decode(bytes: Uint8Array): string | undefined {
  const mark = bytes.length >= 2 ? ((bytes[0] as number) << 8) | (bytes[1] as number) : 0;
  let text: string;
  try {
    text = new TextDecoder(mark === 0xfeff ? "utf-16be" : mark === 0xfffe ? "utf-16le" : "utf-8", {
      fatal: true,
    }).decode(bytes);
  } catch {
    if (mark === 0xfeff || mark === 0xfffe) return undefined;
    text = new TextDecoder("macintosh").decode(bytes); // QuickTime's text before UTF-8.
  }
  // Control characters: this is something else than text, or in an encoding that isn't said.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what is looked for
  return /[\0-\x08\x0e-\x1f]/.test(text) ? undefined : text;
}
/** The size of each styling box that can follow a text, by its body. */
const STYLES: Record<string, (body: Uint8Array) => boolean> = {
  styl: (body) =>
    body.length >= 2 &&
    [12, 20].some(
      (each) => body.length === 2 + (((body[0] as number) << 8) | (body[1] as number)) * each,
    ),
  hlit: (body) => body.length === 4,
  hclr: (body) => body.length === 4 || body.length === 6,
  dlay: (body) => body.length === 4,
  blnk: (body) => body.length === 4,
  tbox: (body) => body.length === 8,
  twrp: (body) => body.length === 1,
  encd: (body) => body.length === 4,
};
/** `tx3g` and QuickTime `text`: a length, the text, then boxes that style it. */
function timedText(sample: Uint8Array): string | undefined {
  if (!sample.length) return "";
  if (sample.length < 2) return undefined;
  const length = ((sample[0] as number) << 8) | (sample[1] as number);
  if (2 + length > sample.length) return undefined;
  const boxes = boxesIn(sample.subarray(2 + length));
  if (!boxes?.every(({ type, body }) => STYLES[type]?.(body))) return undefined;
  return decode(sample.subarray(2, 2 + length));
}
/** `wvtt`: cues made of boxes that hold text only. */
function webVtt(sample: Uint8Array): string | undefined {
  const texts: string[] = [];
  for (const { type, body } of boxesIn(sample) ?? [{ type: "", body: sample }]) {
    if (type === "vtte" && !body.length) continue;
    const parts =
      type === "vtta" ? [{ type: "payl", body }] : type === "vttc" ? boxesIn(body) : undefined;
    if (!parts) return undefined;
    for (const part of parts) {
      // The number that ties the parts of one cue together.
      if (part.type === "vsid" && part.body.length === 4) continue;
      if (!["payl", "iden", "sttg", "ctim"].includes(part.type)) return undefined;
      const text = decode(part.body);
      if (text === undefined) return undefined;
      texts.push(text);
    }
  }
  return texts.join("\n");
}
/** A font table: numbered names. */
function fonts(body: Uint8Array): string | undefined {
  const names: string[] = [];
  let at = 2;
  for (let left = ((body[0] ?? 0) << 8) | (body[1] ?? 0); left > 0; left--) {
    const length = body[at + 2];
    if (length === undefined || at + 3 + length > body.length) return undefined;
    const name = decode(body.subarray(at + 3, at + 3 + length));
    if (name === undefined) return undefined;
    names.push(name);
    at += 3 + length;
  }
  return at === body.length ? names.join("\n") : undefined;
}
/** Bytes of a sample entry before its boxes: `tx3g` styles, `wvtt` nothing. */
const HEADS: Record<string, number> = { tx3g: 38, text: 38, wvtt: 8 };
/** The words in a sample entry's payload; nothing when it holds something else. */
function entryText(format: string, payload: Uint8Array): string | undefined {
  const head = HEADS[format];
  if (head === undefined || payload.length < head) return undefined;
  const texts: string[] = [];
  const boxes = boxesIn(payload.subarray(head));
  if (!boxes) {
    // QuickTime's own text entry ends with the name of its font.
    if (format !== "text" || payload.length < 51) return undefined;
    const end = 52 + (payload[51] ?? 0);
    return payload.length === 51
      ? ""
      : end > payload.length
        ? undefined
        : decode(payload.subarray(52, end));
  }
  for (const { type, body } of boxes) {
    const text =
      type === "ftab"
        ? fonts(body)
        : format === "wvtt" && ["vttC", "vlab"].includes(type)
          ? decode(body)
          : type === "btrt" && body.length === 12
            ? ""
            : undefined;
    if (text === undefined) return undefined;
    texts.push(text);
  }
  return texts.join("\n");
}
/** Text that a person reads is short; more than this is not looked through. */
const MAX_TEXT = 4 * 2 ** 20;

/**
 * Why a text track can't stay in a movie without its location: it tells a position, or it can't be
 * read. Nothing when it can stay.
 */
export function textTrackProblem(
  entries: readonly { format: string; payload: Uint8Array }[],
  samples: readonly Uint8Array[],
): "position" | "unreadable" | undefined {
  const [entry] = entries;
  if (!entry || entries.some(({ format }) => format !== entry.format)) return "unreadable";
  if (samples.reduce((sum, sample) => sum + sample.length, 0) > MAX_TEXT) return "unreadable";
  const read = entry.format === "wvtt" ? webVtt : timedText;
  const texts = [
    ...entries.map(({ format, payload }) => entryText(format, payload)),
    ...samples.map(read),
  ];
  if (texts.includes(undefined)) return "unreadable";
  // A position may be spread over several texts, so they are also looked at together.
  return [...texts, texts.join(" "), texts.join("")].some((text) => tellsPosition(text as string))
    ? "position"
    : undefined;
}
