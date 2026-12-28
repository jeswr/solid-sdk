// AUTHORED-BY Claude Opus 5.6
import { leavesFolder, type ThreadRow } from "../lib/client";
import { PLACES, type Place } from "../lib/model";

/** What a change does to a conversation, shown before it is saved. */
export type PatchFields = Partial<ThreadRow> & {
  place?: Place | undefined;
  /** Deleted for good from this place; what it has elsewhere stays. */
  deleted?: Place;
};
export interface Change {
  thread: string;
  fields: PatchFields;
  /** By how much the folders' unread counts change. */
  counts?: Readonly<Record<string, number>>;
  /** A row that Undo puts back; the list may have been read again without it. */
  back?: ThreadRow;
}
export interface Patch extends Change {
  id: number;
  /** The first load that has it. Undefined while it is being saved. */
  confirmedAt?: number;
}
type PatchedRow = ThreadRow & PatchFields;

const away = (key: string) => key === "trash" || key === "spam";
function foldersAfter(folders: readonly string[], { place, deleted, starred }: PatchFields) {
  if (deleted) return folders.filter((key) => key !== deleted);
  if (place && away(place)) return [place];
  const kept = place ? folders.filter((key) => !PLACES.some((name) => name === key)) : folders;
  const rest = starred === undefined ? kept : kept.filter((key) => key !== "starred");
  return [...rest, ...(place ? [place] : []), ...(starred ? ["starred"] : [])];
}
const unreadIn = (folders: readonly string[], unread: boolean) =>
  Object.fromEntries(unread ? folders.map((key) => [key, 1]) : []);
/** A change to a conversation, with what it does to the counts when its row is known. */
export function changeOf(thread: string, row: ThreadRow | undefined, fields: PatchFields): Change {
  if (!row?.folders) return { thread, fields };
  const folders = fields.folders ?? foldersAfter(row.folders, fields);
  const before = unreadIn(row.folders, row.unread);
  const after = unreadIn(folders, fields.unread ?? row.unread);
  const counts: Record<string, number> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
    counts[key] = (after[key] ?? 0) - (before[key] ?? 0);
  return { thread, fields: { ...fields, folders }, counts };
}
/** The change that takes back a move. */
export function undone({ thread, counts = {} }: Change, row: ThreadRow | undefined): Change {
  return {
    thread,
    fields: { place: undefined, ...(row?.folders ? { folders: row.folders } : {}) },
    counts: Object.fromEntries(Object.entries(counts).map(([key, change]) => [key, -change])),
    ...(row ? { back: row } : {}),
  };
}

/** The changes that what was loaded doesn't have yet. */
export const missingFrom = (patches: readonly Patch[], loadedVersion: number) =>
  patches.filter(({ confirmedAt }) => confirmedAt === undefined || confirmedAt > loadedVersion);
/** Whether a changed row still belongs in the open folder (or, with no key, in search). */
function stays(row: ThreadRow, { place, deleted, folders }: PatchedRow, key?: string): boolean {
  if (key === undefined) return deleted ? !!folders?.length : !place || !leavesFolder(place);
  // An interrupted move can list a row in a folder that its messages don't name.
  if (row.folders?.includes(key)) return !!folders?.includes(key);
  return deleted !== key && !(place && leavesFolder(place, key));
}
/** The rows of a list as they are once these changes are saved. */
export function patchRows(
  rows: readonly ThreadRow[],
  patches: readonly Patch[],
  key?: string,
): ThreadRow[] {
  const listed = new Set(rows.map((row) => row.iri));
  const back = new Map(
    patches.flatMap(({ back }) => (back && !listed.has(back.iri) ? [[back.iri, back]] : [])),
  );
  const all = back.size
    ? [...rows, ...back.values()].sort((a, b) => b.latest.getTime() - a.latest.getTime())
    : rows;
  return all.flatMap((row) => {
    const own = patches.filter((patch) => patch.thread === row.iri);
    if (!own.length) return [row];
    const value: PatchedRow = Object.assign({ ...row }, ...own.map((patch) => patch.fields));
    return stays(row, value, key) ? [value] : [];
  });
}
/** An unread count as it is once these changes are saved. */
export const patchedCount = (key: string, unread: number, patches: readonly Patch[]) =>
  Math.max(
    0,
    patches.reduce((count, { counts }) => count + (counts?.[key] ?? 0), unread),
  );
