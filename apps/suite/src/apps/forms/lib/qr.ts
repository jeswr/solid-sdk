// AUTHORED-BY Claude Opus 5.6
/**
 * A QR code (ISO/IEC 18004) for a link: byte mode, with the medium error correction that survives a
 * creased poster. Made here so that the link of a form is never sent to a code-drawing website.
 */

/** Error-correction bytes in each block, and how many blocks, for versions 1 to 40 at level M. */
const CHECK_BYTES = [
  10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28,
  28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
];
const BLOCKS = [
  1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26,
  28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
];
/** Level M, in the two bits that the code says it with. */
const LEVEL = 0;

/** Multiply in the field of 256 elements that Reed-Solomon works in here. */
function times(a: number, b: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> bit) & 1) * a;
  }
  return product;
}
function generator(degree: number): number[] {
  const terms = [...new Array<number>(degree - 1).fill(0), 1];
  let root = 1;
  for (let step = 0; step < degree; step++) {
    for (let at = 0; at < degree; at++)
      terms[at] = times(terms[at] as number, root) ^ (terms[at + 1] ?? 0);
    root = times(root, 2);
  }
  return terms;
}
function checkBytes(data: readonly number[], divisor: readonly number[]): number[] {
  const rest = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ (rest.shift() as number);
    rest.push(0);
    divisor.forEach((term, at) => {
      rest[at] = (rest[at] as number) ^ times(term, factor);
    });
  }
  return rest;
}

/** Where the small alignment squares go, along each side. */
function alignment(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const places = [6];
  for (let at = version * 4 + 10; places.length < count; at -= step) places.splice(1, 0, at);
  return places;
}
/** Room for data and its error correction, in bits. */
function room(version: number): number {
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const count = Math.floor(version / 7) + 2;
    bits -= (25 * count - 10) * count - 55;
    if (version >= 7) bits -= 36;
  }
  return bits;
}
const dataBytes = (version: number) =>
  Math.floor(room(version) / 8) -
  (CHECK_BYTES[version - 1] as number) * (BLOCKS[version - 1] as number);

/** The bytes to draw: the text, filled up, cut into blocks, checked and dealt out in turn. */
function codewords(text: Uint8Array, version: number): number[] {
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let bit = length - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1);
  };
  put(4, 4);
  put(text.length, version < 10 ? 8 : 16);
  for (const byte of text) put(byte, 8);
  const capacity = dataBytes(version) * 8;
  put(0, Math.min(4, capacity - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let fill = 0xec; bits.length < capacity; fill ^= 0xec ^ 0x11) put(fill, 8);
  const data = Array.from({ length: capacity / 8 }, (_, at) =>
    bits.slice(at * 8, at * 8 + 8).reduce((byte, bit) => (byte << 1) | bit, 0),
  );
  const blocks = BLOCKS[version - 1] as number;
  const check = CHECK_BYTES[version - 1] as number;
  const divisor = generator(check);
  const total = Math.floor(room(version) / 8);
  const short = Math.floor(total / blocks) - check;
  const longer = total % blocks;
  let from = 0;
  const parts = Array.from({ length: blocks }, (_, block) => {
    const end = from + short + (block >= blocks - longer ? 1 : 0);
    const part = data.slice(from, end);
    from = end;
    return { part, check: checkBytes(part, divisor) };
  });
  const out: number[] = [];
  for (let at = 0; at <= short; at++)
    for (const { part } of parts) if (at < part.length) out.push(part[at] as number);
  for (let at = 0; at < check; at++) for (const part of parts) out.push(part.check[at] as number);
  return out;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];
/** How hard a code is to read: long runs, solid squares, look-alike corners, too dark or light. */
function penalty(dark: readonly (readonly boolean[])[]): number {
  const size = dark.length;
  let score = 0;
  const at = (x: number, y: number) => (dark[y] as readonly boolean[])[x] as boolean;
  for (const read of [at, (x: number, y: number) => at(y, x)])
    for (let y = 0; y < size; y++) {
      let line = "";
      for (let x = 0; x < size; x++) line += read(x, y) ? "1" : "0";
      for (const [run] of line.matchAll(/0{5,}|1{5,}/g)) score += run.length - 2;
      // Overlapping matches count, as each could be taken for a corner.
      for (const pattern of ["10111010000", "00001011101"])
        for (let from = line.indexOf(pattern); from >= 0; from = line.indexOf(pattern, from + 1))
          score += 40;
    }
  let count = 0;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (at(x, y)) count++;
      if (x + 1 < size && y + 1 < size) {
        const same = at(x, y);
        if (same === at(x + 1, y) && same === at(x, y + 1) && same === at(x + 1, y + 1)) score += 3;
      }
    }
  return score + Math.floor(Math.abs((count * 20) / (size * size) - 10)) * 10;
}

/** Rows of squares, true where dark. Leave four light squares around it. Undefined when too long. */
export function qrCode(text: string): boolean[][] | undefined {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= 40 && 4 + (version < 10 ? 8 : 16) + bytes.length * 8 > dataBytes(version) * 8)
    version++;
  if (version > 40) return undefined;
  const size = version * 4 + 17;
  const dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  /** Squares that data and masks leave alone. */
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, on: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    (dark[y] as boolean[])[x] = on;
    (fixed[y] as boolean[])[x] = true;
  };
  const square = (cx: number, cy: number, radius: number, isDark: (ring: number) => boolean) => {
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++)
        set(cx + dx, cy + dy, isDark(Math.max(Math.abs(dx), Math.abs(dy))));
  };
  for (let at = 0; at < size; at++) {
    set(6, at, at % 2 === 0);
    set(at, 6, at % 2 === 0);
  }
  for (const [x, y] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const)
    square(x, y, 4, (ring) => ring !== 2 && ring !== 4);
  const places = alignment(version);
  const last = places.length - 1;
  places.forEach((x, i) => {
    places.forEach((y, j) => {
      const corner = (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
      if (!corner) square(x, y, 2, (ring) => ring !== 1);
    });
  });
  if (version >= 7) {
    let rest = version;
    for (let step = 0; step < 12; step++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const bits = (version << 12) | rest;
    for (let bit = 0; bit < 18; bit++) {
      const on = ((bits >>> bit) & 1) === 1;
      const [a, b] = [size - 11 + (bit % 3), Math.floor(bit / 3)];
      set(a, b, on);
      set(b, a, on);
    }
  }
  const format = (mask: number) => {
    const data = (LEVEL << 3) | mask;
    let rest = data;
    for (let step = 0; step < 10; step++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((data << 10) | rest) ^ 0x5412;
    const on = (bit: number) => ((bits >>> bit) & 1) === 1;
    for (let bit = 0; bit < 6; bit++) set(8, bit, on(bit));
    set(8, 7, on(6));
    set(8, 8, on(7));
    set(7, 8, on(8));
    for (let bit = 9; bit < 15; bit++) set(14 - bit, 8, on(bit));
    for (let bit = 0; bit < 8; bit++) set(size - 1 - bit, 8, on(bit));
    for (let bit = 8; bit < 15; bit++) set(8, size - 15 + bit, on(bit));
    set(8, size - 8, true);
  };
  format(0);
  const bits = codewords(bytes, version).flatMap((byte) =>
    Array.from({ length: 8 }, (_, bit) => ((byte >>> (7 - bit)) & 1) === 1),
  );
  // Two columns at a time from the right, up and down in turn, stepping over the timing column.
  let next = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const up = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++)
      for (const x of [right, right - 1]) {
        const y = up ? size - 1 - step : step;
        if (!(fixed[y] as boolean[])[x]) (dark[y] as boolean[])[x] = bits[next++] ?? false;
      }
  }
  const plain = dark.map((row) => [...row]);
  let best: boolean[][] = [];
  let lowest = Number.POSITIVE_INFINITY;
  MASKS.forEach((flips, mask) => {
    format(mask);
    const drawn = dark.map((row, y) =>
      row.map((on, x) =>
        (fixed[y] as boolean[])[x] ? on : ((plain[y] as boolean[])[x] as boolean) !== flips(x, y),
      ),
    );
    const score = penalty(drawn);
    if (score < lowest) [best, lowest] = [drawn, score];
  });
  return best;
}

/** The dark squares as one SVG path, inside its four light ones on every side. */
export function qrPath(code: readonly (readonly boolean[])[]): { path: string; size: number } {
  const path = code
    .flatMap((row, y) =>
      row.flatMap((on, x) => {
        if (!on || row[x - 1]) return [];
        const end = row.indexOf(false, x);
        const width = (end < 0 ? row.length : end) - x;
        return [`M${x + 4} ${y + 4}h${width}v1h-${width}z`];
      }),
    )
    .join("");
  return { path, size: code.length + 8 };
}
