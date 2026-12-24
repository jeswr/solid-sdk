// AUTHORED-BY Claude Opus 5.6
/**
 * Recognise an export file from its first bytes. Pure and synchronous: a prefix in, a guess
 * out. A guess is only ever a suggestion for the person to confirm; the adapter still checks
 * the whole file. File names are not looked at here.
 */
import { isPlainCsv } from "../bank-statements/plain-csv.js";
import { bankDate, normaliseAmount } from "../bank-statements/values.js";
import { isZipSignature } from "../core/archive-member.js";
import { MAX_CSV_COLUMNS, parseCsvRows } from "../core/csv.js";
import { decodeStart, markedEncoding } from "../core/text-encoding.js";
import { parseWhatsappChat } from "../whatsapp/file-adapter.js";

/** A suite app that imports this kind of file itself. */
export type OtherApp = "contacts" | "calendar" | "bookmarks" | "mail" | "photos";

/** Why a file could not be matched, for a specific answer rather than "unknown file". */
export type UnknownReason =
  | "empty"
  | "archive-damaged"
  | "archive-locked"
  | "archive-unrecognised"
  | "compressed"
  | "spreadsheet"
  | "document"
  | "unrecognised";

/**
 * Columns so plain that another kind of list could have them too: a title and a date (Netflix),
 * an id and a link (Reddit's saves, hides or votes), one column of community names (Reddit).
 */
export type Guess = "title-and-date" | "saved-links" | "community-list";

export type Shape =
  | { readonly adapterId: string; readonly csvFormat?: "hsbc-uk"; readonly guess?: Guess }
  | { readonly app: OtherApp }
  | { readonly reason: UnknownReason }
  | { readonly zip: true };

/** Bytes looked at in one file: enough for every header, and for Apple Health's inline DTD. */
export const SNIFF_BYTES = 64 * 1024;

const ascii = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));

/** `complete` says that the prefix is the whole file. */
export function recogniseBytes(bytes: Uint8Array, complete: boolean): Shape {
  if (!bytes.length) return { reason: "empty" };
  if (isZipSignature(bytes)) return { zip: true };
  if (ascii(bytes, 8, 12) === ".FIT") return { adapterId: "activity-files" };
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return { reason: "compressed" };
  if (ascii(bytes, 0, 5) === "%PDF-") return { reason: "document" };
  if (
    (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    ascii(bytes, 1, 4) === "PNG" ||
    /^ftyp(?:heic|heix|mif1|avif)$/.test(ascii(bytes, 4, 12))
  )
    return { app: "photos" };
  // The old binary Office container (.xls, .doc).
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11) return { reason: "spreadsheet" };
  if (!markedEncoding(bytes) && bytes.subarray(0, 4096).includes(0))
    return { reason: "unrecognised" };
  return recogniseText(decodeStart(bytes, complete), complete);
}

const WHATSAPP_TIME = /^[\u200e\u200f]?\[?\d{1,2}[/.]\d{1,2}[/.]\d{2,4},? +\d{1,2}:\d{2}/;

function recogniseText(text: string, complete: boolean): Shape {
  const start = text.trimStart();
  if (!start) return { reason: complete ? "empty" : "unrecognised" };
  if (/^BEGIN:VCARD\b/i.test(start)) return { app: "contacts" };
  if (/^BEGIN:VCALENDAR\b/i.test(start)) return { app: "calendar" };
  if (/^From \S.*\r?\n(?:[\w-]+:|>)/.test(start)) return { app: "mail" };
  if (/^OFXHEADER\s*:/i.test(start)) return { adapterId: "bank-statements" };
  if (start.startsWith("<")) return markup(start);
  // Before JSON: an iPhone chat opens with a bracketed time.
  const lines = start.split(/\r?\n/, 40).map((line) => line.slice(0, 4096));
  const chats = lines.map((line) => parseWhatsappChat(line).length === 1);
  // A chat may open with a system line that has a time and no sender.
  if (chats[0] || (WHATSAPP_TIME.test(start) && chats.includes(true)))
    return { adapterId: "whatsapp" };
  if (start.startsWith("{") || start.startsWith("[")) return json(start);
  return csv(start, complete);
}

function markup(text: string): Shape {
  // Comments could quote any tag; everything else before the root is short.
  const body = text.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  if (/^<!DOCTYPE NETSCAPE-Bookmark-file-1/i.test(body)) return { app: "bookmarks" };
  if (/<title>\s*Pocket Export\s*<\/title>/i.test(body)) return { adapterId: "pocket" };
  // An inline DTD declares names in `<!ELEMENT …>`, which this does not match.
  const root = body.match(/<(?:[\w.-]{1,64}:)?([A-Za-z][\w.-]{0,63})[\s/>]/)?.[1]?.toLowerCase();
  if (root === "healthdata") return { adapterId: "apple-health" };
  if (root === "gpx" || root === "trainingcenterdatabase") return { adapterId: "activity-files" };
  if (root === "ofx") return { adapterId: "bank-statements" };
  return { reason: "unrecognised" };
}

/** Object keys near the root of a JSON prefix, as paths such as `[].ts` and `chats.list`. */
export function jsonPaths(text: string, maxDepth = 4): Set<string> {
  const paths = new Set<string>();
  /** One frame per open bracket: its path, whether it is an array, and the key being read. */
  const stack: { path: string; array: boolean; key: string }[] = [];
  let last = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const top = stack.at(-1);
    if (char === '"') {
      const from = ++i;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      last = text.slice(from, i);
    } else if (char === ":" && top && !top.array) {
      top.key = last;
      if (stack.length <= maxDepth) paths.add(`${top.path}${last}`);
    } else if (char === "{" || char === "[") {
      const parent = top ? (top.array ? top.path : `${top.path}${top.key}`) : "";
      const array = char === "[";
      stack.push({
        path: array ? `${parent}[]` : parent && `${parent}.`,
        array,
        key: "",
      });
    } else if (char === "}" || char === "]") stack.pop();
  }
  return paths;
}

function json(text: string): Shape {
  const paths = jsonPaths(text);
  const has = (...names: string[]) => names.every((name) => paths.has(name));
  if (has("[].ts", "[].ms_played") || has("[].endTime", "[].msPlayed"))
    return { adapterId: "spotify" };
  if (has("[].mapping") || has("conversations[].mapping")) return { adapterId: "chatgpt" };
  if (has("[].header", "[].title")) return { adapterId: "google-takeout" };
  if (has("[].appid") || has("games[].appid") || has("response.games[].appid"))
    return { adapterId: "steam" };
  if (
    (has("messages") && has("type", "id")) ||
    has("chats.list") ||
    has("left_chats.list") ||
    has("messages[].from_id")
  )
    return { adapterId: "telegram" };
  return { reason: "unrecognised" };
}

/** The first CSV record of a prefix, or undefined when the prefix ends inside it. */
function firstRecord(text: string, complete: boolean): string | undefined {
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) return text.slice(0, i);
  }
  return complete && !quoted ? text : undefined;
}

function csv(text: string, complete: boolean): Shape {
  const record = firstRecord(text, complete);
  const cells = record === undefined ? undefined : parseCsvRows(record, ",", MAX_CSV_COLUMNS)[0];
  if (!cells) return { reason: "unrecognised" };
  const headers = cells.map((cell) => cell.trim().replace(/\s+/g, " ").toLowerCase());
  const has = (...names: string[]) => names.every((name) => headers.includes(name));
  const any = (...names: string[]) => names.some((name) => headers.includes(name));
  if (has("letterboxd uri")) return { adapterId: "letterboxd" };
  if (has("book id", "exclusive shelf")) return { adapterId: "goodreads" };
  if (any("read status", "isbn/uid") || has("work id", "bookshelf"))
    return { adapterId: "storygraph" };
  if (has("url", "time_added")) return { adapterId: "pocket" };
  if (any("cycle start time", "sleep onset", "workout start time")) return { adapterId: "whoop" };
  if (has("activity id", "activity date", "activity type")) return { adapterId: "strava" };
  if (headers[0] === "activity type" && has("date")) return { adapterId: "garmin" };
  if (any("order id", "orderid") && any("product name", "title", "item"))
    return { adapterId: "amazon-orders" };
  if (
    any("begin trip time", "request time") &&
    any("trip or order status", "trip status", "dropoff address", "drop off address", "fare amount")
  )
    return { adapterId: "uber" };
  if (headers.length === 2 && has("title", "date"))
    return { adapterId: "netflix", guess: "title-and-date" };
  if (headers.length === 2 && has("id", "permalink"))
    return { adapterId: "reddit", guess: "saved-links" };
  if (headers.length === 1 && has("subreddit"))
    return { adapterId: "reddit", guess: "community-list" };
  if (any("given name", "first name") && headers.some((header) => /^e-?mail/.test(header)))
    return { app: "contacts" };
  if (isPlainCsv(text)) return { adapterId: "bank-statements" };
  // HSBC UK statements have no header: a date, a description and an amount.
  const [date = "", , amount = ""] = cells;
  if (cells.length === 3 && bankDate(date, true) && normaliseAmount(amount))
    return { adapterId: "bank-statements", csvFormat: "hsbc-uk" };
  return { reason: "unrecognised" };
}
