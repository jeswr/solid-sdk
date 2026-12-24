// AUTHORED-BY Claude Opus 5.6
/**
 * The parts of an Office file (a ZIP of XML and media), read only when asked for.
 *
 * Nothing the file says about itself is trusted: the index is read with a limit on its length, a
 * part is unpacked in small steps and refused once it passes the size the index gave for it, and
 * all parts together have a budget. XML with a document type (where entities are declared) is
 * refused, and a relationship is only ever a name to look up in this file, never an address to load.
 */
import { Inflate } from "fflate";
import { ImportFileError } from "./files";

export const MAX_ENTRIES = 20_000;
export const MAX_XML_PART = 16 * 1024 * 1024;
export const MAX_XML_BYTES = 128 * 1024 * 1024;
export const MAX_ELEMENTS = 2_000_000;
/** How much packed data is unpacked at a time: at most about a thousand times its size. */
const STEP = 8 * 1024;

const DAMAGED =
  "This file couldn't be read. It may be damaged. Open it in PowerPoint, save a copy and import that.";
const TOO_LARGE = "This presentation is too large to import. Split it into smaller files.";
const PASSWORD =
  "This file is protected with a password. Remove the password in PowerPoint, then import it.";
const OLD =
  "This is an older PowerPoint file (.ppt). Open it in PowerPoint, save it as .pptx and import that.";
export const damaged = () => new ImportFileError(DAMAGED);
export const tooLarge = () => new ImportFileError(TOO_LARGE);

interface Entry {
  offset: number;
  packed: number;
  size: number;
  method: number;
}
export interface Relation {
  /** The last word of the relationship's type, such as `slideLayout`. */
  type: string;
  target: string;
  external: boolean;
}

/** Names inside a package ignore case. */
const keyOf = (path: string) => path.toLowerCase();

/** A password makes the whole file another container, which older .ppt files use too. */
function refuseContainer(data: Uint8Array) {
  if (![0xd0, 0xcf, 0x11, 0xe0].every((byte, at) => data[at] === byte)) return;
  // The container names its streams in UTF-16; the first letters are enough to tell them apart.
  const name = [..."EncryptedPackage"].flatMap((char) => [char.charCodeAt(0), 0]);
  const encrypted = data.some(
    (byte, at) => byte === name[0] && name.every((wanted, next) => data[at + next] === wanted),
  );
  throw new ImportFileError(encrypted ? PASSWORD : OLD);
}

function readIndex(data: Uint8Array): Map<string, Entry> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = data.length - 22;
  while (end >= 0 && data.length - end <= 65_557 && view.getUint32(end, true) !== 0x06054b50) end--;
  // A read outside the file throws, and is reported like any other damage.
  if (view.getUint32(end, true) !== 0x06054b50) throw damaged();
  const count = view.getUint16(end + 10, true);
  if (count > MAX_ENTRIES) throw tooLarge();
  const entries = new Map<string, Entry>();
  let at = view.getUint32(end + 16, true);
  for (let index = 0; index < count; index++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw damaged();
    if (view.getUint16(at + 8, true) & 1) throw new ImportFileError(PASSWORD);
    const name = view.getUint16(at + 28, true);
    entries.set(keyOf(new TextDecoder().decode(data.subarray(at + 46, at + 46 + name))), {
      method: view.getUint16(at + 10, true),
      packed: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
    });
    at += 46 + name + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

function unpack(
  data: Uint8Array,
  { offset, packed, size, method }: Entry,
): Uint8Array<ArrayBuffer> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
  const source = data.subarray(start, start + packed);
  const result = new Uint8Array(size);
  let length = 0;
  const take = (chunk: Uint8Array) => {
    if (length + chunk.length > size) throw damaged();
    result.set(chunk, length);
    length += chunk.length;
  };
  if (method === 0) take(source);
  else if (method === 8) {
    const inflate = new Inflate(take);
    for (let at = 0; at < source.length; at += STEP)
      inflate.push(source.subarray(at, at + STEP), at + STEP >= source.length);
  } else throw damaged();
  if (length !== size) throw damaged();
  return result;
}

export function openPackage(data: Uint8Array) {
  refuseContainer(data);
  const entries = readIndex(data);
  let xmlBytes = 0;
  let elements = 0;
  const bytes = (path: string) => {
    const entry = entries.get(keyOf(path));
    if (!entry) throw damaged();
    return unpack(data, entry);
  };
  const size = (path: string) => entries.get(keyOf(path))?.size;
  const xml = (path: string): Element => {
    const length = size(path) ?? 0;
    xmlBytes += length;
    if (length > MAX_XML_PART || xmlBytes > MAX_XML_BYTES) throw tooLarge();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes(path));
    if (/<!(?:DOCTYPE|ENTITY)/i.test(text)) throw damaged();
    for (let at = text.indexOf("<"); at >= 0; at = text.indexOf("<", at + 1)) elements++;
    if (elements > MAX_ELEMENTS) throw tooLarge();
    const document = new DOMParser().parseFromString(text, "application/xml");
    if (document.getElementsByTagName("parsererror").length) throw damaged();
    return document.documentElement;
  };
  return {
    /** The unpacked size a part claims, or undefined when the file has no such part. */
    size,
    bytes,
    xml,
    /** What a part refers to, by the identifiers used inside it. */
    relations(path: string): Map<string, Relation> {
      const at = path.lastIndexOf("/") + 1;
      const file = `${path.slice(0, at)}_rels/${path.slice(at)}.rels`;
      if (size(file) === undefined) return new Map();
      return new Map(
        [...xml(file).children].map((relation) => {
          const read = (name: string) => relation.getAttribute(name) ?? "";
          return [
            read("Id"),
            {
              type: read("Type").replace(/^.*\//, ""),
              target: read("Target"),
              external: read("TargetMode") === "External",
            },
          ];
        }),
      );
    },
  };
}
export type OfficePackage = ReturnType<typeof openPackage>;

/** The part a relationship of `from` names. An address outside the file names nothing in it. */
export function resolvePart(from: string, target: string): string {
  return decodeURI(new URL(target, `https://package.invalid/${from}`).pathname.slice(1));
}
