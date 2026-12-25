// AUTHORED-BY Claude Opus 5.6
/** What a screen reader says about the cells, which are drawn on a canvas it cannot read. */
import { indexToColumn } from "../refs/notation";

/** Rows and columns count from 0. */
export interface SpokenArea {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}
export interface SpokenCell {
  /** One cell, or all the cells merged into it. */
  area: SpokenArea;
  /** As the grid shows it. */
  value: string;
  formula: boolean;
  comment: boolean;
}
export interface SpokenSelection {
  sheet: { id: string; name: string; rows: number; columns: number };
  cell: SpokenCell;
  /** The selected cells the active cell is in. */
  range: SpokenArea;
  /** Other selections, made with Ctrl held. */
  others: number;
  /** The total, when every filled cell holds a number. */
  sum?: number | undefined;
}

/** More than this is not worth listening to; opening the cell reads the rest. */
const LONGEST = 500;
const BLANK = "blank";

export const sameArea = (a: SpokenArea, b: SpokenArea) =>
  a.startRow === b.startRow &&
  a.endRow === b.endRow &&
  a.startColumn === b.startColumn &&
  a.endColumn === b.endColumn;

const column = (index: number) => indexToColumn(index + 1);
const ends = ({ startRow, endRow, startColumn, endColumn }: SpokenArea) => {
  const first = `${column(startColumn)}${startRow + 1}`;
  const last = `${column(endColumn)}${endRow + 1}`;
  return first === last ? first : `${first} to ${last}`;
};

export function valueText(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text === "") return BLANK;
  return text.length > LONGEST ? `${text.slice(0, LONGEST)}, and more` : text;
}

/** "1,200, B4, has formula". The value comes first: it is what most moves are for. */
export function cellText({ area, value, formula, comment }: SpokenCell): string {
  const merged = area.startRow !== area.endRow || area.startColumn !== area.endColumn;
  return [
    valueText(value),
    ends(area),
    ...(merged ? ["merged"] : []),
    ...(formula ? ["has formula"] : []),
    ...(comment ? ["has comment"] : []),
  ].join(", ");
}

const numbers = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 10 });

/** "B2 to D9 selected, 24 cells, sum 310". */
export function rangeText({ sheet, range, others, sum }: SpokenSelection): string {
  const rows = range.endRow - range.startRow + 1;
  const columns = range.endColumn - range.startColumn + 1;
  const plural = (name: string, from: string | number, to: string | number) =>
    from === to ? `${name} ${from}` : `${name}s ${from} to ${to}`;
  const count = rows * columns;
  const everyRow = rows >= sheet.rows;
  const everyColumn = columns >= sheet.columns;
  const what =
    everyRow && everyColumn
      ? "All cells"
      : everyRow
        ? plural("Column", column(range.startColumn), column(range.endColumn))
        : everyColumn
          ? plural("Row", range.startRow + 1, range.endRow + 1)
          : ends(range);
  return [
    `${what} selected`,
    ...(everyRow || everyColumn
      ? []
      : [`${numbers.format(count)} ${count === 1 ? "cell" : "cells"}`]),
    ...(sum === undefined ? [] : [`sum ${numbers.format(sum)}`]),
    ...(others === 0 ? [] : [`and ${others} more ${others === 1 ? "selection" : "selections"}`]),
  ].join(", ");
}

const single = ({ range, cell, others }: SpokenSelection) =>
  others === 0 && sameArea(range, cell.area);

/** What the selection is, for someone who has just come to it. */
export const selectionText = (now: SpokenSelection): string =>
  single(now) ? cellText(now.cell) : `${rangeText(now)}. ${cellText(now.cell)}`;

/** What to say after something happened, or undefined when nothing here changed. */
export function changeText(
  before: SpokenSelection | undefined,
  now: SpokenSelection,
): string | undefined {
  if (before?.sheet.id !== now.sheet.id) return `${now.sheet.name}. ${selectionText(now)}`;
  const moved = !sameArea(before.cell.area, now.cell.area);
  const grown = !sameArea(before.range, now.range) || before.others !== now.others;
  if (grown && !single(now)) return rangeText(now);
  // Enter and Tab walk through a selection that stays as it is.
  if (moved || grown) return cellText(now.cell);
  if (before.cell.value !== now.cell.value) return valueText(now.cell.value);
  return undefined;
}

/** A column's or row's own heading: "Price, B1". */
export function headingText(
  axis: "column" | "row",
  heading: SpokenCell | undefined,
  index: number,
): string {
  if (heading) return cellText(heading);
  return axis === "column"
    ? `Column ${column(index)} has no heading`
    : `Row ${index + 1} has no heading`;
}

/** The text a cell opens with for editing: what is in it, not what it shows. */
export const editingText = (content: string) => `Editing ${valueText(content)}`;

export const LEAVE = "Press Tab to leave the grid";

/** A live region is silent when its text stays the same, so the same words get a new ending. */
export const respoken = (previous: string | null, text: string) =>
  text && previous === text ? `${text}\u00a0` : text;
