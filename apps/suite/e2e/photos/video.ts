// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { expect } from "@playwright/test";
import { scenes } from "../../test/photos-scenes";

/** One existing WebP's VP8 keyframe muxed into a two-second WebM; no binary fixture or codec dependency.
 * `padding` empty bytes between its two pictures make it a long file. */
export function tinyVideo(padding = 0): Buffer {
  const element = (id: number[], payload: Buffer) => {
    let width = 1;
    while (payload.length >= 2 ** (7 * width) - 1) width++;
    const size = Buffer.alloc(width);
    let remaining = payload.length;
    for (let index = width - 1; index >= 0; index--) {
      size[index] = remaining & 255;
      remaining = Math.floor(remaining / 256);
    }
    size[0] = (size[0] ?? 0) | (1 << (8 - width));
    return Buffer.concat([Buffer.from(id), size, payload]);
  };
  const uint = (id: number[], value: number) => {
    const bytes = Buffer.alloc(value > 255 ? 4 : 1);
    bytes.writeUIntBE(value, 0, bytes.length);
    return element(id, bytes);
  };
  const string = (id: number[], value: string) => element(id, Buffer.from(value));
  const webp = Buffer.from(scenes[0][1], "base64");
  expect(webp.toString("ascii", 12, 16)).toBe("VP8 ");
  const frame = webp.subarray(20, 20 + webp.readUInt32LE(16));
  const header = element(
    [0x1a, 0x45, 0xdf, 0xa3],
    Buffer.concat([
      uint([0x42, 0x86], 1),
      uint([0x42, 0xf7], 1),
      uint([0x42, 0xf2], 4),
      uint([0x42, 0xf3], 8),
      string([0x42, 0x82], "webm"),
      uint([0x42, 0x87], 2),
      uint([0x42, 0x85], 2),
    ]),
  );
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(2000);
  const info = element(
    [0x15, 0x49, 0xa9, 0x66],
    Buffer.concat([
      uint([0x2a, 0xd7, 0xb1], 1000000),
      element([0x44, 0x89], duration),
      string([0x4d, 0x80], "Solid Suite"),
      string([0x57, 0x41], "Solid Suite"),
    ]),
  );
  const tracks = element(
    [0x16, 0x54, 0xae, 0x6b],
    element(
      [0xae],
      Buffer.concat([
        uint([0xd7], 1),
        uint([0x73, 0xc5], 1),
        uint([0x83], 1),
        string([0x86], "V_VP8"),
        element([0xe0], Buffer.concat([uint([0xb0], 160), uint([0xba], 100)])),
      ]),
    ),
  );
  const cluster = (at: number) =>
    element(
      [0x1f, 0x43, 0xb6, 0x75],
      Buffer.concat([
        uint([0xe7], at),
        element([0xa3], Buffer.concat([Buffer.from([0x81, 0, 0, 0x80]), frame])),
      ]),
    );
  const pictures = padding
    ? [cluster(0), element([0xec], Buffer.alloc(padding)), cluster(1000)]
    : [cluster(0), cluster(1000)];
  return Buffer.concat([
    header,
    element([0x18, 0x53, 0x80, 0x67], Buffer.concat([info, tracks, ...pictures])),
  ]);
}
