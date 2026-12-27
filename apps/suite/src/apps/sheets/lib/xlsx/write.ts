// AUTHORED-BY Codex GPT-6.1-Sol
import type {
  ICellData,
  IRange,
  ISheetDataValidationRule,
  IStyleData,
  IWorkbookData,
  IWorksheetData,
} from "@univerjs/core";
import { strToU8, zipSync } from "fflate";
import { drawableCharts } from "../charts/spec";
import { filledRanges } from "../data/spills";
import { cellLinkUrls, linkPlainText } from "../hyperlinks";
import type { Snapshot } from "../model/snapshot";
import { chartXml, drawingXml, type PlacedChart } from "./charts";
import {
  cellRef,
  documentXml,
  MAIN,
  PACKAGE_REL,
  REL,
  sheetNames,
  toExcelFormula,
  xml,
} from "./common";
import { type DefinedName, FILTERS, NAMES, namesXml } from "./extras";
import {
  CONDITIONAL_FORMATS,
  type ConditionalFormat,
  conditionalFormatsXml,
  rangeRef,
  VALIDATIONS,
  validationsXml,
} from "./rules";
import { renameSheetReferences } from "./sheet-refs";
import { StyleSheetWriter, writeColor } from "./styles";

interface SharedFormula {
  readonly index: number;
  readonly row: number;
  readonly column: number;
  readonly ref: string;
  readonly text: string;
}

/**
 * Univer stores a filled or copied formula once, on the first cell with an `si` id, and
 * gives the other cells only the id. Excel's shared formulas work the same way when that
 * cell is the top-left of the group, so those groups are written as shared formulas.
 * Other groups keep only their cached values.
 */
function sharedFormulas(
  cellData: NonNullable<IWorksheetData["cellData"]>,
  excelFormula: (formula: string) => string,
) {
  const groups = new Map<
    string,
    {
      masters: number;
      row: number;
      column: number;
      text?: string;
      lastRow: number;
      lastColumn: number;
      firstRow: number;
      firstColumn: number;
    }
  >();
  for (const [r, cells] of Object.entries(cellData))
    for (const [c, cell] of Object.entries(cells ?? {}) as [string, ICellData | null][]) {
      if (!cell?.si) continue;
      const row = Number(r);
      const column = Number(c);
      const group = groups.get(cell.si) ?? {
        masters: 0,
        row: -1,
        column: -1,
        firstRow: row,
        firstColumn: column,
        lastRow: row,
        lastColumn: column,
      };
      group.firstRow = Math.min(group.firstRow, row);
      group.firstColumn = Math.min(group.firstColumn, column);
      group.lastRow = Math.max(group.lastRow, row);
      group.lastColumn = Math.max(group.lastColumn, column);
      if (cell.f) {
        group.masters += 1;
        group.text = excelFormula(cell.f);
        group.row = row;
        group.column = column;
      }
      groups.set(cell.si, group);
    }
  const result = new Map<string, SharedFormula>();
  // Univer reads a group with several formula cells differently, so only a group with one
  // formula, in its top-left cell, is shared.
  for (const [id, group] of groups)
    if (
      group.masters === 1 &&
      group.text &&
      group.row === group.firstRow &&
      group.column === group.firstColumn
    )
      result.set(id, {
        index: result.size,
        row: group.row,
        column: group.column,
        ref: `${cellRef(group.row, group.column)}:${cellRef(group.lastRow, group.lastColumn)}`,
        text: group.text,
      });
  return result;
}

/** Excel's sheet view for a Univer freeze: the frozen rows and columns start at its top-left cell. */
function sheetView(freeze: IWorksheetData["freeze"] | undefined, extra: string): string {
  const ySplit = Math.max(0, freeze?.ySplit ?? 0);
  const xSplit = Math.max(0, freeze?.xSplit ?? 0);
  if (!freeze || (xSplit === 0 && ySplit === 0)) return `<sheetView${extra} workbookViewId="0"/>`;
  const top = ySplit > 0 ? Math.max(0, freeze.startRow - ySplit) : 0;
  const left = xSplit > 0 ? Math.max(0, freeze.startColumn - xSplit) : 0;
  const activePane =
    ySplit > 0 && xSplit > 0 ? "bottomRight" : ySplit > 0 ? "bottomLeft" : "topRight";
  return `<sheetView${extra} workbookViewId="0"${top || left ? ` topLeftCell="${cellRef(top, left)}"` : ""}><pane xSplit="${xSplit}" ySplit="${ySplit}" topLeftCell="${cellRef(top + ySplit, left + xSplit)}" activePane="${activePane}" state="frozen"/></sheetView>`;
}

/** The first link of each linked cell, with the relationships that hold the addresses. */
function linksXml(cells: readonly [ref: string, cell: ICellData][]) {
  const targets: string[] = [];
  const links = cells.flatMap(([ref, cell]) => {
    const url = cellLinkUrls(cell)[0];
    // Excel can't open a file with an address over 2,079 characters.
    if (!url || url.length > 2079) return [];
    targets.push(url);
    return [`<hyperlink ref="${ref}" r:id="link${targets.length}"/>`];
  });
  return {
    body: links.length ? `<hyperlinks>${links.join("")}</hyperlinks>` : "",
    relationships: targets
      .map(
        (target, index) =>
          `<Relationship Id="link${index + 1}" Type="${REL}/hyperlink" Target="${xml(target)}" TargetMode="External"/>`,
      )
      .join(""),
  };
}

/** What the engine's plugin of this name keeps in the workbook. */
function resource<T>(
  workbook: IWorkbookData,
  name: string,
  change?: (key: string, value: unknown) => unknown,
): Record<string, T> {
  const data = workbook.resources?.find((item) => item.name === name)?.data;
  try {
    return (data && JSON.parse(data, change)) || {};
  } catch {
    return {};
  }
}

/** Excel's usual column width, in characters. */
const EXCEL_COLUMN = 8.43;
const columnWidth = (pixels: number) => Math.min(255, Math.max(0, (pixels - 5) / 7));

/** A link with no colour of its own looks like one in Excel too. */
const LINK_LOOK: IStyleData = { cl: { rgb: `#${"0563c1"}` }, ul: { s: 1 } };

/**
 * What Excel needs beside a formula that fills many cells, or it shows the formula in braces and
 * never lets it grow. Such a cell points here with its `cm` attribute.
 */
const DYNAMIC_ARRAYS = `<metadata xmlns="${MAIN}" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>`;

/** Write the supported workbook subset without loading the spreadsheet engine. */
export function writeXlsx(snapshot: Snapshot): Uint8Array {
  const workbook = snapshot as unknown as IWorkbookData;
  const sheets = workbook.sheetOrder.map((id) => {
    const sheet = workbook.sheets[id];
    if (!sheet) throw new TypeError("Missing sheet data");
    return sheet;
  });
  const names = sheetNames(sheets.map((sheet) => sheet.name ?? "Sheet"));
  // A name that Excel can't have is another one in the file, so its formulas have to follow.
  const renames = new Map(
    sheets.flatMap(({ name = "Sheet" }, index): [string, string][] =>
      name === names[index] ? [] : [[name.toLowerCase(), names[index] as string]],
    ),
  );
  const renamed = (formula: string) => renameSheetReferences(formula, renames);
  const excelFormula = (formula: string) => toExcelFormula(renamed(formula));
  /** The formulas anywhere in a rule. */
  const inRules = (key: string, value: unknown) =>
    key !== "" && typeof value === "string" && value.startsWith("=") ? renamed(value) : value;
  const styles = new StyleSheetWriter();
  const parts: Record<string, Uint8Array> = {};
  const put = (name: string, body: string) => {
    parts[name] = strToU8(documentXml(body));
  };
  const styleId = (cell: ICellData) => {
    const style = (typeof cell.s === "string" ? workbook.styles?.[cell.s] : cell.s) as
      | IStyleData
      | undefined;
    if (!cell.p || style?.cl || !cellLinkUrls(cell).length) return styles.id(style);
    return styles.id({ ...style, ...LINK_LOOK });
  };
  const conditional = resource<ConditionalFormat[]>(workbook, CONDITIONAL_FORMATS, inRules);
  const validation = resource<ISheetDataValidationRule[]>(workbook, VALIDATIONS, inRules);
  const filters = resource<{ ref?: IRange }>(workbook, FILTERS);
  const chartSpecs = drawableCharts(snapshot) as PlacedChart[];
  let chartCount = 0;
  let drawingCount = 0;
  let dynamic = false;
  const filled = filledRanges(snapshot);
  const overrides: string[] = [];
  function cellXml(
    cell: ICellData,
    row: number,
    column: number,
    shared: Map<string, SharedFormula>,
    fills: IRange | undefined,
  ): string {
    const style = styleId(cell);
    const group = cell.si ? shared.get(cell.si) : undefined;
    let formula = "";
    if (fills && cell.f) {
      dynamic = true;
      formula = `<f t="array" ref="${rangeRef(fills)}">${xml(excelFormula(cell.f))}</f>`;
    } else if (group && group.row === row && group.column === column)
      formula = `<f t="shared" ref="${group.ref}" si="${group.index}">${xml(group.text)}</f>`;
    else if (group) formula = `<f t="shared" si="${group.index}"/>`;
    else if (cell.f) formula = `<f>${xml(excelFormula(cell.f))}</f>`;
    let value = cell.v;
    // Univer rich text ends with "\r\n" and separates paragraphs with "\r".
    if (cell.p?.body) value = linkPlainText(cell.p.body.dataStream).replace(/\r/g, "\n");
    let type = "";
    let body = "";
    if (value != null) {
      if (cell.t === 3 || typeof value === "boolean") {
        type = ' t="b"';
        const truthy = value === true || value === 1 || /^(?:1|true)$/i.test(String(value));
        body = `<v>${truthy ? 1 : 0}</v>`;
      } else if (typeof value === "number") {
        // Excel has no NaN or infinity; such a cell is written empty.
        if (Number.isFinite(value)) body = `<v>${value}</v>`;
      } else if (cell.t === 2 && String(value).trim() !== "" && Number.isFinite(Number(value)))
        body = `<v>${Number(value)}</v>`;
      else if (formula) {
        type = ' t="str"';
        body = `<v>${xml(String(value).slice(0, 32_767))}</v>`;
      } else {
        type = ' t="inlineStr"';
        // Excel's cell text limit.
        body = `<is><t xml:space="preserve">${xml(String(value).slice(0, 32_767))}</t></is>`;
      }
    }
    return `<c r="${cellRef(row, column)}" s="${style}"${type}${fills && cell.f ? ' cm="1"' : ""}>${formula}${body}</c>`;
  }
  // Excel can't open a workbook with no sheet on show.
  const firstShown = Math.max(
    0,
    sheets.findIndex((sheet) => sheet.hidden !== 1),
  );
  for (const [index, sheet] of sheets.entries()) {
    const id = workbook.sheetOrder[index] as string;
    const shared = sharedFormulas(sheet.cellData ?? {}, excelFormula);
    const arrays = new Map(
      (filled[workbook.sheetOrder[index] as string] ?? []).map((range) => [
        cellRef(range.startRow, range.startColumn),
        range,
      ]),
    );
    const columns = Object.entries(sheet.columnData ?? {})
      .filter(([, col]) => col.w != null || col.hd === 1)
      .map(
        ([c, col]) =>
          `<col min="${Number(c) + 1}" max="${Number(c) + 1}"${col.w == null ? ` width="${EXCEL_COLUMN}"` : ` width="${columnWidth(col.w)}" customWidth="1"`}${col.hd === 1 ? ' hidden="1"' : ""}/>`,
      )
      .join("");
    const rowIndices = new Set([
      ...Object.keys(sheet.cellData ?? {}),
      ...Object.keys(sheet.rowData ?? {}),
    ]);
    const rows = [...rowIndices]
      .sort((a, b) => Number(a) - Number(b))
      .map((r) => {
        const { h: height, hd: hiddenRow } = sheet.rowData?.[Number(r)] ?? {};
        const cells = Object.entries(sheet.cellData?.[Number(r)] ?? {})
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([c, cell]) =>
            cellXml(cell, Number(r), Number(c), shared, arrays.get(cellRef(Number(r), Number(c)))),
          )
          .join("");
        return `<row r="${Number(r) + 1}"${height == null ? "" : ` ht="${Math.min(409, (height * 72) / 96)}" customHeight="1"`}${hiddenRow === 1 ? ' hidden="1"' : ""}>${cells}</row>`;
      })
      .join("");
    const merges = (sheet.mergeData ?? [])
      .map(
        (range) =>
          `<mergeCell ref="${cellRef(range.startRow, range.startColumn)}:${cellRef(range.endRow, range.endColumn)}"/>`,
      )
      .join("");
    const view = sheetView(
      sheet.freeze,
      `${sheet.showGridlines === 0 ? ' showGridLines="0"' : ""}${firstShown > 0 && index === firstShown ? ' tabSelected="1"' : ""}`,
    );
    const tab = writeColor(sheet.tabColor);
    const usual = Number(sheet.defaultColumnWidth);
    const filter = filters[id]?.ref;
    const links = linksXml(
      Object.entries(sheet.cellData ?? {}).flatMap(([r, row]) =>
        Object.entries((row ?? {}) as Record<string, ICellData | null>).flatMap(
          ([c, cell]): [string, ICellData][] =>
            cell && (cell.p || "linkUrl" in cell) ? [[cellRef(Number(r), Number(c)), cell]] : [],
        ),
      ),
    );
    const charts = chartSpecs.flatMap((chart) => {
      const body =
        chart.sheetId === id ? chartXml(chart, snapshot, names[index] as string) : undefined;
      return body ? [{ chart, body }] : [];
    });
    let drawing = "";
    if (charts.length) {
      const number = ++drawingCount;
      drawing = `<Relationship Id="drawing" Type="${REL}/drawing" Target="../drawings/drawing${number}.xml"/>`;
      put(`xl/drawings/drawing${number}.xml`, drawingXml(charts.map(({ chart }) => chart)));
      overrides.push(
        `<Override PartName="/xl/drawings/drawing${number}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`,
      );
      const targets = charts.map(({ body }, i) => {
        const target = `chart${++chartCount}.xml`;
        put(`xl/charts/${target}`, body);
        overrides.push(
          `<Override PartName="/xl/charts/${target}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
        );
        return `<Relationship Id="rId${i + 1}" Type="${REL}/chart" Target="../charts/${target}"/>`;
      });
      put(
        `xl/drawings/_rels/drawing${number}.xml.rels`,
        `<Relationships xmlns="${PACKAGE_REL}">${targets.join("")}</Relationships>`,
      );
    }
    if (links.relationships || drawing)
      put(
        `xl/worksheets/_rels/sheet${index + 1}.xml.rels`,
        `<Relationships xmlns="${PACKAGE_REL}">${links.relationships}${drawing}</Relationships>`,
      );
    // Excel refuses a file whose parts are in another order.
    put(
      `xl/worksheets/sheet${index + 1}.xml`,
      [
        `<worksheet xmlns="${MAIN}" xmlns:r="${REL}">`,
        tab ? `<sheetPr><tabColor rgb="${tab}"/></sheetPr>` : "",
        `<sheetViews>${view}</sheetViews>`,
        usual > 0
          ? `<sheetFormatPr defaultColWidth="${columnWidth(usual)}" defaultRowHeight="15"/>`
          : "",
        columns ? `<cols>${columns}</cols>` : "",
        `<sheetData>${rows}</sheetData>`,
        filter ? `<autoFilter ref="${rangeRef(filter)}"/>` : "",
        merges ? `<mergeCells>${merges}</mergeCells>` : "",
        conditionalFormatsXml(
          conditional[id] ?? [],
          (style) => styles.dxf(style),
          (value) => writeColor(value),
        ),
        validationsXml(validation[id] ?? []),
        links.body,
        drawing ? '<drawing r:id="drawing"/>' : "",
        "</worksheet>",
      ].join(""),
    );
  }
  put("xl/styles.xml", styles.xml(MAIN, xml));
  const definedNames = namesXml(
    Object.values(resource<DefinedName>(workbook, NAMES)),
    workbook.sheetOrder,
    excelFormula,
  );
  put(
    "xl/workbook.xml",
    `<workbook xmlns="${MAIN}" xmlns:r="${REL}">${firstShown ? `<bookViews><workbookView activeTab="${firstShown}"/></bookViews>` : ""}<sheets>${names.map((name, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}"${sheets[i]?.hidden === 1 && i !== firstShown ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("")}</sheets>${definedNames}<calcPr fullCalcOnLoad="1"/></workbook>`,
  );
  put(
    "xl/_rels/workbook.xml.rels",
    `<Relationships xmlns="${PACKAGE_REL}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="styles" Type="${REL}/styles" Target="styles.xml"/>${dynamic ? `<Relationship Id="metadata" Type="${REL}/sheetMetadata" Target="metadata.xml"/>` : ""}</Relationships>`,
  );
  if (dynamic) {
    put("xl/metadata.xml", DYNAMIC_ARRAYS);
    overrides.push(
      '<Override PartName="/xl/metadata.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml"/>',
    );
  }
  put(
    "_rels/.rels",
    `<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="workbook" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  put(
    "[Content_Types].xml",
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}${overrides.join("")}</Types>`,
  );
  return zipSync(parts);
}
