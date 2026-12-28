// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { decodeQuotedPrintable, split, unescapeText, unescapeUri } from "./text";
import type { ReadVCard, VCard, VCardDetails, VCardField, VCardVersion } from "./types";

interface Property extends VCardField<string> {
  name: string;
}

/** Whether a content line's header declares quoted-printable. A malformed header does not. */
function isQuotedPrintable(header: string): boolean {
  try {
    return property(header).parameters.ENCODING?.[0]?.toUpperCase() === "QUOTED-PRINTABLE";
  } catch {
    return false;
  }
}

/** Find only the header separator: quotes in a TEXT value have no header meaning. */
function headerEnd(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line.charAt(i);
    if (char === '"') quoted = !quoted;
    if (char === ":" && !quoted) return i;
  }
  throw new SyntaxError("Invalid vCard content line");
}

function property(line: string): Property {
  const colon = headerEnd(line);
  const [identifier, ...params] = split(line.slice(0, colon), ";", true);
  if (!/^([a-z\d-]+\.)?[a-z\d-]+$/i.test(identifier as string)) {
    throw new SyntaxError("Invalid vCard property name");
  }
  const tokens = (identifier as string).split(".");
  const name = (tokens.pop() as string).toUpperCase();
  const parameters: Record<string, string[]> = {};
  for (const param of params) {
    const equals = param.indexOf("=");
    // vCard 2.1 writes types and encodings bare: `TEL;CELL`, `NOTE;QUOTED-PRINTABLE`.
    const bare = /^(?:quoted-printable|base64|[78]bit)$/i.test(param) ? "ENCODING" : "TYPE";
    const key = equals < 0 ? bare : param.slice(0, equals).toUpperCase();
    if (!/^[A-Z\d-]+$/.test(key)) throw new SyntaxError("Invalid vCard parameter name");
    const raw = equals < 0 ? param : param.slice(equals + 1);
    let values = split(raw, ",", true).map((value) => {
      if (value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1);
      return value;
    });
    if (key === "TYPE") values = values.flatMap((value) => value.toLowerCase().split(","));
    parameters[key] = [...(parameters[key] ?? []), ...values];
  }
  return {
    name,
    value: line.slice(colon + 1),
    parameters,
    ...(tokens.length ? { group: tokens[0] as string } : {}),
  };
}

/** The last character of a line held in parts. */
const lastChar = (parts: readonly string[]) => parts.findLast(Boolean)?.at(-1);

function logicalLines(text: string): string[] {
  // Each line in the parts it is folded into: joining at every fold would copy a long picture's
  // text again for each of its lines.
  const lines: string[][] = [];
  let picture = false;
  const physicalLines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  for (let index = 0; index < physicalLines.length; index++) {
    let line = physicalLines[index] as string;
    const previous = lines.at(-1);
    // Legacy v3 exports use MIME soft breaks, sometimes with an extra fold space.
    let soft = false;
    if (previous && lastChar(previous) === "=") {
      const joined = previous.join("");
      previous.splice(0, previous.length, joined);
      const header = joined.match(/^(?:[^":]|"[^"]*")*:/)?.[0];
      if (header !== undefined && isQuotedPrintable(header)) {
        // Consume folds only until two hex digits can be classified. Empty folds
        // advance the same index, so no remaining suffix is copied or rescanned.
        while (
          /^[ \t][\da-f]?$/i.test(line) &&
          index + 1 < physicalLines.length &&
          /^[ \t]/.test(physicalLines[index + 1] as string)
        ) {
          line += (physicalLines[++index] as string).slice(1);
        }
        soft = !/^[ \t][\da-f]{2}/i.test(line);
      }
    }
    // Old phones don't indent the lines of a picture.
    const bytes = picture && /^[a-z\d+/]+=*$/i.test(line);
    if (previous !== undefined && (soft || bytes || /^[ \t]/.test(line))) {
      if (soft) previous[0] = (previous[0] as string).slice(0, -1);
      previous.push(line.replace(/^[ \t]/, ""));
    } else {
      lines.push([line]);
      picture = /^[^:]*;(?:ENCODING=)?(?:b|base64)[;:]/i.test(line);
    }
  }
  return lines.map((parts) => parts.join(""));
}

const nameKeys = ["family", "given", "additional", "prefixes", "suffixes"] as const;
const addressKeys = [
  "poBox",
  "extended",
  "street",
  "locality",
  "region",
  "postalCode",
  "country",
] as const;

/** `strict` refuses more components than there are; otherwise the last one holds the rest. */
function structured<K extends string>(
  value: string,
  keys: readonly K[],
  strict: boolean,
): Record<K, string[]> {
  const parts = split(value, ";");
  if (parts.length > keys.length) {
    if (strict) throw new SyntaxError("Too many vCard structured components");
    parts.push(parts.splice(keys.length - 1).join(","));
  }
  return Object.fromEntries(
    keys.map((key, i) => [key, split(parts[i] ?? "", ",").map(unescapeText)]),
  ) as Record<K, string[]>;
}

/** Properties this parser gives a place of their own. */
const supported = new Set([
  "FN",
  "N",
  "EMAIL",
  "TEL",
  "ADR",
  "ORG",
  "TITLE",
  "BDAY",
  "NOTE",
  "PHOTO",
  "URL",
  "CATEGORIES",
]);

/** Properties about the file or the app that wrote it, or repeated in another one. */
const HOUSEKEEPING =
  /^(?:VERSION|PRODID|REV|KIND|MEMBER|PROFILE|SOURCE|CLASS|MAILER|SORT-STRING|CLIENTPIDMAP|X-AB(?:LABEL|ADR|UID|SHOWAS|CROP.*)|X-IMAGE.*|X-SHARED-PHOTO.*|X-ADDRESSBOOKSERVER-.*|X-WPIMG.*|X-IRMC-LUID)$/;
/** Properties that hold bytes, which no note can show. */
const BINARY = new Set(["KEY", "LOGO", "SOUND"]);

/** Whether a PHOTO holds the picture itself, and not its address. */
const isInline = ({ parameters }: Property) =>
  /^(?:b|base64)$/i.test(parameters.ENCODING?.[0] ?? "") ||
  parameters.VALUE?.[0]?.toUpperCase() === "BINARY";

/** Android's own properties: `vnd.android.cursor.item/nickname;Bob;1;;`. */
function androidDetail(value: string): VCardDetails["other"][number] | undefined {
  const [kind = "", first = "", type = "", label = ""] = split(value, ";").map(unescapeText);
  if (!first) return undefined;
  const name = kind.split("/").at(-1)?.toUpperCase();
  const own = type === "0" && label ? { label } : {};
  if (name === "NICKNAME") return { name, value: first, types: [] };
  if (name === "CONTACT_EVENT")
    return {
      name: type === "3" ? "BDAY" : type === "1" ? "ANNIVERSARY" : "DATE",
      value: first,
      types: [],
      ...own,
    };
  return { name: name === "RELATION" ? "RELATED" : "OTHER", value: first, types: [], ...own };
}

/** What the card says outside `VCard`. `text` decodes a property's value. */
function detailsFrom(properties: Property[], text: (entry: Property) => string): VCardDetails {
  const details: VCardDetails = { labels: {}, other: [] };
  const named = (name: string) => properties.filter((entry) => entry.name === name);
  for (const entry of named("X-ABLABEL"))
    if (entry.group)
      // Apple writes its own names as `_$!<HomePage>!$_`.
      details.labels[entry.group.toLowerCase()] = text(entry).replace(/^_\$!<(.*)>!\$_$/, "$1");
  const kind = [...named("KIND"), ...named("X-ADDRESSBOOKSERVER-KIND")][0]?.value;
  if (kind?.trim().toLowerCase() === "group")
    details.members = [...named("MEMBER"), ...named("X-ADDRESSBOOKSERVER-MEMBER")].map((entry) =>
      entry.value.trim(),
    );
  const uid = named("UID")[0]?.value.trim();
  if (uid) details.uid = uid;
  // The card has the last one.
  for (const entry of named("TITLE").slice(0, -1)) {
    const value = unescapeText(text(entry)).trim();
    if (value) details.other.push({ name: "JOB TITLE", value, types: [] });
  }
  for (const entry of properties) {
    const { name, parameters, group } = entry;
    if (name === "PHOTO") {
      const data = isInline(entry)
        ? entry.value
        : /^data:image\/[^,]*?;base64\\?,([\s\S]*)$/i.exec(entry.value)?.[1];
      if (data && !details.photo) details.photo = data.replace(/\s+/g, "");
      continue;
    }
    if (supported.has(name) || HOUSEKEEPING.test(name) || name === "UID") continue;
    if (name === "X-ANDROID-CUSTOM") {
      const detail = androidDetail(text(entry));
      if (detail?.name === "NICKNAME") details.nickname ??= detail.value;
      else if (detail) details.other.push(detail);
      continue;
    }
    if (BINARY.has(name)) {
      details.other.push({ name, value: "", types: [] });
      continue;
    }
    // Structured values, such as GENDER or X-ANDROID ones, read best with their gaps closed.
    const value = split(text(entry), ";")
      .map((part) => unescapeText(part).trim())
      .filter(Boolean)
      .join(", ");
    if (!value) continue;
    if (name === "NICKNAME") details.nickname ??= value;
    else {
      const label = group && details.labels[group.toLowerCase()];
      details.other.push({
        name,
        value,
        types: parameters.TYPE ?? [],
        ...(label ? { label } : {}),
      });
    }
  }
  return details;
}

/** `strict` accepts only what `serializeVCards` writes back: 3.0 and 4.0, with a full name. */
function cardFrom(properties: Property[], strict: boolean): ReadVCard {
  const versions = properties.filter((entry) => entry.name === "VERSION");
  const stated = versions[0]?.value.trim();
  if (
    versions.length !== 1 ||
    !(stated === "3.0" || stated === "4.0" || (stated === "2.1" && !strict))
  ) {
    throw new SyntaxError("Expected one vCard VERSION of 3.0 or 4.0");
  }
  const old = stated === "2.1";
  // Decoded, an old card says nothing that 3.0 can't.
  const version: VCardVersion = stated === "4.0" ? stated : "3.0";
  if (strict && !properties.some((entry) => entry.name === "FN"))
    throw new SyntaxError("Missing vCard FN");
  /** The value once its transfer encoding is undone. */
  const decoded = ({ value, parameters }: Property) => {
    const encoding = parameters.ENCODING?.[0]?.toUpperCase();
    if (encoding === undefined || (old && /^[78]BIT$/.test(encoding))) return value;
    if (encoding !== "QUOTED-PRINTABLE" || version !== "3.0")
      throw new SyntaxError("Unsupported vCard text encoding");
    try {
      return decodeQuotedPrintable(value, parameters.CHARSET?.[0] ?? "utf-8");
    } catch (error) {
      // Old phones left out that they write the Western European Windows encoding.
      if (!old) throw error;
      return decodeQuotedPrintable(value, "windows-1252");
    }
  };
  const card: ReadVCard = {
    version,
    fn: "",
    emails: [],
    tels: [],
    addresses: [],
    categories: [],
    details: strict ? { labels: {}, other: [] } : detailsFrom(properties, decoded),
  };
  for (const entry of properties) {
    if (!supported.has(entry.name)) continue;
    const { name, parameters } = entry;
    if (name === "PHOTO" && isInline(entry)) continue;
    const raw = decoded(entry);
    delete parameters.ENCODING;
    delete parameters.CHARSET;
    if (version === "4.0") {
      for (const key of Object.keys(parameters)) {
        parameters[key] = (parameters[key] as string[]).map((value) =>
          value.replace(/\^(\^|n|')/g, (_, char: string) =>
            char === "^" ? "^" : char === "'" ? '"' : "\n",
          ),
        );
      }
    }
    const value = unescapeText(raw);
    const field: VCardField<string> = {
      value,
      parameters,
      ...(entry.group ? { group: entry.group } : {}),
    };
    switch (name) {
      case "FN":
        card.fn = value;
        break;
      case "N":
        card.n = structured(raw, nameKeys, strict);
        break;
      case "EMAIL":
        card.emails.push(field);
        break;
      case "TEL":
        // TEL defaults to TEXT; explicit URI values use only version-specific comma escaping.
        if (parameters.VALUE?.[0]?.toLowerCase() === "uri") field.value = unescapeUri(raw, version);
        card.tels.push(field);
        break;
      case "ADR":
        card.addresses.push({
          ...field,
          value: structured(raw, addressKeys, strict),
        });
        break;
      case "ORG":
        card.org = split(raw, ";").map(unescapeText);
        break;
      case "TITLE":
        card.title = value;
        break;
      case "BDAY":
        card.bday = value;
        if (parameters.VALUE?.[0] !== undefined)
          card.bdayValueType = parameters.VALUE[0].toLowerCase();
        else delete card.bdayValueType;
        break;
      case "NOTE":
        card.note = value;
        break;
      case "URL":
        card.urls ??= [];
        card.urls.push({ ...field, value: unescapeUri(raw, version) });
        break;
      case "PHOTO":
        if (/^[a-z][a-z\d+.-]*:[^\s]*$/i.test(raw)) card.photo = unescapeUri(raw, version);
        break;
      case "CATEGORIES":
        card.categories.push(...split(raw, ",").map(unescapeText));
        break;
    }
  }
  return card;
}

export interface VCardFile<T extends VCard = ReadVCard> {
  cards: T[];
  /** Cards left out because they are malformed, or in an unknown version. */
  skipped: number;
  /** The first problem met, which `parseVCards` throws. */
  error?: SyntaxError;
}

/**
 * Read every 2.1, 3.0 and 4.0 card that can be read: one that can't is counted and never stops
 * the rest. A 2.1 card comes back as a 3.0 one.
 */
export function readVCards(text: string): VCardFile {
  return read(text, false);
}
function read(text: string, strict: boolean): VCardFile {
  const file: VCardFile = { cards: [], skipped: 0 };
  const attempt = (work: () => void): boolean => {
    try {
      work();
      return true;
    } catch (error) {
      file.error ??= error as SyntaxError;
      return false;
    }
  };
  const problem = (message: string) =>
    attempt(() => {
      throw new SyntaxError(message);
    });
  let card: { properties: Property[]; sound: boolean } | undefined;
  for (const line of logicalLines(text)) {
    if (line === "") continue;
    if (/^BEGIN:VCARD$/i.test(line)) {
      if (card) {
        problem("Nested vCard");
        file.skipped++;
      }
      card = { properties: [], sound: true };
    } else if (/^END:VCARD$/i.test(line)) {
      if (!card) {
        problem("Unexpected vCard END");
        continue;
      }
      const { properties, sound } = card;
      if (!sound || !attempt(() => file.cards.push(cardFrom(properties, strict)))) file.skipped++;
      card = undefined;
    } else if (!card) problem("Content outside vCard");
    else {
      const { properties } = card;
      if (!attempt(() => properties.push(property(line)))) card.sound = false;
    }
  }
  if (card) {
    problem("Unclosed vCard");
    file.skipped++;
  }
  return file;
}

/** Parse one or more v3/v4 cards into plain objects; reject malformed envelopes and encodings. */
export function parseVCards(text: string): VCard[] {
  const { cards, error } = read(text, true);
  if (error) throw error;
  return cards.map(({ details, ...card }) => card);
}
