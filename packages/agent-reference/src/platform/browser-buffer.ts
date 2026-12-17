// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (L1 train 1: hex/base64 decoding follows current Node 24)

export type Encoding = "utf8" | "hex" | "base64" | "base64url";

export function unsupported(..._args: unknown[]): never {
  throw new TypeError("not supported in the browser platform");
}

const utf8 = new TextEncoder();
const decodeUtf8 = new TextDecoder("utf-8", { ignoreBOM: true });
const base64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const hex = "0123456789abcdef";

function normalizeEncoding(encoding: string | undefined): Encoding {
  switch (encoding?.toLowerCase()) {
    case undefined:
    case "":
    case "utf8":
    case "utf-8":
      return "utf8";
    case "hex":
      return "hex";
    case "base64":
      return "base64";
    case "base64url":
      return "base64url";
    default:
      return unsupported();
  }
}

function asHex(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  const lower = code | 32;
  return lower >= 97 && lower <= 102 ? lower - 87 : -1;
}

/** A UTF-16 unit outside Latin-1 is not a hex or base64 character (-1). */
function latin1(code: number): number {
  return code > 255 ? -1 : code;
}

function fromHex(text: string): Buffer {
  const bytes = new Buffer(Math.floor(text.length / 2));
  let i = 0;
  for (; i < bytes.length; i++) {
    // Current Node 24 (24.22.3 in CI) stops at a UTF-16 unit above 0xff; older releases
    // decoded its low byte.
    const high = asHex(latin1(text.charCodeAt(i * 2)));
    const low = asHex(latin1(text.charCodeAt(i * 2 + 1)));
    if (high < 0 || low < 0) break;
    bytes[i] = (high << 4) | low;
  }
  return bytes.subarray(0, i);
}

function fromBase64(text: string): Buffer {
  const bytes = new Buffer(Math.floor((text.length * 3) / 4));
  let accumulator = 0;
  let bits = 0;
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    // Current Node 24 skips a UTF-16 unit above 0xff; older releases decoded its low byte.
    const code = latin1(text.charCodeAt(i));
    if (code < 0) continue;
    const char = String.fromCharCode(code);
    if (char === "=") break;
    const digit = char === "-" ? 62 : char === "_" ? 63 : base64.indexOf(char);
    if (digit < 0) continue;
    accumulator = (accumulator << 6) | digit;
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    bytes[length++] = accumulator >>> bits;
  }
  return bytes.subarray(0, length);
}

function toBase64(bytes: Uint8Array, url: boolean): string {
  let result = "";
  // Bound the number of arguments supplied to fromCharCode.
  for (let i = 0; i < bytes.length; i += 0x6000) {
    result += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000)));
  }
  return url ? result.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "") : result;
}

function utf8ByteLength(text: string): number {
  let size = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) size++;
    else if (code < 0x800) size += 2;
    else if (code >= 0xd800 && code <= 0xdbff && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      size += 4;
      i++;
    } else size += 3;
  }
  return size;
}

function allocationSize(size: number): number {
  if (typeof size !== "number") return unsupported();
  if (!(size >= 0 && size <= Number.MAX_SAFE_INTEGER)) throw new RangeError("Invalid buffer size");
  return Math.trunc(size);
}

/** The Buffer operations used by the engine. All allocations are zero-initialized. */
export class Buffer extends Uint8Array<ArrayBuffer> {
  constructor(size: number);
  constructor(source: ArrayLike<number>);
  constructor(source: ArrayBuffer, offset?: number, length?: number);
  constructor(source: number | ArrayLike<number> | ArrayBuffer, offset?: number, length?: number) {
    let backing: ArrayBuffer;
    if (typeof source === "number") backing = new ArrayBuffer(source);
    else if (source instanceof ArrayBuffer) backing = source;
    else backing = new Uint8Array(source).buffer;
    super(backing, offset, length);
  }

  static override from(text: string, encoding?: Encoding): Buffer;
  static override from(source: ArrayBuffer, offset?: number, length?: number): Buffer;
  static override from(source: ArrayLike<number> | Iterable<number>): Buffer;
  static override from<T>(
    source: ArrayLike<T> | Iterable<T>,
    mapFn: (value: T, index: number) => number,
    thisArg?: unknown,
  ): Buffer;
  static override from(source: unknown, encodingOrOffset?: unknown, length?: unknown): Buffer {
    if (typeof source === "string" && typeof encodingOrOffset !== "function") {
      const encoding = typeof encodingOrOffset === "string" ? encodingOrOffset : undefined;
      switch (normalizeEncoding(encoding)) {
        case "utf8":
          return new Buffer(utf8.encode(source).buffer);
        case "hex":
          return fromHex(source);
        default:
          return fromBase64(source);
      }
    }
    if (
      source instanceof ArrayBuffer &&
      (encodingOrOffset === undefined || typeof encodingOrOffset === "number") &&
      (length === undefined || typeof length === "number")
    ) {
      return new Buffer(source, encodingOrOffset, length);
    }
    if ((Array.isArray(source) || source instanceof Uint8Array) && encodingOrOffset === undefined)
      return new Buffer(source);
    return unsupported();
  }

  static alloc(size: number, fill?: number | string | Uint8Array, encoding?: Encoding): Buffer {
    const bytes = new Buffer(allocationSize(size));
    if (!bytes.length || fill === undefined) return bytes;
    if (typeof fill === "number") return bytes.fill(fill);
    if (fill === "") return bytes;
    const pattern = typeof fill === "string" ? Buffer.from(fill, encoding) : fill;
    if (!(pattern instanceof Uint8Array) || !pattern.length) return unsupported();
    for (let i = 0; i < bytes.length; i += pattern.length) {
      bytes.set(pattern.subarray(0, bytes.length - i), i);
    }
    return bytes;
  }

  static allocUnsafe(size: number): Buffer {
    return Buffer.alloc(size);
  }

  static concat(parts: readonly Uint8Array[], totalLength?: number): Buffer {
    if (!Array.isArray(parts) || !parts.every((part) => part instanceof Uint8Array))
      return unsupported();
    if (!parts.length) return new Buffer(0);
    const length = totalLength ?? parts.reduce((sum, part) => sum + part.byteLength, 0);
    if (!Number.isSafeInteger(length) || length < 0) throw new RangeError("Invalid buffer size");
    const bytes = new Buffer(length);
    let offset = 0;
    for (const part of parts) {
      const count = Math.min(part.length, length - offset);
      if (count > 0) bytes.set(part.subarray(0, count), offset);
      offset += count;
    }
    return bytes;
  }

  static byteLength(source: string | Uint8Array | ArrayBuffer, encoding?: Encoding): number {
    if (source instanceof Uint8Array || source instanceof ArrayBuffer) return source.byteLength;
    if (typeof source !== "string") return unsupported();
    switch (normalizeEncoding(encoding)) {
      case "utf8":
        return utf8ByteLength(source);
      case "hex":
        return Math.floor(source.length / 2);
      default: {
        // Node estimates from the encoded length, even for malformed base64.
        let length = source.length;
        if (source[length - 1] === "=") length--;
        if (source[length - 1] === "=") length--;
        return Math.floor((length * 3) / 4);
      }
    }
  }

  static isBuffer(value: unknown): value is Buffer {
    return value instanceof Buffer;
  }

  static compare(_a: Uint8Array, _b: Uint8Array): never {
    // The file store passes this as a sort callback. Fail closed on that Node-only path.
    return unsupported();
  }

  override toString(encoding?: Encoding, start = 0, end = this.length): string {
    const bytes = this.subarray(Math.max(start, 0), Math.max(end, 0));
    if (!bytes.length) return "";
    switch (normalizeEncoding(encoding)) {
      case "utf8":
        return decodeUtf8.decode(bytes);
      case "hex": {
        let text = "";
        for (const byte of bytes) text += hex.charAt(byte >>> 4) + hex.charAt(byte & 15);
        return text;
      }
      case "base64":
        return toBase64(bytes, false);
      case "base64url":
        return toBase64(bytes, true);
    }
  }

  equals(other: Uint8Array): boolean {
    if (!(other instanceof Uint8Array)) return unsupported();
    return this.length === other.length && this.every((byte, index) => byte === other[index]);
  }

  override slice(start?: number, end?: number): Buffer {
    return this.subarray(start, end);
  }

  override subarray(start?: number, end?: number): Buffer {
    return super.subarray(start, end) as Buffer;
  }
}
