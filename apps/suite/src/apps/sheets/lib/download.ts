// AUTHORED-BY Claude Opus 5.6
import { saveBlob } from "@/lib/native/save-file";
import type { Snapshot } from "./contract";

/** Hand the person a file under this name. */
export const saveFile = (name: string, parts: BlobPart[], type: string) =>
  saveBlob(new Blob(parts, { type }), name.replace(/[\\/]/g, "-"), type);

export async function downloadAsExcel(title: string, snapshot: Snapshot) {
  const { writeXlsx } = await import("./xlsx");
  await saveFile(
    `${title}.xlsx`,
    [new Uint8Array(writeXlsx(snapshot))],
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
}
