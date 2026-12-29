// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { OFFICE_LIMIT, officePreview, officeWords } from "../src/apps/drive/lib/preview/office";
import { previewKind } from "../src/apps/drive/lib/view/view";
import { fixture, worksheet } from "./sheets-xlsx-fixtures";

const types = strToU8(
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
);
const doc = (text: string) =>
  strToU8(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
  );
const slide = (text: string) =>
  strToU8(
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:t>${text}</a:t></p:sld>`,
  );
it("uses local text-only conversion for Word, Excel and PowerPoint", async () => {
  for (const kind of ["docx", "xlsx", "pptx"] as const)
    expect(previewKind("application/octet-stream", `test.${kind}`)).toBe(kind);
  expect(previewKind(undefined, "legacy.doc")).toBe("none");
  const word = zipSync({
    "[Content_Types].xml": types,
    "word/document.xml": doc("Meeting &amp; plan"),
    "word/media/image1.png": strToU8("ignore"),
  });
  expect(await officePreview("docx", word)).toBe("Meeting & plan");
  const sheet = fixture({
    "xl/worksheets/data.xml": worksheet(
      '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Total</t></is></c><c r="B1"><v>123</v></c></row></sheetData>',
    ),
  });
  expect(await officePreview("xlsx", sheet)).toContain("Total\t123");
  const slides = zipSync({
    "[Content_Types].xml": types,
    "ppt/slides/slide10.xml": slide("Thanks"),
    "ppt/slides/slide2.xml": slide("Start"),
  });
  expect(await officePreview("pptx", slides)).toBe("Slide 2\nStart\nSlide 10\nThanks");
});
it("rejects invalid, macro-enabled, compressed and inflated oversized files", async () => {
  for (const data of [
    new Uint8Array([1]),
    new Uint8Array(OFFICE_LIMIT + 1),
    zipSync({
      "[Content_Types].xml": types,
      "word/document.xml": doc("No"),
      "word/vbaProject.bin": new Uint8Array(),
    }),
    zipSync({
      "[Content_Types].xml": types,
      "word/document.xml": doc("a".repeat(4 * 1024 * 1024)),
    }),
  ])
    await expect(officePreview("docx", data)).rejects.toThrow();
});

it("says when words of a file were left out", async () => {
  const wide = { sheets: 50, rows: 100, slides: 1, columns: 30, cell: 20 };
  const cell = (at: string, words: string) =>
    `<row r="${/\d+/.exec(at)?.[0]}"><c r="${at}" t="inlineStr"><is><t>${words}</t></is></c></row>`;
  const read = (at: string, words = "word") =>
    officeWords(
      "xlsx",
      fixture({ "xl/worksheets/data.xml": worksheet(`<sheetData>${cell(at, words)}</sheetData>`) }),
      wide,
    );
  // It looked no further than column Z.
  const found = await read("AB2");
  expect(found.text).toContain("word");
  expect(found.complete).toBe(true);
  expect((await read("AF2")).complete).toBe(false);
  expect((await read("A101")).complete).toBe(false);
  expect((await read("A1", "a cell with very many words")).complete).toBe(false);
  const slides = zipSync({
    "[Content_Types].xml": types,
    "ppt/slides/slide1.xml": slide("One"),
    "ppt/slides/slide2.xml": slide("Two"),
  });
  expect(await officeWords("pptx", slides, wide)).toEqual({
    text: "Slide 1\nOne",
    complete: false,
  });
  expect((await officeWords("pptx", slides, { ...wide, slides: 2 })).complete).toBe(true);
});
