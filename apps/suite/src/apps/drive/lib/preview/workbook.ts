// AUTHORED-BY Claude Opus 5.6
/**
 * A read-only look at a Sheets workbook in somebody else's pod, whose folder lists nothing but
 * internal files. Sheets opens the workbook itself; this is for an address that Sheets refuses.
 */
import { deserializeSnapshot, parseWorkbook, workbookLayout } from "@/apps/sheets/lib/model";
import type { DriveClient } from "../client/client";

const INDEX_LIMIT = 1024 * 1024;
const SNAPSHOT_LIMIT = 8 * 1024 * 1024;
const MAX_ROWS = 200;
const MAX_COLUMNS = 26;

export interface WorkbookTable {
  name: string;
  /** Stored values as text; every row has the same number of cells. */
  rows: string[][];
  truncated: boolean;
}

/** Whether an address has the layout Sheets gives a workbook: a folder directly in `sheets/`. */
export function isWorkbookAddress(url: string): boolean {
  return /\/sheets\/[^/]+\/$/.test(new URL(url).pathname);
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** Positions of a snapshot's sparse rows or cells, in order. */
const positions = (sparse: Record<string, unknown>): number[] =>
  Object.keys(sparse)
    .filter((key) => /^\d+$/.test(key))
    .map(Number)
    .sort((a, b) => a - b);

function table(sheet: Record<string, unknown>): WorkbookTable {
  const cells = record(sheet.cellData);
  const height = (positions(cells).at(-1) ?? -1) + 1;
  const width = positions(cells).reduce(
    (widest, row) => Math.max(widest, (positions(record(cells[row])).at(-1) ?? -1) + 1),
    0,
  );
  const columns = Math.min(width, MAX_COLUMNS);
  return {
    name: typeof sheet.name === "string" && sheet.name.trim() ? sheet.name : "Sheet",
    rows: Array.from({ length: Math.min(height, MAX_ROWS) }, (_, row) =>
      Array.from({ length: columns }, (_, column) => {
        const { v } = record(record(cells[row])[column]);
        return typeof v === "string" || typeof v === "number" || typeof v === "boolean"
          ? String(v)
          : "";
      }),
    ),
    truncated: height > MAX_ROWS || width > MAX_COLUMNS,
  };
}

/** The workbook's title. Rejects when the folder doesn't hold a workbook, or it can't be read. */
export async function readWorkbookTitle(
  client: Pick<DriveClient, "read">,
  container: string,
): Promise<string> {
  const index = await client.read(workbookLayout(container).index, { limit: INDEX_LIMIT });
  return (await parseWorkbook(container, await index.text())).title;
}

/** The workbook's title and sheets. Rejects when the folder doesn't hold a readable workbook. */
export async function readWorkbook(
  client: Pick<DriveClient, "read">,
  container: string,
): Promise<{ title: string; tables: WorkbookTable[] }> {
  const title = await readWorkbookTitle(client, container);
  const body = await client.read(workbookLayout(container).snapshot, { limit: SNAPSHOT_LIMIT });
  const snapshot = deserializeSnapshot(await body.text());
  const sheets = record(snapshot.sheets);
  const order = Array.isArray(snapshot.sheetOrder) ? snapshot.sheetOrder : Object.keys(sheets);
  return {
    title,
    tables: order.map((id) => table(record(sheets[String(id)]))),
  };
}
