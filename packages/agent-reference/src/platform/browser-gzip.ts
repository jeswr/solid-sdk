// AUTHORED-BY Codex GPT-6.2 Sol
import { gzipSync as compress, inflateSync } from "fflate/browser";
import { Buffer, unsupported } from "./browser-buffer.js";
import { invalidGzip, measureDeflate } from "./browser-deflate.js";

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const byte of bytes) crc = (crc >>> 8) ^ Number(crcTable[(crc ^ byte) & 255]);
  return ~crc >>> 0;
}

function headerEnd(bytes: Uint8Array, view: DataView, start: number): number {
  if (
    start + 10 > bytes.length ||
    bytes[start] !== 31 ||
    bytes[start + 1] !== 139 ||
    bytes[start + 2] !== 8
  )
    return invalidGzip();
  const flags = Number(bytes[start + 3]);
  if (flags & 0xe0) return invalidGzip();
  let end = start + 10;
  if (flags & 4) {
    if (end + 2 > bytes.length) return invalidGzip();
    end += 2 + view.getUint16(end, true);
  }
  for (const field of [8, 16]) {
    if (!(flags & field)) continue;
    const nul = bytes.indexOf(0, end);
    if (nul < 0) return invalidGzip();
    end = nul + 1;
  }
  if (flags & 2) {
    if (
      end + 2 > bytes.length ||
      (crc32(bytes.subarray(start, end)) & 0xffff) !== view.getUint16(end, true)
    )
      return invalidGzip();
    end += 2;
  }
  return end;
}

export function gzipSync(data: string | Uint8Array): Buffer {
  const bytes = typeof data === "string" ? Buffer.from(data) : data;
  if (!(bytes instanceof Uint8Array)) return unsupported();
  return Buffer.from(compress(bytes, { mtime: 0 }));
}

export function gunzipSync(bytes: Uint8Array, options?: { maxOutputLength?: number }): Buffer {
  if (!(bytes instanceof Uint8Array)) return unsupported();
  const maximum = options?.maxOutputLength ?? Number.MAX_SAFE_INTEGER;
  if (typeof maximum !== "number") return unsupported();
  const limit = Number.isNaN(maximum) ? Number.MAX_SAFE_INTEGER : maximum;
  if (limit < 1 || limit > Number.MAX_SAFE_INTEGER) throw new RangeError("Invalid maxOutputLength");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const members: { start: number; end: number; size: number; crc: number }[] = [];
  let offset = 0;
  let total = 0;
  do {
    const start = headerEnd(bytes, view, offset);
    const { end, size } = measureDeflate(bytes, start, limit - total);
    if (end + 8 > bytes.length || view.getUint32(end + 4, true) !== size >>> 0)
      return invalidGzip();
    const crc = view.getUint32(end, true);
    if (!size && crc !== 0) return invalidGzip();
    if (size) members.push({ start, end, size, crc });
    total += size;
    offset = end + 8;
    // Like Node's gunzip, allow padding beginning with a zero byte after the last member.
  } while (offset < bytes.length && bytes[offset] !== 0);

  // fflate decodes into the measured output buffer. The trailer never drives allocation.
  const output = Buffer.alloc(total);
  let written = 0;
  for (const { start, end, size, crc } of members) {
    const out = output.subarray(written, written + size);
    const member = inflateSync(bytes.subarray(start, end), { out });
    if (member.length !== size || crc32(member) !== crc) return invalidGzip();
    written += size;
  }
  return output;
}
