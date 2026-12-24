// AUTHORED-BY Claude Opus 5.6
/**
 * Reads the pass files (`.pkpass`) that airlines, railways, theatres and shops send for phone
 * wallets: a ZIP with the pass in `pass.json`, following Apple's published Wallet Passes format,
 * and `.pkpasses`, a ZIP of several. Only what a card in Wallet has a place for is taken.
 */
import type { UnzipFileInfo } from "fflate";
import type { CardDetails } from "./boarding-pass";
import { type CodeKind, codeProblem, formatCode } from "./card-code";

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

/** `"key" = "value";` lines, as the strings files of a translated pass hold them. */
function translations(source: string): Map<string, string> {
  const plain = (quoted: string) =>
    quoted.replace(/\\([\s\S])/g, (_, sign: string) => (sign === "n" ? "\n" : sign));
  return new Map(
    [...source.matchAll(/"((?:[^"\\]|\\[\s\S])*)"\s*=\s*"((?:[^"\\]|\\[\s\S])*)"\s*;/g)].map(
      ([, key = "", value = ""]) => [plain(key), plain(value)],
    ),
  );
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
/** The strings in the first language the person reads, else in English, else none. */
function wording(files: Record<string, Uint8Array>, languages: readonly string[]) {
  const wanted = [...languages, ...languages.map((name) => name.split("-")[0] as string), "en"];
  for (const language of wanted) {
    const path = `${language.replace("-", "_")}.lproj/pass.strings`.toLowerCase();
    const name = Object.keys(files).find((entry) => entry.toLowerCase().replace("-", "_") === path);
    if (name) return translations(decode(files[name] as Uint8Array));
  }
  return new Map<string, string>();
}

/** A date in a pass keeps its own offset, so its first ten characters are the day where it is used. */
const DATED = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/;
const dayOf = (value: unknown): string | undefined => DATED.exec(text(value))?.[1];
const clockOf = (value: unknown): string | undefined => DATED.exec(text(value))?.[2];
/** A value that is a date is told as a person would: "2027-01-18 14:35". */
function fieldValue(field: Json, say: (value: string) => string): string {
  const raw = say(text(field.value));
  const day = field.dateStyle || field.timeStyle ? dayOf(raw) : undefined;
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

function readPass(files: Record<string, Uint8Array>, languages: readonly string[]): PassCard {
  const source = files["pass.json"];
  let pass: unknown;
  try {
    pass = JSON.parse(decode(source as Uint8Array));
  } catch {
    throw new Error(UNREADABLE);
  }
  if (!isObject(pass)) throw new Error(UNREADABLE);
  const words = wording(files, languages);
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
    pass.relevantDate,
    ...objects(pass.relevantDates).flatMap(({ date, startDate }) => [date, startDate]),
    event.eventStartDate,
    event.originalDepartureDate,
    event.currentDepartureDate,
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
    identifier,
    issuer: organisation || undefined,
    holder: holder?.value,
    date: ticket
      ? (dayOf(starts) ?? front.find(({ day }) => day)?.day)
      : dayOf(pass.expirationDate),
    notes: notes.join("\n") || undefined,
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
  const small = ({ originalSize }: UnzipFileInfo) => originalSize <= MAX_TEXT;
  const one = (bytes: Uint8Array) =>
    open(
      bytes,
      (entry) =>
        small(entry) && (entry.name === "pass.json" || /\.lproj\/pass\.strings$/i.test(entry.name)),
    );
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pass = one(bytes);
  if (pass["pass.json"]) return [readPass(pass, languages)];
  let room = 4 * MAX_FILE;
  const bundle = open(bytes, ({ name, originalSize }) => {
    if (!/\.pkpass$/i.test(name) || originalSize > room) return false;
    room -= originalSize;
    return true;
  });
  const passes = Object.values(bundle).map((inner) => {
    const files = one(inner);
    if (!files["pass.json"]) throw new Error(UNREADABLE);
    return readPass(files, languages);
  });
  if (!passes.length) throw new Error(UNREADABLE);
  return passes;
}
