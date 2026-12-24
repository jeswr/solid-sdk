// AUTHORED-BY Claude Opus 5.6
//
// 3D formats that need more than a magic number: FBX (binary and ASCII), OBJ, PMX and PMD.
// Every function takes the bytes the store sniffs: `whole` says they are the complete file, not
// its first part.

const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const startsWith = (bytes: Uint8Array, text: string): boolean =>
  bytes.length >= text.length && Array.from(text).every((c, i) => bytes[i] === c.charCodeAt(0));

const FBX_MAGIC = "Kaydara FBX Binary  \0\x1a\0";
const NODE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * Binary FBX: the 23-byte magic, a version from 6000 to 7999 and a first node record (32-bit
 * fields before version 7500, 64-bit from it) with an identifier for a name and an end beyond its
 * own header, name and properties.
 */
export function isBinaryFbx(bytes: Uint8Array): boolean {
  if (!startsWith(bytes, FBX_MAGIC) || bytes.length < 27) return false;
  const view = viewOf(bytes);
  const version = view.getUint32(23, true);
  if (version < 6000 || version > 7999) return false;
  const wide = version >= 7500;
  const nameAt = 27 + (wide ? 25 : 13);
  if (bytes.length < nameAt) return false;
  const field = (index: number): number =>
    wide ? Number(view.getBigUint64(27 + 8 * index, true)) : view.getUint32(27 + 4 * index, true);
  const nameEnd = nameAt + view.getUint8(nameAt - 1);
  if (bytes.length < nameEnd) return false;
  return (
    NODE_NAME.test(String.fromCharCode(...bytes.subarray(nameAt, nameEnd))) &&
    field(0) >= nameEnd + field(2)
  );
}

/** Anything but tab, line ends, printable characters and a CR that is part of a line end; or `<`. */
const NOT_PLAIN_TEXT = /[^\t\r\n\x20-\x7e\u{a0}-\u{10ffff}]|<|\r(?!\n|$)/u;

/**
 * The complete lines (trimmed) of plain UTF-8 text, or undefined for anything else. A `<` anywhere
 * is refused, so no markup of any kind can be in the text. A last line that may be cut off is left
 * out, and only then may the last character be cut off too.
 */
function plainLines(bytes: Uint8Array, whole: boolean): string[] | undefined {
  let text: string;
  try {
    // One leading byte order mark is dropped: .NET exporters write one. Any other stays in its line.
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes, {
      stream: !whole,
    });
  } catch {
    return undefined;
  }
  if (NOT_PLAIN_TEXT.test(text)) return undefined;
  const lines = text.split("\n");
  return (whole ? lines : lines.slice(0, -1)).map((line) => line.replace(/^[ \t]+|[ \t\r]+$/g, ""));
}

const NUMBER = "[ \\t]+[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";
const INDEX = "-?[1-9]\\d*";
const REFERENCE = `[ \\t]+${INDEX}(?:/(?:${INDEX})?(?:/${INDEX})?)?`;
const OBJ_VERTEX = new RegExp(`^v(?:(?:${NUMBER}){3,4}|(?:${NUMBER}){6,7})$`);
const OBJ_ELEMENT = new RegExp(
  `^(?:f(?:${REFERENCE}){3,}|l(?:${REFERENCE}){2,}|p(?:${REFERENCE})+)$`,
);
const OBJ_OTHER = new RegExp(
  `^(?:|#.*|vn(?:${NUMBER}){3}|v[tp](?:${NUMBER}){1,3}|(?:o|g|usemtl|mtllib|usemap|maplib|mg|lod|bevel|c_interp|d_interp|shadow_obj|trace_obj)(?:[ \\t].*)?|s[ \\t]+(?:\\d+|on|off))$`,
);

/**
 * Wavefront OBJ has no signature, so this is a grammar check: every complete line is a statement of
 * a polygon mesh (or of how to display it) with well-formed operands, at least three are vertices (the least a face needs),
 * and a file seen whole also has a face, line or point.
 */
export function isObj(bytes: Uint8Array, whole: boolean): boolean {
  let vertices = 0;
  let elements = 0;
  for (const line of plainLines(bytes, whole) ?? []) {
    if (OBJ_VERTEX.test(line)) vertices++;
    else if (OBJ_ELEMENT.test(line)) elements++;
    else if (!OBJ_OTHER.test(line)) return false;
  }
  return vertices >= 3 && (!whole || elements > 0);
}

/**
 * ASCII FBX: plain text whose first line is the exporter's `; FBX 7.4.0 project file` comment, whose
 * first statement opens the `FBXHeaderExtension` node, and which states a version 6 or 7 inside the
 * bytes given.
 */
export function isAsciiFbx(bytes: Uint8Array, whole: boolean): boolean {
  const lines = plainLines(bytes, whole) ?? [];
  if (!/^; FBX [67]\.\d+\.\d+ project file$/.test(lines[0] ?? "")) return false;
  const statements = lines.filter((line) => line !== "" && !line.startsWith(";"));
  return (
    /^FBXHeaderExtension:[ \t]*\{$/.test(statements[0] ?? "") &&
    statements.some((line) => /^FBXVersion:[ \t]*[67]\d{3}$/.test(line))
  );
}

/**
 * PMX (MikuMikuDance model): `PMX `, version 2.0 or 2.1, and the eight setting bytes, each within
 * the few values the format allows: text encoding, extra UV sets, then six index sizes.
 */
export function isPmx(bytes: Uint8Array): boolean {
  if (!startsWith(bytes, "PMX ") || bytes.length < 21) return false;
  const view = viewOf(bytes);
  const version = view.getFloat32(4, true);
  return (
    (version === 2 || version === Math.fround(2.1)) &&
    bytes[8] === 8 &&
    view.getUint8(9) <= 1 &&
    view.getUint8(10) <= 4 &&
    bytes.subarray(11, 17).every((size) => size === 1 || size === 2 || size === 4) &&
    view.getInt32(17, true) >= 0 // The length of the model's name, which comes next.
  );
}

/**
 * PMD (the older MikuMikuDance model): `Pmd`, version 1.0, and after the 20-byte name and the
 * 256-byte comment a vertex count that its 16-bit vertex indices can address.
 */
export function isPmd(bytes: Uint8Array): boolean {
  if (!startsWith(bytes, "Pmd") || bytes.length < 287) return false;
  const view = viewOf(bytes);
  const vertices = view.getUint32(283, true);
  return view.getFloat32(3, true) === 1 && vertices >= 1 && vertices <= 0x10000;
}
