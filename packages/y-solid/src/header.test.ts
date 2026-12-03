// AUTHORED-BY Claude Fable 5.2
import { describe, expect, it } from "vitest";
import {
  frame,
  HEADER_BYTES,
  mintResource,
  nameTimestamp,
  parseFramed,
  SNAPSHOT_MAGIC,
  UPDATE_MAGIC,
} from "./header.js";

describe("log resource header", () => {
  it("is 16 bytes: magic, big-endian 8-byte ms, 4 random bytes", () => {
    const bytes = frame(
      { kind: "update", ms: 0x0102030405, random: 0xdeadbeef },
      new Uint8Array([9, 8]),
    );
    expect(bytes.byteLength).toBe(HEADER_BYTES + 2);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe(UPDATE_MAGIC);
    expect([...bytes.subarray(4, 12)]).toEqual([0, 0, 0, 1, 2, 3, 4, 5]);
    expect([...bytes.subarray(12, 16)]).toEqual([0xde, 0xad, 0xbe, 0xef]);
    expect([...bytes.subarray(16)]).toEqual([9, 8]);
  });

  it("round-trips both kinds, including from a view with an offset", () => {
    for (const kind of ["update", "snapshot"] as const) {
      const header = { kind, ms: 1_764_547_200_123, random: 4_000_000_000 };
      const framed = frame(header, new Uint8Array([1, 2, 3]));
      const padded = new Uint8Array(framed.byteLength + 3);
      padded.set(framed, 3);
      const parsed = parseFramed(padded.subarray(3));
      expect(parsed?.header).toEqual(header);
      expect([...(parsed?.payload ?? [])]).toEqual([1, 2, 3]);
    }
    expect(
      new TextDecoder().decode(
        frame({ kind: "snapshot", ms: 1, random: 1 }, new Uint8Array()).subarray(0, 4),
      ),
    ).toBe(SNAPSHOT_MAGIC);
  });

  it("treats short or unmarked bytes as headerless", () => {
    expect(parseFramed(new Uint8Array([0x4a, 0x59, 0x55, 0x31]))).toBeNull();
    expect(parseFramed(new Uint8Array(32))).toBeNull();
    const almost = frame({ kind: "update", ms: 1, random: 1 }, new Uint8Array(4));
    almost[3] = 0x32; // "JYU2"
    expect(parseFramed(almost)).toBeNull();
  });

  it("clamps a timestamp beyond the safe integer range and a negative or fractional one", () => {
    const bytes = frame({ kind: "update", ms: 1, random: 0 }, new Uint8Array());
    bytes.fill(0xff, 4, 12);
    expect(parseFramed(bytes)?.header.ms).toBe(Number.MAX_SAFE_INTEGER);
    expect(
      parseFramed(frame({ kind: "update", ms: -5.5, random: 0 }, new Uint8Array()))?.header.ms,
    ).toBe(0);
    expect(
      parseFramed(frame({ kind: "update", ms: 7.9, random: -1 }, new Uint8Array()))?.header,
    ).toEqual({
      kind: "update",
      ms: 7,
      random: 0xffffffff,
    });
  });

  it("mints <13-digit ms>-<8 base32>.yupdate and snapshot-….ysnap names", () => {
    const random = new Uint8Array([0xff, 0x00, 0xaa, 0x55, 0x1f]);
    const update = mintResource("update", 1_764_547_200_123, random);
    expect(update.name).toMatch(/^1764547200123-[a-z2-7]{8}\.yupdate$/);
    expect(update.header).toEqual({ kind: "update", ms: 1_764_547_200_123, random: 0xff00aa55 });
    const snapshot = mintResource("snapshot", 42, random);
    expect(snapshot.name).toBe(`snapshot-0000000000042-${update.name.slice(14, 22)}.ysnap`);
    // Different random bytes give a different name; missing bytes count as zero.
    expect(mintResource("update", 42, new Uint8Array()).name).toBe(
      "0000000000042-aaaaaaaa.yupdate",
    );
    expect(mintResource("update", -1, new Uint8Array(5).fill(0xff)).name).toBe(
      "0000000000000-77777777.yupdate",
    );
  });

  it("reads the timestamp of v1 and v2 names only", () => {
    expect(nameTimestamp("https://pod.example/doc/000001764547200-3f2a.x")).toBe(1_764_547_200);
    expect(nameTimestamp("https://pod.example/doc/1764547200123-abcdefgh.yupdate")).toBe(
      1_764_547_200_123,
    );
    expect(nameTimestamp("https://pod.example/doc/1764547200123-a?x=1#frag")).toBe(
      1_764_547_200_123,
    );
    expect(
      nameTimestamp("https://pod.example/doc/snapshot-1764547200123-abcdefgh.ysnap"),
    ).toBeNull();
    expect(nameTimestamp("https://pod.example/doc/12345-short")).toBeNull();
    expect(nameTimestamp("https://pod.example/doc/1234567890123456-long")).toBeNull();
    expect(nameTimestamp("https://pod.example/doc/12345678901x3-mixed")).toBeNull();
    expect(nameTimestamp("https://pod.example/doc/nodash")).toBeNull();
  });
});
