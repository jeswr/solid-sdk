// AUTHORED-BY Claude Fable 5.2
/**
 * The v2 on-disk framing of the update log (ADR-006 D1).
 *
 * Every v2 log resource starts with a 16-byte header: a 4-byte ASCII magic (`JYU1` for an
 * incremental update, `JYS1` for a snapshot), an 8-byte big-endian millisecond timestamp and
 * 4 random bytes. The header carries the ordering key, because an LWS server chooses resource
 * names and a filename is only a hint. Resources written by y-solid v1 have no header and are
 * ordered by their name.
 */

/** Magic of an incremental update resource. */
export const UPDATE_MAGIC = "JYU1";
/** Magic of a snapshot resource. */
export const SNAPSHOT_MAGIC = "JYS1";
/** Length of the header in bytes. */
export const HEADER_BYTES = 16;

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** The ordering key and kind stored in a v2 header. */
export interface LogHeader {
  readonly kind: "update" | "snapshot";
  /** Milliseconds since the epoch at which the writer minted the resource. */
  readonly ms: number;
  /** Unsigned 32-bit tie-breaker. */
  readonly random: number;
}

/** Prefix `payload` with the 16-byte header. Always returns a fresh buffer. */
export function frame(header: LogHeader, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER_BYTES + payload.byteLength);
  const magic = header.kind === "snapshot" ? SNAPSHOT_MAGIC : UPDATE_MAGIC;
  for (let index = 0; index < 4; index++) out[index] = magic.charCodeAt(index);
  const view = new DataView(out.buffer);
  view.setBigUint64(4, BigInt(Math.max(0, Math.trunc(header.ms))));
  view.setUint32(12, header.random >>> 0);
  out.set(payload, HEADER_BYTES);
  return out;
}

/**
 * Split a v2 resource into its header and payload. Returns `null` when the bytes do not start
 * with a known magic (a v1 resource). The payload is a copy.
 */
export function parseFramed(bytes: Uint8Array): { header: LogHeader; payload: Uint8Array } | null {
  if (bytes.byteLength < HEADER_BYTES) return null;
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic !== UPDATE_MAGIC && magic !== SNAPSHOT_MAGIC) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ms = view.getBigUint64(4);
  return {
    header: {
      kind: magic === SNAPSHOT_MAGIC ? "snapshot" : "update",
      // A hostile timestamp only affects ordering, which correctness never depends on.
      ms: ms > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(ms),
      random: view.getUint32(12),
    },
    payload: bytes.slice(HEADER_BYTES),
  };
}

/**
 * Mint the header and name hint for a new resource: `<13-digit ms>-<8 base32>.yupdate` or
 * `snapshot-<13-digit ms>-<8 base32>.ysnap`. Five random bytes give the eight base32 characters;
 * the first four of them are the header's tie-breaker.
 */
export function mintResource(
  kind: LogHeader["kind"],
  ms: number,
  randomBytes: Uint8Array,
): { header: LogHeader; name: string } {
  let bits = 0n;
  for (let index = 0; index < 5; index++) bits = (bits << 8n) | BigInt(randomBytes[index] ?? 0);
  let suffix = "";
  for (let shift = 35n; shift >= 0n; shift -= 5n) suffix += BASE32[Number((bits >> shift) & 31n)];
  const stamp = String(Math.max(0, Math.trunc(ms))).padStart(13, "0");
  const header: LogHeader = { kind, ms, random: Number(bits >> 8n) };
  return {
    header,
    name: kind === "snapshot" ? `snapshot-${stamp}-${suffix}.ysnap` : `${stamp}-${suffix}.yupdate`,
  };
}

/**
 * The timestamp a v1 (or v2) resource name starts with, or `null` when the last path segment
 * has no such prefix. Used only to order headerless resources.
 */
export function nameTimestamp(url: string): number | null {
  const path = url.split(/[?#]/, 1)[0] as string;
  const segment = path.slice(path.lastIndexOf("/") + 1);
  const digits = segment.indexOf("-");
  if (digits < 13 || digits > 15) return null;
  for (let index = 0; index < digits; index++) {
    const code = segment.charCodeAt(index);
    if (code < 48 || code > 57) return null;
  }
  return Number(segment.slice(0, digits));
}
