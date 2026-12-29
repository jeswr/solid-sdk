// AUTHORED-BY GPT 6.2 Astra (Codex)
import { describe, expect, test } from "vitest";
import { imageAnimation, SNIFF_WINDOW } from "../src/animation.js";
import { inspectGif } from "../src/dimensions.js";
import { createMediaLoader, defaultSniff } from "../src/index.js";
import { bytesView } from "../src/view.js";
import {
  avif,
  box,
  concat,
  ftyp,
  gif,
  gifFrames,
  jpeg,
  MEDIA,
  memoryPod,
  png,
  u32,
  u32le,
  wav,
  webpExtended,
  webpLossy,
} from "./helpers.js";

const pngChunk = (name: string, bytes: Uint8Array) =>
  concat(u32(bytes.length), name, bytes, u32(0));
const pngHeader = png().slice(0, 33);
const control = pngChunk("acTL", concat(u32(2), u32(0)));
const data = pngChunk("IDAT", new Uint8Array(2));
const webp = (...chunks: Uint8Array[]) => {
  const body = concat("WEBP", ...chunks);
  return concat("RIFF", u32le(body.length), body);
};
const extended = webpExtended().slice(12);
const lossy = webpLossy().slice(12);
const gifWith = (block: Uint8Array) => concat(gif().slice(0, 13), block, gif().slice(13));
const longComment = concat(
  [0x21, 0xfe],
  ...Array(257).fill(concat([255], new Uint8Array(255))),
  [0],
);
const loop = (name: string) => concat([0x21, 0xff, 11], name, [3, 1, 0, 0, 0]);
const avifImage = (brands: Uint8Array) => concat(brands, avif().slice(24));

describe("animation on acquired and cached handles", () => {
  test("a late AVIF brand leaves an MP4 classified as video/mp4", () => {
    const mp4 = ftyp("mp42", ...Array(14).fill("mp41"), "avif");
    expect(defaultSniff(mp4)).toEqual({ contentType: "video/mp4", extension: ".mp4" });
  });

  test("a largesize ftyp does not admit an AVIF by its extended major brand", () => {
    expect(defaultSniff(concat(u32(1), "ftyp", u32(0), u32(24), "avif", u32(0)))).toBeUndefined();
  });

  test("revalidation recomputes animation while older holders keep their version", async () => {
    const pod = await memoryPod();
    const still = concat(pngHeader, data);
    const animated = concat(pngHeader, control, data);
    const { url } = await pod.put("sample", still);
    const loader = createMediaLoader({
      storage: pod.storage,
      scope: [MEDIA],
      maxEntries: 3,
      maxBytes: 1 << 20,
      maxTotalBytes: 1 << 20,
      sniff(head) {
        head.fill(0);
        return { contentType: "image/png", extension: ".png" };
      },
    });
    const first = await loader.acquire(url);
    await pod.storage.write(url, animated, { contentType: "image/png", ifMatch: "*" });
    expect(await loader.revalidate(url)).toEqual({ ok: true, value: { changed: true } });
    const second = await loader.acquire(url);
    expect(first).toMatchObject({ ok: true, value: { animated: "still" } });
    expect(second).toMatchObject({ ok: true, value: { animated: "animated" } });
    if (first.ok) first.value.release();
    if (second.ok) second.value.release();
    const opaque = await pod.put("opaque", new Uint8Array(0));
    const inert = await loader.acquire(opaque.url, { inert: true });
    expect(inert).toMatchObject({
      ok: true,
      value: { contentType: "application/octet-stream", animated: undefined },
    });
    if (inert.ok) inert.value.release();
    loader.purge();
  });

  test.each([
    ["single GIF", gif(), "still"],
    [
      "second GIF frame",
      gifFrames(
        [1, 1],
        [
          [1, 1],
          [1, 1],
        ],
        { globalTable: true, localTable: true },
      ),
      "animated",
    ],
    ...["NETSCAPE2.0", "ANIMEXTS1.0"].map(
      (name) =>
        [`single-frame GIF with ${name} loop extension`, gifWith(loop(name)), "still"] as const,
    ),
    [
      "not an application extension",
      gifWith(concat([0x21, 0xfe, 11], "NETSCAPE2.0", [0])),
      "still",
    ],
    [
      "loop among multiple application sub-blocks with the trailer beyond the window",
      gifWith(
        concat(
          [0x21, 0xff, 11],
          "ANIMEXTS1.0",
          [5, 2, 1, 0, 0, 0, 3, 1, 0, 0, 2, 0, 0, 0],
          longComment,
        ),
      ),
      "animated",
    ],
    ["PNG control before data", concat(pngHeader, control, data), "animated"],
    ["PNG control after data", concat(pngHeader, data, control), "still"],
    [
      "PNG control inside another chunk",
      concat(pngHeader, pngChunk("iTXt", control), data),
      "still",
    ],
    ["no PNG data header", png(), "unknown"],
    ["WebP flag", webp(concat(extended.slice(0, 8), [2], extended.slice(9))), "animated"],
    ["WebP no flag", webp(extended), "still"],
    [
      "VP8X still with a large VP8 payload and trailing EXIF",
      webp(
        concat(extended.slice(0, 8), [8], extended.slice(9)),
        concat("VP8 ", u32le(SNIFF_WINDOW + 10), lossy.slice(8), new Uint8Array(SNIFF_WINDOW)),
        concat("EXIF", u32le(2), [0, 0]),
      ),
      "still",
    ],
    ...["ANIM", "ANMF"].map(
      (name) =>
        [
          name,
          webp(
            lossy,
            concat("JUNK", u32le(1), [0, 0]),
            concat(name, u32le(16), new Uint8Array(16)),
          ),
          "animated",
        ] as const,
    ),
    ["AVIF major", avifImage(ftyp("avis")), "animated"],
    [
      "AVIF compatible past byte 64",
      avifImage(ftyp("avif", ...Array(16).fill("mif1"), "avis")),
      "animated",
    ],
    ["AVIF minor version", avifImage(box("ftyp", "avif", "avis")), "still"],
    ["AVIF unaligned brand list", avifImage(box("ftyp", "avif", u32(0), "avis", [0])), "unknown"],
    ["still AVIF", avif(), "still"],
    ["JPEG", jpeg(), "still"],
    ["audio", wav(), undefined],
  ] as const)("%s", async (_name, bytes, expected) => {
    const pod = await memoryPod();
    const { url } = await pod.put("sample", bytes);
    const loader = createMediaLoader({
      storage: pod.storage,
      scope: [MEDIA],
      maxEntries: 3,
      maxBytes: 1 << 20,
      maxTotalBytes: 1 << 20,
    });
    for (let i = 0; i < 2; i++) {
      const result = await loader.acquire(url);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.animated).toBe(expected);
        result.value.release();
      }
    }
    loader.purge();
  });
});

describe("bounded animation evidence", () => {
  test("GIF lookahead ends at byte 65,536 even when the dimension walk continues", () => {
    const paddedGif = (padding: number, block: Uint8Array) => {
      const comments = Array.from({ length: Math.floor(padding / 258) }, () =>
        concat([0x21, 0xfe, 254], new Uint8Array(254), [0]),
      );
      const rest = padding % 258;
      comments.push(concat([0x21, 0xfe, rest - 4], new Uint8Array(rest - 4), [0]));
      return gifWith(concat(...comments, block));
    };
    for (const [delta, expected] of [
      [0, "animated"],
      [1, "unknown"],
    ] as const) {
      const extension = loop("NETSCAPE2.0");
      const bytes = paddedGif(SNIFF_WINDOW + delta - 13 - (extension.length - 1), extension);
      expect(inspectGif(bytesView(bytes))?.animated).toBe(expected);
    }
    const late = paddedGif(SNIFF_WINDOW + 5, gif().slice(13, -1));
    expect(inspectGif(bytesView(late))?.animated).toBe("unknown");
    expect(inspectGif(bytesView(gifWith(concat(loop("other_app__"), longComment))))?.animated).toBe(
      "unknown",
    );
    for (const offset of [14, 15]) {
      const extension = loop("NETSCAPE2.0");
      extension[offset] = 0;
      expect(inspectGif(bytesView(gifWith(concat(extension, longComment))))?.animated).not.toBe(
        "animated",
      );
    }
  });

  test("PNG lengths cannot jump backwards or beyond the body, and a large IDAT needs only its header", () => {
    const animation = (bytes: Uint8Array, size = bytes.length) =>
      imageAnimation("image/png", bytes, size);
    expect(animation(concat(pngHeader, u32(0xffffffff), "iTXt", control))).toBe("unknown");
    expect(animation(concat(pngHeader, pngChunk("acTL", new Uint8Array(1))))).toBe("unknown");
    expect(animation(concat(pngHeader, u32(100000), "IDAT"), 110000)).toBe("still");
    expect(
      animation(concat(pngHeader, pngChunk("iTXt", new Uint8Array(SNIFF_WINDOW)), control)),
    ).toBe("unknown");
    for (let i = 0; i < 8; i++)
      expect(animation(concat(pngHeader, control.slice(0, i)))).toBe("unknown");
  });

  test("WebP checks the RIFF extent, padding, unsigned lengths and the flag byte", () => {
    const animation = (bytes: Uint8Array, size = bytes.length) =>
      imageAnimation("image/webp", bytes, size);
    expect(animation(new Uint8Array(11))).toBe("unknown");
    expect(animation(webp())).toBe("unknown");
    expect(animation(webp(extended).slice(0, -1))).toBe("unknown");
    expect(animation(webp(lossy, new Uint8Array(1)))).toBe("unknown");
    expect(animation(webp(lossy, concat("ANIM", u32le(0xffffffff))))).toBe("unknown");
    expect(animation(webp(concat("VP8X", u32le(0))))).toBe("unknown");
    expect(animation(webp(extended).slice(0, 20), 30)).toBe("unknown");
    expect(animation(webp(lossy, concat("JUNK", u32le(8), "ANIMANMF")))).toBe("still");
    expect(
      animation(
        webp(
          lossy,
          concat("JUNK", u32le(SNIFF_WINDOW), new Uint8Array(SNIFF_WINDOW)),
          concat("ANIM", u32le(6), new Uint8Array(6)),
        ),
      ),
    ).toBe("unknown");
  });

  test("AVIF checks ordinary, extended and to-EOF sizes before accepting aligned brands", () => {
    const animation = (bytes: Uint8Array, size = bytes.length) =>
      imageAnimation("image/avif", bytes, size);
    expect(animation(concat(u32(1), "ftyp", u32(0), u32(24), "avis", u32(0)))).toBe("animated");
    expect(animation(concat(u32(0), "ftyp", "avif", u32(0)))).toBe("still");
    for (const invalid of [
      new Uint8Array(3),
      box("free", "avis", u32(0)),
      concat(u32(1), "ftyp", "avis"),
      concat(u32(1), "ftyp", u32(1), u32(24), "avis", u32(0)),
      concat(u32(0xffffffff), "ftyp", "avis", u32(0)),
      box("ftyp", "avis"),
    ])
      expect(animation(invalid)).toBe("unknown");
    const late = box("ftyp", "avif", u32(0), new Uint8Array(SNIFF_WINDOW - 16), "avis");
    expect(animation(late)).toBe("unknown");
    late.set(new TextEncoder().encode("avis"), SNIFF_WINDOW - 4);
    expect(animation(late)).toBe("animated");
  });

  test("seeded random bodies and mutated known headers always terminate and give a defined state", () => {
    let seed = 0x3a7504cb;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const fixtures = [
      ["image/png", concat(pngHeader, data)],
      ["image/webp", webp(extended)],
      ["image/avif", avif()],
      ["image/gif", gif()],
    ] as const;
    for (let n = 0; n < 2000; n++) {
      const [type, fixture] = fixtures[n % fixtures.length] as (typeof fixtures)[number];
      const bytes = Uint8Array.from({ length: Math.floor(random() * 250) }, () =>
        Math.floor(random() * 256),
      );
      if (n % 3 !== 0) bytes.set(fixture.subarray(0, bytes.length));
      for (let i = 0; i < 3; i++)
        bytes[Math.floor(random() * bytes.length)] = Math.floor(random() * 256);
      const state =
        type === "image/gif"
          ? (inspectGif(bytesView(bytes))?.animated ?? "unknown")
          : imageAnimation(type, bytes, bytes.length);
      expect(["still", "animated", "unknown"]).toContain(state);
    }
  });
});
