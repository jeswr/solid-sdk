// AUTHORED-BY Claude Opus 5.6
/** The parts of a workbook beside its cells: names, tables, links and filters. */
import type {
  CellValueType,
  ICellData,
  ICustomRange,
  IParagraph,
  IRange,
  IWorksheetData,
} from "@univerjs/core";
import { validLink } from "../../../docs/lib/editor/logic";
import { children, fromExcelFormula, LIMITS, REL, STRICT_REL, xml } from "./common";
import type { Table } from "./table-refs";

export const NAMES = "SHEET_DEFINED_NAME_PLUGIN";
export const FILTERS = "SHEET_FILTER_PLUGIN";
/** How the engine marks a name that every sheet can use. */
const EVERY_SHEET = "AllDefaultWorkbook";

/** What an import left out, in words for the person who chose the file. */
export class LeftOut {
  private readonly items = new Map<string, number>();
  /** `count` of 0 adds nothing; no count says the thing without a number. */
  add(what: string, count = Number.NaN): void {
    if (count === 0) return;
    this.items.set(what, (this.items.get(what) ?? 0) + count);
  }
  list(): string[] {
    return [...this.items].map(([what, count]) =>
      Number.isNaN(count) ? what : `${what} (${count})`,
    );
  }
}

export function readTable(
  doc: Document,
  sheet: string,
  range: (ref: string) => IRange | undefined,
): Table | undefined {
  const root = doc.documentElement;
  const area = range(root.getAttribute("ref") ?? "");
  const name = root.getAttribute("displayName") ?? root.getAttribute("name");
  if (!area || !name) return undefined;
  return {
    name,
    sheet,
    startRow: area.startRow,
    endRow: area.endRow,
    startColumn: area.startColumn,
    endColumn: area.endColumn,
    headerRows: Number(root.getAttribute("headerRowCount") ?? 1),
    totalsRows: Number(root.getAttribute("totalsRowCount") ?? 0),
    // Line breaks and other control characters in a column's name are written as _x000a_.
    columns: children(doc, "tableColumns", "tableColumn").map((column) =>
      (column.getAttribute("name") ?? "")
        .replace(/_x([0-9a-f]{4})_/gi, (_, code: string) =>
          String.fromCharCode(Number.parseInt(code, 16)),
        )
        .toLowerCase(),
    ),
  };
}

export interface DefinedName {
  id: string;
  name: string;
  formulaOrRefString: string;
  localSheetId?: string;
}

const CELLS =
  /^(?:'(?:[^']|'')+'|[^'!"()\s,+*/&<>=-]+)!\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/i;

/** Old workbooks gather names by the thousand, and the engine keeps a list of them all. */
export const MAX_NAMES = 5000;

/** Names people gave to cells and formulas. Excel's own hidden names are left out. */
export function readNames(
  workbook: Document,
  sheetIds: readonly (string | undefined)[],
  formula: (text: string) => string,
  left: LeftOut,
): Record<string, DefinedName> {
  const names: Record<string, DefinedName> = {};
  let found = 0;
  for (const element of children(workbook, "definedNames", "definedName")) {
    const name = element.getAttribute("name") ?? "";
    const text = formula(fromExcelFormula(element.textContent.trim().replace(/^=/, "")));
    const local = element.getAttribute("localSheetId");
    const localSheetId = local === null ? EVERY_SHEET : sheetIds[Number(local)];
    if (
      !name ||
      !text ||
      !localSheetId ||
      name.startsWith("_xl") ||
      element.getAttribute("hidden") === "1" ||
      text.includes("#REF!") ||
      /\[\d+\]/.test(text)
    )
      continue;
    if (++found > MAX_NAMES) continue;
    const id = `name${found}`;
    names[id] = {
      id,
      name,
      formulaOrRefString: CELLS.test(text) ? text : `=${text}`,
      localSheetId,
    };
  }
  left.add("Defined names", Math.max(0, found - MAX_NAMES));
  return names;
}

export function namesXml(
  names: readonly DefinedName[],
  sheetOrder: readonly string[],
  excelFormula: (formula: string) => string,
): string {
  const seen = new Set<string>();
  const written = names.flatMap(({ name, formulaOrRefString, localSheetId }) => {
    const local =
      localSheetId && localSheetId !== EVERY_SHEET ? sheetOrder.indexOf(localSheetId) : undefined;
    const key = `${local ?? ""} ${String(name).toLowerCase()}`;
    // One wrong or repeated name stops Excel from opening the whole file.
    if (
      local === -1 ||
      seen.has(key) ||
      typeof formulaOrRefString !== "string" ||
      !formulaOrRefString.replace(/^=/, "").trim() ||
      !/^[\p{L}_\\][\p{L}\p{N}_.\\?]{0,254}$/u.test(name) ||
      /^(?:[a-z]{1,3}\d+|r\d*c?\d*|c\d*)$/i.test(name)
    )
      return [];
    seen.add(key);
    return [
      `<definedName name="${xml(name)}"${local === undefined ? "" : ` localSheetId="${local}"`}>${xml(excelFormula(formulaOrRefString))}</definedName>`,
    ];
  });
  return written.length ? `<definedNames>${written.join("")}</definedNames>` : "";
}

/** The engine's number for a link among its custom ranges, and for text among its cell types. */
const HYPERLINK = 0;
const TEXT: CellValueType = 1;

/** A cell whose whole text is one web or mail link. Each of its lines is a paragraph with the link. */
function linkCell(cell: ICellData, label: string, url: string): void {
  let dataStream = "";
  const paragraphs: IParagraph[] = [];
  const customRanges: ICustomRange[] = [];
  for (const line of label.split(/\r\n?|\n/)) {
    if (line) {
      const startIndex = dataStream.length;
      // The delimiters that the engine puts round a link's text.
      dataStream += `\u001f${line}\u001e`;
      customRanges.push({
        rangeType: HYPERLINK,
        rangeId: `link${customRanges.length + 1}`,
        startIndex,
        endIndex: dataStream.length - 1,
        properties: { url },
      });
    }
    paragraphs.push({
      startIndex: dataStream.length,
      paragraphId: `paragraph${paragraphs.length + 1}`,
    });
    dataStream += "\r";
  }
  cell.p = {
    id: "link",
    documentStyle: {},
    body: { dataStream: `${dataStream}\n`, paragraphs, customRanges },
  };
}

/** Links on text cells become the app's own links. Every address passes the app's link policy. */
export function readLinks(
  doc: Document,
  relationships: ReadonlyMap<string, Element>,
  sheet: Partial<IWorksheetData>,
  range: (ref: string) => IRange | undefined,
  countText: (length: number) => void,
  left: LeftOut,
): void {
  const cells = sheet.cellData as Record<number, Record<number, ICellData>>;
  // Links may cover whole columns, and there may be many of them: look at so many cells only.
  let looked = 0;
  for (const element of children(doc, "hyperlinks", "hyperlink")) {
    const id = element.getAttributeNS(REL, "id") ?? element.getAttributeNS(STRICT_REL, "id");
    const target = relationships.get(id ?? "")?.getAttribute("Target");
    const place = element.getAttribute("location");
    const area = range(element.getAttribute("ref") ?? "");
    if (!target) {
      left.add("Links to other places in the workbook", 1);
      continue;
    }
    const url = validLink(place && !target.includes("#") ? `${target}#${place}` : target);
    let linked = false;
    if (url && area)
      for (let r = area.startRow; r <= area.endRow && looked < LIMITS.cells; r++, looked++)
        for (const [c, cell] of Object.entries(cells[r] ?? {})) {
          looked++;
          if (Number(c) < area.startColumn || Number(c) > area.endColumn) continue;
          // A number or a formula has to stay one, so its link can't be kept.
          if (cell.t !== TEXT || cell.f || cell.si || !String(cell.v).trim()) continue;
          countText(2 * String(cell.v).length + url.length);
          linkCell(cell, String(cell.v), url);
          linked = true;
        }
    if (!linked) left.add("Links on numbers, or to addresses that can't be opened here", 1);
  }
}
