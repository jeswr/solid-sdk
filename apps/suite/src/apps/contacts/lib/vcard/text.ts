// AUTHORED-BY Codex GPT-6.1-Sol
import type { VCardVersion } from "./types";

/** v4 escapes commas in every property value, including URIs (RFC 6350 erratum 3845). */
export function unescapeUri(value: string, version: VCardVersion): string {
  return version === "4.0" ? value.replace(/\\,/g, ",") : value;
}

export function escapeUri(value: string, version: VCardVersion): string {
  return version === "4.0" ? value.replace(/,/g, "\\,") : value;
}

/** Split without losing escaped delimiters; optionally respect parameter quotes. */
export function split(value: string, delimiter: string, quotes = false): string[] {
  const parts: string[] = [];
  let part = "";
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const char = value.charAt(i);
    if (!quotes && char === "\\" && i + 1 < value.length) {
      part += char + value.charAt(++i);
    } else if (quotes && char === '"') {
      quoted = !quoted;
      part += char;
    } else if (char === delimiter && !quoted) {
      parts.push(part);
      part = "";
    } else {
      part += char;
    }
  }
  parts.push(part);
  return parts;
}

export function unescapeText(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_, char: string) =>
    char.toLowerCase() === "n" ? "\n" : char,
  );
}

export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/** Fold on UTF-8 octet boundaries, including the continuation space in the limit. */
export function fold(line: string): string {
  const encoder = new TextEncoder();
  let output = "";
  let width = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (width + size > 75) {
      output += "\r\n ";
      width = 1;
    }
    output += char;
    width += size;
  }
  return output;
}

export function decodeQuotedPrintable(value: string, charset: string): string {
  const encoder = new TextEncoder();
  const bytes: number[] = [];
  for (let i = 0; i < value.length; ) {
    if (value.charAt(i) === "=") {
      const hex = value.slice(i + 1, i + 3);
      if (!/^[\da-f]{2}$/i.test(hex)) throw new SyntaxError("Invalid vCard quoted-printable");
      bytes.push(Number.parseInt(hex, 16));
      i += 3;
    } else {
      const codePoint = value.codePointAt(i) as number;
      const char = String.fromCodePoint(codePoint);
      bytes.push(...encoder.encode(char));
      i += char.length;
    }
  }
  try {
    return new TextDecoder(charset, { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    throw new SyntaxError("Unsupported vCard charset or invalid encoded text");
  }
}
// AUTHORED-BY Claude Opus 5.6
/**
 * A file's text. Address books write UTF-8 or UTF-16, with or without a byte order mark; older
 * ones write the Western European Windows encoding.
 */
export function decodeFile(bytes: Uint8Array): string {
  const [first, second] = bytes;
  // Without a mark, ASCII letters in UTF-16 have a zero byte on one side.
  const encoding =
    (first === 0xff && second === 0xfe) || (first !== 0 && second === 0)
      ? "utf-16le"
      : (first === 0xfe && second === 0xff) || (first === 0 && second !== 0)
        ? "utf-16be"
        : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: encoding === "utf-8" }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
