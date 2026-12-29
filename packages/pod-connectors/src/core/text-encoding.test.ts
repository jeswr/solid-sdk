// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { netflixFileAdapter } from "../netflix/file-adapter.js";
import { fileText } from "./file-stream.js";
import { fileImport, streamedBytesFile } from "./testing.js";
import { decodeStart, LOOK_AHEAD_BYTES, markedEncoding } from "./text-encoding.js";

/** Text in an encoding with one byte for each character. */
const latin = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);
const utf16 = (text: string, little: boolean) => {
  const bytes = new Uint8Array(2 + text.length * 2);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xfeff, little);
  for (let i = 0; i < text.length; i++) view.setUint16(2 + i * 2, text.charCodeAt(i), little);
  return bytes;
};
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => [...part]));
async function read(bytes: Uint8Array, chunkSize = 7) {
  let text = "";
  for await (const chunk of fileText(streamedBytesFile("x", bytes, chunkSize))) text += chunk;
  return text;
}

describe("the encoding of an export file", () => {
  it.each<[string, Uint8Array, string]>([
    ["UTF-8", utf8("Café, Zoë, 😀"), "Café, Zoë, 😀"],
    ["UTF-8 with a mark", utf8("\uFEFFa,é"), "a,é"],
    ["windows-1252", latin("Caf\xe9 M\xfcller \x80 5"), "Café Müller € 5"],
    ["windows-1252 with its only accent at the end", latin("Caf\xe9"), "Café"],
    ["UTF-16, little end first", utf16("Café\n", true), "Café\n"],
    ["UTF-16, big end first", utf16("Café\n", false), "Café\n"],
    ["plain ASCII", utf8("a,b\n"), "a,b\n"],
    ["next to nothing", utf8("a"), "a"],
    ["nothing", new Uint8Array(), ""],
    // A bank cut "é" in half; the rest of the file is still UTF-8.
    [
      "UTF-8 with a broken letter",
      join(utf8("Caf"), latin("\xc3"), utf8("\nZoë é\n")),
      "Caf\uFFFD\nZoë é\n",
    ],
    ["UTF-8 cut inside its only accent", join(utf8("a"), latin("\xe2\x82")), "a\uFFFD"],
    ["a mark in the middle", utf8("a,b,c\uFEFFd"), "a,b,c\uFEFFd"],
    ["a byte that starts nothing", latin("a \xf8 \xc0"), "a ø À"],
  ])("is recognised: %s", async (_name, bytes, text) => {
    for (const chunkSize of [1, 2, 7, 4096]) expect(await read(bytes, chunkSize)).toBe(text);
    expect(decodeStart(bytes, true)).toBe(text);
  });

  it.each<[string, string, string]>([
    ["OFXHEADER:100\nENCODING:USASCII\nCHARSET:1252\n\n", "\xe9", "é"],
    ["OFXHEADER:100\nENCODING:USASCII\nCHARSET:1250\n\n", "\xb3", "ł"],
    ["OFXHEADER:100\nCHARSET:8859-2\n\n", "\xb3", "ł"],
    ["OFXHEADER:100\nCHARSET:ISO-8859-15\n\n", "\xa4", "€"],
    ["OFXHEADER:100\nCHARSET:NONE\n\n", "\xe9", "é"],
    ['<?xml version="1.0" encoding="ISO-8859-2"?>\n', "\xb3", "ł"],
    // It says UTF-8, and is not.
    ['<?xml version="1.0" encoding="UTF-8"?>\n', "\xe9", "é"],
  ])("follows what the file says when it is not UTF-8 (%s)", async (header, byte, char) => {
    const bytes = latin(`${header}<NAME>${byte} x`);
    expect(await read(bytes)).toBe(`${header}<NAME>${char} x`);
    expect(decodeStart(bytes, true)).toBe(`${header}<NAME>${char} x`);
    // Many banks write UTF-8 under a header that says otherwise.
    expect(await read(utf8(`${header}<NAME>é ł`))).toBe(`${header}<NAME>é ł`);
  });

  it("streams, and copes with a first accent that comes late", async () => {
    const lines = "2026-01-02,Tea,-1.00\n".repeat(20_000);
    for (const [bytes, accent] of [
      [latin("Caf\xe9,"), "Café,"],
      [utf8("Café,"), "Café,"],
    ] as const) {
      const pieces: number[] = [];
      let text = "";
      const file = streamedBytesFile("x", join(utf8(lines), bytes, utf8(lines)), 4096);
      for await (const piece of fileText(file)) {
        pieces.push(piece.length);
        text += piece;
      }
      expect(text === `${lines}${accent}${lines}`).toBe(true);
      expect(Math.max(...pieces)).toBeLessThanOrEqual(LOOK_AHEAD_BYTES + 2 * 4096);
    }
  });

  it("does not take a letter cut off by the end of a prefix for a broken one", () => {
    expect(decodeStart(join(utf8("Caf"), latin("\xc3")), false)).toBe("Caf");
    expect(markedEncoding(utf8("abc"))).toBeUndefined();
  });

  it("reaches the pod: a windows-1252 title keeps its accents", async () => {
    const { pod, report } = await fileImport(
      netflixFileAdapter,
      streamedBytesFile("x.csv", latin("Title,Date\nAm\xe9lie,1/13/2026\n")),
    );
    expect(pod.get(report.written[0]?.url as string)).toContain("Amélie");
  });
});
