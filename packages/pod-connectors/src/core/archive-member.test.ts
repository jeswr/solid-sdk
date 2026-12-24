// AUTHORED-BY Claude Opus 5.6
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { InflationBudget, MAX_TOTAL_BYTES } from "../google-takeout/zip-reader.js";
import {
  archiveFiles,
  baseName,
  entryFile,
  isZipSignature,
  leadingBytes,
  leadingEntryBytes,
  openArchiveMember,
} from "./archive-member.js";
import { memoryFile, streamedBytesFile } from "./testing.js";

// Text that does not compress to nothing, larger than several reader pieces.
const LONG = Array.from({ length: 40_000 }, (_, i) => `${i},${(i * 7919) % 10_007}`).join("\n");
const dropped = (files: Record<string, string>, level: 0 | 6 = 6) =>
  streamedBytesFile(
    "export.zip",
    zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level }),
    65_536,
  );

describe("one file inside a dropped ZIP", () => {
  it.each([
    0, 6,
  ] as const)("reads a whole entry, stored or compressed (level %i)", async (level) => {
    const file = dropped({ "data/long.csv": LONG, "data/empty.csv": "" }, level);
    const opened = await openArchiveMember(file, "data/long.csv");
    expect(opened).toMatchObject({ name: "long.csv", size: LONG.length });
    expect(await opened.text()).toBe(LONG);
    expect(await (await openArchiveMember(file, "data/empty.csv")).text()).toBe("");
  });

  it("can be opened again, and abandoned part way without an unhandled failure", async () => {
    const opened = await openArchiveMember(dropped({ "a.csv": LONG }), "a.csv");
    const reader = (opened.stream as () => ReadableStream<Uint8Array>)().getReader();
    expect((await reader.read()).value?.length).toBeGreaterThan(0);
    await reader.cancel();
    expect(await opened.text()).toBe(LONG);
  });

  it("fails the read when the contents do not match the archive's own checksum", async () => {
    const file = dropped({ "a.csv": LONG }, 0);
    const bytes = new Uint8Array(await new Response(file.stream?.()).arrayBuffer());
    bytes[200] = (bytes[200] as number) ^ 1;
    const opened = await openArchiveMember(streamedBytesFile("x", bytes, 65_536), "a.csv");
    await expect(opened.text()).rejects.toThrow("crc-mismatch");
  });

  it("refuses an entry that inflates past the caller's limit", async () => {
    const opened = await openArchiveMember(dropped({ "a.csv": LONG }), "a.csv", 1000);
    await expect(opened.text()).rejects.toThrow(/cap|limit/);
  });

  it("refuses a damaged or missing entry", async () => {
    const file = dropped({ "a.csv": LONG });
    await expect(openArchiveMember(file, "b.csv")).rejects.toThrow("no longer in the ZIP");
    const [entry] = await archiveFiles(file);
    if (!entry) throw new Error("fixture");
    expect(() => entryFile(file, { ...entry, invalid: "encrypted-entry" })).toThrow("protected");
  });

  it("lists files without folders or macOS resource forks", async () => {
    const file = dropped({ "a/": "", "a/b.csv": "x", "a/._b.csv": "x", "__MACOSX/a/b.csv": "x" });
    expect((await archiveFiles(file)).map(({ name }) => name)).toEqual(["a/b.csv"]);
    expect(baseName("b.csv")).toBe("b.csv");
  });
});

describe("the first bytes of a file", () => {
  it("reads no more than asked from a range, a stream or text", async () => {
    const streamed = streamedBytesFile("a", "abcdefghij", 3);
    const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    expect(text(await leadingBytes(streamed, 4))).toBe("abcd");
    expect(text(await leadingBytes({ ...streamed, slice: undefined }, 4))).toBe("abcd");
    expect(text(await leadingBytes({ ...streamed, slice: undefined }, 99))).toBe("abcdefghij");
    expect(text(await leadingBytes(memoryFile("a", "éé"), 3))).toHaveLength(2);
  });

  it("inflates only a small piece of a compression bomb", async () => {
    const bytes = zipSync({ "a.csv": new Uint8Array(16 * 1024 * 1024).fill(0x20) });
    const file = streamedBytesFile("bomb.zip", bytes, 65_536);
    const [entry] = await archiveFiles(file);
    if (!entry) throw new Error("fixture");
    const budget = new InflationBudget(MAX_TOTAL_BYTES);
    expect(await leadingEntryBytes(file, entry, 1000, budget)).toHaveLength(1000);
    expect(MAX_TOTAL_BYTES - budget.remaining).toBeLessThan(2 * 1024 * 1024);
    await expect(leadingEntryBytes(file, entry, 1000, new InflationBudget(10))).rejects.toThrow(
      "total-inflated-cap",
    );
  });

  it("knows a ZIP by its signature", () => {
    expect(isZipSignature(strToU8("PK\u0003\u0004"))).toBe(true);
    expect(isZipSignature(strToU8("PK\u0005\u0006"))).toBe(true);
    for (const other of ["", "P", "PK", "PK\u0003", "PK\u0005\u0004", "XK\u0003\u0004"])
      expect(isZipSignature(strToU8(other))).toBe(false);
  });
});
