// AUTHORED-BY Claude Opus 5.5
/** The smallest well-formed recordings the feedback audio check admits, one per container. */
const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(
    parts.flatMap((part) =>
      typeof part === "string" ? [...part].map((char) => char.charCodeAt(0)) : part,
    ),
  );

/** EBML header (DocType `webm`) and a Segment of unknown size, as MediaRecorder streams it. */
export const webm = bytes(
  [0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84],
  "webm",
  [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
);

/** One beginning-of-stream Ogg page holding a 19-byte Opus identification header. */
export const ogg = bytes(
  "OggS",
  [0, 0x02, ...new Array(20).fill(0), 1, 19],
  "OpusHead",
  [1, 1, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0],
);

const box = (type: string, body: number[] = []) => {
  const size = 8 + body.length;
  return [
    size >>> 24,
    (size >>> 16) & 0xff,
    (size >>> 8) & 0xff,
    size & 0xff,
    ...bytes(type),
    ...body,
  ];
};
/** `ftyp` (brand `M4A `), an empty `moov` and an `mdat`. */
export const m4a = bytes(
  box("ftyp", [...bytes("M4A "), 0, 0, 0, 0]),
  box("moov"),
  box("mdat", [1]),
);
export { box, bytes };
