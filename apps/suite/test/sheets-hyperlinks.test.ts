// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { CustomRangeType, type ICellData, type IWorkbookData } from "@univerjs/core";
import { describe, expect, it, vi } from "vitest";
import {
  cellLinkUrls,
  linkedCellCsvText,
  linkPlainText,
  presetLinkTarget,
  sanitizeCellLinks,
  sanitizeWorkbookLinks,
  validLink,
} from "../src/apps/sheets/lib/hyperlinks";
import type { Snapshot } from "../src/apps/sheets/lib/model/snapshot";
import { workbookToCsv } from "../src/apps/sheets/lib/univer-spike/workbook";
import { readXlsx, writeXlsx } from "../src/apps/sheets/lib/xlsx";
import { cellsXml, fixture, relsXml } from "./sheets-xlsx-fixtures";
import "./drive-ui-dom";

function linkedCell(url = "https://example.org/", label = "Example"): ICellData {
  return {
    t: 1,
    p: {
      id: "cell",
      documentStyle: {},
      body: {
        dataStream: `\u001f${label}\u001e\r\n`,
        paragraphs: [{ startIndex: label.length + 2, paragraphId: "paragraph" }],
        customRanges: [
          {
            rangeType: CustomRangeType.HYPERLINK,
            rangeId: "link",
            startIndex: 0,
            endIndex: label.length + 1,
            properties: { url },
          },
        ],
      },
    },
  };
}

function workbook(cell: ICellData): Snapshot {
  return {
    id: "book",
    sheetOrder: ["data"],
    sheets: {
      data: { id: "data", name: "Data", cellData: { 0: { 0: cell } } },
    },
  } as unknown as Snapshot;
}

describe("cell link policy shared with Docs", () => {
  it("repairs the preset form's mailto serialization before applying the existing policy", () => {
    for (const input of [
      "mailto:a@example.org",
      "mailto://a@example.org",
      "http://mailto:a@example.org",
      "http://mailto://a@example.org",
    ])
      expect(presetLinkTarget(input)).toBe("mailto:a@example.org");
    expect(presetLinkTarget("https://example.org/")).toBe("https://example.org/");
    expect(presetLinkTarget("javascript:alert(1)")).toBeNull();
    expect(presetLinkTarget("http://mailto:missing-address")).toBeNull();
  });
  it.each([
    "https://example.org/a?x=1#b",
    "http://example.org/",
    "mailto:reader@example.org",
    "https://suite.example/sheets/s/book",
    "https://suite.example/docs/d/doc",
  ])("accepts %s", (url) => expect(validLink(url)).toBe(url));

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "ftp://example.org/a",
    "//example.org/a",
    "https://user:password@example.org/",
    "java\nscript:alert(1)",
    "https://exa\tmple.org/",
    "mailto:missing-address",
    "",
  ])("refuses %s and flattens rich text without losing its label", (url) => {
    expect(validLink(url)).toBeNull();
    const cell = linkedCell(url);
    expect(sanitizeCellLinks(cell)).toEqual({ t: 1, v: "Example", p: null });
    expect(cell.p).toBeDefined();
    expect(cellLinkUrls(cell)).toEqual([]);
  });

  it("preserves allowed links and other ranges, strips legacy unsafe targets and tolerates blanks", () => {
    expect(sanitizeCellLinks(linkedCell())).toEqual(linkedCell());
    expect(sanitizeCellLinks({ linkUrl: "javascript:alert(1)", linkId: "old", v: "Old" })).toEqual({
      v: "Old",
    });
    const legacy = { linkUrl: "https://example.org/", linkId: "old", v: "Old" };
    expect(sanitizeCellLinks(legacy)).toEqual(legacy);
    expect(cellLinkUrls(legacy)).toEqual(["https://example.org/"]);
    const cell: ICellData = {
      p: {
        id: "plain",
        documentStyle: {},
        body: {
          dataStream: "Text\r\n",
          customRanges: [
            { rangeType: CustomRangeType.COMMENT, rangeId: "comment", startIndex: 0, endIndex: 3 },
            { rangeType: CustomRangeType.HYPERLINK, rangeId: "empty", startIndex: 0, endIndex: 3 },
          ],
        },
      },
    };
    expect(cellLinkUrls(cell)).toEqual([]);
    expect(sanitizeCellLinks(cell)).toEqual({ t: 1, v: "Text", p: null });
    cell.p?.body?.customRanges?.pop();
    expect(sanitizeCellLinks(cell)).toEqual(cell);
    expect(cellLinkUrls({ p: { id: "no-body", documentStyle: {} } })).toEqual([]);
    expect(linkPlainText("First\rSecond\r\n")).toBe("First\rSecond");
  });

  it("sanitizes snapshots without mutating stored data and tolerates empty sheets and cells", () => {
    const input = workbook(linkedCell("data:text/html,unsafe"));
    const safe = sanitizeWorkbookLinks(input);
    expect(JSON.stringify(safe)).not.toContain("data:text/html");
    expect(JSON.stringify(input)).toContain("data:text/html");
    expect(sanitizeWorkbookLinks({})).toEqual({});
    expect(
      sanitizeWorkbookLinks({ sheets: { empty: {}, blank: { cellData: { 0: { 0: null } } } } }),
    ).toEqual({ sheets: { empty: {}, blank: { cellData: { 0: { 0: null } } } } });
  });

  it("exports safe URLs as CSV text and unsafe targets as their visible label", () => {
    const data = workbook(linkedCell()) as unknown as Parameters<typeof workbookToCsv>[0];
    expect(workbookToCsv(data, "data")).toBe("https://example.org/\r\n");
    expect(
      workbookToCsv(workbook(linkedCell("javascript:alert(1)")) as unknown as typeof data, "data"),
    ).toBe("Example\r\n");
  });

  it("keeps unlinked words of a partly linked cell in the CSV export", () => {
    const label = "source";
    const cell: ICellData = {
      t: 1,
      p: {
        id: "cell",
        documentStyle: {},
        body: {
          dataStream: `Total 500 (\u001f${label}\u001e)\r\n`,
          paragraphs: [{ startIndex: label.length + 14, paragraphId: "paragraph" }],
          customRanges: [
            {
              rangeType: CustomRangeType.HYPERLINK,
              rangeId: "link",
              startIndex: 11,
              endIndex: 11 + label.length + 1,
              properties: { url: "https://example.org/source" },
            },
          ],
        },
      },
    };
    const data = workbook(cell) as unknown as Parameters<typeof workbookToCsv>[0];
    expect(workbookToCsv(data, "data")).toBe("Total 500 (source) (https://example.org/source)\r\n");
    // A legacy whole-cell link and a rich-text body without link ranges export the URL.
    expect(linkedCellCsvText({ v: "Example", linkUrl: "https://example.org/" })).toBe(
      "https://example.org/",
    );
    expect(
      linkedCellCsvText({
        linkUrl: "https://example.org/",
        p: { id: "p", documentStyle: {}, body: { dataStream: "Example\r\n" } },
      }),
    ).toBe("https://example.org/");
    expect(linkedCellCsvText({ v: "plain" })).toBeUndefined();
  });

  it("keeps safe links through Excel in both directions and never imports an unsafe one", () => {
    vi.stubGlobal("DOMParser", window.DOMParser);
    const data = readXlsx(writeXlsx(workbook(linkedCell())), { title: "Links" });
    // Links used to be lost in both directions; only their text was kept.
    const linked = (book: unknown) =>
      (book as IWorkbookData).sheets.sheet1?.cellData?.[0]?.[0] as ICellData;
    expect(linked(data).v).toBe("Example");
    expect(cellLinkUrls(linked(data))).toEqual(["https://example.org/"]);
    for (const target of ["https://example.org/", "javascript:alert(1)", "data:text/html,bad"]) {
      const imported = readXlsx(
        fixture({
          "xl/worksheets/data.xml": cellsXml('<c r="A1" t="inlineStr"><is><t>Label</t></is></c>')
            .replace(
              "</worksheet>",
              '<hyperlinks><hyperlink ref="A1" r:id="h1"/></hyperlinks></worksheet>',
            )
            .replace(
              "<worksheet ",
              '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ',
            ),
          "xl/worksheets/_rels/data.xml.rels": relsXml(
            `<Relationship Id="h1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${target}" TargetMode="External"/>`,
          ),
        }),
        { title: "Imported links" },
      );
      expect(linked(imported).v).toBe("Label");
      expect(cellLinkUrls(linked(imported))).toEqual(target.startsWith("https") ? [target] : []);
      if (!target.startsWith("https")) expect(JSON.stringify(imported)).not.toContain(target);
    }
  });
});
