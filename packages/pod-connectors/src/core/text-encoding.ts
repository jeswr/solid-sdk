// AUTHORED-BY Claude Opus 5.6
/**
 * The text of an export file in whatever encoding it has. Most are UTF-8. Bank files and anything
 * saved by a spreadsheet are often windows-1252 or UTF-16, and a plain UTF-8 decoder turns every
 * accent in them into a replacement character.
 *
 * Nothing but the first {@link LOOK_AHEAD_BYTES} from the first byte that is not ASCII is held
 * back, so a file of any size streams. Everything before that byte reads the same in every
 * encoding considered here, which is why a late first accent needs no second pass.
 */

/** How much is looked at from the first byte that is not ASCII. */
export const LOOK_AHEAD_BYTES = 64 * 1024;
/** An OFX header or an XML declaration is at the very start. */
const DECLARATION_CHARS = 1024;

/** What a byte order mark says. A file without one is never taken for UTF-16. */
export function markedEncoding(bytes: Uint8Array): "utf-8" | "utf-16le" | "utf-16be" | undefined {
  const [first, second, third] = bytes;
  if (first === 0xff && second === 0xfe) return "utf-16le";
  if (first === 0xfe && second === 0xff) return "utf-16be";
  return first === 0xef && second === 0xbb && third === 0xbf ? "utf-8" : undefined;
}

/** Bytes after a UTF-8 lead byte; 0 for a byte that cannot start a character. */
const followers = (byte: number) =>
  byte >= 0xc2 && byte <= 0xdf
    ? 1
    : (byte & 0xf0) === 0xe0
      ? 2
      : byte >= 0xf0 && byte <= 0xf4
        ? 3
        : 0;

/**
 * Whether bytes with accents in them are UTF-8. A bank may cut a name in the middle of a letter,
 * so one broken character does not decide: letters of the older encodings almost never form whole
 * UTF-8 characters, and the majority settles it. `final` says that nothing follows these bytes.
 */
function readsAsUtf8(bytes: Uint8Array, final: boolean): boolean {
  let whole = 0;
  let broken = 0;
  let cut = false;
  for (let at = 0; at < bytes.length; at++) {
    const byte = bytes[at] as number;
    if (byte < 0x80) continue;
    const needed = followers(byte);
    let found = 0;
    while (found < needed && ((bytes[at + found + 1] as number) & 0xc0) === 0x80) found++;
    if (needed && found === needed) whole++;
    else if (needed && at + found + 1 === bytes.length && (found || !final)) cut = true;
    else broken++;
    at += found;
  }
  return whole >= broken && (whole > 0 || cut);
}

/** The older encoding a file says it has, or the one that Windows programs write. */
function olderEncoding(start: string): string {
  const declared =
    /^\s*<\?xml [^>]{0,200}?encoding ?= ?["']([\w.:-]{1,40})["']/i.exec(start)?.[1] ??
    /^\s*OFXHEADER\s?:[\s\S]*?\bCHARSET\s?:\s?([\w.:-]{1,40})/i.exec(start)?.[1];
  if (!declared) return "windows-1252";
  // OFX writes the code page alone, or ISO's number without its name.
  const label = /^\d{3,4}$/.test(declared)
    ? `windows-${declared}`
    : declared.replace(/^(?=8859-)/, "iso-");
  try {
    const { encoding } = new TextDecoder(label);
    // The bytes have already shown that they are not what these say.
    return encoding.startsWith("utf-") ? "windows-1252" : encoding;
  } catch {
    return "windows-1252";
  }
}

const encodingOf = (start: string, bytes: Uint8Array, final: boolean) =>
  readsAsUtf8(bytes, final) ? "utf-8" : olderEncoding(start);

/** The text of a file's first bytes; `complete` says that they are the whole file. */
export function decodeStart(bytes: Uint8Array, complete: boolean): string {
  const start = new TextDecoder("windows-1252").decode(bytes.subarray(0, DECLARATION_CHARS));
  const encoding = markedEncoding(bytes) ?? encodingOf(start, bytes, complete);
  return new TextDecoder(encoding).decode(bytes, { stream: !complete });
}

/** Decodes one file piece by piece. A piece may give no text until enough has been seen. */
export class ExportTextDecoder {
  private decoder: TextDecoder | undefined;
  private start = "";
  private held: Uint8Array[] = [];
  private heldBytes = 0;
  /** Bytes to collect before looking again; at first, enough for a byte order mark. */
  private wanted = 3;
  private opened = false;

  push(chunk: Uint8Array): string {
    return this.step(chunk, false);
  }

  finish(): string {
    return this.step(new Uint8Array(), true);
  }

  private step(chunk: Uint8Array, final: boolean): string {
    if (this.decoder) return this.decoder.decode(chunk, { stream: !final });
    this.held.push(chunk);
    this.heldBytes += chunk.length;
    if (this.heldBytes < this.wanted && !final) return "";
    const bytes = this.take();
    const marked = this.opened ? undefined : markedEncoding(bytes);
    this.opened = true;
    if (marked) return this.decodeAs(new TextDecoder(marked), bytes, final);
    const accent = bytes.findIndex((byte) => byte >= 0x80);
    const plain = new TextDecoder().decode(accent < 0 ? bytes : bytes.subarray(0, accent));
    this.start += plain.slice(0, DECLARATION_CHARS - this.start.length);
    this.wanted = 1;
    if (accent < 0) return plain;
    const rest = bytes.subarray(accent);
    if (rest.length < LOOK_AHEAD_BYTES && !final) {
      this.held = [rest];
      this.heldBytes = rest.length;
      this.wanted = LOOK_AHEAD_BYTES;
      return plain;
    }
    // A mark in the middle of a file is a character like any other.
    const decoder = new TextDecoder(encodingOf(this.start, rest, final), { ignoreBOM: true });
    return plain + this.decodeAs(decoder, rest, final);
  }

  private decodeAs(decoder: TextDecoder, bytes: Uint8Array, final: boolean): string {
    this.decoder = decoder;
    return decoder.decode(bytes, { stream: !final });
  }

  private take(): Uint8Array {
    const [first] = this.held as [Uint8Array];
    if (first.length === this.heldBytes) {
      this.held = [];
      this.heldBytes = 0;
      return first;
    }
    const bytes = new Uint8Array(this.heldBytes);
    let at = 0;
    for (const chunk of this.held) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
    this.held = [];
    this.heldBytes = 0;
    return bytes;
  }
}
