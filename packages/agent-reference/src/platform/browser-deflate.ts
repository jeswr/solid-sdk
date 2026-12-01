// AUTHORED-BY Codex GPT-6.2 Sol

export function invalidGzip(): never {
  throw new Error("Invalid or truncated gzip data");
}

export function outputTooLarge(): never {
  throw new RangeError("Gzip output exceeds maxOutputLength");
}

/** RFC 1951 bit order. Decoding only the structure lets us bound output before allocating it. */
class Bits {
  #position: number;
  readonly #bytes: Uint8Array;

  constructor(bytes: Uint8Array, start: number) {
    this.#bytes = bytes;
    this.#position = start * 8;
  }

  get byteOffset(): number {
    return Math.ceil(this.#position / 8);
  }

  skip(width: number): void {
    this.#position += width;
    if (this.#position > this.#bytes.length * 8) invalidGzip();
  }

  read(width: number): number {
    if (width === 0) return 0;
    const shift = this.#position & 7;
    const index = Math.floor(this.#position / 8);
    this.skip(width);
    const low = this.#bytes[index] ?? 0;
    const high = this.#bytes[index + 1] ?? 0;
    const extra = this.#bytes[index + 2] ?? 0;
    return ((low | (high << 8) | (extra << 16)) >>> shift) & ((1 << width) - 1);
  }

  align(): void {
    this.#position = this.byteOffset * 8;
  }
}

/** Canonical code counts and symbols, in ascending length and symbol order. */
function huffman(lengths: Uint8Array, kind: "codes" | "literals" | "distances") {
  const counts = Array<number>(16).fill(0);
  let longest = 0;
  for (const length of lengths) {
    if (!length) continue;
    counts[length] = Number(counts[length]) + 1;
    longest = Math.max(longest, length);
  }
  if ((kind === "literals" && !lengths[256]) || (kind === "codes" && longest === 0))
    return invalidGzip();
  const slots = counts.slice();
  const symbols: number[] = [];
  let used = 0;
  let remaining = 1;
  for (let length = 1; length <= longest; length++) {
    const count = Number(counts[length]);
    remaining = remaining * 2 - count;
    if (remaining < 0) return invalidGzip();
    slots[length] = used;
    used += count;
  }
  if (remaining > 0 && (kind === "codes" || longest > 1)) return invalidGzip();

  for (const [symbol, length] of lengths.entries()) {
    if (!length) continue;
    const slot = Number(slots[length]);
    symbols[slot] = symbol;
    slots[length] = slot + 1;
  }
  return { counts, symbols, longest };
}

type Huffman = ReturnType<typeof huffman>;

function symbol(bits: Bits, tree: Huffman): number {
  let firstCode = 0;
  let firstSymbol = 0;
  let code = 0;
  for (let width = 1; width <= tree.longest; width++) {
    code = (code << 1) | bits.read(1);
    const count = Number(tree.counts[width]);
    const offset = code - firstCode;
    if (offset < count) return Number(tree.symbols[firstSymbol + offset]);
    firstSymbol += count;
    firstCode = (firstCode + count) << 1;
  }
  return invalidGzip();
}

const fixedLengths = new Uint8Array(288)
  .fill(8, 0, 144)
  .fill(9, 144, 256)
  .fill(7, 256, 280)
  .fill(8, 280);
const fixedLiterals = huffman(fixedLengths, "literals");
const fixedDistances = huffman(new Uint8Array(32).fill(5), "distances");
const codeLengthOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function dynamicTrees(bits: Bits): [Huffman, Huffman] {
  const literalCount = bits.read(5) + 257;
  const distanceCount = bits.read(5) + 1;
  if (literalCount > 286 || distanceCount > 30) return invalidGzip();
  const count = bits.read(4) + 4;
  const codeLengths = new Uint8Array(19);
  for (let i = 0; i < count; i++) codeLengths[Number(codeLengthOrder[i])] = bits.read(3);
  const codeTree = huffman(codeLengths, "codes");
  const lengths = new Uint8Array(literalCount + distanceCount);

  let offset = 0;
  while (offset < lengths.length) {
    const length = symbol(bits, codeTree);
    if (length < 16) {
      lengths[offset++] = length;
      continue;
    }
    if (length === 16 && offset === 0) return invalidGzip();
    const repeat =
      length === 16 ? bits.read(2) + 3 : length === 17 ? bits.read(3) + 3 : bits.read(7) + 11;
    const end = offset + repeat;
    if (end > lengths.length) return invalidGzip();
    if (length === 16) lengths.fill(Number(lengths[offset - 1]), offset, end);
    offset = end;
  }
  return [
    huffman(lengths.subarray(0, literalCount), "literals"),
    huffman(lengths.subarray(literalCount), "distances"),
  ];
}

function matchLength(bits: Bits, code: number): number {
  const index = code - 257;
  if (index === 28) return 258;
  if (index > 28) return invalidGzip();
  if (index < 8) return index + 3;
  const extra = (index >>> 2) - 1;
  return ((4 + (index & 3)) << extra) + 3 + bits.read(extra);
}

function matchDistance(bits: Bits, code: number): number {
  if (code >= 30) return invalidGzip();
  if (code < 4) return code + 1;
  const extra = (code >>> 1) - 1;
  return ((2 + (code & 1)) << extra) + 1 + bits.read(extra);
}

/** Validate a raw member and count its output without expanding any back-references. */
export function measureDeflate(bytes: Uint8Array, start: number, limit: number) {
  const bits = new Bits(bytes, start);
  let size = 0;
  let final: number;
  do {
    final = bits.read(1);
    const type = bits.read(2);
    if (type === 0) {
      bits.align();
      const length = bits.read(16);
      if ((length ^ bits.read(16)) !== 0xffff) return invalidGzip();
      bits.skip(length * 8);
      size += length;
      if (size > limit) return outputTooLarge();
      continue;
    }
    if (type === 3) return invalidGzip();
    const [literals, distances] = type === 1 ? [fixedLiterals, fixedDistances] : dynamicTrees(bits);
    for (;;) {
      const code = symbol(bits, literals);
      if (code === 256) break;
      if (code < 256) size++;
      else {
        const length = matchLength(bits, code);
        if (matchDistance(bits, symbol(bits, distances)) > size) return invalidGzip();
        size += length;
      }
      if (size > limit) return outputTooLarge();
    }
  } while (!final);
  return { end: bits.byteOffset, size };
}
