// AUTHORED-BY Claude Opus 5.6
/**
 * The words of a PDF, for searching in it. It reads the text that a page draws, in the order it is
 * drawn, and nothing else: no layout, pictures, scripts or attachments, and nothing is fetched.
 * Scanned pages, encrypted files and rare encodings give little or no text. What it returns is only
 * ever compared with a search and shown as plain text.
 */
import { Unzlib } from "fflate";

const MAX_OBJECTS = 100_000;
const MAX_PAGES = 500;
/** Bytes unpacked, and read again, in all: a small file can't fill the memory or hold up the page. */
const MAX_UNPACKED = 16 * 1024 * 1024;
/** Entries in the tables of all fonts together. */
const MAX_CODES = 0x100000;
/** The highest code that a font's table may name: four bytes. */
const LAST_CODE = 0xffffffff;
/** Characters that one code can stand for. */
const MAX_LETTERS = 32;
/** Bytes that are read of one drawn string. */
const MAX_STRING = 0x10000;
/** Characters of a trailer that are read. */
const MAX_TRAILER = 4096;
/** Milliseconds for one file. The page can't answer meanwhile, so a file made to be slow is left. */
const MAX_TIME = 1500;
/** Values read between two looks at the clock. */
const LOOK_EVERY = 1024;
const MAX_DEPTH = 40;
const MAX_FORMS = 4;

class Name {
  constructor(readonly name: string) {}
}
class Ref {
  constructor(readonly id: number) {}
}
/** Characters of a string, one per byte. */
class Bytes {
  constructor(readonly raw: string) {}
}
class Word {
  constructor(readonly word: string) {}
}
type Dict = Map<string, Value>;
type Value = number | boolean | null | Name | Ref | Bytes | Word | Value[] | Dict;

const SPACE = /[\0\t\n\f\r ]/;
const DELIMITER = /[()<>[\]{}/%]/;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

class OutOfTime extends Error {}
/** Stops the work on a file that takes too long. */
class Clock {
  readonly #end = performance.now() + MAX_TIME;
  #steps = 0;
  #codes = 0;
  /** Set as soon as any words may have been left out. */
  cut = false;
  /** Counts an entry in a font's table; false once there are too many. */
  code(): boolean {
    this.step();
    this.#codes += 1;
    if (this.#codes > MAX_CODES) this.cut = true;
    return this.#codes <= MAX_CODES;
  }
  step(): void {
    this.#steps += 1;
    if (this.#steps % LOOK_EVERY === 0) this.look();
  }
  /** For what goes on within one value: a file can hold millions of spaces, or one endless word. */
  at(place: number): void {
    if (place % 0x10000 === 0) this.look();
  }
  look(): void {
    if (performance.now() > this.#end) throw new OutOfTime();
  }
}

/** Reads values from PDF syntax: both the file's objects and a page's drawing instructions. */
class Reader {
  constructor(
    readonly text: string,
    readonly clock: Clock,
    public at = 0,
  ) {}

  skipSpace(): void {
    for (; this.at < this.text.length; this.at += 1) {
      this.clock.at(this.at);
      const character = this.text[this.at] as string;
      if (character === "%") {
        while (this.at < this.text.length && !/[\r\n]/.test(this.text[this.at] as string)) {
          this.clock.at(this.at);
          this.at += 1;
        }
      } else if (!SPACE.test(character)) return;
    }
  }

  /** The next value, or `undefined` at the end. */
  next(depth = 0): Value | undefined {
    this.clock.step();
    this.skipSpace();
    const { text } = this;
    const character = text[this.at];
    if (character === undefined || depth > MAX_DEPTH) {
      if (character !== undefined) this.clock.cut = true;
      this.at = text.length;
      return undefined;
    }
    if (character === "/") {
      this.at += 1;
      return new Name(
        this.#run().replace(/#([\da-f]{2})/giu, (_, hex: string) =>
          String.fromCharCode(Number.parseInt(hex, 16)),
        ),
      );
    }
    if (character === "(") return this.#string();
    if (character === "<" && text[this.at + 1] === "<") {
      this.at += 2;
      return this.#dict(depth);
    }
    if (character === "<") return this.#hex();
    if (character === "[") {
      this.at += 1;
      const list: Value[] = [];
      for (;;) {
        this.skipSpace();
        if (text[this.at] === "]") {
          this.at += 1;
          return list;
        }
        const value = this.next(depth + 1);
        if (value === undefined) return list;
        this.#push(list, value);
      }
    }
    if (DELIMITER.test(character)) {
      this.at += 1;
      return new Word(character);
    }
    const run = this.#run();
    if (NUMBER.test(run)) return Number(run);
    return run === "true" ? true : run === "false" ? false : run === "null" ? null : new Word(run);
  }

  /** `12 0 R` arrives as two numbers and a word, and stands for one value. */
  #push(list: Value[], value: Value): void {
    if (value instanceof Word && value.word === "R" && typeof list.at(-2) === "number") {
      const [id] = list.splice(-2, 2);
      list.push(new Ref(id as number));
    } else list.push(value);
  }

  #run(): string {
    const start = this.at;
    while (this.at < this.text.length) {
      this.clock.at(this.at);
      const character = this.text[this.at] as string;
      if (SPACE.test(character) || DELIMITER.test(character)) break;
      this.at += 1;
    }
    return this.text.slice(start, this.at);
  }

  #dict(depth: number): Dict {
    const list: Value[] = [];
    for (;;) {
      this.skipSpace();
      if (this.text.startsWith(">>", this.at)) {
        this.at += 2;
        break;
      }
      const value = this.next(depth + 1);
      if (value === undefined) break;
      this.#push(list, value);
    }
    const dict: Dict = new Map();
    for (let n = 0; n + 1 < list.length; n += 2) {
      const key = list[n];
      if (key instanceof Name) dict.set(key.name, list[n + 1] as Value);
    }
    return dict;
  }

  #hex(): Bytes {
    const end = this.text.indexOf(">", this.at);
    const stop = end < 0 ? this.text.length : end;
    const digits = this.text.slice(this.at + 1, stop).replace(/[^\da-f]/giu, "");
    this.at = stop + 1;
    let raw = "";
    for (let n = 0; n < digits.length; n += 2)
      raw += String.fromCharCode(Number.parseInt(digits.slice(n, n + 2).padEnd(2, "0"), 16));
    return new Bytes(raw);
  }

  #string(): Bytes {
    const named: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
    let raw = "";
    let depth = 1;
    this.at += 1;
    for (; this.at < this.text.length; this.at += 1) {
      this.clock.at(this.at);
      const character = this.text[this.at] as string;
      if (character === "\\") {
        const octal = /^[0-7]{1,3}/.exec(this.text.slice(this.at + 1, this.at + 4))?.[0];
        const following = this.text[this.at + 1] ?? "";
        if (octal) {
          raw += String.fromCharCode(Number.parseInt(octal, 8) & 0xff);
          this.at += octal.length;
        } else {
          this.at += 1;
          // A line that ends in a backslash goes on in the next one.
          if (following === "\r" && this.text[this.at + 1] === "\n") this.at += 1;
          else if (!/[\r\n]/.test(following)) raw += named[following] ?? following;
        }
        continue;
      }
      if (character === "(") depth += 1;
      else if (character === ")") {
        depth -= 1;
        if (depth === 0) {
          this.at += 1;
          break;
        }
      }
      raw += character;
    }
    return new Bytes(raw);
  }
}

interface Stored {
  readonly value: Value;
  readonly stream?: readonly [start: number, end: number];
}

/** One character per byte. */
function toBinary(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += 0x2000)
    parts.push(String.fromCharCode(...bytes.subarray(at, at + 0x2000)));
  return parts.join("");
}

/** Bytes written as printable characters, five for every four. */
function fromAscii85(packed: Uint8Array, room: number, clock: Clock): Uint8Array {
  const out = new Uint8Array(Math.min(packed.length * 4, Math.max(0, room)));
  let length = 0;
  let group: number[] = [];
  const flush = (count: number) => {
    const value = group.reduce((sum, digit) => sum * 85 + digit, 0);
    // What has no room left is dropped by the array itself.
    for (let n = 0; n < count; n += 1) out[length + n] = Math.floor(value / 256 ** (3 - n)) & 0xff;
    length += count;
    group = [];
  };
  for (const [at, byte] of packed.entries()) {
    clock.at(at);
    if (byte === 0x7e || length >= out.length) break;
    // One character for four zeros, which the array holds already.
    if (byte === 0x7a && group.length === 0) length += 4;
    if (byte < 0x21 || byte > 0x75) continue;
    group.push(byte - 0x21);
    if (group.length === 5) flush(4);
  }
  if (group.length > 1) {
    const count = group.length - 1;
    while (group.length < 5) group.push(84);
    flush(count);
  }
  return out.subarray(0, length);
}

class PdfFile {
  readonly #bytes: Uint8Array;
  readonly #objects = new Map<number, Stored>();
  #unpacked = 0;
  encrypted = false;

  constructor(
    bytes: Uint8Array,
    readonly clock: Clock,
  ) {
    this.#bytes = bytes;
    const text = toBinary(bytes);
    // The table of contents of a PDF is often damaged; its objects can be found without it.
    const start = /(\d{1,10})[\0\t\n\f\r ]+\d{1,5}[\0\t\n\f\r ]+obj(?![a-z])/gu;
    for (
      let match = start.exec(text);
      match && this.#objects.size < MAX_OBJECTS;
      match = start.exec(text)
    ) {
      const reader = new Reader(text, clock, start.lastIndex);
      const value = this.#direct(reader);
      if (value === undefined) break;
      const stream = streamAt(text, reader, value);
      // A later object replaces an earlier one: that is how a PDF is changed.
      this.#objects.set(Number(match[1]), { value, ...(stream ? { stream } : {}) });
      start.lastIndex = stream ? stream[1] : Math.max(reader.at, start.lastIndex);
    }
    for (const match of text.matchAll(/trailer[\0\t\n\f\r ]*(?=<<)/gu)) {
      const at = match.index + match[0].length;
      const trailer = new Reader(text.slice(at, at + MAX_TRAILER), clock).next();
      if (trailer instanceof Map && trailer.has("Encrypt")) this.encrypted = true;
    }
    const packed: Stored[] = [];
    for (const stored of this.#objects.values()) {
      const type = nameOf(dictOf(stored.value)?.get("Type"));
      if (type === "XRef" && dictOf(stored.value)?.has("Encrypt")) this.encrypted = true;
      if (type === "ObjStm") packed.push(stored);
    }
    if (!this.encrypted) for (const stored of packed) this.#unpack(stored);
    if (this.#objects.size >= MAX_OBJECTS) clock.cut = true;
  }

  /** An object's own value; `5 0 R` on its own is a reference. */
  #direct(reader: Reader): Value | undefined {
    const value = reader.next();
    if (typeof value !== "number") return value;
    const after = reader.at;
    if (typeof reader.next() === "number") {
      const word = reader.next();
      if (word instanceof Word && word.word === "R") return new Ref(value);
    }
    reader.at = after;
    return value;
  }

  /** Objects that are stored together in one compressed stream. */
  #unpack(stored: Stored): void {
    const dict = dictOf(stored.value) as Dict;
    const text = this.data(stored);
    const first = this.get(dict.get("First"));
    const count = this.get(dict.get("N"));
    if (typeof first !== "number" || typeof count !== "number") return;
    const header = new Reader(text, this.clock);
    for (let n = 0; n < count && this.#objects.size < MAX_OBJECTS; n += 1) {
      const id = header.next();
      const at = header.next();
      if (typeof id !== "number" || typeof at !== "number") return;
      if (this.#objects.has(id)) continue;
      const value = this.#direct(new Reader(text, this.clock, first + at));
      if (value !== undefined) this.#objects.set(id, { value });
    }
  }

  stored(value: Value | undefined): Stored | undefined {
    let current: Stored | undefined = value === undefined ? undefined : { value };
    for (let hops = 0; current?.value instanceof Ref && hops < 10; hops += 1)
      current = this.#objects.get(current.value.id);
    return current;
  }

  get(value: Value | undefined): Value | undefined {
    return this.stored(value)?.value;
  }

  dict(value: Value | undefined): Dict | undefined {
    return dictOf(this.get(value));
  }

  /** The contents of a stream, unpacked. Empty when it is packed in a way that isn't read here. */
  data(stored: Stored | undefined): string {
    if (!stored?.stream) return "";
    if (this.#unpacked > MAX_UNPACKED) {
      this.clock.cut = true;
      return "";
    }
    const filter = this.get(dictOf(stored.value)?.get("Filter"));
    const filters = (Array.isArray(filter) ? filter : filter === undefined ? [] : [filter]).map(
      (entry) => nameOf(this.get(entry)),
    );
    this.clock.look();
    let packed = this.#bytes.subarray(...stored.stream);
    for (const name of filters) {
      if (name === "FlateDecode" || name === "Fl") packed = this.#inflate(packed);
      else if (name === "ASCII85Decode" || name === "A85") {
        packed = fromAscii85(packed, MAX_UNPACKED - this.#unpacked + 1, this.clock);
        this.#unpacked += packed.length;
      } else {
        this.clock.cut = true;
        return "";
      }
    }
    if (filters.length === 0) this.#unpacked += packed.length;
    return toBinary(packed);
  }

  #inflate(packed: Uint8Array): Uint8Array {
    const parts: Uint8Array[] = [];
    const inflate = new Unzlib((chunk) => {
      this.clock.look();
      this.#unpacked += chunk.length;
      if (this.#unpacked > MAX_UNPACKED) throw new Error("Too much to unpack");
      parts.push(chunk);
    });
    try {
      for (let at = 0; at < packed.length; at += 0x4000)
        inflate.push(packed.subarray(at, at + 0x4000), at + 0x4000 >= packed.length);
    } catch (error) {
      if (error instanceof OutOfTime) throw error;
      this.clock.cut = true;
      // A damaged end leaves what came before it readable.
    }
    const whole = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let at = 0;
    for (const part of parts) {
      whole.set(part, at);
      at += part.length;
    }
    return whole;
  }

  /** The pages in reading order, each with the resources it uses. */
  pages(): { page: Dict; resources: Dict | undefined }[] {
    const pages: { page: Dict; resources: Dict | undefined }[] = [];
    const seen = new Set<Dict>();
    const visit = (value: Value | undefined, inherited: Dict | undefined, depth: number) => {
      const node = this.dict(value);
      if (!node || seen.has(node)) return;
      if (depth > MAX_DEPTH || pages.length >= MAX_PAGES) {
        this.clock.cut = true;
        return;
      }
      seen.add(node);
      const resources = this.dict(node.get("Resources")) ?? inherited;
      const kids = this.get(node.get("Kids"));
      if (Array.isArray(kids)) for (const kid of kids) visit(kid, resources, depth + 1);
      else pages.push({ page: node, resources });
    };
    for (const { value } of this.#objects.values()) {
      const dict = dictOf(value);
      if (nameOf(dict?.get("Type")) === "Catalog") visit(dict?.get("Pages"), undefined, 0);
    }
    return pages;
  }
}

const dictOf = (value: Value | undefined): Dict | undefined =>
  value instanceof Map ? value : undefined;
const nameOf = (value: Value | undefined): string | undefined =>
  value instanceof Name ? value.name : undefined;

/** Where the stream that follows an object's dictionary starts and ends. */
function streamAt(
  text: string,
  reader: Reader,
  value: Value,
): readonly [number, number] | undefined {
  if (!(value instanceof Map)) return undefined;
  reader.skipSpace();
  if (!text.startsWith("stream", reader.at)) return undefined;
  let start = reader.at + "stream".length;
  if (text[start] === "\r") start += 1;
  if (text[start] === "\n") start += 1;
  const length = value.get("Length");
  if (typeof length === "number" && length >= 0) {
    const end = start + length;
    if (/^[\0\t\n\f\r ]*endstream/.test(text.slice(end, end + 20))) return [start, end];
  }
  const end = text.indexOf("endstream", start);
  return [start, end < 0 ? text.length : end];
}

interface Font {
  /** The characters that a string's codes stand for. */
  readonly decode: (raw: string) => string;
  /** How far the string moves along, as a share of the letter size. */
  readonly width: (raw: string) => number;
}
const NO_FONT: Font = { decode: () => "", width: () => 0 };

const utf16 = (raw: string): string => {
  let out = "";
  for (let at = 0; at + 1 < raw.length; at += 2)
    out += String.fromCharCode((raw.charCodeAt(at) << 8) | raw.charCodeAt(at + 1));
  return out;
};
const letters = (to: Bytes) => utf16(to.raw.slice(0, 2 * MAX_LETTERS));
const codeOf = (raw: string): number =>
  [...raw].reduce((code, character) => code * 256 + character.charCodeAt(0), 0);

/** A font's own table from its codes to characters. */
function readToUnicode(source: string, clock: Clock): Map<number, string> {
  const map = new Map<number, string>();
  const reader = new Reader(source, clock);
  let operands: Value[] = [];
  for (let value = reader.next(); value !== undefined; value = reader.next()) {
    if (!(value instanceof Word)) {
      operands.push(value);
      continue;
    }
    if (value.word === "endbfchar")
      for (let n = 0; n + 1 < operands.length; n += 2) {
        const [from, to] = [operands[n], operands[n + 1]];
        if (from instanceof Bytes && to instanceof Bytes && clock.code())
          map.set(codeOf(from.raw), letters(to));
      }
    else if (value.word === "endbfrange")
      for (let n = 0; n + 2 < operands.length; n += 3) {
        const [low, high, to] = [operands[n], operands[n + 1], operands[n + 2]];
        if (!(low instanceof Bytes) || !(high instanceof Bytes)) continue;
        const start = codeOf(low.raw);
        const last = Math.min(codeOf(high.raw), start + 0xffff, LAST_CODE);
        const text = to instanceof Bytes ? letters(to) : "";
        for (let code = start; code <= last && clock.code(); code += 1) {
          if (Array.isArray(to)) {
            const entry = to[code - start];
            if (entry instanceof Bytes) map.set(code, letters(entry));
          } else if (to instanceof Bytes) {
            const end = text.charCodeAt(text.length - 1) + code - start;
            map.set(code, text.slice(0, -1) + String.fromCharCode(end));
          }
        }
      }
    operands = [];
  }
  return map;
}

/** Glyph names that aren't a letter themselves, as far as words are made of them. */
const GLYPHS = new Map(
  (
    "space=  zero=0 one=1 two=2 three=3 four=4 five=5 six=6 seven=7 eight=8 nine=9 period=. comma=, " +
    "colon=: semicolon=; hyphen=- minus=− endash=– emdash=— slash=/ parenleft=( parenright=) " +
    "bracketleft=[ bracketright=] quoteright=’ quoteleft=‘ quotedblleft=“ quotedblright=” " +
    "quotesingle=' quotedbl=\" exclam=! question=? ampersand=& at=@ numbersign=# percent=% plus=+ " +
    "equal== asterisk=* underscore=_ dollar=$ sterling=£ Euro=€ bullet=• ff=ff fi=fi fl=fl ffi=ffi " +
    "ffl=ffl germandbls=ß ae=æ AE=Æ oe=œ OE=Œ oslash=ø Oslash=Ø dotlessi=ı"
  )
    .split(/ (?=\w+=)/u)
    .map(
      (entry) => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)] as const,
    ),
);
const ACCENTS = new Map(
  Object.entries({
    acute: "\u0301",
    grave: "\u0300",
    circumflex: "\u0302",
    dieresis: "\u0308",
    tilde: "\u0303",
    cedilla: "\u0327",
    ring: "\u030a",
    caron: "\u030c",
  }),
);

function glyph(name: string): string {
  const known = GLYPHS.get(name);
  if (known !== undefined) return known;
  if (/^[A-Za-z]$/.test(name)) return name;
  const code = /^(?:uni|u)([\dA-F]{4,5})$/.exec(name)?.[1];
  if (code) return String.fromCodePoint(Number.parseInt(code, 16));
  const accented = /^([A-Za-z])([a-z]+)$/.exec(name);
  const accent = accented && ACCENTS.get(accented[2] as string);
  return accent ? `${accented[1]}${accent}`.normalize("NFC") : "";
}

/** The widths of a font whose codes are two bytes: `code [w w w]` or `first last w`. */
function compositeWidths(file: PdfFile, font: Dict): Font["width"] {
  const [first] = (file.get(font.get("DescendantFonts")) as Value[] | undefined) ?? [];
  const descendant = file.dict(first);
  const standard = Number(file.get(descendant?.get("DW")) ?? 1000);
  const widths = new Map<number, number>();
  const list = file.get(descendant?.get("W"));
  const entries = Array.isArray(list) ? list : [];
  for (let n = 0; n + 1 < entries.length && file.clock.code(); ) {
    const from = Number(file.get(entries[n]));
    const next = file.get(entries[n + 1]);
    if (Array.isArray(next)) {
      for (let index = 0; index < next.length && file.clock.code(); index += 1)
        widths.set(from + index, Number(file.get(next[index])));
      n += 2;
    } else {
      const last = Math.min(Number(next), from + 0xffff, LAST_CODE);
      const width = Number(file.get(entries[n + 2]));
      for (let code = from; code <= last && file.clock.code(); code += 1) widths.set(code, width);
      n += 3;
    }
  }
  return (raw) => {
    let width = 0;
    for (let at = 0; at + 1 < raw.length; at += 2)
      width += widths.get(codeOf(raw.slice(at, at + 2))) ?? standard;
    return width / 1000;
  };
}

function simpleWidths(file: PdfFile, font: Dict): Font["width"] {
  const first = Number(file.get(font.get("FirstChar")) ?? 0);
  const list = file.get(font.get("Widths"));
  // A code is one byte.
  const widths = (Array.isArray(list) ? list.slice(0, 256) : []).map((entry) =>
    Number(file.get(entry)),
  );
  // The fonts that every reader has come without widths; half the letter size is about right.
  return (raw) =>
    [...raw].reduce((sum, code) => sum + (widths[code.charCodeAt(0) - first] ?? 500), 0) / 1000;
}

const charactersOf = (encoding: string): readonly string[] =>
  Array.from({ length: 256 }, (_, code) => new TextDecoder(encoding).decode(Uint8Array.of(code)));
const WINDOWS = charactersOf("windows-1252");
const MAC = charactersOf("macintosh");

function readFont(file: PdfFile, font: Dict | undefined): Font {
  if (!font) return NO_FONT;
  const composite = nameOf(file.get(font.get("Subtype"))) === "Type0";
  const table = readToUnicode(file.data(file.stored(font.get("ToUnicode"))), file.clock);
  if (composite)
    return {
      decode: (raw) => {
        // Its codes mean nothing without a table of its own.
        if (table.size === 0) file.clock.cut = true;
        let out = "";
        for (let at = 0; at + 1 < raw.length; at += 2)
          out += table.get(codeOf(raw.slice(at, at + 2))) ?? "";
        return out;
      },
      width: compositeWidths(file, font),
    };
  const encoding = file.get(font.get("Encoding"));
  const base = nameOf(encoding) ?? nameOf(file.get(dictOf(encoding)?.get("BaseEncoding")));
  const plain = base === "MacRomanEncoding" ? MAC : WINDOWS;
  const named = new Map<number, string>();
  let code = 0;
  const differences = file.get(dictOf(encoding)?.get("Differences"));
  // At most a name for each code that one byte can be, and a number before each.
  for (const entry of Array.isArray(differences) ? differences.slice(0, 512) : []) {
    if (typeof entry === "number") code = entry;
    else if (entry instanceof Name) {
      named.set(code, glyph(entry.name));
      code += 1;
    }
  }
  return {
    decode: (raw) =>
      [...raw]
        .map((character) => {
          const value = character.charCodeAt(0);
          return table.get(value) ?? named.get(value) ?? (plain[value] as string);
        })
        .join(""),
    width: simpleWidths(file, font),
  };
}

/** A gap wider than this share of the letter size is a space between words. */
const WORD_GAP = 0.18;

/** The text that a page's instructions draw. */
function drawnText(
  file: PdfFile,
  source: string,
  resources: Dict | undefined,
  fonts: Map<Dict, Font>,
  add: (text: string) => boolean,
  depth = 0,
): void {
  const reader = new Reader(source, file.clock);
  const inUse = file.dict(resources?.get("Font"));
  let font = NO_FONT;
  let size = 1;
  let operands: Value[] = [];
  /** How far the text has come since the last move, to tell a new word from the next letters. */
  let drawn = 0;
  /** Where the line starts, and how the letters are scaled. */
  let [x, y, across, up] = [0, 0, 1, 1];
  const number = (fromEnd: number) => {
    const value = operands.at(-fromEnd);
    return typeof value === "number" ? value : 0;
  };
  const show = (value: Value | undefined) => {
    if (!(value instanceof Bytes)) return true;
    const raw = value.raw.slice(0, MAX_STRING);
    if (raw !== value.raw) file.clock.cut = true;
    drawn += font.width(raw) * size;
    return add(font.decode(raw));
  };
  /** The next text starts `along` from where the last move went, on the same line or another. */
  const move = (along: number, sameLine: boolean) => {
    const gap = along - drawn;
    drawn = 0;
    if (!sameLine || gap < -size) return add("\n");
    return gap > WORD_GAP * size ? add(" ") : true;
  };
  for (let value = reader.next(); value !== undefined; value = reader.next()) {
    if (!(value instanceof Word)) {
      operands.push(value);
      continue;
    }
    const last = operands.at(-1);
    let more = true;
    switch (value.word) {
      case "Tf": {
        const dict = file.dict(inUse?.get(nameOf(operands.at(-2)) ?? ""));
        const known = dict && fonts.get(dict);
        font = known ?? readFont(file, dict);
        if (dict && !known) fonts.set(dict, font);
        size = Math.abs(number(1)) || 1;
        break;
      }
      case "Tj":
        more = show(last);
        break;
      case "'":
      case '"':
        drawn = 0;
        more = add("\n") && show(last);
        break;
      case "TJ":
        for (const part of Array.isArray(last) ? last : []) {
          if (typeof part === "number") {
            drawn -= (part / 1000) * size;
            more = part > -WORD_GAP * 1000 || add(" ");
          } else more = show(part);
          if (!more) break;
        }
        break;
      case "Td":
      case "TD":
        more = move(number(2), number(1) === 0);
        x += number(2) * across;
        y += number(1) * up;
        break;
      case "Tm": {
        const [nextX, nextY] = [number(2), number(1)];
        across = number(6);
        up = number(3);
        more = move((nextX - x) / (across || 1), nextY === y);
        [x, y] = [nextX, nextY];
        break;
      }
      case "BT":
        [x, y, across, up] = [0, 0, 1, 1];
        break;
      case "T*":
      case "ET":
        drawn = 0;
        more = add("\n");
        break;
      case "BI": {
        // A small picture in the middle of the instructions, whose bytes mean nothing here.
        const end = /[\0\t\n\f\r ]EI(?=[\0\t\n\f\r ])/u.exec(source.slice(reader.at));
        reader.at = end ? reader.at + end.index + 3 : source.length;
        break;
      }
      case "Do": {
        const form = file.stored(file.dict(resources?.get("XObject"))?.get(nameOf(last) ?? ""));
        const dict = dictOf(form?.value);
        if (nameOf(file.get(dict?.get("Subtype"))) !== "Form") break;
        if (depth >= MAX_FORMS) file.clock.cut = true;
        else
          drawnText(
            file,
            file.data(form),
            file.dict(dict?.get("Resources")) ?? resources,
            fonts,
            add,
            depth + 1,
          );
        break;
      }
    }
    if (!more) return;
    operands = [];
  }
}

/** Hands over the text of each page, until `add` has had enough. */
function drawPages(file: PdfFile, add: (text: string) => boolean): void {
  if (file.encrypted) {
    file.clock.cut = true;
    return;
  }
  const fonts = new Map<Dict, Font>();
  for (const { page, resources } of file.pages()) {
    const contents = file.stored(page.get("Contents"));
    const streams = Array.isArray(contents?.value)
      ? contents.value.map((entry) => file.stored(entry))
      : [contents];
    drawnText(file, streams.map((entry) => file.data(entry)).join("\n"), resources, fonts, add);
    if (!add("\n")) return;
  }
}

export interface FileWords {
  readonly text: string;
  /** Whether that is all the text there is; a scan or a locked file has none that can be read. */
  readonly complete: boolean;
  /** That it was no fault of the file, so it is worth trying again. */
  readonly retry?: boolean;
}

/** At most `limit` characters of a PDF's text. */
export function pdfText(bytes: Uint8Array, limit: number): FileWords {
  const parts: string[] = [];
  let length = 0;
  const add = (text: string) => {
    parts.push(text);
    length += text.length;
    return length < limit;
  };
  const clock = new Clock();
  try {
    drawPages(new PdfFile(bytes, clock), add);
  } catch {
    clock.cut = true;
    // It took too long, or is damaged. What was read until then can still be found.
  }
  const text = parts
    .join("")
    .slice(0, limit)
    .replace(/[ \t\r]+/gu, " ")
    .replace(/ ?\n[ \n]*/gu, "\n")
    // A word divided at the end of a line is one word.
    .replace(/(\p{L})[-\u00ad]\n(\p{Ll})/gu, "$1$2")
    .toWellFormed()
    .trim();
  return { text, complete: !clock.cut && length < limit && text !== "" };
}
