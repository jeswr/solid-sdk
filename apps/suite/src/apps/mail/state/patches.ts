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
  subject?: string;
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
  const kept = place
    ? folders.filter((key) => key !== "snoozed" && !PLACES.some((name) => name === key))
    : folders;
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
    fields: {
      place: undefined,
      snoozedUntil: row?.snoozedUntil,
      ...(row?.folders ? { folders: row.folders } : {}),
    },
    counts: Object.fromEntries(Object.entries(counts).map(([key, change]) => [key, -change])),
    ...(row ? { back: row } : {}),
  };
}

/** The changes that what was loaded doesn't have yet. */
export const missingFrom = (patches: readonly Patch[], loadedVersion: number) =>
  patches.filter(({ confirmedAt }) => confirmedAt === undefined || confirmedAt > loadedVersion);
/** Whether a changed row still belongs in the open folder (or, with no key, in search). */
function stays(row: ThreadRow, { place, deleted, folders }: PatchedRow, key?: string): boolean {
  if (key === "snoozed" && place) return false;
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
  const back = new Map<string, ThreadRow>();
  const changes = new Map<string, PatchFields>();
  for (const patch of patches) {
    const original = patch.back;
    // Undo can be pressed from a different folder. Never insert a saved row
    // there just because it disappeared from the list where the change began.
    if (
      original &&
      !listed.has(original.iri) &&
      (!key || original.folders?.includes(key) !== false)
    )
      back.set(original.iri, original);
    // Index once even when the person selected every conversation in a folder.
    changes.set(patch.thread, Object.assign(changes.get(patch.thread) ?? {}, patch.fields));
  }
  const all = back.size ? [...rows, ...back.values()] : rows;
  const shown = all.flatMap((row) => {
    const fields = changes.get(row.iri);
    if (!fields) return [row];
    const value: PatchedRow = { ...row, ...fields };
    return stays(row, value, key) ? [value] : [];
  });
  if (key === "snoozed" && patches.length) {
    // A rescheduled row changes position as soon as the time is chosen.
    const due = (row: ThreadRow) => row.snoozedUntil?.getTime() ?? 0;
    shown.sort((a, b) => due(a) - due(b) || a.iri.localeCompare(b.iri));
  } else if (back.size) {
    const date = (row: ThreadRow) =>
      (key === "inbox" ? (row.snoozedUntil ?? row.latest) : row.latest).getTime();
    shown.sort((a, b) => date(b) - date(a) || a.iri.localeCompare(b.iri));
  }
  return shown;
}
/** An unread count as it is once these changes are saved. */
export const patchedCount = (key: string, unread: number, patches: readonly Patch[]) =>
  Math.max(
    0,
    patches.reduce((count, { counts }) => count + (counts?.[key] ?? 0), unread),
  );
