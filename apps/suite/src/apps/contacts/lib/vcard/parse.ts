// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { decodeQuotedPrintable, split, unescapeText, unescapeUri } from "./text";
import type { VCard, VCardField } from "./types";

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
    const key = equals < 0 ? "TYPE" : param.slice(0, equals).toUpperCase();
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

function logicalLines(text: string): string[] {
  const lines: string[] = [];
  const physicalLines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  for (let index = 0; index < physicalLines.length; index++) {
    let line = physicalLines[index] as string;
    const previous = lines.at(-1);
    // Legacy v3 exports use MIME soft breaks, sometimes with an extra fold space.
    let soft = false;
    if (previous?.endsWith("=")) {
      const header = previous.match(/^(?:[^":]|"[^"]*")*:/)?.[0];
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
    if (previous !== undefined && (soft || /^[ \t]/.test(line))) {
      lines[lines.length - 1] =
        (soft ? previous.slice(0, -1) : previous) + line.replace(/^[ \t]/, "");
    } else {
      lines.push(line);
    }
  }
  return lines;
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

function structured<K extends string>(value: string, keys: readonly K[]): Record<K, string[]> {
  const parts = split(value, ";");
  if (parts.length > keys.length) throw new SyntaxError("Too many vCard structured components");
  return Object.fromEntries(
    keys.map((key, i) => [key, split(parts[i] ?? "", ",").map(unescapeText)]),
  ) as Record<K, string[]>;
}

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

function cardFrom(properties: Property[]): VCard {
  const versions = properties.filter((entry) => entry.name === "VERSION");
  const version = versions[0]?.value;
  if (versions.length !== 1 || (version !== "3.0" && version !== "4.0")) {
    throw new SyntaxError("Expected one vCard VERSION of 3.0 or 4.0");
  }
  if (!properties.some((entry) => entry.name === "FN")) throw new SyntaxError("Missing vCard FN");
  const card: VCard = { version, fn: "", emails: [], tels: [], addresses: [], categories: [] };
  for (const entry of properties) {
    if (!supported.has(entry.name)) continue;
    const { name, parameters } = entry;
    const encoding = parameters.ENCODING?.[0]?.toUpperCase();
    if (
      name === "PHOTO" &&
      (encoding === "B" ||
        encoding === "BASE64" ||
        parameters.VALUE?.[0]?.toUpperCase() === "BINARY")
    )
      continue;
    let raw = entry.value;
    if (encoding !== undefined) {
      if (encoding !== "QUOTED-PRINTABLE" || version !== "3.0") {
        throw new SyntaxError("Unsupported vCard text encoding");
      }
      raw = decodeQuotedPrintable(raw, parameters.CHARSET?.[0] ?? "utf-8");
    }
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
        card.n = structured(raw, nameKeys);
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
          value: structured(raw, addressKeys),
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

export interface VCardFile {
  cards: VCard[];
  /** Cards left out because they are malformed, or in another version such as 2.1. */
  skipped: number;
  /** The first problem met, which `parseVCards` throws. */
  error?: SyntaxError;
}

/** Read every v3/v4 card that can be read: one that can't is counted and never stops the rest. */
export function readVCards(text: string): VCardFile {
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
      if (!sound || !attempt(() => file.cards.push(cardFrom(properties)))) file.skipped++;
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
  const { cards, error } = readVCards(text);
  if (error) throw error;
  return cards;
}
