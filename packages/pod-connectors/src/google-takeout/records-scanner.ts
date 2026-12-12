// AUTHORED-BY Claude Fable 5.2
/**
 * Incremental, push-driven JSON scanner for one top-level array of a very large export
 * (Takeout `Records.json`: `{ "locations": [ {…}, … ] }`).
 *
 * The ZIP reader pushes inflated pieces of at most 64 KiB; this scanner works on those bytes
 * directly and keeps a fixed amount of state whatever the input size: a 64-level container
 * stack, one 64-byte capture buffer and the allowlisted scalar fields of the member being read.
 * It never retains a member's text and never builds a string for an ignored key or value.
 * Every byte is visited once, so the cost is linear.
 *
 * The whole document is checked against the JSON grammar, including the parts that are
 * discarded. Fixed limits (they fail the file, they are never raised for an input):
 * - nesting deeper than 64 containers;
 * - a number or literal longer than 64 bytes.
 * A captured key or string value that is longer than 64 bytes or not ASCII cannot be one of
 * the allowlisted names or a timestamp: the key is ignored, the value is reported as "".
 */

export const MAX_JSON_DEPTH = 64;
export const MAX_CAPTURE_BYTES = 64;

export type JsonScalar = string | number | boolean | null;
/** Allowlisted top-level scalar fields of one array member. A non-scalar value is `null`. */
export type JsonMember = Record<string, JsonScalar>;

/** Fixed messages only: nothing from the export is ever placed in an error. */
export class RecordsJsonError extends Error {}

const OBJECT = 1;
const ARRAY = 2;

// What the grammar allows next.
const VALUE = 0;
const FIRST_KEY = 1;
const KEY = 2;
const COLON = 3;
const NEXT = 4;
const FIRST_VALUE = 5;
const END = 6;

// The token being read, if any.
const NONE = 0;
const STRING = 1;
const ESCAPE = 2;
const UNICODE = 3;
const BARE = 4;

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const LITERALS: Record<string, boolean | null> = { true: true, false: false, null: null };
const whitespace = (byte: number) =>
  byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09;
const hex = (byte: number) =>
  (byte >= 0x30 && byte <= 0x39) || ((byte | 0x20) >= 0x61 && (byte | 0x20) <= 0x66);

export class JsonArrayScanner {
  private readonly stack = new Uint8Array(MAX_JSON_DEPTH);
  private depth = 0;
  private state = VALUE;
  private mode = NONE;
  private unicode = 0;
  private readonly capture = new Uint8Array(MAX_CAPTURE_BYTES);
  private captured = 0;
  private capturing = false;
  private usable = true;
  private keyToken = false;
  /** The root key just read names the array. */
  private pending = false;
  /** Inside the array. */
  private inside = false;
  private seen = false;
  private member: JsonMember | undefined;
  private wanted: string | undefined;

  /**
   * @param array root key of the array to scan
   * @param keys member fields to report
   * @param onMember called once per array member, in order; `undefined` for a non-object member
   */
  constructor(
    private readonly array: string,
    private readonly keys: ReadonlySet<string>,
    private readonly onMember: (member: JsonMember | undefined) => void,
  ) {}

  push(bytes: Uint8Array): void {
    const length = bytes.length;
    let i = 0;
    while (i < length) {
      const byte = bytes[i] as number;
      if (this.mode === STRING) {
        if (byte === QUOTE) {
          i++;
          this.endString();
        } else if (byte === BACKSLASH) {
          i++;
          this.keep(byte);
          this.mode = ESCAPE;
        } else if (byte < 0x20) throw new RecordsJsonError("Invalid JSON string character.");
        else if (this.capturing) {
          i++;
          this.keep(byte);
        } else {
          // Ignored text: skip to the next byte that can end or escape the string.
          i++;
          while (i < length) {
            const next = bytes[i] as number;
            if (next === QUOTE || next === BACKSLASH || next < 0x20) break;
            i++;
          }
        }
      } else if (this.mode === ESCAPE) {
        // " \ / b f n r t u
        if (!'"\\/bfnrtu'.includes(String.fromCharCode(byte)))
          throw new RecordsJsonError("Invalid JSON string escape.");
        i++;
        this.keep(byte);
        this.unicode = 4;
        this.mode = byte === 0x75 ? UNICODE : STRING;
      } else if (this.mode === UNICODE) {
        if (!hex(byte)) throw new RecordsJsonError("Invalid JSON Unicode escape.");
        i++;
        this.keep(byte);
        if (--this.unicode === 0) this.mode = STRING;
      } else if (this.mode === BARE) {
        if (whitespace(byte) || byte === 0x2c || byte === 0x5d || byte === 0x7d) this.endBare();
        else {
          if (this.captured === MAX_CAPTURE_BYTES)
            throw new RecordsJsonError("JSON number exceeds the 64-byte limit.");
          this.capture[this.captured++] = byte;
          i++;
        }
      } else {
        i++;
        if (!whitespace(byte)) this.structural(byte);
      }
    }
  }

  /** Call after the last piece: a complete document containing the array, or an error. */
  end(): void {
    if (this.state !== END) throw new RecordsJsonError("Truncated JSON export.");
    if (!this.seen) throw new RecordsJsonError("JSON export has no record array.");
  }

  private keep(byte: number): void {
    if (!this.capturing) return;
    if (this.captured < MAX_CAPTURE_BYTES && byte < 0x80) this.capture[this.captured++] = byte;
    else this.usable = false;
  }

  private text(): string {
    return String.fromCharCode(...this.capture.subarray(0, this.captured));
  }

  private structural(byte: number): void {
    const state = this.state;
    if (state === END) throw new RecordsJsonError("Trailing data in JSON export.");
    if (byte === QUOTE) {
      this.keyToken = state === FIRST_KEY || state === KEY;
      if (this.depth === 0 || (!this.keyToken && state !== VALUE && state !== FIRST_VALUE))
        throw new RecordsJsonError("Invalid JSON export structure.");
      // Only root keys, member keys and allowlisted member values are ever decoded.
      this.capturing = this.keyToken
        ? this.depth === 1 || (this.member !== undefined && this.depth === 3)
        : this.wanted !== undefined;
      this.captured = 0;
      this.usable = true;
      this.mode = STRING;
    } else if (byte === 0x7b || byte === 0x5b) {
      if (state !== VALUE && state !== FIRST_VALUE)
        throw new RecordsJsonError("Invalid JSON export structure.");
      this.open(byte === 0x7b ? OBJECT : ARRAY);
    } else if (byte === 0x7d || byte === 0x5d) {
      const kind = byte === 0x7d ? OBJECT : ARRAY;
      if (
        this.depth === 0 ||
        this.stack[this.depth - 1] !== kind ||
        (state !== NEXT && state !== (kind === OBJECT ? FIRST_KEY : FIRST_VALUE))
      )
        throw new RecordsJsonError("Invalid JSON export structure.");
      this.close();
    } else if (byte === 0x2c) {
      if (state !== NEXT) throw new RecordsJsonError("Invalid JSON export structure.");
      this.state = this.stack[this.depth - 1] === OBJECT ? KEY : VALUE;
    } else if (byte === 0x3a) {
      if (state !== COLON) throw new RecordsJsonError("Invalid JSON export structure.");
      this.state = VALUE;
    } else {
      // A number, true, false or null: "-", a digit, "t", "f" or "n".
      if (
        (state !== VALUE && state !== FIRST_VALUE) ||
        this.depth === 0 ||
        !(
          byte === 0x2d ||
          (byte >= 0x30 && byte <= 0x39) ||
          "tfn".includes(String.fromCharCode(byte))
        )
      )
        throw new RecordsJsonError("Invalid JSON export structure.");
      this.capture[0] = byte;
      this.captured = 1;
      this.mode = BARE;
    }
  }

  private open(kind: number): void {
    if (this.depth === 0 && kind !== OBJECT)
      throw new RecordsJsonError("JSON export is not an object.");
    if (this.depth === MAX_JSON_DEPTH)
      throw new RecordsJsonError("JSON export is nested too deeply.");
    if (this.depth === 1 && this.pending && kind === ARRAY) {
      this.inside = true;
      this.seen = true;
    } else if (this.inside && this.depth === 2 && kind === OBJECT) this.member = {};
    else if (this.member && this.wanted !== undefined) {
      // An allowlisted field holding an object or array is not a usable value.
      this.member[this.wanted] = null;
      this.wanted = undefined;
    }
    this.pending = false;
    this.stack[this.depth++] = kind;
    this.state = kind === OBJECT ? FIRST_KEY : FIRST_VALUE;
  }

  private close(): void {
    this.depth--;
    if (this.inside && this.depth === 2) {
      const member = this.member;
      this.member = undefined;
      this.onMember(member);
    } else if (this.depth === 1) this.inside = false;
    this.state = this.depth === 0 ? END : NEXT;
  }

  private endString(): void {
    this.mode = NONE;
    // Escapes were validated above, so a usable capture is always a valid JSON string body.
    const value =
      this.capturing && this.usable ? (JSON.parse(`"${this.text()}"`) as string) : undefined;
    if (this.keyToken) {
      if (this.depth === 1) this.pending = value === this.array;
      else this.wanted = value !== undefined && this.keys.has(value) ? value : undefined;
      this.state = COLON;
    } else this.scalar(value ?? "");
  }

  private endBare(): void {
    this.mode = NONE;
    const text = this.text();
    let value: JsonScalar;
    if (NUMBER.test(text)) value = Number(text);
    else if (Object.hasOwn(LITERALS, text)) value = LITERALS[text] as boolean | null;
    else throw new RecordsJsonError("Invalid JSON value.");
    this.scalar(value);
  }

  private scalar(value: JsonScalar): void {
    this.pending = false;
    if (this.member && this.wanted !== undefined) {
      this.member[this.wanted] = value;
      this.wanted = undefined;
    } else if (this.inside && this.depth === 2) this.onMember(undefined);
    this.state = NEXT;
  }
}
