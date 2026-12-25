// AUTHORED-BY Claude Opus 5.6
/**
 * What one screen tells the others about itself, and how to read what they tell. The words come
 * from other people's browsers: anything that is not a name and a place on a sheet is left out.
 */
import type { Axes } from "../collaboration/model";
import { indexToColumn, parseA1 } from "../refs/notation";

/** The corners of a selection by the lasting names of their rows and columns. */
export interface Place {
  sheet: string;
  rows: [string, string];
  columns: [string, string];
}
export interface Self {
  user: { webId: string; name: string };
  editing: boolean;
  at?: Place;
}
export interface Peer {
  /** Tells apart two windows of one person. */
  client: number;
  webId: string;
  name: string;
  editing: boolean;
  at?: Place;
}
/** Rows and columns count from 0; the last is included. */
export interface Cells {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}
type AxesOf = (sheet: string) => Axes | undefined;

/** More windows than anybody could tell apart on one sheet. */
const MOST = 50;
const MAX_NAME = 80;

const text = (value: unknown, longest: number) =>
  typeof value === "string" && value.trim() && value.length <= longest ? value : undefined;
const pair = (value: unknown): [string, string] | undefined => {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const [first, last] = value.map((id) => text(id, 64));
  return first && last ? [first, last] : undefined;
};
function place(value: unknown): Place | undefined {
  const { sheet, rows, columns } = Object(value) as Record<string, unknown>;
  const at = { sheet: text(sheet, 200), rows: pair(rows), columns: pair(columns) };
  return at.sheet && at.rows && at.columns ? (at as Place) : undefined;
}

export function peers(states: ReadonlyMap<number, Record<string, unknown>>, self: number): Peer[] {
  const found: Peer[] = [];
  for (const [client, state] of states) {
    if (client === self || found.length === MOST) continue;
    const { user, editing, at } = Object(state) as Record<string, unknown>;
    const { webId, name } = Object(user) as Record<string, unknown>;
    const id = text(webId, 2048);
    if (!id || !/^https?:\/\//.test(id) || typeof name !== "string" || !name.trim()) continue;
    const where = place(at);
    found.push({
      client,
      webId: id,
      name: name.trim().slice(0, MAX_NAME),
      editing: editing === true,
      ...(where && { at: where }),
    });
  }
  return found;
}

/** Name the cells of a selection, or undefined where they have no lasting names. */
export function placeOf(sheet: string, range: string, axesOf: AxesOf): Place | undefined {
  const axes = axesOf(sheet);
  if (!axes) return undefined;
  const { rows, columns } = parseA1(range);
  // A whole column names no rows, and a whole row no columns.
  const ends = (ids: string[], span: typeof rows): [string, string] | undefined => {
    const first = ids[(span?.start.index ?? 1) - 1];
    const last = ids[Math.min(span?.end.index ?? ids.length, ids.length) - 1];
    return first !== undefined && last !== undefined ? [first, last] : undefined;
  };
  const at = { rows: ends(axes.rowIds, rows), columns: ends(axes.colIds, columns) };
  return at.rows && at.columns ? { sheet, rows: at.rows, columns: at.columns } : undefined;
}

/** Where those cells are now. Undefined once their rows or columns are gone. */
export function cellsOf(at: Place, axesOf: AxesOf): Cells | undefined {
  const axes = axesOf(at.sheet);
  if (!axes) return undefined;
  const span = (ids: string[], names: [string, string]): [number, number] | undefined => {
    const found = names.map((id) => ids.indexOf(id)).filter((index) => index >= 0);
    return found.length ? [Math.min(...found), Math.max(...found)] : undefined;
  };
  const rows = span(axes.rowIds, at.rows);
  const columns = span(axes.colIds, at.columns);
  if (!rows || !columns) return undefined;
  return { startRow: rows[0], endRow: rows[1], startColumn: columns[0], endColumn: columns[1] };
}

export function a1({ startRow, endRow, startColumn, endColumn }: Cells): string {
  const first = `${indexToColumn(startColumn + 1)}${startRow + 1}`;
  const last = `${indexToColumn(endColumn + 1)}${endRow + 1}`;
  return first === last ? first : `${first}:${last}`;
}
