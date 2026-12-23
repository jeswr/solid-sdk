// AUTHORED-BY Claude Opus 5.6
// A small polygon rasteriser and PNG writer, so the brand images need no browser or image library
// and come out the same on every machine.
import { deflateSync, inflateSync } from "node:zlib";

export type Point = readonly [x: number, y: number];
export type Polygon = readonly Point[];
/** Filled polygons in a layer combine even-odd, so an inner ring cuts a hole. */
export interface Layer {
  readonly polygons: readonly Polygon[];
  readonly color: string;
}
export interface Bitmap {
  readonly size: number;
  readonly channels: 3 | 4;
  readonly pixels: Buffer;
}

/** Vertical samples per pixel; horizontal coverage is exact. */
const SAMPLES = 16;
const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** `M L H V Z`, absolute or relative: all the suite's mark uses. Anything else is an error. */
export function parsePolygon(d: string): Polygon {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)/g) ?? [];
  const points: Point[] = [];
  let [x, y] = [0, 0];
  let command = "";
  for (let index = 0; index < tokens.length; ) {
    const token = tokens[index] as string;
    if (/[a-zA-Z]/.test(token)) {
      command = token;
      index += 1;
      if (/z/i.test(command)) {
        if (index !== tokens.length) throw new Error(`One closed ring expected: ${d}`);
        return points;
      }
      continue;
    }
    const relative = command === command.toLowerCase();
    const next = () => {
      const value = Number(tokens[index++]);
      if (!Number.isFinite(value)) throw new Error(`Bad number in path: ${d}`);
      return value;
    };
    const kind = command.toUpperCase();
    if (kind === "H") x = next() + (relative ? x : 0);
    else if (kind === "V") y = next() + (relative ? y : 0);
    else if (kind === "M" || kind === "L") {
      const dx = next();
      const dy = next();
      x = dx + (relative ? x : 0);
      y = dy + (relative ? y : 0);
    } else throw new Error(`Unsupported path command ${command}: ${d}`);
    points.push([x, y]);
  }
  throw new Error(`Path is not closed: ${d}`);
}

export function transform(polygon: Polygon, scale: number, dx: number, dy: number): Polygon {
  return polygon.map(([x, y]) => [x * scale + dx, y * scale + dy] as const);
}

/** A rounded square; `radius` of half the side gives a circle. */
export function roundedSquare(inset: number, side: number, radius: number): Polygon {
  const steps = 90;
  const near = inset + radius;
  const far = inset + side - radius;
  const corners = [
    [far, far],
    [near, far],
    [near, near],
    [far, near],
  ] as const;
  return corners.flatMap(([cx, cy], corner) =>
    Array.from({ length: steps + 1 }, (_, step) => {
      const angle = ((corner + step / steps) * Math.PI) / 2;
      return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)] as const;
    }),
  );
}

/** The share of each pixel the polygons cover, 0 to 1. */
function coverage(size: number, polygons: readonly Polygon[]): Float64Array {
  const covered = new Float64Array(size * size);
  for (let row = 0; row < size * SAMPLES; row += 1) {
    const y = (row + 0.5) / SAMPLES;
    const crossings: number[] = [];
    for (const polygon of polygons)
      for (let index = 0; index < polygon.length; index += 1) {
        const [x1, y1] = polygon[index] as Point;
        const [x2, y2] = polygon[(index + 1) % polygon.length] as Point;
        if (y1 <= y !== y2 <= y) crossings.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
      }
    crossings.sort((a, b) => a - b);
    const line = Math.floor(row / SAMPLES) * size;
    for (let index = 0; index + 1 < crossings.length; index += 2) {
      const from = Math.max(0, crossings[index] as number);
      const to = Math.min(size, crossings[index + 1] as number);
      for (let x = Math.floor(from); x < to; x += 1)
        covered[line + x] =
          (covered[line + x] as number) + (Math.min(to, x + 1) - Math.max(from, x)) / SAMPLES;
    }
  }
  return covered;
}

/** Paint layers in order, over `background` (an opaque image) or nothing (a transparent one). */
export function paint(size: number, layers: readonly Layer[], background?: string): Bitmap {
  const channels = background ? 3 : 4;
  const base = background ? rgb(background) : [0, 0, 0];
  const colour = new Float64Array(size * size * 3);
  const alpha = new Float64Array(size * size).fill(background ? 1 : 0);
  for (let index = 0; index < colour.length; index += 1) colour[index] = base[index % 3] as number;
  for (const layer of layers) {
    const fill = rgb(layer.color);
    const covered = coverage(size, layer.polygons);
    for (let pixel = 0; pixel < covered.length; pixel += 1) {
      const over = Math.min(1, covered[pixel] as number);
      if (over === 0) continue;
      const under = (alpha[pixel] as number) * (1 - over);
      const total = over + under;
      for (let channel = 0; channel < 3; channel += 1) {
        const at = pixel * 3 + channel;
        colour[at] = ((fill[channel] as number) * over + (colour[at] as number) * under) / total;
      }
      alpha[pixel] = total;
    }
  }
  const pixels = Buffer.alloc(size * size * channels);
  for (let pixel = 0; pixel < alpha.length; pixel += 1) {
    for (let channel = 0; channel < 3; channel += 1)
      pixels[pixel * channels + channel] = Math.round(colour[pixel * 3 + channel] as number);
    if (channels === 4) pixels[pixel * 4 + 3] = Math.round((alpha[pixel] as number) * 255);
  }
  return { size, channels, pixels };
}

function rgb(hex: string): readonly number[] {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`Not a #rrggbb colour: ${hex}`);
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** 8-bit sRGB PNG with unfiltered rows. Opaque bitmaps are written without an alpha channel. */
export function encodePng({ size, channels, pixels }: Bitmap): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, channels === 4 ? 6 : 2, 0, 0, 0], 8);
  const stride = size * channels;
  const rows = Buffer.alloc((stride + 1) * size);
  for (let row = 0; row < size; row += 1)
    pixels.copy(rows, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("sRGB", Buffer.from([0])),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * The pixels of a PNG this module wrote. Compressed bytes can differ between zlib versions, so
 * the drift check compares these.
 */
export function decodePng(png: Buffer): Bitmap {
  if (!png.subarray(0, 8).equals(signature)) throw new Error("Not a PNG");
  let header: Buffer | undefined;
  const data: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") header = body;
    if (type === "IDAT") data.push(body);
    at += length + 12;
  }
  const size = header?.readUInt32BE(0) ?? 0;
  const channels = header?.[9] === 6 ? 4 : 3;
  if (header?.readUInt32BE(4) !== size || header[8] !== 8 || ![2, 6].includes(header[9] ?? 0))
    throw new Error("Not a square 8-bit RGB or RGBA PNG");
  const rows = inflateSync(Buffer.concat(data));
  const stride = size * channels;
  const pixels = Buffer.alloc(stride * size);
  for (let row = 0; row < size; row += 1) {
    const start = row * (stride + 1);
    if (rows[start] !== 0) throw new Error("Not written by this generator: a filtered row");
    rows.copy(pixels, row * stride, start + 1, start + 1 + stride);
  }
  return { size, channels, pixels };
}
