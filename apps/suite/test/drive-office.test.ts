// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { OFFICE_LIMIT, officePreview } from "../src/apps/drive/lib/preview/office";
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
