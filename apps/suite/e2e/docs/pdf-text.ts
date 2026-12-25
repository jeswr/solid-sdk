// AUTHORED-BY Claude Opus 5.6
import { inflateSync } from "node:zlib";

/**
 * The words on each page of a PDF that Chromium made. Its fonts number their letters, so each
 * font's own table is needed to read them back.
 */
export function pdfPages(pdf: Buffer): string[] {
  const source = pdf.toString("latin1");
  const objects = new Map<string, string>();
  for (const [, id, body] of source.matchAll(/(?:^|\n)(\d+) 0 obj\s([\s\S]*?)\nendobj/g))
    objects.set(id as string, body as string);
  const object = (id: string | undefined) => objects.get(id ?? "") ?? "";
  const stream = (id: string | undefined) => {
    const [head = "", data = ""] = object(id).split(/stream\r?\n([\s\S]*)\r?\nendstream/);
    const bytes = Buffer.from(data, "latin1");
    return (head.includes("FlateDecode") ? inflateSync(bytes) : bytes).toString("latin1");
  };
  /** By the code's own spelling: a font has codes of one length, two digits or four. */
  const letters = (font: string | undefined) => {
    const table = new Map<string, string>();
    const text = stream(/\/ToUnicode (\d+) 0 R/.exec(object(font))?.[1]);
    const add = (from: string, to: string, first: string) => {
      const start = Number.parseInt(from, 16);
      for (let code = start; code <= Number.parseInt(to, 16); code++)
        table.set(
          code.toString(16).toUpperCase().padStart(from.length, "0"),
          String.fromCodePoint(Number.parseInt(first, 16) + code - start),
        );
    };
    for (const [, block] of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
      for (const [, from, to] of (block as string).matchAll(/<(\w+)> <(\w{4})>/g))
        add(from as string, from as string, to as string);
    for (const [, block] of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
      for (const [, from, to, first] of (block as string).matchAll(/<(\w+)> <(\w+)> <(\w{4})>/g))
        add(from as string, to as string, first as string);
    return table;
  };
  return [...objects.values()]
    .filter((body) => /\/Type\s*\/Page\b/.test(body))
    .map((page) => {
      const fonts = new Map(
        [...page.matchAll(/\/(F\d+) (\d+) 0 R/g)].map(([, name, id]) => [name, letters(id)]),
      );
      const content = stream(/\/Contents (\d+) 0 R/.exec(page)?.[1]);
      let table = new Map<string, string>();
      let words = "";
      for (const [, font, drawn] of content.matchAll(
        /\/(F\d+) [\d.]+ Tf|(\[[^\]]*\] TJ|<\w+> Tj|ET)/g,
      )) {
        if (font) table = fonts.get(font) ?? new Map();
        else if (drawn === "ET") words += " ";
        else
          for (const [, hex] of (drawn as string).matchAll(/<(\w+)>/g))
            for (const code of (hex as string).match(
              [...table.keys()][0]?.length === 2 ? /../g : /.{4}/g,
            ) ?? [])
              words += table.get(code.toUpperCase()) ?? "";
      }
      return words.replace(/\s+/g, " ").trim();
    });
}
