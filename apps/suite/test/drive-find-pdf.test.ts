// AUTHORED-BY Claude Opus 5.6
import { zlibSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pdfText } from "../src/apps/drive/lib/find/pdf-text";

const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
const binary = (data: Uint8Array) => Array.from(data, (b) => String.fromCharCode(b)).join("");
const read = (file: string, limit = 100_000) => pdfText(bytes(file), limit).text;
const stream = (body: string, dict = "") =>
  `<< /Length ${body.length} ${dict} >>\nstream\n${body}\nendstream`;
const flate = (body: string, dict = "") =>
  stream(binary(zlibSync(bytes(body))), `/Filter /FlateDecode ${dict}`);
const HELVETICA = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

/** A file of one page that draws `content`, with a font F1 and any other objects. */
function page(
  content: string,
  {
    font = HELVETICA,
    objects = {},
    resources = "",
    contents = "4 0 R",
  }: {
    font?: string;
    objects?: Record<number, string>;
    resources?: string;
    contents?: string;
  } = {},
): string {
  const all: Record<number, string> = {
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    3: `<< /Type /Page /Parent 2 0 R /Contents ${contents} /Resources << /Font << /F1 5 0 R >> ${resources} >> >>`,
    4: stream(content),
    5: font,
    ...objects,
  };
  const body = Object.entries(all).map(([id, value]) => `${id} 0 obj\n${value}\nendobj\n`);
  return `%PDF-1.7\n${body.join("")}trailer << /Root 1 0 R >>\n%%EOF`;
}
afterEach(() => vi.restoreAllMocks());
const text = (drawing: string) => `BT /F1 10 Tf ${drawing} ET`;

describe("files made to be slow", () => {
  const within = (file: string, milliseconds = 2_500) => {
    const start = performance.now();
    const words = pdfText(bytes(file), 100_000);
    expect(performance.now() - start).toBeLessThan(milliseconds);
    return words;
  };
  const composite = (more: string) =>
    `<< /Type /Font /Subtype /Type0 /ToUnicode 6 0 R /DescendantFonts [<< ${more} >>] >>`;
  const cmap = (lines: string) => stream(`begincmap ${lines} endcmap`);

  // Beyond 2^53 a number plus one is the same number, so these went on for ever.
  it("codes too large to count", () => {
    const huge = "9".repeat(20);
    within(page(text("<0041> Tj"), { font: composite(`/W [${huge} ${huge} 5]`) }));
    const range = `1 beginbfrange <${"F".repeat(16)}><${"F".repeat(16)}><0041> endbfrange`;
    within(page(text("<0041> Tj"), { font: composite(""), objects: { 6: cmap(range) } }));
  });

  it("a long text for each of many codes", () => {
    const range = `1 beginbfrange <0000><FFFF><${"0041".repeat(5000)}> endbfrange`;
    const file = page(text("<0001> Tj"), {
      font: composite(""),
      objects: { 6: cmap(range) },
    });
    expect(within(file).text).toBe(`${"A".repeat(31)}B`);
  });

  it("many fonts with large tables", () => {
    const fonts = Array.from({ length: 3000 }, (_, n) => n + 10);
    const objects = Object.fromEntries(
      fonts.map((id) => [id, "<< /Subtype /Type0 /DescendantFonts [<< /W 7 0 R >>] >>"]),
    );
    within(
      page(fonts.map((id) => `/G${id} 1 Tf`).join(" "), {
        objects: { ...objects, 7: "[0 65535 5 0 [5]]" },
        resources: `/Font << ${fonts.map((id) => `/G${id} ${id} 0 R`).join(" ")} >>`,
      }),
    );
  });

  it("one endless string, and zeros packed twice", () => {
    within(page("", { objects: { 4: flate(text(`(${"a".repeat(3_000_000)}) Tj`)) } }));
    const zeros = stream(
      binary(zlibSync(bytes("z".repeat(15_000_000)))),
      "/Filter [/FlateDecode /ASCII85Decode]",
    );
    within(page("", { objects: { 4: zeros } }));
  });
});

describe("whether that is all of it", () => {
  const all = (file: string, limit = 1000) => pdfText(bytes(file), limit).complete;
  it("says so for a file read to its end, and not for a scan, a locked or a long one", () => {
    expect(all(page(text("(all of it) Tj")))).toBe(true);
    expect(all(page("0 0 1 1 re f"))).toBe(false);
    expect(all(page(text("(x) Tj")).replace("/Root", "/Encrypt 9 0 R /Root"))).toBe(false);
    expect(all(page(text("(a long one) Tj")), 5)).toBe(false);
  });
});

// Search said "No results" for a word on page 501.
describe("a file of which only a part was read", () => {
  const more = (kids: string, objects: Record<number, string>) =>
    page(text("(start) Tj"), {
      objects: { 2: `<< /Type /Pages /Kids [3 0 R ${kids}] >>`, ...objects },
    });
  const leaf = (contents: string) =>
    `<< /Type /Page /Contents ${contents} /Resources << /Font << /F1 5 0 R >> >> >>`;
  const ids = (count: number) => Array.from({ length: count }, (_, n) => n + 10);
  const pages = (count: number, contents: string) =>
    Object.fromEntries(ids(count).map((id) => [id, leaf(contents)]));
  const kids = (count: number) =>
    ids(count)
      .map((id) => `${id} 0 R`)
      .join(" ");
  const nested = (depth: number) => `${"[".repeat(depth)}(x)${"]".repeat(depth)}`;
  const forms = Object.fromEntries(
    ids(7).map((id) => [
      id,
      stream(
        `${text(`(form ${id}) Tj`)} /X Do`,
        `/Subtype /Form /Resources << /Font << /F1 5 0 R >> /XObject << /X ${id + 1} 0 R >> >>`,
      ),
    ]),
  );
  it.each<[string, string]>([
    ["pages after the 500th", more(kids(500), pages(500, "4 0 R"))],
    [
      "a page packed another way",
      more("10 0 R", { 10: leaf("11 0 R"), 11: stream("x", "/Filter /LZWDecode") }),
    ],
    [
      "a damaged page",
      more("10 0 R", { 10: leaf("11 0 R"), 11: stream("x9x9x9", "/Filter /FlateDecode") }),
    ],
    [
      "more than is unpacked",
      more(kids(18), { ...pages(18, "8 0 R"), 8: flate(`${" ".repeat(1024 * 1024)}`) }),
    ],
    [
      "a font without a table",
      more("10 0 R", { 10: leaf("4 0 R").replace("5 0 R", "11 0 R"), 11: "<< /Subtype /Type0 >>" }),
    ],
    [
      "too many objects",
      `${page(text("(start) Tj"))}\n${Array.from({ length: 100_000 }, (_, n) => `${n + 6} 0 obj 1`).join("\n")}`,
    ],
    ["a very long string", page(text(`(${"a".repeat(70_000)}) Tj`))],
    ["lists within lists", page(text(`(start) Tj ${nested(50)} TJ`))],
    [
      "pages too deep in the tree",
      more("10 0 R", {
        ...Object.fromEntries(
          ids(45).map((id) => [id, `<< /Type /Pages /Kids [${id + 1} 0 R] >>`]),
        ),
        55: leaf("4 0 R"),
      }),
    ],
    [
      "drawings within drawings",
      page(`${text("(start) Tj")} /X Do`, {
        objects: forms,
        resources: "/XObject << /X 10 0 R >>",
      }),
    ],
  ])("says so for %s", (_, file) => {
    const words = pdfText(bytes(file), 100_000);
    expect(words.text).not.toBe("");
    expect(words.complete).toBe(false);
  });

  it("but reads ten megabytes that are unpacked", () => {
    // Only the amount counts here, not how fast this machine is.
    vi.spyOn(performance, "now").mockReturnValue(0);
    const file = more(kids(10), { ...pages(10, "8 0 R"), 8: flate(" ".repeat(1024 * 1024)) });
    expect(pdfText(bytes(file), 1000)).toEqual({ text: "start", complete: true });
  });
});

it("takes no text from the names that every JavaScript object has", () => {
  const font =
    "<< /Subtype /Type1 /Encoding << /Differences [65 /constructor /aconstructor /b] >> >>";
  expect(read(page(text("(ABC) Tj"), { font }))).toBe("b");
});

describe("the words of a PDF", () => {
  it("reads a line of text, plain or packed", () => {
    expect(read(page(text("72 700 Td (Harbour lease) Tj")))).toBe("Harbour lease");
    expect(read(page("", { objects: { 4: flate(text("(Harbour lease) Tj")) } }))).toBe(
      "Harbour lease",
    );
  });

  it("reads strings with escapes, nested brackets, octal codes and hex", () => {
    expect(read(page(text(String.raw`(a \(b\) (c) \101\102 \q) Tj`)))).toBe("a (b) (c) AB q");
    expect(read(page(text("(one\\\r\n two\\\n three) Tj")))).toBe("one two three");
    expect(read(page(text("<48 61 72 62 6F7> Tj")))).toBe("Harbop");
    expect(read(page(text(String.raw`(tab\tnew\nline) Tj`)))).toBe("tab new\nline");
  });

  it("reads several lines, whichever way a line is begun", () => {
    const lines = text(
      "(one) Tj 0 -12 Td (two) Tj T* (three) Tj (four) ' 1 2 (five) \" 0 -12 TD (six) Tj",
    );
    expect(read(page(lines)).split("\n")).toEqual(["one", "two", "three", "four", "five", "six"]);
  });

  it("joins a word that is divided at the end of a line", () => {
    expect(read(page(text("(har-) Tj T* T* (bour) Tj T* (well-) Tj T* (Known) Tj")))).toBe(
      "harbour\nwell-\nKnown",
    );
  });

  it("tells a space between words from the space between letters", () => {
    expect(read(page(text("[(Har) 20 (bour) -300 (lease)] TJ")))).toBe("Harbour lease");
    // Each piece is placed by hand: 3 letters of half the size are 15 wide.
    expect(read(page(text("1 0 0 1 0 0 Tm (Har) Tj 1 0 0 1 15 0 Tm (bour) Tj")))).toBe("Harbour");
    expect(read(page(text("1 0 0 1 0 0 Tm (Har) Tj 1 0 0 1 20 0 Tm (bour) Tj")))).toBe("Har bour");
    expect(read(page(text("(Har) Tj 15 0 Td (bour) Tj 25 0 Td (lease) Tj")))).toBe("Harbour lease");
    expect(read(page(text("1 0 0 1 50 0 Tm (Har) Tj 1 0 0 1 0 0 Tm (bour) Tj")))).toBe("Har\nbour");
  });

  it("uses the widths of a font to place words", () => {
    const font = "<< /Type /Font /Subtype /TrueType /FirstChar 72 /Widths [1000 6 0 R] >>";
    // H is as wide as the letter size, so a move of 10 goes on in the same word.
    expect(
      read(page(text("(H) Tj 10 0 Td (I) Tj 9 0 Td (H) Tj"), { font, objects: { 6: "900" } })),
    ).toBe("HIH");
  });

  it("reads a font's own table of characters", () => {
    const table = `1 beginbfchar <01> <0048> endbfchar
      2 beginbfrange <02> <04> <0061> <05> <06> [<0072> <00660066>] endbfrange
      1 beginbfrange (x) 3 <0061> endbfrange 1 beginbfchar 4 <0061> endbfchar
      1 beginbfrange <08> <09> [4] <0A> <0B> 5 endbfrange`;
    const font = "<< /Type /Font /Subtype /Type1 /ToUnicode 6 0 R >>";
    expect(read(page(text("<010203040506> Tj"), { font, objects: { 6: flate(table) } }))).toBe(
      "Habcrff",
    );
  });

  it("reads a font with two bytes for each letter, and its widths", () => {
    const table = "1 beginbfrange <0001> <0003> <0061> endbfrange";
    const objects = {
      6: stream(table),
      7: "<< /Type /Font /Subtype /CIDFontType2 /DW 500 /W [1 [1000 1000] 3 4 2000] >>",
    };
    const font =
      "<< /Type /Font /Subtype /Type0 /ToUnicode 6 0 R /DescendantFonts [7 0 R] /Encoding /Identity-H >>";
    expect(
      read(
        page(
          text("<00010002> Tj 20 0 Td <0003> Tj 20 0 Td <0001> Tj 15 0 Td <0009> Tj <0002> Tj"),
          { font, objects },
        ),
      ),
    ).toBe("abca b");
    // Without a table or widths, nothing can be said about it.
    const bare = "<< /Type /Font /Subtype /Type0 >>";
    expect(read(page(text("<0001> Tj"), { font: bare }))).toBe("");
  });

  it("reads letters by their names", () => {
    const font = `<< /Type /Font /Subtype /Type1 /Encoding << /BaseEncoding /WinAnsiEncoding
      /Differences [1 /H /eacute /ffi /uni00E9 /u1F600 /space /unknownname 65 /Z] >> >>`;
    expect(read(page(text("<010203040506074142> Tj"), { font }))).toBe(
      "Héffié😀 ZB".replace("ffi", "ffi"),
    );
    const mac = "<< /Type /Font /Subtype /Type1 /Encoding /MacRomanEncoding >>";
    expect(read(page(text("<8E> Tj"), { font: mac }))).toBe("é");
  });

  it("follows drawings within a drawing, but not without end", () => {
    const form = (body: string, more = "") => stream(body, `/Type /XObject /Subtype /Form ${more}`);
    const objects = {
      6: form(`${text("(inside) Tj")} /Fm0 Do`),
      7: form(text("(own font) Tj"), "/Resources << /Font << /F1 5 0 R >> >>"),
      8: stream("BT (picture) Tj ET", "/Subtype /Image"),
    };
    const out = read(
      page("/Fm0 Do /Fm1 Do /Im0 Do /None Do Do", {
        objects,
        resources: "/XObject << /Fm0 6 0 R /Fm1 7 0 R /Im0 8 0 R >>",
      }),
    );
    expect(out.match(/inside/g)).toHaveLength(4);
    expect(out).toContain("own font");
    expect(out).not.toContain("picture");
  });

  it("passes over a small picture among the instructions", () => {
    expect(read(page(`BI /W 1 ID (((( EI ${text("(after) Tj")}`))).toBe("after");
    expect(read(page(`${text("(before) Tj")} BI /W 1 ID ((((`))).toBe("before");
  });

  it("reads a page whose instructions are in several parts", () => {
    const objects = { 4: stream("BT /F1 10 Tf (one) Tj"), 6: stream("(two) ' ET") };
    expect(read(page("", { objects, contents: "[4 0 R 6 0 R 9 0 R]" }))).toBe("one\ntwo");
    expect(read(page("", { objects, contents: "9 0 R" }))).toBe("");
  });

  it("reads pages in their order, and resources that they inherit", () => {
    const file = page("", {
      objects: {
        2: `<< /Type /Pages /Kids [7 0 R 3 0 R 2 0 R] /Resources << /Font << /F1 5 0 R >> >> >>`,
        3: "<< /Type /Page /Contents 4 0 R >>",
        4: stream(text("(second) Tj")),
        7: "<< /Type /Page /Contents 8 0 R >>",
        8: stream(text("(first) Tj")),
      },
    });
    expect(read(file)).toBe("first\nsecond");
  });

  it("uses the newest version of what was changed", () => {
    const file = page(text("(old) Tj"));
    expect(read(`${file}\n4 0 obj\n${stream(text("(new) Tj"))}\nendobj\n`)).toBe("new");
  });

  it("reads objects that are stored together", () => {
    const parts = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] >>",
      "<< /Type /Page /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
      "4 0 R",
      HELVETICA,
    ];
    let at = 0;
    const header = parts.map((part, index) => {
      const entry = `${index === 3 ? 9 : index + (index > 3 ? 1 : 1)} ${at}`;
      at += part.length + 1;
      return entry;
    });
    const head = `${header.join(" ")} `;
    const packed = flate(`${head}${parts.join(" ")}`, `/Type /ObjStm /N 5 /First ${head.length}`);
    const file = `%PDF-1.7\n4 0 obj\n${stream(text("(packed) Tj"))}\nendobj\n10 0 obj\n${packed}\nendobj\n`;
    expect(read(file)).toBe("packed");
    // One that lies about itself gives nothing, and breaks nothing.
    for (const dict of [
      "/Type /ObjStm",
      "/Type /ObjStm /N 5 /First 0",
      "/Type /ObjStm /N 900 /First 5",
    ])
      expect(read(`10 0 obj\n${stream("a b", dict)}\nendobj`)).toBe("");
  });

  it("unpacks text that was made printable first", () => {
    const encode = (data: string) => {
      let out = "";
      for (let n = 0; n < data.length; n += 4) {
        const part = data.slice(n, n + 4);
        let value = [...part.padEnd(4, "\0")].reduce((sum, c) => sum * 256 + c.charCodeAt(0), 0);
        const digits: string[] = [];
        for (let d = 0; d < 5; d += 1) {
          digits.unshift(String.fromCharCode(33 + (value % 85)));
          value = Math.floor(value / 85);
        }
        const group = digits.join("");
        out += group === "!!!!!" && part.length === 4 ? "z" : group.slice(0, part.length + 1);
      }
      return `${out}\n~>`;
    };
    for (const words of [
      "(four) Tj",
      "(even) Tj ",
      "(even) Tj  ",
      "(even) Tj   ",
      "(three) Tj",
      "(sixes) Tj ",
      "(\0\0\0\0\0\0\0\0zeros) Tj",
    ]) {
      const body = encode(text(words));
      const file = page("", { objects: { 4: stream(body, "/Filter [/ASCII85Decode]") } });
      expect(read(file).replaceAll("\0", ""), words).toBe(/\(\0*(\w+)\)/.exec(words)?.[1]);
    }
    const both = encode(binary(zlibSync(bytes(text("(both) Tj")))));
    expect(read(page("", { objects: { 4: stream(both, "/Filter [/A85 /Fl]") } }))).toBe("both");
  });

  it("gives nothing for a file that is protected, scanned or packed in another way", () => {
    const file = page(text("(secret) Tj"));
    expect(read(file.replace("/Root", "/Encrypt 9 0 R /Root"))).toBe("");
    expect(read(`${file}\n20 0 obj << /Type /XRef /Encrypt 9 0 R >> endobj`)).toBe("");
    expect(read(page("q 1 0 0 1 0 0 cm /Im0 Do Q"))).toBe("");
    expect(read(page("", { objects: { 4: stream("xx", "/Filter /LZWDecode") } }))).toBe("");
    expect(read(page("BT (no font) Tj ET"))).toBe("");
  });

  it("reads what it can of a damaged file", () => {
    expect(read("")).toBe("");
    expect(read("not a PDF")).toBe("");
    expect(read("1 0 obj")).toBe("");
    expect(read("1 0 obj << /Type /Catalog /Pages [ 2 0 R")).toBe("");
    const wrong = page(text("(length) Tj")).replace(/\/Length \d+/, "/Length 3");
    expect(read(wrong)).toBe("length");
    const cut = page("", { objects: { 4: `<< >> stream\r\n${text("(cut")}` } });
    expect(read(cut)).toBe("");
    const last = page("", { objects: { 9: "<< /Length 1 >> stream\nBT" } });
    expect(read(last)).toBe("");
    const packed = binary(zlibSync(bytes(text(`(${"many words ".repeat(5000)}) Tj T* (end) Tj`))));
    const torn = page("", {
      objects: { 4: stream(packed.slice(0, -20), "/Filter /FlateDecode") },
    });
    expect(() => read(torn)).not.toThrow();
    expect(read(page("% a note\n(x) % another\n Tj"))).toBe("");
    expect(read(page(text("(ok) Tj )) >> ] } null true false .5 -1. +2 --3")))).toBe("ok");
  });

  it("passes over what is out of place", () => {
    expect(read(page(text("(flat) Tj 0 0 0 1 9 0 Tm")))).toBe("flat");
    const odd = `BT /F#31 0 Tf 5 Tj 5 TJ (odd) 0 Td 5 6 Tf ET ${text("(kept) Tj")} (open\\`;
    expect(read(page(odd))).toBe("kept");
    expect(read(page(`${text("(kept) Tj")} BT /F1 1 Tf <48`))).toBe("kept");
    const font = "<< 1 2 /Type /Font /Encoding << /Differences [(x) 1 /H] >> >>";
    const file = page(text("<01> Tj"), { font, objects: { 9: "1 2 3", 10: "4 (x)" } });
    expect(read(file)).toBe("H");
    expect(read(file.replaceAll("stream\n", "stream\r"))).toBe("H");
  });

  it("keeps the first of two objects with one number in a packed stream", () => {
    const parts = "1 0 1 34 7 900 << /Type /Catalog /Pages 2 0 R >> << /Type /Catalog >>";
    const packed = stream(parts, "/Type /ObjStm /N 3 /First 15");
    const file = page(text("(first) Tj")).replace(
      /1 0 obj\n.*\nendobj/,
      `10 0 obj\n${packed}\nendobj`,
    );
    expect(read(file)).toBe("first");
  });

  it("stops at the length that was asked for", () => {
    expect(read(page(text("(harbour) Tj T* (wall) Tj")), 10)).toBe("harbour\nwa");
    expect(read(page(text("[(har) (bour) (wall)] TJ")), 4)).toBe("harb");
    expect(read(page(text("[(har) -500 (bour)] TJ")), 3)).toBe("har");
  });
});

describe("a PDF that is made to hold up the page", () => {
  const quickly = (file: string) => {
    const start = performance.now();
    read(file, 200_000);
    expect(performance.now() - start).toBeLessThan(5000);
  };
  it("does not follow a page that draws itself over and over", () => {
    const again = "/Fm0 Do ".repeat(3000);
    const objects = { 6: stream(again, "/Subtype /Form") };
    quickly(page(again, { objects, resources: "/XObject << /Fm0 6 0 R >>" }));
  });
  it("does not unpack a small file into a huge one", () => {
    const spaces = zlibSync(new Uint8Array(40 * 1024 * 1024).fill(0x20), { level: 1 });
    const bomb = stream(binary(spaces), "/Filter /FlateDecode");
    quickly(page("", { objects: { 4: bomb, 6: bomb }, contents: "[4 0 R 6 0 R 4 0 R 6 0 R]" }));
  });
  it("ends wherever its time runs out, with what it has read", () => {
    const file = page("", { objects: { 4: flate(text("(in time) Tj")) } });
    const ends = new Set<string>();
    for (let looks = 1; looks < 40; looks += 1) {
      let now = 0;
      vi.spyOn(performance, "now").mockImplementation(() => (now++ < looks ? 0 : 1e6));
      ends.add(read(file));
    }
    expect([...ends]).toEqual(["", "in time"]);
  });
  it("unpacks only so much, however quick that is", () => {
    vi.spyOn(performance, "now").mockReturnValue(0);
    const start = zlibSync(new Uint8Array(17 * 1024 * 1024).fill(0x20), { level: 1 });
    const objects = {
      4: stream(binary(start), "/Filter /FlateDecode"),
      6: stream(text("(after it) Tj")),
    };
    expect(read(page("", { objects, contents: "[4 0 R 6 0 R]" }))).toBe("");
  });
  it("does not fill a font's table for ever", () => {
    const table = `beginbfrange ${"<0000> <FFFF> <0061> ".repeat(20_000)} endbfrange`;
    const objects = {
      6: flate(table),
      7: `<< /W [${"0 65535 500 ".repeat(20_000)}] >>`,
    };
    const font = "<< /Subtype /Type0 /ToUnicode 6 0 R /DescendantFonts [7 0 R] >>";
    quickly(page(text("<0001> Tj"), { font, objects }));
  });
  it("does not read the rest of the file again for every trailer", () => {
    quickly(`${page("")}${"trailer<<(".repeat(400_000)}`);
  });
  it("does not go back and forth over empty lines", () => {
    quickly(page(text(`(a-) Tj ${"T* ".repeat(190_000)} (B) Tj`)));
  });
  it("does not go too deep", () => {
    quickly(page("[".repeat(500_000)));
    quickly(`1 0 obj ${"<<".repeat(500_000)}`);
  });
  it("follows references only so far", () => {
    expect(read("1 0 obj 1 0 R endobj 2 0 obj << /Type /Catalog /Pages 1 0 R >> endobj")).toBe("");
  });
});
