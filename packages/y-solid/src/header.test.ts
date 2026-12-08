// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import {
  base32,
  compareOrder,
  decodeLogBody,
  encodeLogBody,
  freshRandom,
  HEADER_BYTES,
  logName,
} from "./header.js";

const RANDOM = new Uint8Array([1, 2, 3, 4, 5]);

describe("log header", () => {
  it("round-trips an update and a snapshot header", () => {
    const update = new Uint8Array([9, 8, 7]);
    const body = encodeLogBody("update", update, 1_700_000_000_123, RANDOM);
    expect(body.byteLength).toBe(HEADER_BYTES + 3);
    expect(new TextDecoder().decode(body.subarray(0, 4))).toBe("JYU1");
    const [headered, legacy] = decodeLogBody(body);
    expect(headered).toEqual({
      kind: "update",
      order: { ms: 1_700_000_000_123, random: 0x01020304 },
      update,
    });
    expect(legacy?.kind).toBe("legacy");
    expect(legacy?.update).toBe(body);
    const snap = decodeLogBody(encodeLogBody("snapshot", update, 5, RANDOM));
    expect(snap[0]?.kind).toBe("snapshot");
  });

  it("reads headerless bodies as legacy, ordered by a v1 name", () => {
    const [only, ...rest] = decodeLogBody(new Uint8Array([0, 0]), "000001700000000-uuid");
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ kind: "legacy", order: { ms: 1_700_000_000, random: 0 } });
    expect(decodeLogBody(new Uint8Array([1]), "other")[0]?.order.ms).toBe(0);
    expect(decodeLogBody(new Uint8Array([1]))[0]?.order.ms).toBe(0);
  });

  it("treats a short body or an unsafe timestamp as legacy", () => {
    const short = new TextEncoder().encode("JYU1abc");
    expect(decodeLogBody(short).map((d) => d.kind)).toEqual(["legacy"]);
    const unsafe = encodeLogBody("update", new Uint8Array([0, 0]), 0, RANDOM);
    new DataView(unsafe.buffer).setBigUint64(4, 2n ** 60n);
    expect(decodeLogBody(unsafe).map((d) => d.kind)).toEqual(["legacy"]);
    const other = encodeLogBody("update", new Uint8Array([0, 0]), 0, RANDOM);
    other[3] = 0x32; // "JYU2"
    expect(decodeLogBody(other).map((d) => d.kind)).toEqual(["legacy"]);
  });

  it("rejects invalid encode inputs", () => {
    expect(() => encodeLogBody("update", new Uint8Array(), -1, RANDOM)).toThrow(RangeError);
    expect(() => encodeLogBody("update", new Uint8Array(), 1.5, RANDOM)).toThrow(RangeError);
    expect(() => encodeLogBody("update", new Uint8Array(), 1, new Uint8Array(3))).toThrow(
      RangeError,
    );
  });

  it("orders by timestamp, then random, then URL", () => {
    const a = { url: "a", order: { ms: 1, random: 5 } };
    const b = { url: "b", order: { ms: 2, random: 0 } };
    const c = { url: "c", order: { ms: 1, random: 6 } };
    const d = { url: "d", order: { ms: 1, random: 6 } };
    expect([b, d, c, a].sort(compareOrder).map((x) => x.url)).toEqual(["a", "c", "d", "b"]);
    expect(compareOrder(d, c)).toBe(1);
    expect(compareOrder(c, c)).toBe(0);
  });

  it("mints ADR-006 name hints", () => {
    expect(base32(new Uint8Array([0, 0, 0, 0, 0]))).toBe("aaaaaaaa");
    expect(base32(new Uint8Array([255, 255, 255, 255, 255]))).toBe("77777777");
    expect(logName("update", 42, RANDOM)).toMatch(/^0000000000042-[a-z2-7]{8}\.yupdate$/);
    expect(logName("snapshot", 42, RANDOM)).toMatch(/^snapshot-0000000000042-[a-z2-7]{8}\.ysnap$/);
    expect(freshRandom().byteLength).toBe(5);
  });
});
