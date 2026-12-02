// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import type { DriveClient, DriveItem } from "../lib/client/client";

// Cmd/Ctrl+C on a listing (04-drive §8). The items stay in this tab, scoped to the client
// that listed them, with the validators they were shown with. Their links are also written
// to the system clipboard, so a paste can tell whether the clipboard still holds this copy
// or something copied since, in this tab or another app.
const copied = new WeakMap<DriveClient, { items: readonly DriveItem[]; text: string }>();

/** The system clipboard text for a Drive copy: one link per line. */
export function copiedText(items: readonly Pick<DriveItem, "url">[]): string {
  return items.map((item) => item.url).join("\n");
}

export function copyDriveItems(client: DriveClient, items: readonly DriveItem[]): void {
  const text = copiedText(items);
  copied.set(client, { items: items.map((item) => Object.freeze({ ...item })), text });
  // Best effort: when the write is refused, the system clipboard still holds older content,
  // and a paste then finds no match and makes nothing (see `pastableDriveItems`).
  try {
    void navigator.clipboard?.writeText(text).catch(() => undefined);
  } catch {
    // No clipboard access in this context.
  }
}

export function copiedDriveItems(client: DriveClient): readonly DriveItem[] {
  return copied.get(client)?.items ?? [];
}

/**
 * The Drive items a paste should copy. When the paste carries anything besides files, it must
 * be this copy's own links: otherwise something was copied since, and the stale Drive copy is
 * forgotten rather than pasted.
 */
export function pastableDriveItems(
  client: DriveClient,
  data: (Pick<DataTransfer, "getData"> & { readonly types?: readonly string[] }) | null | undefined,
): readonly DriveItem[] {
  const entry = copied.get(client);
  if (!entry) return [];
  const types = [...(data?.types ?? [])].filter((type) => type !== "Files");
  if (types.length === 0) return entry.items;
  if (types.includes("text/plain") && data?.getData("text/plain") === entry.text)
    return entry.items;
  copied.delete(client);
  return [];
}

export function clearCopiedDriveItems(client: DriveClient): void {
  copied.delete(client);
}
