// AUTHORED-BY Claude Fable 5.2
import type { DriveClient, DriveItem } from "../lib/client/client";

// Cmd/Ctrl+C on a listing (04-drive §8). The system clipboard is left alone: the items stay
// in this tab, scoped to the client that listed them, with the validators they were shown with.
const copied = new WeakMap<DriveClient, readonly DriveItem[]>();

export function copyDriveItems(client: DriveClient, items: readonly DriveItem[]): void {
  copied.set(
    client,
    items.map((item) => Object.freeze({ ...item })),
  );
}

export function copiedDriveItems(client: DriveClient): readonly DriveItem[] {
  return copied.get(client) ?? [];
}

export function clearCopiedDriveItems(client: DriveClient): void {
  copied.delete(client);
}
