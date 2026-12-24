// AUTHORED-BY Claude Opus 5.6
/**
 * Reads the pass files (`.pkpass`) that airlines, railways, theatres and shops send for phone
 * wallets: a ZIP with the pass in `pass.json`, following Apple's published Wallet Passes format,
 * and `.pkpasses`, a ZIP of several. Only what a card in Wallet has a place for is taken.
 */
import type { UnzipFileInfo } from "fflate";
import type { CardDetails } from "./boarding-pass";
import { type CodeKind, codeProblem, formatCode } from "./card-code";
import { localDay, storedDay } from "./dates";

export const PASS_FILES =
  ".pkpass,.pkpasses,application/vnd.apple.pkpass,application/vnd.apple.pkpasses";
export const isPassFile = (file: Pick<File, "name" | "type">) =>
  /\.pkpass(?:es)?$/i.test(file.name) || /^application\/vnd\.apple\.pkpass(?:es)?$/.test(file.type);

/** A pass, ready to be looked over and added. */
export interface PassCard extends CardDetails {
  /** The id of the type of card it becomes. */
  type: "ticket" | "loyalty" | "membership" | "other";
  name: string;
  /** As Wallet stores it. */
  code?: string | undefined;
  /** It has a code, which Wallet can't keep exactly. */
  codeLeftOut?: boolean;
  /** Its issuer has withdrawn it. */
  voided?: boolean;
}
const MAX_FILE = 10_485_760;
/** The text files in a pass are small; anything larger isn't one. */
const MAX_TEXT = 1_048_576;
/** What the form for a card has room for. */
const MAX_LINE = 1000;
const MAX_NOTES = 10_000;
const MAX_PASSES = 50;
const UNREADABLE = "This isn't a pass file Wallet can read. It should end in .pkpass.";

const CODES: Record<string, CodeKind> = {
  PKBarcodeFormatQR: "qr",
  PKBarcodeFormatPDF417: "pdf417",
  PKBarcodeFormatAztec: "aztec",
  PKBarcodeFormatCode128: "code128",
};
type Json = Record<string, unknown>;
interface Field {
  key: string;
  label: string;
  value: string;
  /** The calendar day of a value that is a date, where the pass is used. */
  day?: string | undefined;
}
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);
const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";

/**
 * `"key" = "value";` lines, as the strings files of a translated pass hold them. Read once from
 * start to end: anyone can write one, and a pattern that starts over at each quote could take hours.
 */
function translations(source: string): Map<string, string> {
  const words = new Map<string, string>();
  let at = 0;
  /** The next quoted text, with what stands before it. */
  const quoted = () => {
    const start = at;
    for (;;) {
      if (at >= source.length) return undefined;
      if (source[at] === '"') break;
      if (source.startsWith("/*", at)) {
        const end = source.indexOf("*/", at + 2);
        at = end < 0 ? source.length : end + 2;
      } else at++;
    }
    const before = source.slice(start, at).trim();
    let text = "";
    for (at++; source[at] !== '"'; at++) {
      if (at >= source.length) return undefined;
      if (source[at] !== "\\") text += source[at];
      else text += source[++at] === "n" ? "\n" : (source[at] ?? "");
    }
    at++;
    return { before, text };
  };
  let key = quoted();
  while (key) {
    const value = quoted();
    if (value?.before === "=") {
      words.set(key.text, value.text);
      key = quoted();
    } else key = value;
  }
  return words;
}
function decode(bytes: Uint8Array): string {
  const [first, second] = bytes;
  const encoding =
    first === 0xff && second === 0xfe
      ? "utf-16le"
      : first === 0xfe && second === 0xff
        ? "utf-16be"
        : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
}
/** The file with the words in the first language the person reads, else in English, else none. */
function wordsFile(names: readonly string[], languages: readonly string[]): string | undefined {
  const wanted = [...languages, ...languages.map((name) => name.split("-")[0] as string), "en"];
  for (const language of wanted) {
    const path = `${language.replace("-", "_")}.lproj/pass.strings`.toLowerCase();
    const name = names.find((entry) => entry.toLowerCase().replace("-", "_") === path);
    if (name) return name;
  }
  return undefined;
}

const DATED = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::[\d.]+)?(Z)?)?/;
/** What programs write for "no date" and "never". In another time zone they aren't even real days. */
const NO_DATE = /^(?:0001|9999)-/;
/**
 * A date in a pass is written with the time difference of where it is used, so the day and the hour
 * stand in it as they are there. One in UTC says nothing of the place, and is told in the person's
 * own time, as a phone would. Undefined for a day that doesn't exist, and for none.
 */
function whenOf(value: unknown): { day: string; clock?: string | undefined } | undefined {
  const [written = "", day = "", clock, utc] = DATED.exec(text(value)) ?? [];
  if (NO_DATE.test(day)) return undefined;
  const midnight = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(midnight.getTime()) || storedDay(midnight) !== day) return undefined;
  const moment = new Date(written);
  if (!utc || !Number.isFinite(moment.getTime())) return { day, clock };
  return { day: localDay(moment), clock: moment.toTimeString().slice(0, 5) };
}
const dayOf = (value: unknown) => whenOf(value)?.day;
const clockOf = (value: unknown) => whenOf(value)?.clock;
/** A value that is a date is told as a person would: "2027-01-18 14:35". */
function fieldValue(field: Json, say: (value: string) => string): string {
  const raw = say(text(field.value));
  const dated = !!(field.dateStyle || field.timeStyle);
  if (dated && NO_DATE.test(raw)) return "";
  const day = dated ? dayOf(raw) : undefined;
  if (!day) return [raw, text(field.currencyCode)].filter(Boolean).join(" ");
  const shown = [
    field.dateStyle !== "PKDateStyleNone" && day,
    field.timeStyle !== "PKDateStyleNone" && clockOf(raw),
  ];
  return shown.filter(Boolean).join(" ");
}

const HOLDER =
  /^(?:passenger|traveller|traveler|holder|guest|attendee|ticket ?holder|member|name)(?: ?name)?$/i;
const REFERENCE =
  /booking|reference|\bref\b|\bpnr\b|confirmation|reservation|record locator|order (?:no|number|id)|ticket (?:no|number|id)/i;
const NUMBER =
  /(?:card|member(?:ship)?|account|customer|loyalty|policy) ?(?:no\.?|number|id|#)|^(?:number|no\.?)$/i;
/** Three capitals under a longer label are an airport or station, whose name is the label. */
const DIRECTION = /^(?:from|to|depart\w*|arriv\w*|origin|destination)$/i;
const placeName = ({ label, value }: Field) =>
  /^[A-Z]{3}$/.test(value) && label.length > 3 && !DIRECTION.test(label) ? label : value;

function readPass(source: Uint8Array, strings: Uint8Array | undefined): PassCard {
  let pass: unknown;
  try {
    pass = JSON.parse(decode(source));
  } catch {
    throw new Error(UNREADABLE);
  }
  if (!isObject(pass)) throw new Error(UNREADABLE);
  const words = strings ? translations(decode(strings)) : new Map<string, string>();
  const say = (value: string) => words.get(value) ?? value;
  const style = ["boardingPass", "eventTicket", "storeCard", "coupon", "generic"].find((name) =>
    isObject((pass as Json)[name]),
  );
  const layout = (style ? pass[style] : {}) as Json;
  const fields = (name: string): Field[] =>
    objects(layout[name]).flatMap((field) => {
      const value = fieldValue(field, say);
      return value
        ? [{ key: text(field.key), label: say(text(field.label)), value, day: dayOf(field.value) }]
        : [];
    });
  const primary = fields("primaryFields");
  const front = [
    ...fields("headerFields"),
    ...primary,
    ...fields("secondaryFields"),
    ...fields("auxiliaryFields"),
  ];
  const all = [...front, ...fields("backFields")];
  // "bookingRef" and "booking_ref" are the same words. The label is what the issuer shows.
  const spaced = (key: string) => key.replace(/[-_]/g, " ").replace(/(?<=[a-z])(?=[A-Z])/g, " ");
  const called = (rule: RegExp, among: readonly Field[]) =>
    among.find(({ label }) => rule.test(label)) ?? among.find(({ key }) => rule.test(spaced(key)));
  const organisation = say(text(pass.organizationName)) || say(text(pass.logoText));
  const described = say(text(pass.description));

  const barcode =
    objects(pass.barcodes).find(({ format }) => CODES[text(format)]) ??
    (isObject(pass.barcode) ? pass.barcode : undefined);
  const kind = CODES[text(barcode?.format)];
  // Every character counts, spaces at the ends too.
  const content = typeof barcode?.message === "string" ? barcode.message : "";
  const coded = objects(pass.barcodes).length > 0 || isObject(pass.barcode);
  const drawable = kind && content && !codeProblem({ kind, content });

  const ticket = style === "boardingPass" || style === "eventTicket";
  const type = ticket ? "ticket" : style === "storeCard" ? "loyalty" : "other";
  const [first, second] = primary;
  const event = isObject(pass.semantics) ? pass.semantics : {};
  const starts = [
    event.eventStartDate,
    event.currentDepartureDate,
    event.originalDepartureDate,
    // These only say when a phone should bring the pass up, which is usually the same.
    pass.relevantDate,
    ...objects(pass.relevantDates).flatMap(({ date, startDate }) => [date, startDate]),
  ].find(dayOf);
  // The largest field is what the pass is for, and a person's name has no digits in it.
  const holder = called(
    HOLDER,
    all.filter((field) => !primary.includes(field) && !/\d/.test(field.value)),
  );
  const number = called(ticket ? REFERENCE : NUMBER, all);
  const alternative = text(barcode?.altText);
  const identifier =
    number?.value ??
    (!ticket && alternative && /\d/.test(alternative)
      ? alternative
      : !ticket && /^\d+$/.test(content)
        ? content
        : undefined);
  const name =
    style === "boardingPass" && first && second
      ? `${placeName(first)} to ${placeName(second)}`
      : style === "eventTicket" && first
        ? first.value
        : (style === "storeCard" ? organisation || described : described || organisation) || "Pass";
  const inName = style === "boardingPass" ? [first, second] : ticket ? [first] : [];
  const time = clockOf(starts);
  const notes = front
    .filter((field) => field !== holder && field !== number && !inName.includes(field))
    .map(({ label, value }) => (label ? `${label}: ${value}` : value));
  // The hour is what a ticket is looked at for. Often no field of the pass has it.
  if (ticket && time && !notes.some((line) => line.includes(time.replace(/^0/, ""))))
    notes.unshift(`Time: ${time}`);
  return {
    type,
    name: name.slice(0, 200),
    identifier: identifier?.slice(0, MAX_LINE),
    issuer: organisation.slice(0, MAX_LINE) || undefined,
    holder: holder?.value.slice(0, MAX_LINE),
    date: ticket
      ? (dayOf(starts) ?? front.find(({ day }) => day)?.day)
      : dayOf(pass.expirationDate),
    notes: notes.join("\n").slice(0, MAX_NOTES) || undefined,
    code: drawable ? formatCode({ kind, content }) : undefined,
    codeLeftOut: coded && !drawable,
    voided: pass.voided === true,
  };
}

/** The passes in a file, one for a `.pkpass` and each of those in a `.pkpasses`. */
export async function readPassFile(
  file: Blob,
  languages: readonly string[] = navigator.languages,
): Promise<PassCard[]> {
  if (file.size > MAX_FILE) throw new Error("This file is too large for a pass.");
  const { unzipSync } = await import("fflate");
  const open = (bytes: Uint8Array, wanted: (entry: UnzipFileInfo) => boolean) => {
    try {
      return unzipSync(bytes, { filter: wanted });
    } catch {
      throw new Error(UNREADABLE);
    }
  };
  const one = (bytes: Uint8Array): PassCard | undefined => {
    const names: string[] = [];
    // Only the names first: a small file can hold hundreds of large ones.
    open(bytes, ({ name, originalSize }) => {
      if (originalSize <= MAX_TEXT) names.push(name);
      return false;
    });
    if (!names.includes("pass.json")) return undefined;
    const strings = wordsFile(names, languages);
    const taken = new Set<string>();
    const files = open(bytes, ({ name, originalSize }) => {
      const wanted = name === "pass.json" || name === strings;
      if (!wanted || originalSize > MAX_TEXT || taken.has(name)) return false;
      taken.add(name);
      return true;
    });
    return readPass(files["pass.json"] as Uint8Array, strings ? files[strings] : undefined);
  };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pass = one(bytes);
  if (pass) return [pass];
  let room = 4 * MAX_FILE;
  let count = 0;
  const bundle = open(bytes, ({ name, originalSize }) => {
    if (!/\.pkpass$/i.test(name)) return false;
    room -= originalSize;
    count++;
    return room >= 0 && count <= MAX_PASSES;
  });
  if (room < 0 || count > MAX_PASSES)
    throw new Error(`This file holds too much. Wallet adds up to ${MAX_PASSES} passes at a time.`);
  const passes = Object.values(bundle).map((inner) => {
    const read = one(inner);
    if (!read) throw new Error(UNREADABLE);
    return read;
  });
  if (!passes.length) throw new Error(UNREADABLE);
  return passes;
}
