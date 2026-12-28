// AUTHORED-BY Claude Opus 5.5
// DRV-12: "Shared with me" rows fed from share notifications in the inbox. An inbox row is an
// unverified announcement: it is never requested until the user opens it, and then only as a
// preview (`announced`). It is unread until the user has opened it since it was last shared.
import type { SharedItem } from "@jeswr/suite-sdk/shared";
import type { DriveItem } from "../client/client";
import { nameOf } from "../files/paths";

/** What a share notification adds to a Shared with me row. */
export interface InboxShareFields {
  /** When the sender says they shared it; an unverified claim. */
  readonly sharedOn?: Date;
  /** The role the sender says they granted (e.g. "Editor"); unverified display text. */
  readonly role?: string;
  /** The Account ID the notification names as its sender; an unverified claim. */
  readonly sharedBy?: string;
  /** The item is not kept with the named sender, so nothing supports the claim. */
  readonly senderElsewhere?: true;
  /** An inbox notification named this resource: it only ever opens as a preview. */
  readonly announced?: true;
  /** Shared (again) since the user last opened it. */
  readonly unread?: true;
}
type Opened = DriveItem & { readonly openedAt?: Date };

function shareFields(share: SharedItem, openedAt?: Date): InboxShareFields {
  const sharedOn = share.sharedAt === undefined ? undefined : new Date(share.sharedAt);
  const unread = !openedAt || (sharedOn !== undefined && sharedOn > openedAt);
  return {
    announced: true,
    ...(sharedOn ? { sharedOn } : {}),
    ...(share.role ? { role: share.role } : {}),
    ...(share.sharedBy ? { sharedBy: share.sharedBy } : {}),
    ...(share.sharedBy && share.fromAnotherPod ? { senderElsewhere: true as const } : {}),
    ...(unread ? { unread: true } : {}),
  };
}

/**
 * The opened rows, each marked with its share notification when there is one, followed by the
 * notifications never opened. Only inbox announcements count; other records are ignored.
 */
export function withInboxShares<T extends Opened>(
  opened: readonly T[],
  inbox: readonly SharedItem[],
): (T | (DriveItem & InboxShareFields))[] {
  const shares = new Map(
    inbox.filter((item) => item.source === "inbox").map((item) => [item.url, item]),
  );
  const rows: (T | (DriveItem & InboxShareFields))[] = opened.map((row) => {
    const share = shares.get(row.url);
    if (!share) return row;
    shares.delete(row.url);
    // The name it was shared under says more than its file's name, which is all an opening records.
    const name = row.name === nameOf(row.url) ? share.name : row.name;
    return { ...row, name, ...shareFields(share, row.openedAt) };
  });
  for (const share of shares.values())
    rows.push({
      url: share.url,
      name: share.name,
      kind: share.url.endsWith("/") ? "folder" : "file",
      ...shareFields(share),
    });
  return rows;
}

/** The newest date a row was opened or shared on, for Shared with me's order. */
export function sharedRowTime(row: { openedAt?: Date; sharedOn?: Date }): number {
  return Math.max(row.openedAt?.getTime() ?? 0, row.sharedOn?.getTime() ?? 0);
}
