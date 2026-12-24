// AUTHORED-BY Codex GPT-6.1-Sol

import type { SheetDescriptor } from "@jeswr/solid-sheets";
import type { IWorkbookData } from "@univerjs/core";
import { assertSnapshot, csvToGrid, inferDescriptor, type Snapshot } from "../model";
import { pause } from "../pause";
import { csvToWorkbook, loadWorkbook, workbookToCsv } from "../univer-spike";

/** A new sheet's grid is at least this big, so a blank or small CSV import has room to grow. */
export const MIN_ROWS = 1000;
export const MIN_COLUMNS = 26;

export function freshSnapshot(title: string, snapshot?: Snapshot): Snapshot {
  const value = (snapshot ??
    loadWorkbook(
      csvToWorkbook("new", title, [{ id: "sheet1", name: "Sheet1", csv: "" }]),
    )) as unknown as IWorkbookData;
  const sheets: IWorkbookData["sheets"] = {};
  for (const [id, sheet] of Object.entries(value.sheets)) {
    sheets[id] = {
      ...sheet,
      rowCount: Math.max(sheet.rowCount ?? 0, MIN_ROWS),
      columnCount: Math.max(sheet.columnCount ?? 0, MIN_COLUMNS),
    };
  }
  const result: IWorkbookData = { ...value, sheets, id: crypto.randomUUID(), name: title };
  return result as unknown as Snapshot;
}

/** The page answers keys between the steps, which take a while for a long sheet. */
export async function project(snapshot: Snapshot) {
  await pause();
  assertSnapshot(snapshot);
  const workbook = snapshot as unknown as IWorkbookData;
  const sheets: ProjectedSheet[] = [];
  for (const [i, id] of workbook.sheetOrder.entries()) {
    await pause();
    // workbookToCsv validates the referenced sheet. A blank sheet still needs a
    // CSV header for the model's descriptor (one unnamed, empty text column).
    const csv = workbookToCsv(workbook, id) || '""\r\n';
    const name = workbook.sheets[id]?.name ?? id;
    await pause();
    sheets.push({ number: i + 1, name, csv, descriptor: inferDescriptor(name, csvToGrid(csv)) });
  }
  await pause();
  return sheets;
}

export interface ProjectedSheet {
  number: number;
  name: string;
  csv: string;
  descriptor: SheetDescriptor;
}
