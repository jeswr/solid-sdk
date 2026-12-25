// AUTHORED-BY Claude Opus 5.6
// The data tools on the spreadsheet engine. What each works out is in the modules beside this one;
// here are the engine's cells, rules and commands. Everything a person does is one undo step.
import {
  type DataValidationErrorStyle,
  type DataValidationRenderMode,
  DataValidationType,
  type ICellData,
  type ICellDataForSheetInterceptor,
  type ICommandService,
  type Injector,
  type IRange,
  type ISheetDataValidationRule,
  type IStyleData,
  IUndoRedoService,
  type Nullable,
  numfmt,
} from "@univerjs/core";
import {
  FormulaDataModel,
  IDefinedNamesService,
  IFunctionService,
  type ISetDefinedNameMutationParam,
} from "@univerjs/preset-sheets-core";
import { SheetDataValidationModel } from "@univerjs/preset-sheets-data-validation";
import type { createUniver } from "@univerjs/presets";
import { numberCells } from "../csv";
import { looksLikeHeader, type SortArea } from "../engine/sort-plan";
import type { Snapshot } from "../model/snapshot";
import { isPivot, readPivot, readSource, writePivot } from "../pivot/formula";
import { type PivotLayouts, type PlacedPivot, pivotLook } from "../pivot/function";
import { ANY_ERROR, type PivotSettings, type PivotSource } from "../pivot/model";
import { isDatePattern, type ProfileCell, profile } from "../pivot/suggest";
import { elapsed } from "../pivot/table";
import type { AxisRange } from "../refs/model";
import { indexToColumn, parseA1 } from "../refs/notation";
import { choicesFrom, runs, takesTick, tidyChoices } from "./choices";
import type { Blocked, ChosenPivot, DataTools, DuplicateRequest, RestoredName } from "./contract";
import { duplicateRows, trimmed } from "./duplicates";
import { nameProblem, nameRange } from "./names";
import { type Spills, withSpills } from "./spills";
import { findSeparator, type Separator, splitText } from "./split";

type Workbook = ReturnType<ReturnType<typeof createUniver>["univerAPI"]["createWorkbook"]>;
type Values = Record<number, Record<number, ICellData | null>>;

const CHECKBOX = "checkbox";
const LIST = "list";
const SET_VALUES = "sheet.mutation.set-range-values";
const PIVOT_SHEET = "Pivot table";
/** The engine's word for a name that every sheet can use. */
const WHOLE_WORKBOOK = "AllDefaultWorkbook";
const MOST_CELLS = 50_000;
/** The engine takes a cell with one of these for an error, also where somebody typed it. */
const ERROR =
  /^#(?:DIV\/0!|N\/A|NAME\?|NULL!|NUM!|REF!|VALUE!|SPILL!|CALC!|CYCLE!|ERROR!|GETTING_DATA)$/;
/** A value as `&""` writes it in a formula, which keeps 15 digits of a number. */
const asText = (value: ProfileCell["value"]): string =>
  typeof value === "number"
    ? String(Number(value.toPrecision(15)) || 0)
    : typeof value === "boolean"
      ? String(value).toUpperCase()
      : (value ?? "");

export interface DataToolsHost {
  container: HTMLElement;
  workbook(): Workbook;
  injector: Injector;
  commands: ICommandService;
  /** The cells that a tool covers, as sorting sees them; undefined where there are none. */
  area(scope: DuplicateRequest["scope"]): SortArea | undefined;
  /** An area's rows without its header and the totals under it. */
  rows(area: SortArea, header: boolean): SortArea;
  /** Why nothing can be changed now. */
  locked(): string | undefined;
  layouts: PivotLayouts;
}

const blocked = (reason: string) => ({ status: "blocked", reason }) as const;
const FAILED = blocked("Couldn't do that. Please try again.");
const NOTHING = blocked("Select cells with something in them first.");
const done = <T extends object>(more: T) => ({ status: "done", ...more }) as const;
const a1 = ({ startRow, endRow, startColumn, endColumn }: SortArea) => {
  const [start, end] = [
    `${indexToColumn(startColumn + 1)}${startRow + 1}`,
    `${indexToColumn(endColumn + 1)}${endRow + 1}`,
  ];
  return start === end ? start : `${start}:${end}`;
};
const parseChoices = (list: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(list);
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch {
    // Written with commas.
  }
  return list.split(",").map((each) => each.trim());
};

/** What only the engine's own wiring uses. */
interface Wiring {
  /** What to draw for a cell: with the number format of the formula that filled it, and headings. */
  drawn(
    cell: Nullable<ICellDataForSheetInterceptor>,
    sheetId: string,
    row: number,
    column: number,
  ): Nullable<ICellDataForSheetInterceptor>;
  /** A copy of the workbook with the cells that formulas filled; see `withSpills`. */
  filled(snapshot: Snapshot): Snapshot;
  dispose(): void;
}

export function dataTools(host: DataToolsHost): DataTools & Wiring {
  const { injector, commands, layouts } = host;
  const sheet = () => host.workbook().getActiveSheet();
  const place = () => ({ unitId: host.workbook().getId(), subUnitId: sheet().getSheetId() });
  const raw = () => sheet().getSheet();
  const rules = () => injector.get(SheetDataValidationModel);
  const ruleAt = (row: number, column: number): ISheetDataValidationRule | undefined => {
    const { unitId, subUnitId } = place();
    return rules().getRuleByLocation(unitId, subUnitId, row, column) ?? undefined;
  };
  /** A cell as it is kept, not as it is drawn, also where another cell's formula filled it. */
  const cellAt = (row: number, column: number, of = raw()): ICellData | undefined => {
    const own = of.getCellRaw(row, column);
    if (own && (own.f || own.si || own.p || (own.v ?? "") !== "")) return own;
    const filled = injector.get(FormulaDataModel).getArrayFormulaCellData();
    return filled[host.workbook().getId()]?.[of.getSheetId()]?.[row]?.[column] ?? undefined;
  };
  const filled = (row: number, column: number) => cellAt(row, column) !== undefined;
  const patternAt = (row: number, column: number, of = raw()) =>
    (cellAt(row, column, of)?.s as { n?: { pattern?: string } } | undefined)?.n?.pattern ??
    of.getComposedCellStyle(row, column)?.n?.pattern;
  /** A cell's value, with true and false told apart from 1 and 0. */
  const valueAt = (row: number, column: number, of = raw()): ProfileCell["value"] => {
    const cell = cellAt(row, column, of);
    if (cell?.p) return cell.p.body?.dataStream.replace(/\r\n$/, "") ?? null;
    const value = cell?.v ?? null;
    return value !== null && cell?.t === 3 ? !!Number(value) || value === true : value;
  };
  const text = (row: number, column: number) => `${valueAt(row, column) ?? ""}`;
  const selection = (): IRange | undefined => sheet().getActiveRange()?.getRange();
  const isWhole = ({ startRow, endRow }: SortArea) =>
    startRow === 0 && endRow >= raw().getMaxRows() - 1;
  const hasHeader = (area: SortArea, of = raw()) => {
    const row = (at: number) =>
      Array.from({ length: area.endColumn - area.startColumn + 1 }, (_, index) => {
        const column = area.startColumn + index;
        const cell = cellAt(at, column, of);
        return {
          text: `${valueAt(at, column, of) ?? ""}`.trim(),
          formula: !!cell?.f,
          pattern: patternAt(at, column, of),
        };
      });
    return (
      area.endRow > area.startRow && looksLikeHeader(row(area.startRow), row(area.startRow + 1))
    );
  };
  /** Several commands that one Ctrl+Z takes back. */
  const together = (work: () => boolean): boolean => {
    const undo = injector.get(IUndoRedoService);
    const group = undo.beginUndoRedoGroup(host.workbook().getId(), crypto.randomUUID(), "append");
    try {
      return work();
    } finally {
      group.dispose();
    }
  };
  const run = (id: string, params: object) =>
    commands.syncExecuteCommand(id, { ...place(), ...params }) as boolean;
  const setValues = (value: Values) => run("sheet.command.set-range-values", { value });
  /** The rows to look at below the header: the selected ones, or the table's for one cell. */
  const cellsOfColumn = (): SortArea | undefined => {
    const selected = selection();
    if (!selected) return undefined;
    const column = selected.startColumn;
    const one = selected.startRow === selected.endRow;
    const area = host.area(one ? "table" : "range");
    if (!area) return undefined;
    return { ...area, startColumn: column, endColumn: column };
  };
  const withoutHeader = (column: SortArea): { area: SortArea; heading: string } => {
    const table = host.area("table") ?? column;
    const headed = column.startRow <= table.startRow && hasHeader(table);
    return headed && column.endRow > table.startRow
      ? {
          area: { ...column, startRow: table.startRow + 1 },
          heading: text(table.startRow, column.startColumn),
        }
      : { area: column, heading: "" };
  };

  const rowsOf = (request: DuplicateRequest) => {
    const area = host.area(request.scope);
    if (!area) return undefined;
    const rows = host.rows(area, request.header);
    const values = [];
    for (let row = rows.startRow; row <= rows.endRow; row++)
      values.push(request.columns.map((column) => valueAt(row, column)));
    return { area, rows, repeats: duplicateRows(values).map((at) => rows.startRow + at) };
  };
  const splitPlan = (separator: Separator) => {
    const area = cellsOfColumn();
    if (!area) return undefined;
    const cells: { row: number; text: string }[] = [];
    for (let row = area.startRow; row <= area.endRow; row++) {
      const cell = raw().getCellRaw(row, area.startColumn);
      if (cell && !cell.f && !cell.si && (cell.p || typeof cell.v === "string"))
        cells.push({ row, text: text(row, area.startColumn) });
    }
    const by = separator === "auto" ? findSeparator(cells.map((cell) => cell.text)) : separator;
    const parts = cells
      .map((cell) => ({ row: cell.row, parts: splitText(cell.text, by) }))
      .filter((cell) => cell.parts.length > 1);
    return { area, texts: cells.map((cell) => cell.text), parts, by };
  };

  const listAt = (range: IRange) => {
    const rule = ruleAt(range.startRow, range.startColumn);
    return rule?.type === LIST && !rule.formula1?.startsWith("=") ? rule : undefined;
  };
  /** Where a list goes: the selection, but not over the heading of a whole column. */
  const listRange = (range: IRange): IRange => {
    const cells = { ...range };
    if (isWhole(range)) {
      const column = cellsOfColumn();
      if (column) cells.startRow = withoutHeader(column).area.startRow;
      cells.endRow = raw().getMaxRows() - 1;
    }
    return cells;
  };

  const pivotAt = (sheetId: string, row: number, column: number): ChosenPivot | undefined => {
    const on = host.workbook().getSheetBySheetId(sheetId)?.getSheet();
    const formula = on?.getCellRaw(row, column)?.f;
    if (!formula || !isPivot(formula)) return undefined;
    const shown = String(on?.getCellRaw(row, column)?.v ?? "");
    return {
      sheetId,
      row,
      column,
      formula,
      settings: readPivot(formula),
      error: /^#[A-Z/0]+[!?A]$/.test(shown) ? shown : undefined,
    };
  };
  /** The pivot table that covers a cell. A layout can outlive its formula. */
  const layoutAt = (sheetId: string, row: number, column: number): PlacedPivot | undefined => {
    for (const layout of layouts.values())
      if (
        layout.sheetId === sheetId &&
        row >= layout.row &&
        column >= layout.column &&
        row < layout.row + layout.rows &&
        column < layout.column + layout.columns &&
        pivotAt(sheetId, layout.row, layout.column)
      )
        return layout;
    return undefined;
  };
  const look = (sheetId: string, row: number, column: number) => {
    const layout = layouts.size ? layoutAt(sheetId, row, column) : undefined;
    return !!layout && pivotLook(layout, row, column) !== undefined;
  };
  /** A cell as it is drawn: a formula's own number format wherever its result fills, and headings. */
  const drawn: Wiring["drawn"] = (cell, sheetId, row, column) => {
    const book = host.workbook().getWorkbook();
    const result = injector.get(FormulaDataModel).getArrayFormulaCellData()[book.getUnitId()]?.[
      sheetId
    ]?.[row]?.[column];
    const format = (result?.s as IStyleData | undefined)?.n;
    const own = format && book.getStyles().getStyleByCell(cell);
    const heading = look(sheetId, row, column);
    if (!heading && (!format || own?.n)) return cell;
    return {
      ...cell,
      ...(format && !own?.n && { s: { ...own, n: format } }),
      ...(heading && {
        interceptorStyle: { ...cell?.interceptorStyle, bl: 1 },
      }),
    };
  };

  const definedNames = () =>
    Object.values(
      injector.get(IDefinedNamesService).getDefinedNameMap(host.workbook().getId()) ?? {},
    );
  const nameParams = (id: string): ISetDefinedNameMutationParam | undefined => {
    const found = definedNames().find((each) => each.id === id);
    return found && { ...found, unitId: host.workbook().getId() };
  };
  /** Formulas that used a name before it was there keep their error until told otherwise. */
  const workOutAgain = (name: string) => {
    injector.get(IFunctionService).deleteFormulaAstCacheKey(name);
    void commands.executeCommand(
      "formula.mutation.set-trigger-formula-calculation-start",
      { commands: [], forceCalculation: true },
      { onlyLocal: true },
    );
  };
  /** Every formula in the workbook, by its place. */
  const formulas = () => {
    const found = new Map<
      string,
      { key: string; sheetId: string; row: number; column: number; f: string; si?: string }
    >();
    for (const each of host.workbook().getWorkbook().getSheets())
      each.getCellMatrix().forValue((row, column, value) => {
        const cell = value as Nullable<ICellData>;
        if (!cell?.f) return;
        const sheetId = each.getSheetId();
        const key = `${sheetId} ${row} ${column}`;
        found.set(key, { key, sheetId, row, column, f: cell.f, ...(cell.si && { si: cell.si }) });
      });
    return found;
  };
  const sizes = () =>
    JSON.stringify(
      host
        .workbook()
        .getWorkbook()
        .getSheets()
        .map((each) => [each.getSheetId(), each.getRowCount(), each.getColumnCount()]),
    );
  /** The sheet and cells that a name stands for. */
  const placeOf = (range: string) => {
    try {
      const ref = parseA1(range.replace(/^=/, ""));
      const on = ref.sheet && host.workbook().getSheetByName(ref.sheet);
      return on
        ? { sheet: on, range: range.replace(/^[\s\S]*!/, "").replaceAll("$", ""), ref }
        : undefined;
    } catch {
      return undefined;
    }
  };

  // The engine ticks a box by writing 1 or 0. Keep them as true and false, as a person who counts
  // the ticks in a formula expects, and as Excel does.
  const ticks = commands.beforeCommandExecuted((command) => {
    if (command.id !== SET_VALUES) return;
    const { unitId, subUnitId, cellValue } = command.params as {
      unitId: string;
      subUnitId: string;
      cellValue?: Values;
    };
    for (const [row, cells] of Object.entries(cellValue ?? {}))
      for (const [column, cell] of Object.entries(cells))
        if (
          cell &&
          cell.t === undefined &&
          /^[01]$/.test(String(cell.v)) &&
          rules().getRuleByLocation(unitId, subUnitId, Number(row), Number(column))?.type ===
            CHECKBOX
        )
          Object.assign(cell, { v: Number(cell.v), t: 3 });
  });
  const space = (event: KeyboardEvent) => {
    if (event.key !== " " || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
      return;
    const from = event.target;
    if (!(from instanceof Element) || !host.container.contains(from)) return;
    if (from.closest("input, textarea, button, [role=button], [role=menu]")) return;
    if (host.locked() || host.workbook().isCellEditing()) return;
    const cell = host.workbook().getActiveCell();
    const range = selection();
    if (!cell || !range || ruleAt(cell.getRow(), cell.getColumn())?.type !== CHECKBOX) return;
    event.preventDefault();
    event.stopPropagation();
    const tick = valueAt(cell.getRow(), cell.getColumn()) ? 0 : 1;
    const value: Values = {};
    for (
      let row = range.startRow;
      row <= Math.min(range.endRow, range.startRow + MOST_CELLS);
      row++
    )
      for (let column = range.startColumn; column <= range.endColumn; column++)
        // One that a formula ticks stays with its formula.
        if (ruleAt(row, column)?.type === CHECKBOX && !raw().getCellRaw(row, column)?.f)
          value[row] = { ...value[row], [column]: { v: tick, t: 3, p: null } };
    if (Object.keys(value).length) setValues(value);
  };
  globalThis.document?.addEventListener("keydown", space, true);

  /** Runs `work` unless nothing can be changed now. */
  const change = <R>(work: () => R): R | Blocked => {
    const reason = host.locked();
    return reason ? blocked(reason) : work();
  };

  return {
    addCheckboxes: () =>
      change(() => {
        const selected = selection();
        if (!selected) return NOTHING;
        const area = isWhole(selected)
          ? { ...selected, endRow: sheet().getDataRange().getRange().endRow }
          : selected;
        const { startRow, endRow, startColumn, endColumn } = area;
        if ((endRow - startRow + 1) * (endColumn - startColumn + 1) > MOST_CELLS)
          return blocked("Select fewer cells.");
        const ranges: IRange[] = [];
        let cells = 0;
        for (let column = startColumn; column <= endColumn; column++) {
          const rows = [];
          for (let row = startRow; row <= endRow; row++) {
            const cell = cellAt(row, column);
            if (!cell?.f && !cell?.si && !cell?.p && takesTick(cell?.v)) rows.push(row);
          }
          cells += rows.length;
          for (const { start, end } of runs(rows))
            ranges.push({ startRow: start, endRow: end, startColumn: column, endColumn: column });
        }
        if (!cells) return blocked("These cells hold something else. Select empty cells.");
        const added = run("sheet.command.addDataValidation", {
          rule: { uid: crypto.randomUUID(), type: DataValidationType.CHECKBOX, ranges },
        });
        return added ? done({ cells }) : FAILED;
      }),
    choiceList() {
      const selected = selection();
      if (!selected) return undefined;
      const rule = listAt(selected);
      if (rule) {
        const colours = (rule.formula2 ?? "").split(",");
        return {
          range: rule.ranges.map(a1).join(", "),
          choices: parseChoices(rule.formula1 ?? "").map((value, at) => ({
            value,
            color: colours[at] ?? "",
          })),
          strict: rule.errorStyle === 1,
          existing: true,
        };
      }
      const column = cellsOfColumn();
      const area = column && withoutHeader(column).area;
      const shown = area
        ? sheet()
            .getRange(area.startRow, area.startColumn, area.endRow - area.startRow + 1, 1)
            .getDisplayValues()
        : [];
      return {
        range: a1(listRange(selected)),
        choices: choicesFrom(shown.map(([value]) => value ?? "")),
        strict: false,
        existing: false,
      };
    },
    setChoiceList: ({ choices, strict }) =>
      change(() => {
        const selected = selection();
        const kept = tidyChoices(choices);
        if (!selected) return NOTHING;
        if (!kept.length) return blocked("Add at least one choice.");
        const old = listAt(selected);
        const ranges = old?.ranges ?? [listRange(selected)];
        const rule: ISheetDataValidationRule = {
          uid: crypto.randomUUID(),
          type: DataValidationType.LIST,
          ranges,
          formula1: JSON.stringify(kept.map(({ value }) => value)),
          formula2: kept.map(({ color }) => color).join(","),
          renderMode: 2 satisfies DataValidationRenderMode.CUSTOM as DataValidationRenderMode,
          showDropDown: true,
          allowBlank: true,
          showErrorMessage: true,
          errorStyle: (strict ? 1 : 2) as DataValidationErrorStyle,
          ...(strict && { error: "Choose one of the values on the list." }),
        };
        const set = together(
          () =>
            (!old || run("sheets.command.clear-range-data-validation", { ranges })) &&
            run("sheet.command.addDataValidation", { rule }),
        );
        return set ? done({}) : FAILED;
      }),
    removeChoiceList: () =>
      change(() => {
        const selected = selection();
        const ranges = selected && listAt(selected)?.ranges;
        if (!ranges) return blocked("These cells have no drop-down.");
        return run("sheets.command.clear-range-data-validation", { ranges }) ? done({}) : FAILED;
      }),
    countDuplicates(request) {
      const found = rowsOf(request);
      if (!found) return { removed: 0, remaining: 0 };
      const all = Math.max(0, found.rows.endRow - found.rows.startRow + 1);
      return { removed: found.repeats.length, remaining: all - found.repeats.length };
    },
    removeDuplicates: (request) =>
      change(() => {
        const found = rowsOf(request);
        if (!found) return NOTHING;
        const { rows, repeats } = found;
        if (!request.columns.length) return blocked("Choose at least one column to compare.");
        const all = rows.endRow - rows.startRow + 1;
        const result = { removed: repeats.length, remaining: all - repeats.length };
        if (!repeats.length) return done(result);
        const { startRow, endRow, startColumn, endColumn } = rows;
        const data = sheet().getDataRange().getRange();
        const on = raw();
        for (let row = startRow; row <= endRow; row++)
          if (on.isRowFiltered(row))
            return blocked("Clear the filter first, so that you can see which rows go.");
        const merged = sheet()
          .getMergedRanges()
          .some((each) => {
            const range = each.getRange();
            return range.startRow <= endRow && range.endRow >= startRow;
          });
        if (merged) return blocked("Unmerge the merged cells in these rows first.");
        const beside = repeats.some((row) => {
          for (let column = 0; column <= data.endColumn; column++)
            if ((column < startColumn || column > endColumn) && filled(row, column)) return true;
          return false;
        });
        const removed = together(() => {
          if (!beside)
            // From the bottom, so that the rows above keep their numbers.
            return runs(repeats)
              .reverse()
              .every(({ start, end }) =>
                run("sheet.command.remove-row-by-range", {
                  range: {
                    startRow: start,
                    endRow: end,
                    startColumn: 0,
                    endColumn: on.getMaxColumns() - 1,
                  },
                }),
              );
          const gone = new Set(repeats);
          const order: Record<number, number> = {};
          const kept = Array.from({ length: all }, (_, at) => startRow + at).filter(
            (row) => !gone.has(row),
          );
          for (const [at, from] of [...kept, ...repeats].entries()) order[startRow + at] = from;
          const empty: Values = {};
          for (let row = startRow + kept.length; row <= endRow; row++)
            for (let column = startColumn; column <= endColumn; column++)
              empty[row] = {
                ...empty[row],
                [column]: { v: null, f: null, si: null, p: null, custom: null },
              };
          return run("sheet.command.reorder-range", { range: rows, order }) && setValues(empty);
        });
        return removed ? done(result) : FAILED;
      }),
    trimSpaces: () =>
      change(() => {
        const selected = selection();
        const one =
          selected?.startRow === selected?.endRow && selected?.startColumn === selected?.endColumn;
        const area = host.area(one ? "table" : "range");
        if (!area) return NOTHING;
        const value: Values = {};
        let cells = 0;
        for (let row = area.startRow; row <= area.endRow; row++)
          for (let column = area.startColumn; column <= area.endColumn; column++) {
            const cell = raw().getCellRaw(row, column);
            if (typeof cell?.v !== "string" || cell.f || cell.si || cell.p) continue;
            const next = trimmed(cell.v);
            if (next === cell.v) continue;
            value[row] = { ...value[row], [column]: next ? { v: next, t: 1 } : { v: null } };
            cells++;
          }
        return !cells || setValues(value) ? done({ cells }) : FAILED;
      }),
    splitSource() {
      const plan = splitPlan("auto");
      return plan?.texts.length ? { range: a1(plan.area), texts: plan.texts } : undefined;
    },
    splitReplaces(separator) {
      let cells = 0;
      const plan = splitPlan(separator);
      for (const { row, parts } of plan?.parts ?? [])
        for (let at = 1; at < parts.length; at++)
          if (filled(row, (plan?.area.startColumn as number) + at)) cells++;
      return cells;
    },
    splitText: (separator) =>
      change(() => {
        const plan = splitPlan(separator);
        if (!plan) return NOTHING;
        if (!plan.parts.length) return blocked("That separator isn't in these cells.");
        const { startColumn } = plan.area;
        const wide = startColumn + Math.max(...plan.parts.map(({ parts }) => parts.length));
        const value: Values = {};
        for (let column = startColumn; column < wide; column++) {
          const rows = plan.parts.filter(({ parts }) => column - startColumn < parts.length);
          const cells = numberCells(
            rows.map(({ parts }) => parts[column - startColumn] as string),
            plan.by,
          );
          for (const [at, { row }] of rows.entries()) {
            const cell = cells[at] as (typeof cells)[number];
            value[row] = {
              ...value[row],
              [column]: { f: null, si: null, p: null, ...(cell.v === "" ? { v: null } : cell) },
            };
          }
        }
        const columns = raw().getMaxColumns();
        const split = together(
          () =>
            (wide <= columns ||
              run("sheet.command.insert-col-by-range", {
                range: {
                  startRow: 0,
                  endRow: raw().getMaxRows() - 1,
                  startColumn: columns,
                  endColumn: wide - 1,
                },
                direction: 1,
              })) &&
            setValues(value),
        );
        return split ? done({ rows: plan.parts.length }) : FAILED;
      }),
    column() {
      const column = cellsOfColumn();
      if (!column) return undefined;
      const { area, heading } = withoutHeader(column);
      const { startRow, endRow, startColumn } = area;
      const shown = sheet()
        .getRange(startRow, startColumn, endRow - startRow + 1, 1)
        .getDisplayValues();
      const cells = shown.map(([text], at) => ({
        value: valueAt(startRow + at, startColumn),
        shown: text ?? "",
        pattern: patternAt(startRow + at, startColumn),
      }));
      const pattern = cells.find(({ value }) => typeof value === "number")?.pattern;
      return {
        range: a1(area),
        heading,
        cells,
        dates: isDatePattern(pattern),
        format: (value, total) =>
          pattern && pattern !== "General"
            ? numfmt.format(total ? elapsed(pattern) : pattern, value, { throws: false })
            : value.toLocaleString("en-GB", { maximumFractionDigits: 2 }),
      };
    },
    pivotData(range) {
      const active = sheet().getSheetName();
      let source: PivotSource;
      if (range === undefined) {
        const area = host.area("table");
        if (!area) return undefined;
        const { endRow } = host.rows(area, hasHeader(area));
        source = { ...area, endRow, sheet: active };
      } else {
        const read = typeof range === "string" ? readSource(range, active) : range;
        if (!read) return undefined;
        source = read;
      }
      const on = host.workbook().getSheetByName(source.sheet)?.getSheet();
      if (!on || source.endRow <= source.startRow) return undefined;
      const { startRow } = source;
      const endRow = Math.min(source.endRow, on.getMaxRows() - 1);
      let { startColumn, endColumn } = source;
      endColumn = Math.min(endColumn, on.getMaxColumns() - 1);
      if (typeof range === "object") {
        // The formula names only the columns it uses; the table goes on beside them.
        const headed = (column: number) => (valueAt(startRow, column, on) ?? "") !== "";
        while (startColumn > 0 && headed(startColumn - 1)) startColumn--;
        while (endColumn < on.getMaxColumns() - 1 && headed(endColumn + 1)) endColumn++;
      }
      const area = { ...source, startColumn, endColumn, endRow };
      const header = hasHeader(area, on);
      return {
        source: area,
        header,
        columns: Array.from({ length: endColumn - startColumn + 1 }, (_, at) => {
          const column = startColumn + at;
          const cells: ProfileCell[] = [];
          const last = Math.min(endRow, startRow + 1000);
          for (let row = startRow + Number(header); row <= last; row++)
            cells.push({ value: valueAt(row, column, on), pattern: patternAt(row, column, on) });
          return profile(
            column,
            indexToColumn(column + 1),
            header ? `${valueAt(startRow, column, on) ?? ""}`.trim() : "",
            cells,
          );
        }),
      };
    },
    pivotValues(source, column) {
      const on = host.workbook().getSheetByName(source.sheet);
      if (!on) return [];
      const found = new Map<string, { value: string; shown: string }>();
      const { startRow, endRow } = source;
      const shown = on.getRange(startRow, column, endRow - startRow + 1, 1).getDisplayValues();
      for (const [at, [text]] of shown.entries()) {
        const value = valueAt(startRow + at, column, on.getSheet());
        const error = typeof value === "string" && ERROR.test(value);
        const key = error ? ANY_ERROR : asText(value);
        // Text that differs in capitals only is one group of the table, so it is one value here.
        const same = key.toLowerCase();
        if (!found.has(same))
          found.set(same, { value: key, shown: error ? "Errors" : (text ?? "") });
      }
      return [...found.values()];
    },
    chosenPivot() {
      const cell = host.workbook().getActiveCell();
      if (!cell) return undefined;
      const { subUnitId } = place();
      const layout = layoutAt(subUnitId, cell.getRow(), cell.getColumn());
      return pivotAt(subUnitId, layout?.row ?? cell.getRow(), layout?.column ?? cell.getColumn());
    },
    addPivot: (settings) =>
      change(() => {
        const id = crypto.randomUUID();
        const { startRow, endRow } = settings.source;
        const added = run("sheet.command.insert-sheet", {
          sheet: {
            id,
            name: PIVOT_SHEET,
            // Room for a group for each row of the source, and to grow.
            rowCount: Math.max(1000, 2 * (endRow - startRow) + 100),
            columnCount: 100,
            cellData: { 0: { 0: { f: writePivot(settings) } } },
            columnData: Object.fromEntries(
              Array.from({ length: 12 }, (_, at) => [
                at,
                { w: at < settings.rows.length ? 150 : 110 },
              ]),
            ),
          },
        });
        if (!added) return FAILED;
        host.workbook().setActiveSheet(id);
        sheet().setActiveRange(sheet().getRange(0, 0));
        return done({});
      }),
    changePivot: ({ sheetId, row, column }, settings: PivotSettings) =>
      change(() =>
        run("sheet.command.set-range-values", {
          subUnitId: sheetId,
          value: { [row]: { [column]: { f: writePivot(settings), v: null, si: null, p: null } } },
        })
          ? done({})
          : FAILED,
      ),
    names: () =>
      definedNames()
        .filter(({ hidden }) => !hidden)
        .map(({ id, name, formulaOrRefString }) => ({
          id,
          name,
          range: formulaOrRefString.replace(/^=/, ""),
          place: placeOf(formulaOrRefString) !== undefined,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    selectedRange() {
      const range = selection();
      const name = sheet().getSheetName();
      return nameRange(range ? a1(range) : "A1", name) as string;
    },
    saveName: ({ id, name: typed, range }) =>
      change(() => {
        const name = typed.trim();
        const old = id === undefined ? undefined : nameParams(id);
        const problem = nameProblem(
          name,
          definedNames().flatMap((each) => (each.id === id ? [] : [each.name])),
        );
        if (problem) return blocked(problem);
        // A name for a sum or a number keeps what it stands for.
        const kept = old?.formulaOrRefString.replace(/^=/, "") === range.trim() ? range.trim() : "";
        const cells = kept || nameRange(range, sheet().getSheetName());
        if (!cells) return blocked("Enter a range, such as A2:A20.");
        if (!kept && !placeOf(cells)) return blocked("There is no sheet with that name.");
        const params = {
          comment: "",
          localSheetId: WHOLE_WORKBOOK,
          ...old,
          id: id ?? crypto.randomUUID(),
          name,
          formulaOrRefString: cells,
        };
        const saved = run(
          old ? "sheet.command.set-defined-name" : "sheet.command.insert-defined-name",
          params,
        );
        if (saved && !old) workOutAgain(name);
        return saved ? done({}) : FAILED;
      }),
    removeName: (id) =>
      change(() => {
        const params = nameParams(id);
        const before = formulas();
        const size = sizes();
        if (!params || !run("sheet.command.remove-defined-name", params)) return FAILED;
        const undo = injector.get(IUndoRedoService);
        const step = undo.pitchTopUndoElement();
        const after = formulas();
        const used = [...before.values()].filter(({ key, f }) => after.get(key)?.f !== f);
        const restore = (): RestoredName =>
          change(() => {
            if (step && undo.pitchTopUndoElement() === step)
              return commands.syncExecuteCommand("univer.command.undo")
                ? done({ lost: 0 })
                : FAILED;
            const { name } = params;
            const problem = nameProblem(
              name,
              definedNames().map((each) => each.name),
            );
            if (problem) return blocked(problem);
            if (sizes() !== size)
              return blocked(
                "Rows or columns have changed since. Press Ctrl+Z until the name is back.",
              );
            const now = formulas();
            const left = used.filter(({ key }) => now.get(key)?.f === after.get(key)?.f);
            const restored = together(
              () =>
                run("sheet.command.insert-defined-name", params) &&
                left.every(({ sheetId, row, column, f, si }) =>
                  run("sheet.command.set-range-values", {
                    subUnitId: sheetId,
                    value: { [row]: { [column]: { f, si: si ?? null, v: null } } },
                  }),
                ),
            );
            if (!restored) return FAILED;
            workOutAgain(name);
            return done({ lost: used.length - left.length });
          });
        return done({ used: used.length, restore });
      }),
    goToName(id) {
      const found = placeOf(nameParams(id)?.formulaOrRefString ?? "");
      if (!found) return;
      host.workbook().setActiveSheet(found.sheet.getSheetId());
      found.sheet.setActiveRange(found.sheet.getRange(found.range));
      found.sheet.scrollToCell(
        Math.max(0, ((found.ref.rows as AxisRange | null)?.start.index ?? 1) - 3),
        Math.max(0, ((found.ref.columns as AxisRange | null)?.start.index ?? 1) - 2),
      );
    },
    drawn,
    filled(snapshot) {
      const model = injector.get(FormulaDataModel);
      const unit = host.workbook().getId();
      return withSpills(
        snapshot,
        {
          cells: (model.getArrayFormulaCellData()[unit] ?? {}) as Spills["cells"],
          ranges: (model.getArrayFormulaRange()[unit] ?? {}) as Spills["ranges"],
        },
        (...cell) => (look(...cell) ? { bl: 1 } : undefined),
      );
    },
    dispose() {
      ticks.dispose();
      globalThis.document?.removeEventListener("keydown", space, true);
    },
  };
}
