// AUTHORED-BY Claude Opus 5.6
/** Reads back the PDFs that Chromium makes: just enough to check a print, with no dependency. */
import { inflateSync } from "node:zlib";

interface Part {
  dictionary: string;
  stream: string;
}

export interface PdfPage {
  /** In points, 72 to the inch. */
  width: number;
  height: number;
  /** What a reader could select and copy, with no spaces: a PDF need not hold those. */
  text: string;
}

const reference = (dictionary: string, name: string) =>
  dictionary.match(new RegExp(`/${name} (\\d+) 0 R`))?.[1];

/** The letters behind a font's own glyph numbers. */
function letters(map: string): Map<string, string> {
  const found = new Map<string, string>();
  const decode = (hex: string) => Buffer.from(hex, "hex").swap16().toString("utf16le");
  for (const [, block = ""] of map.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const [, from = "", to = ""] of block.matchAll(/<(\w+)>\s*<(\w+)>/g))
      found.set(from.toUpperCase(), decode(to));
  for (const [, block = ""] of map.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const [, from = "", to = "", start = ""] of block.matchAll(
      /<(\w+)>\s*<(\w+)>\s*<(\w+)>/g,
    )) {
      const first = Number.parseInt(from, 16);
      const base = Number.parseInt(start, 16);
      for (let code = first; code <= Number.parseInt(to, 16); code++)
        found.set(
          code.toString(16).toUpperCase().padStart(from.length, "0"),
          String.fromCodePoint(base + code - first),
        );
    }
  return found;
}

export function readPdf(file: Buffer): PdfPage[] {
  const source = file.toString("latin1");
  const parts = new Map<string, Part>();
  for (const [, id = "", body = ""] of source.matchAll(/(\d+) 0 obj\s([\s\S]*?)\sendobj/g)) {
    const at = body.search(/stream\r?\n/);
    const dictionary = at < 0 ? body : body.slice(0, at);
    const raw = at < 0 ? "" : body.slice(at).replace(/^stream\r?\n/, "");
    const packed =
      raw && dictionary.includes("/FlateDecode") && !/\/Subtype\s*\/Image/.test(dictionary);
    parts.set(id, {
      dictionary,
      stream: packed ? inflateSync(Buffer.from(raw, "latin1")).toString("latin1") : raw,
    });
  }
  const part = (id = "") => parts.get(id) ?? { dictionary: "", stream: "" };

  const drawn = ({ dictionary, stream }: Part): string => {
    const resources = `${dictionary} ${part(reference(dictionary, "Resources")).dictionary}`;
    let font = new Map<string, string>();
    let code = /.{4}/g;
    let text = "";
    for (const [, name, shown, form] of stream.matchAll(
      /\/(\S+) [\d.-]+ Tf|((?:<[\dA-Fa-f]*>|\[[^\]]*\]))\s*TJ?|\/(\S+) Do/g,
    )) {
      if (name) {
        const { dictionary: face } = part(reference(resources, name));
        font = letters(part(reference(face, "ToUnicode")).stream);
        // Fonts of drawn letters count them in one byte, and all others in two.
        code = /\/Subtype\s*\/Type3/.test(face) ? /.{2}/g : /.{4}/g;
      } else if (form) text += drawn(part(reference(resources, form)));
      else
        for (const [, hex = ""] of (shown ?? "").matchAll(/<([\dA-Fa-f]+)>/g))
          for (const [letter] of hex.toUpperCase().matchAll(code)) text += font.get(letter) ?? "";
    }
    return text.replace(/\s/g, "");
  };

  const pages = (id = ""): string[] => {
    const { dictionary } = part(id);
    const kids = dictionary.match(/\/Kids\s*\[([^\]]*)\]/)?.[1];
    if (kids === undefined) return [id];
    return [...kids.matchAll(/(\d+) 0 R/g)].flatMap(([, kid]) => pages(kid));
  };
  const root = [...parts.values()].find(({ dictionary }) => /\/Type\s*\/Catalog/.test(dictionary));
  return pages(reference(root?.dictionary ?? "", "Pages")).map((id) => {
    const { dictionary } = part(id);
    const [, width, height] =
      dictionary.match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/) ?? [];
    const contents = part(reference(dictionary, "Contents"));
    return {
      width: Number(width),
      height: Number(height),
      text: drawn({ dictionary, stream: contents.stream }),
    };
  });
}
