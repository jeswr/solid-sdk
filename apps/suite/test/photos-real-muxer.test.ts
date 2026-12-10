// AUTHORED-BY Claude Opus 5.5
// sst-7elv F13: a file from a real muxer (FFmpeg, H.264 + AAC) passes the strict validation,
// loses its location and keeps every media byte, so it still decodes. Stripping the fixture
// was also checked to decode with `ffmpeg -v error -i stripped.mp4 -f null -` (no errors).
import { expect, it } from "vitest";
import { readVideoMetadata, stripVideoLocation } from "../src/apps/photos/lib/model/mp4";
import { realMuxerMp4 } from "./fixtures/photos-real-muxer-mp4";

const ascii = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
/** The payload of the top-level `mdat`, found by walking the top-level boxes. */
function mdat(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 0; offset + 8 <= bytes.length; ) {
    const size = view.getUint32(offset);
    if (ascii(bytes.subarray(offset + 4, offset + 8)) === "mdat")
      return bytes.subarray(offset + 8, offset + size);
    offset += size;
  }
  throw new Error("No mdat");
}

it("reads, strips and keeps the media of an FFmpeg-written MP4", () => {
  const original = realMuxerMp4();
  const before = original.slice();
  // FFmpeg's MP4 muxer writes the location as a 3GPP `loci` box (16.16 fixed point).
  const metadata = readVideoMetadata(original);
  expect(metadata.created).toBe("2024-05-06T07:08:09.000Z");
  expect(metadata.durationSeconds).toBeGreaterThan(0.9);
  expect(metadata.location?.lat).toBeCloseTo(51.5074, 4);
  expect(metadata.location?.long).toBeCloseTo(-0.1278, 4);
  // The rebuild works in place on the caller's buffer; `before` keeps the original bytes.
  const stripped = stripVideoLocation(original);
  expect(readVideoMetadata(stripped).location).toBeUndefined();
  expect(ascii(stripped)).not.toContain("+51.5074");
  // Every coded sample is byte-for-byte the same, at the same place, so it still plays.
  expect(stripped.length).toBe(before.length);
  expect(mdat(stripped)).toEqual(mdat(before));
  // Stripping is stable.
  expect(stripVideoLocation(stripped)).toEqual(stripped);
});
