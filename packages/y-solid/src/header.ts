// AUTHORED-BY Claude Opus 5.5
/**
 * ADR-006 D1 log-mode framing. Every update and snapshot resource starts with a 16-byte header:
 * a 4-byte ASCII magic (`JYU1` for an update, `JYS1` for a snapshot), an 8-byte big-endian
 * millisecond timestamp and 4 random bytes. The header, not the resource name, is the ordering
 * key: LWS servers choose identifiers, so a name is only a hint. Ordering is for determinism;
 * Yjs updates are commutative and idempotent, so correctness never depends on it.
 */

/** Byte length of the header that prefixes every v2 log resource. */
export const HEADER_BYTES = 16;
/** Magic for an incremental update resource. */
export const UPDATE_MAGIC = "JYU1";
/** Magic for a compaction snapshot resource. */
export const SNAPSHOT_MAGIC = "JYS1";
/** File extension of an update resource name hint. */
export const UPDATE_EXTENSION = ".yupdate";
/** File extension of a snapshot resource name hint. */
export const SNAPSHOT_EXTENSION = ".ysnap";

/** What a log resource holds. `legacy` is a v1 (headerless, name-ordered) update. */
export type LogKind = "update" | "snapshot" | "legacy";

/** The ordering key of a log resource. */
export interface LogOrder {
  /** Milliseconds since the epoch (from the header, or a v1 name; 0 when unknown). */
  readonly ms: number;
  /** Random tiebreaker (the header's 4 random bytes as an unsigned integer). */
  readonly random: number;
}

/** A decoded log resource body. */
export interface DecodedLogBody {
  readonly kind: LogKind;
  readonly order: LogOrder;
  /** The Yjs update bytes (the body without its header). */
  readonly update: Uint8Array;
}

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function magicBytes(magic: string): Uint8Array {
  return new TextEncoder().encode(magic);
}

/** Frame a Yjs update with a header. `random` must hold at least four bytes. */
export function encodeLogBody(
  kind: "update" | "snapshot",
  update: Uint8Array,
  ms: number,
  random: Uint8Array,
): Uint8Array {
  if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError("timestamp must be a safe integer");
  if (random.byteLength < 4) throw new RangeError("random must hold at least four bytes");
  const out = new Uint8Array(HEADER_BYTES + update.byteLength);
  out.set(magicBytes(kind === "update" ? UPDATE_MAGIC : SNAPSHOT_MAGIC), 0);
  const view = new DataView(out.buffer);
  view.setBigUint64(4, BigInt(ms));
  out.set(random.subarray(0, 4), 12);
  out.set(update, HEADER_BYTES);
  return out;
}

function headerKind(bytes: Uint8Array): "update" | "snapshot" | undefined {
  if (bytes.byteLength < HEADER_BYTES) return undefined;
  const magic = String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0);
  if (magic === UPDATE_MAGIC) return "update";
  if (magic === SNAPSHOT_MAGIC) return "snapshot";
  return undefined;
}

/**
 * Decode a log resource body into its candidate interpretations, most specific first. A body
 * that carries a well-formed header yields the headered reading followed by a legacy reading of
 * the whole body: a v1 update can, in principle, begin with the magic bytes, so a loader that
 * fails to validate the headered reading must fall back to the legacy one rather than drop the
 * resource. A timestamp beyond `Number.MAX_SAFE_INTEGER` makes the header malformed.
 */
export function decodeLogBody(bytes: Uint8Array, nameHint?: string): DecodedLogBody[] {
  const legacy: DecodedLogBody = {
    kind: "legacy",
    order: { ms: legacyMs(nameHint), random: 0 },
    update: bytes,
  };
  const kind = headerKind(bytes);
  if (!kind) return [legacy];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ms = view.getBigUint64(4);
  if (ms > BigInt(Number.MAX_SAFE_INTEGER)) return [legacy];
  return [
    {
      kind,
      order: { ms: Number(ms), random: view.getUint32(12) },
      update: bytes.subarray(HEADER_BYTES),
    },
    legacy,
  ];
}

/** v1 names start with a 15-digit zero-padded millisecond timestamp. */
function legacyMs(nameHint: string | undefined): number {
  const match = nameHint === undefined ? null : /^(\d{13,15})-/.exec(nameHint);
  return match?.[1] === undefined ? 0 : Number(match[1]);
}

/** Total order: timestamp, then random tiebreaker, then URL. */
export function compareOrder(
  a: { order: LogOrder; url: string },
  b: { order: LogOrder; url: string },
): number {
  return (
    a.order.ms - b.order.ms ||
    a.order.random - b.order.random ||
    (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)
  );
}

/** Five fresh random bytes: four for the header, all five for the name's 8 base32 chars. */
export function freshRandom(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(5));
}

/** Encode five bytes as eight base32 characters (RFC 4648 alphabet, lower case). */
export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes.subarray(0, 5)) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

/** Name hint for a resource: `<13-digit ms>-<8 base32>.yupdate` or `snapshot-<same>.ysnap`. */
export function logName(kind: "update" | "snapshot", ms: number, random: Uint8Array): string {
  const stamp = `${String(ms).padStart(13, "0")}-${base32(random)}`;
  return kind === "update"
    ? `${stamp}${UPDATE_EXTENSION}`
    : `snapshot-${stamp}${SNAPSHOT_EXTENSION}`;
}
