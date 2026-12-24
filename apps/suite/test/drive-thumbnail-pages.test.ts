// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
/** The cards of files that hold words but no picture: PDFs and Office files show how they begin. */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  makeThumbnail,
  type ThumbnailKind,
  thumbnailKind,
  thumbnailLimit,
} from "../src/apps/drive/lib/preview/thumbnail";

const MB = 1024 * 1024;
const make = (kind: ThumbnailKind, body: BlobPart) =>
  makeThumbnail(kind, new Blob([body]), new AbortController().signal);

const pdf = (...lines: string[]) => {
  const drawing = `BT /F1 10 Tf 72 700 Td ${lines.map((line) => `(${line}) Tj 0 -14 Td`).join(" ")} ET`;
  return [
    "%PDF-1.7",
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj",
    `4 0 obj\n<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream\nendobj`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj",
    "trailer << /Root 1 0 R >>\n%%EOF",
  ].join("\n");
};
const office = (parts: Record<string, string>) =>
  zipSync(
    Object.fromEntries(
      Object.entries({
        "[Content_Types].xml":
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
        ...parts,
      }).map(([name, text]) => [name, strToU8(text)]),
    ),
  ) as Uint8Array<ArrayBuffer>;
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const word = (...lines: string[]) =>
  office({
    "word/document.xml": `<w:document ${W}><w:body>${lines
      .map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`)
      .join("")}</w:body></w:document>`,
  });

describe("which files get a page", () => {
  const item = (name: string, size: number) => ({ name, size, kind: "file" as const });
  it("PDFs and Office files, on a card and up to a size", () => {
    for (const kind of ["pdf", "docx", "xlsx", "pptx"] as const) {
      expect(thumbnailKind(item(`Plan.${kind}`, 1))).toBe(kind);
      // A big workbook takes long to lay out as a table.
      const size = kind === "xlsx" ? MB / 8 : MB;
      expect(thumbnailLimit(item(`Plan.${kind}`, size), "card")).toBeGreaterThan(size);
      expect(thumbnailLimit(item(`Plan.${kind}`, 5 * MB), "card")).toBeUndefined();
      // A row has no room for words.
      expect(thumbnailLimit(item(`Plan.${kind}`, MB), "row")).toBeUndefined();
    }
  });
});

describe("how a file begins", () => {
  it("shows the first lines of a PDF", async () => {
    expect(await make("pdf", pdf("Harbour lease", "Between Alice and Bob"))).toEqual({
      kind: "text",
      text: "Harbour lease\nBetween Alice and Bob",
    });
  });

  it("shows the first lines of a Word file, and no more than fit", async () => {
    const lines = Array.from({ length: 40 }, (_, n) => `Line ${n + 1} of the plan`);
    const made = await make("docx", word(...lines));
    expect(made).toEqual({ kind: "text", text: lines.slice(0, 12).join("\n") });
  });

  it("keeps the icon for a scan, or a file with hardly a word in it", async () => {
    expect(await make("pdf", pdf())).toBeUndefined();
    expect(await make("pdf", pdf("Page 1"))).toBeUndefined();
    expect(await make("pdf", "not a PDF at all")).toBeUndefined();
  });

  it("shows the first cells of a workbook as a table", async () => {
    const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const P = "http://schemas.openxmlformats.org/package/2006/relationships";
    const row = (n: number, ...cells: string[]) =>
      `<row r="${n}">${cells
        .map((c, i) => `<c r="${"ABCDE"[i]}${n}" t="inlineStr"><is><t>${c}</t></is></c>`)
        .join("")}</row>`;
    const book = (...rows: string[]) =>
      office({
        "_rels/.rels": `<Relationships xmlns="${P}"><Relationship Id="r1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        "xl/workbook.xml": `<workbook ${S} xmlns:r="${R}"><sheets><sheet name="Costs" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
        "xl/worksheets/sheet1.xml": `<worksheet ${S}><sheetData>${rows.join("")}</sheetData></worksheet>`,
      });
    expect(
      await make("xlsx", book(row(1, "What", "Cost", "Paid", "By", "Note"), row(3, "Paint", "12"))),
    ).toEqual({
      kind: "table",
      rows: [
        ["What", "Cost", "Paid", "By"],
        ["Paint", "12", "", ""],
      ],
    });
    expect(await make("xlsx", book())).toBeUndefined();
  });
  it("shows a CSV file's first cells, and nothing for an empty one", async () => {
    expect(await make("csv", "a,b\nc")).toEqual({
      kind: "table",
      rows: [
        ["a", "b"],
        ["c", ""],
      ],
    });
    expect(await make("csv", "")).toBeUndefined();
  });
});
