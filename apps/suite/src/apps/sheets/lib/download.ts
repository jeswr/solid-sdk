// AUTHORED-BY Claude Opus 5.6
import { saveBlob } from "@/lib/native/save-file";
import type { Snapshot } from "./contract";

/** Hand the person a file under this name. */
export const saveFile = (name: string, parts: BlobPart[], type: string) =>
  saveBlob(new Blob(parts, { type }), name.replace(/[\\/]/g, "-"), type);

const EXCEL_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
async function excelBytes(snapshot: Snapshot) {
  const { writeXlsx } = await import("./xlsx");
  return new Uint8Array(writeXlsx(snapshot));
}
export const makeXlsx = async (snapshot: Snapshot) =>
  new Blob([await excelBytes(snapshot)], { type: EXCEL_TYPE });

export async function downloadAsExcel(title: string, snapshot: Snapshot) {
  await saveFile(`${title}.xlsx`, [await excelBytes(snapshot)], EXCEL_TYPE);
}
