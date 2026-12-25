// AUTHORED-BY Claude Opus 5.6
// What the Data and Insert menus' tools can ask of the open workbook.
import type { PivotSettings, PivotSource } from "../pivot/model";
import type { ColumnProfile } from "../pivot/suggest";
import type { Choice } from "./choices";
import type { DataName } from "./names";
import type { Separator } from "./split";
import type { StatCell } from "./stats";

export type Blocked = { status: "blocked"; reason: string };
export type ToolResult<Done extends object = object> = ({ status: "done" } & Done) | Blocked;

/** Which rows and columns to look for repeated rows in. */
export interface DuplicateRequest {
  scope: "table" | "range" | "sheet";
  header: boolean;
  /** The columns that must be the same, counted from 0. */
  columns: number[];
}
export interface SplitSource {
  /** The column's filled cells, in A1 notation. */
  range: string;
  texts: string[];
}
export interface ChoiceList {
  range: string;
  choices: Choice[];
  /** Refuse anything that is not on the list. */
  strict: boolean;
  /** These cells have a list already. */
  existing: boolean;
}
/** The pivot table that the selected cell is in. */
export interface ChosenPivot {
  sheetId: string;
  row: number;
  column: number;
  formula: string;
  /** Undefined for a formula that the panel can't have written. */
  settings: PivotSettings | undefined;
  /** The error it shows instead of a table, such as #SPILL!. */
  error: string | undefined;
}
export interface PivotData {
  source: PivotSource;
  header: boolean;
  columns: ColumnProfile[];
}

/** `lost`: formulas that were changed since the name went, and so still lack it. */
export type RestoredName = ToolResult<{ lost: number }>;

export interface DataTools {
  /** Tick boxes in the selected cells that are empty or hold true or false. */
  addCheckboxes(): ToolResult<{ cells: number }>;
  /** The selected cells' list, or one made of what the column holds. */
  choiceList(): ChoiceList | undefined;
  setChoiceList(list: Pick<ChoiceList, "choices" | "strict">): ToolResult;
  removeChoiceList(): ToolResult;
  /** How many rows repeat an earlier one. */
  countDuplicates(request: DuplicateRequest): { removed: number; remaining: number };
  removeDuplicates(request: DuplicateRequest): ToolResult<{ removed: number; remaining: number }>;
  trimSpaces(): ToolResult<{ cells: number }>;
  splitSource(): SplitSource | undefined;
  /** Filled cells beside the column that this split would replace. */
  splitReplaces(separator: Separator): number;
  splitText(separator: Separator): ToolResult<{ rows: number }>;
  /** The selected column's cells, for its statistics. */
  column():
    | {
        range: string;
        heading: string;
        cells: StatCell[];
        /** A number written as the column's own numbers are; `total` for one that adds them up. */
        format(value: number, total?: boolean): string;
        dates: boolean;
      }
    | undefined;
  /** The table around the selection, or a range typed in; undefined when there is no such range. */
  pivotData(range?: string | PivotSource): PivotData | undefined;
  /** The different things a column of the source holds, as a filter compares them, with how the
   * sheet shows each. */
  pivotValues(source: PivotSource, column: number): { value: string; shown: string }[];
  chosenPivot(): ChosenPivot | undefined;
  /** A new sheet with the table on it, in one step. */
  addPivot(settings: PivotSettings): ToolResult;
  changePivot(pivot: ChosenPivot, settings: PivotSettings): ToolResult;
  /** The workbook's names for ranges, by name. */
  names(): DataName[];
  /** The selected range, as a name's range is written. */
  selectedRange(): string;
  /** Adds a name, or changes the one with this id. */
  saveName(name: { id?: string | undefined; name: string; range: string }): ToolResult;
  /** `used`: how many formulas the name was in. */
  removeName(id: string): ToolResult<{ used: number; restore(): RestoredName }>;
  goToName(id: string): void;
}
export type { Choice, DataName, StatCell };
