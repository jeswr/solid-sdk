// AUTHORED-BY GPT-6.3 Astra
import type { ICellData, IWorkbookData } from "@univerjs/core";
import { applyUpdate, createDeleteSet, createSnapshot, Doc, typeMapGetSnapshot } from "yjs";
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

/** Match the two versions by stable row and column, even after a move or deletion. */
export function deviceRows(
  local: Doc,
  merged?: Doc,
  layout?: Snapshot,
  received?: Map<number, number>,
) {
  // A value can be absent from the grid simply because somebody replaced it.
  // Compare the actual Y.Map entry against the log's clocks, before comparing text.
  const sent = received && createSnapshot(createDeleteSet(), received);
  const rows: string[][] = [];
  const book = layout as unknown as IWorkbookData | undefined;
  let number = 0;
  for (const [id, state] of sheetStates(local)) {
    number++;
    const name = book?.sheets[id]?.name ?? `Sheet ${number}`;
    const { rowIds, colIds } = axes(state);
    const shown = merged && sheetStates(merged).get(id);
    const current = shown && axes(shown);
    for (const [key, cell] of cells(state)) {
      if (sent && typeMapGetSnapshot(cells(state), key, sent) === cell) continue;
      const [r, c] = key.split("|") as [string, string];
      const row = axisIndex(rowIds).get(r);
      const column = axisIndex(colIds).get(c);
      const value = words(cell);
      if (row === undefined || column === undefined || !value) continue;
      if (
        shown &&
        current &&
        axisIndex(current.rowIds).has(r) &&
        axisIndex(current.colIds).has(c) &&
        words(cells(shown).get(key)) === value
      )
        continue;
      rows.push([name, `${indexToColumn(column + 1)}${row + 1}`, value]);
    }
  }
  return rows;
}

/** Read only when keeping a copy. A live owner edit can arrive after the viewer opened. */
export function differingRows(
  state: Uint8Array,
  merged: Doc,
  layout: Snapshot,
  received: Map<number, number>,
) {
  const local = new Doc();
  try {
    applyUpdate(local, state);
    return deviceRows(local, merged, layout, received);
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
