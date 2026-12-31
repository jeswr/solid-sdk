// AUTHORED-BY GPT-6.3 Astra
import type { ICellData, IWorkbookData } from "@univerjs/core";
import { applyUpdate, Doc, type Item } from "yjs";
import { z } from "zod";
import type { Snapshot } from "../contract";
import { indexToColumn } from "../refs/notation";
import { axes, axisIndex, cells, sheetStates } from "./model";

/** Keep formulae as written and links as text. Nothing recovered runs in the copy. */
function words(cell: ICellData | undefined) {
  const text = cell?.p?.body?.dataStream;
  if (cell?.f) return cell.f;
  if (typeof text === "string") return text.replace(/\r?\n$/, "");
  return String(cell?.v ?? "");
}

/** A Y.Map can retain just one winner. Keep the identity and original
 * address of each refused entry before a different tab can replace it. */
export const refusedCells = z.array(
  z.strictObject({
    client: z.number().int().nonnegative(),
    clock: z.number().int().nonnegative(),
    sheet: z.string(),
    key: z.string(),
    row: z.tuple([z.string(), z.string(), z.string()]),
  }),
);
export type RefusedCells = z.infer<typeof refusedCells>;

export function localCells(local: Doc, layout?: Snapshot, received?: Map<number, number>) {
  const entries: RefusedCells = [];
  const book = layout as unknown as IWorkbookData | undefined;
  let number = 0;
  for (const [id, state] of sheetStates(local)) {
    number++;
    const name = book?.sheets[id]?.name ?? `Sheet ${number}`;
    const { rowIds, colIds } = axes(state);
    const table = cells(state);
    for (const [key, cell] of table) {
      // Each live map key points to the item that set it. A value can be
      // absent from today's grid simply because somebody replaced it.
      const { client, clock } = (table._map.get(key) as Item).id;
      if ((received?.get(client) ?? 0) > clock) continue;
      const [r, c] = key.split("|") as [string, string];
      const row = axisIndex(rowIds).get(r);
      const column = axisIndex(colIds).get(c);
      const value = words(cell);
      if (row === undefined || column === undefined || !value) continue;
      entries.push({
        client,
        clock,
        sheet: id,
        key,
        row: [name, `${indexToColumn(column + 1)}${row + 1}`, value],
      });
    }
  }
  return entries;
}

/** Match the two versions by stable row and column, even after a move or deletion. */
export function deviceRows(
  local: Doc,
  merged?: Doc,
  layout?: Snapshot,
  received?: Map<number, number>,
  refused: RefusedCells = [],
) {
  const current = new Map<string, ReturnType<typeof axes>>();
  const rows: string[][] = [];
  const seen = new Set<string>();
  for (const { client, clock, sheet, key, row } of [
    ...refused,
    ...localCells(local, layout, received),
  ]) {
    const entry = `${client}:${clock}`;
    if (seen.has(entry) || (received?.get(client) ?? 0) > clock) continue;
    seen.add(entry);
    const shown = merged && sheetStates(merged).get(sheet);
    if (shown) {
      const position = current.get(sheet) ?? axes(shown);
      current.set(sheet, position);
      const [r, c] = key.split("|") as [string, string];
      if (
        axisIndex(position.rowIds).has(r) &&
        axisIndex(position.colIds).has(c) &&
        words(cells(shown).get(key)) === row[2]
      )
        continue;
    }
    rows.push(row);
  }
  return rows;
}

/** Read only when keeping a copy. A live owner edit can arrive after the viewer opened. */
export function differingRows(
  state: Uint8Array,
  merged: Doc,
  layout: Snapshot,
  received: Map<number, number>,
  refused?: RefusedCells,
) {
  const local = new Doc();
  try {
    applyUpdate(local, state);
    return deviceRows(local, merged, layout, received, refused);
  } finally {
    local.destroy();
  }
}

export function recoverySheet(id: string, rows: string[][], snapshot: Snapshot) {
  const book = snapshot as unknown as IWorkbookData;
  const names = new Set(Object.values(book.sheets).map((sheet) => sheet.name?.toLowerCase()));
  let name = "On this device";
  for (let i = 2; names.has(name.toLowerCase()); i++) name = `On this device ${i}`;
  const cellData = Object.fromEntries(
    [["Sheet", "Cell", "On this device"], ...rows].map((row, index) => [
      index,
      Object.fromEntries(row.map((v, i) => [i, { v, t: 1 }])),
    ]),
  );
  const sheet = {
    id,
    name,
    cellData,
    rowCount: rows.length + 1,
    columnCount: 3,
    columnData: { 0: { w: 96 }, 1: { w: 60 }, 2: { w: 360 } },
  };
  return {
    ...snapshot,
    sheetOrder: [id, ...book.sheetOrder],
    sheets: { ...book.sheets, [id]: sheet },
  } as unknown as Snapshot;
}
